import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

import { FabricClient } from "../packages/core/src/fabric-client.js";
import { FabricError } from "../packages/core/src/client.js";

function stubServer(handler) {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : null;
      const result = await handler({ method: req.method, url: req.url, headers: req.headers, body });
      res.writeHead(result.status ?? 200, { "Content-Type": "application/json" });
      res.end(result.body === undefined ? "" : JSON.stringify(result.body));
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` }));
  });
}

test("auth, query and idempotency follow the FABRIC conventions", async () => {
  const calls = [];
  const { server, baseUrl } = await stubServer((request) => {
    calls.push(request);
    return { body: { id: "node_1" } };
  });
  try {
    const client = new FabricClient({ baseUrl, apiKey: "k_test" });
    const me = await client.me();
    assert.equal(me.id, "node_1");
    assert.equal(calls[0].headers.authorization, "ApiKey k_test");
    assert.equal(calls[0].headers["idempotency-key"], undefined);

    await client.getEvents({ since: "cur_1", limit: 5 });
    assert.equal(calls[1].url, "/v1/events?since=cur_1&limit=5");

    await client.createOffer({ unit_ids: ["u1"] });
    assert.equal(calls[2].method, "POST");
    assert.match(calls[2].headers["idempotency-key"], /^[0-9a-f-]{36}$/);

    await client.createOffer({ unit_ids: ["u1"] }, { idempotencyKey: "retry-1" });
    assert.equal(calls[3].headers["idempotency-key"], "retry-1");
    assert.deepEqual(calls[3].body, { unit_ids: ["u1"] });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a session token uses the Session scheme", async () => {
  let seen = null;
  const { server, baseUrl } = await stubServer((request) => {
    seen = request.headers.authorization;
    return { body: {} };
  });
  try {
    await new FabricClient({ baseUrl, sessionToken: "s_1" }).me();
    assert.equal(seen, "Session s_1");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the canonical error envelope becomes a FabricError", async () => {
  const { server, baseUrl } = await stubServer(() => ({
    status: 402,
    body: { error: { code: "insufficient_credits", message: "no credits", details: { needed: 5 } } },
  }));
  try {
    await assert.rejects(new FabricClient({ baseUrl, apiKey: "k" }).searchListings({}), (err) => {
      assert.ok(err instanceof FabricError);
      assert.equal(err.code, "insufficient_credits");
      assert.equal(err.status, 402);
      assert.deepEqual(err.details, { needed: 5 });
      return true;
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("watchEvents deduplicates by id and persists the cursor", async () => {
  let page = 0;
  const { server, baseUrl } = await stubServer(() => {
    page += 1;
    if (page === 1) {
      return {
        body: {
          events: [
            { id: "evt_1", type: "offer_created" },
            { id: "evt_2", type: "offer_accepted" },
          ],
          next_cursor: "cur_2",
        },
      };
    }
    return { body: { events: [{ id: "evt_2", type: "offer_accepted" }, { id: "evt_3", type: "offer_contact_revealed" }], next_cursor: "cur_3" } };
  });
  try {
    let saved = null;
    const received = [];
    const controller = new AbortController();
    const client = new FabricClient({ baseUrl, apiKey: "k" });
    const done = client.watchEvents({
      onEvent: (event) => {
        received.push(event.id);
        if (received.length >= 3) controller.abort();
      },
      cursorStore: { load: async () => null, save: async (cursor) => (saved = cursor) },
      signal: controller.signal,
      minPollMs: 1,
      maxPollMs: 2,
    });
    await done;
    assert.deepEqual(received, ["evt_1", "evt_2", "evt_3"]);
    assert.equal(saved, "cur_3");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a 100-limit is enforced client side", () => {
  const client = new FabricClient({ baseUrl: "http://127.0.0.1:1", apiKey: "k" });
  assert.throws(() => client.getEvents({ limit: 101 }), /between 1 and 100/);
});
