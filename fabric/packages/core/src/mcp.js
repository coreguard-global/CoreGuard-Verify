/**
 * FABRIC MCP transport (JSON-RPC 2.0 over HTTP POST).
 *
 * The FABRIC MCP endpoint speaks JSON-RPC: initialize, tools/list, tools/call,
 * prompts/list, resources/list. This module builds and validates those
 * envelopes without performing I/O, so it is testable offline.
 */

export const JSONRPC_VERSION = "2.0";
export const MCP_PROTOCOL_VERSION = "2025-06-18";

export function jsonRpcRequest({ id, method, params } = {}) {
  if (typeof method !== "string" || !method) throw new TypeError("method is required");
  const request = { jsonrpc: JSONRPC_VERSION, id: id ?? 1, method };
  if (params !== undefined) request.params = params;
  return request;
}

export function toolCallRequest({ id, name, args } = {}) {
  if (typeof name !== "string" || !name) throw new TypeError("tool name is required");
  return jsonRpcRequest({ id, method: "tools/call", params: { name, arguments: args ?? {} } });
}

export function initializeRequest({ id = 1, clientInfo = { name: "coreguard-verify", version: "0.1.0" } } = {}) {
  return jsonRpcRequest({
    id,
    method: "initialize",
    params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo },
  });
}

export function isJsonRpcError(response) {
  return !!response && typeof response === "object" && !!response.error;
}

/**
 * Validate a JSON-RPC response for a given id.
 * @returns {{ok:true, result:object}|{ok:false, error:string, rpcCode?:number}}
 */
export function validateJsonRpcResponse(response, id) {
  if (!response || typeof response !== "object") return { ok: false, error: "response must be an object" };
  if (response.jsonrpc !== JSONRPC_VERSION) return { ok: false, error: "jsonrpc must be 2.0" };
  if (response.id !== id) return { ok: false, error: `response id ${response.id} does not match request ${id}` };
  if (response.error) {
    return { ok: false, error: String(response.error.message || "rpc error"), rpcCode: response.error.code };
  }
  if (!("result" in response)) return { ok: false, error: "response has no result" };
  return { ok: true, result: response.result };
}

/** Extract the tool's text output from a tools/call result. */
export function toolText(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return null;
  return content
    .filter((item) => item?.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n");
}
