#!/usr/bin/env node
/**
 * Deployment health-check for one CoreGuard lane.
 *
 *   node scripts/health-check.mjs [baseUrl] [--json]
 *
 * Probes the surfaces a Pi Browser session depends on — health, lane
 * config consistency, issuer-key publication, pi.toml wallet-listing
 * metadata, domain-validation serving, OpenAPI reachability and basic
 * security headers — and reports pass/fail per check. Exit 0 only when
 * every check passes. Secrets are never printed: the validation key is
 * reported by length + 4-char prefix only, and issuer/PQ keys are public
 * by design.
 */

const base = (
  process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'http://127.0.0.1:3000'
).replace(/\/$/, '');
const asJson = process.argv.includes('--json');
const checks = [];

function record(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail: String(detail || '') });
}

async function get(path) {
  const res = await fetch(base + path, {
    signal: AbortSignal.timeout(10000),
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

let config = null;
try {
  const health = await get('/api/health').catch((err) => ({ status: 0, json: null, text: String(err?.message || err), headers: new Headers() }));
  record('health endpoint ok', health.status === 200 && health.json?.ok === true, `HTTP ${health.status} lane=${health.json?.lane || '?'}`);
  record(
    'nosniff content-type protection on API responses',
    String(health.headers?.get('x-content-type-options') || '').includes('nosniff'),
    `x-content-type-options=${health.headers?.get('x-content-type-options') || '(absent)'}`
  );

  const cfg = await get('/api/config').catch(() => ({ status: 0, json: null }));
  config = cfg.json;
  const laneConsistent = cfg.status === 200 && config && config.lane === config.network;
  record(
    'lane identity consistent (lane == network)',
    laneConsistent,
    `mode=${config?.mode || '?'} network=${config?.network || '?'} lane=${config?.lane || '?'} guard=${config?.laneGuard || '?'}`
  );
  const pqHex = String(config?.pqReceiptPublicKeyHex || '');
  record(
    'post-quantum receipt key published (live mode requires it)',
    config?.mode === 'live' ? pqHex.length >= 1000 : true,
    pqHex ? `ML-DSA public key ${pqHex.length} hex chars (prefix ${pqHex.slice(0, 8)}…)` : 'not configured'
  );

  const issuer = await get('/api/issuer-key').catch(() => ({ status: 0, json: null }));
  record(
    'issuer key published (public only)',
    issuer.status === 200 && /^[0-9a-f]{64}$/.test(String(issuer.json?.publicKeyHex || '')),
    `provider=${issuer.json?.provider || '?'} hex=${String(issuer.json?.publicKeyHex || '').slice(0, 12)}…`
  );

  const tomlRes = await get('/.well-known/pi.toml').catch(() => ({ status: 0, text: '' }));
  const field = (name) => (String(tomlRes.text || '').match(new RegExp(`^${name}\\s*=\\s*"([^"]*)"`, 'm')) || [])[1] || '';
  const tomlOk =
    tomlRes.status === 200 &&
    field('code') === 'CUBE' &&
    /^G[A-Z2-7]{55}$/.test(field('issuer')) &&
    field('name').length > 0 &&
    field('desc').length > 0 &&
    /^https:\/\//.test(field('image'));
  record(
    'pi.toml wallet-listing metadata complete',
    tomlOk,
    `HTTP ${tomlRes.status} code=${field('code') || '?'} issuer=${field('issuer').slice(0, 10)}…`
  );

  const vk = await get('/validation-key.txt').catch(() => ({ status: 0, text: '' }));
  const vkBody = String(vk.text || '').trim();
  if (config?.mode === 'live') {
    record('domain validation key served (live)', vk.status === 200 && vkBody.length >= 32, `HTTP ${vk.status} len=${vkBody.length} prefix=${vkBody.slice(0, 4)}`);
  } else {
    record('domain validation key served (sandbox: optional)', true, `HTTP ${vk.status} len=${vkBody.length} (sandbox lane)`);
  }

  const spec = await get('/api/openapi.json').catch(() => ({ status: 0, json: null }));
  record(
    'OpenAPI document reachable',
    spec.status === 200 && Boolean(spec.json?.paths?.['/api/bnpl/risk-advisory']),
    `HTTP ${spec.status} paths=${spec.json?.paths ? Object.keys(spec.json.paths).length : '?'}`
  );
} catch (err) {
  record('health-check completed without fatal errors', false, String(err?.message || err));
}

const allOk = checks.every((c) => c.ok);
if (asJson) {
  console.log(JSON.stringify({ base, ok: allOk, checks }, null, 2));
} else {
  for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name} — ${c.detail}`);
  console.log(`\n${allOk ? 'HEALTHY' : 'UNHEALTHY'} — ${checks.filter((c) => c.ok).length}/${checks.length} checks passed for ${base}`);
}
process.exit(allOk ? 0 : 1);
