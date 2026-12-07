// Vercel serverless entry point.
//
// vercel.json rewrites every /api/* request to this single function, which
// delegates to the exact same requestHandler the long-running server uses
// when run directly with `node server/index.mjs`. Static pages in public/
// are served by Vercel directly.
//
// When a rewrite lands here, Vercel may hand us the destination path in
// req.url; the original path is preserved in x-matched-path. Restore it
// (keeping the query string) so routing inside requestHandler is unchanged.
//
// Deployment notes (free hobby plan, no card):
// - Set PI_DATA_DIR=/tmp/cg-data in the Vercel environment: the project
//   filesystem is read-only outside /tmp. Data there is ephemeral
//   (per-instance), which suits a testnet demo, not production.
// - PI_API_KEY stays unset for the sandbox ledger, or set it to the Pi
//   Developer Portal API key for live testnet Platform calls.

import { requestHandler } from '../server/index.mjs';

export default function handler(req, res) {
  const matched = req.headers?.['x-matched-path'];
  if (matched && typeof matched === 'string' && matched.startsWith('/api')) {
    const query = typeof req.url === 'string' && req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    try {
      req.url = matched + query;
    } catch {
      // Read-only url in some runtimes: fall through with the original.
    }
  }
  return requestHandler(req, res);
}
