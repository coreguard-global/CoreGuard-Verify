# OM1 integration package

OM1 (openminddev/OM1) is OpenMind's robot runtime: a Go agent loop configured by
JSON5 modes, extended through input/action plugins and **MCP servers**. This
package is the guard's OM1 integration:

- `coreguard_guard_modes.json5` — an OM1 mode that mounts the guard's MCP
  server over stdio, with the HTTP alternative documented inline.
- `robot/packages/mcp/server.mjs` — the MCP server it calls (stdio), with the
  tools `authorize_robot_operation`, `verify_robot_completion`,
  `verify_capability_token` and `audit_chain`.
- `robot/packages/mcp/http-server.mjs` — the same tools over stateless HTTP
  (`transport: "http"`), with optional Bearer auth.

## Install

1. Have an OM1 checkout and its runtime dependencies.
2. Copy `coreguard_guard_modes.json5` into `config/`.
3. Set the absolute paths and secrets in the `mcp_servers.env` block:
   `PI_ROBOT_TOKEN_FILE`, `PI_ROBOT_OPERATOR_PUBLIC_KEYS`, `PI_ROBOT_GUARD_SEED_FILE`.
4. `make run CONFIG=coreguard_guard`.

The MCP server is fail-closed: if a path or key is missing, every tool answers
`isError` with `decision: BLOCK` and the missing setting, never a pass.

## What this is not

- Not an OM1 app-store listing. The OM1 repository has no public app
  submission process, so no claim of being first in the OM1 ecosystem is made.
- Not a partnership with OpenMind/FABRIC, and not a compatibility claim beyond
  the documented MCP stdio/http transports and mode schema.
- The sensor signing key stays on the robot in a real deployment. The
  `PI_ROBOT_SENSOR_SEED_FILE` option exists only for local demos and tests.

## Verify

```bash
npm run test:robot    # includes the MCP session tests
```
