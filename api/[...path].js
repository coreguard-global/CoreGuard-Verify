// Vercel serverless entry point.
//
// Every /api/* request lands here (catch-all segment) and is handled by the
// exact same requestHandler the long-running server uses when run directly
// with `node server/index.mjs`. Static pages in public/ are served by
// Vercel directly.
//
// Deployment notes (free hobby plan, no card):
// - Set PI_DATA_DIR=/tmp/cg-data in the Vercel environment: the project
//   filesystem is read-only outside /tmp. Data there is ephemeral
//   (per-instance), which suits a testnet demo, not production.
// - PI_API_KEY stays unset for the sandbox ledger, or set it to the Pi
//   Developer Portal API key for live testnet Platform calls.

import { requestHandler } from '../server/index.mjs';

export default requestHandler;
