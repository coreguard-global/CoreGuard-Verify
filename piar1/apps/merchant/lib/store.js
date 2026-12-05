/**
 * Demo merchant store.
 *
 * In-memory by default, optionally persisted to one JSON file. This is a demo
 * surface, not a multi-tenant database: there is no auth, no tenancy and no
 * production hardening. The receipt itself is the durable artifact.
 */

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

export class MerchantStore {
  constructor({ file = null } = {}) {
    this.file = file ? resolve(file) : null;
    this.requests = new Map();
    this._load();
  }

  _load() {
    if (!this.file || !existsSync(this.file)) return;
    try {
      const data = JSON.parse(readFileSync(this.file, "utf8"));
      for (const request of data.requests ?? []) this.requests.set(request.id, request);
    } catch {
      // A corrupt demo file must not take the server down.
    }
  }

  _persist() {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const data = { v: "PIAR/1-DEMO-STORE", savedAt: nowSeconds(), requests: this.list() };
    writeFileSync(this.file, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  }

  createRequest({ network, intent, policy, paymentId, ttlSeconds }) {
    const id = randomUUID();
    const createdAt = nowSeconds();
    const request = {
      id,
      network,
      paymentId,
      intent,
      policy,
      ttlSeconds,
      status: "CREATED",
      createdAt,
      updatedAt: createdAt,
      receiptId: null,
      receipt: null,
      execution: null,
    };
    this.requests.set(id, request);
    this._persist();
    return request;
  }

  get(id) {
    return this.requests.get(id) ?? null;
  }

  list() {
    return [...this.requests.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  update(id, patch) {
    const current = this.requests.get(id);
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: nowSeconds() };
    this.requests.set(id, next);
    this._persist();
    return next;
  }

  summary(request) {
    if (!request) return null;
    return {
      id: request.id,
      network: request.network,
      paymentId: request.paymentId,
      amount: request.intent?.amount,
      asset: request.intent?.asset,
      destination: request.intent?.destination,
      memo: request.intent?.memo,
      status: request.status,
      createdAt: request.createdAt,
      updatedAt: request.updatedAt,
      receiptId: request.receiptId,
      execution: request.execution
        ? {
            txHash: request.execution.txHash,
            ledger: request.execution.ledger,
            createdAt: request.execution.createdAt,
          }
        : null,
    };
  }
}
