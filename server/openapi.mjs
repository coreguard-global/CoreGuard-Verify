// OpenAPI description of the HTTP API, served at GET /api/openapi.json.
//
// The spec is hand-maintained next to the routes; the verification suite
// extracts every route() call from server/index.mjs and fails if one is
// missing here, so the two cannot drift apart silently.

const json = (schema) => ({ description: 'OK', content: { 'application/json': { schema } } });
const free = { type: 'object', additionalProperties: true };
const error = { $ref: '#/components/schemas/Error' };
const err = (description) => ({ description, content: { 'application/json': { schema: error } } });
const body = (schema) => ({ required: true, content: { 'application/json': { schema } } });
const param = (name, description) => ({
  name,
  in: 'path',
  required: true,
  schema: { type: 'string' },
  description,
});
const query = (name, description) => ({ name, in: 'query', required: false, schema: { type: 'string' }, description });

export const OPENAPI_SPEC = {
  openapi: '3.1.0',
  info: {
    title: 'CoreGuard Verify API',
    version: '0.1.0',
    description:
      'Verifiable Pi payments: sessions, price book, intents, authorization/completion with sealed receipts, ' +
      'PIAR/1 pre-payment authorization, the x402/2 Pi payment leg, evidence anchors and the attack lab. ' +
      'Fail-closed throughout: UNKNOWN is never success, and a refused authorization can never be completed later.',
  },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: {
      cookieAuth: { type: 'apiKey', in: 'cookie', name: 'cg_sid' },
    },
    schemas: {
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: { type: 'string' },
          code: { type: 'string' },
          detail: { type: 'string' },
        },
        additionalProperties: true,
      },
      Verdict: { type: 'string', enum: ['ALLOW', 'BLOCK', 'UNKNOWN'] },
      Receipt: { type: 'object', description: 'A sealed cg-pi-receipt/2 evidence receipt (v1 receipts still verify).', additionalProperties: true },
      SessionUser: {
        type: 'object',
        properties: {
          uid: { type: 'string' },
          username: { type: 'string' },
        },
        additionalProperties: true,
      },
    },
  },
  paths: {
    '/api/health': {
      get: { summary: 'Liveness, mode, storage backend and lease', responses: { 200: json(free) } },
    },
    '/api/config': {
      get: { summary: 'Public configuration (mode, network, capabilities, rate limits, storage, PIAR/1, x402, A2U)', responses: { 200: json(free) } },
    },
    '/api/pinet': {
      get: { summary: 'PiNet readiness and domain validation state', responses: { 200: json(free) } },
    },
    '/api/issuer-key': {
      get: { summary: 'Published Ed25519 issuer key, rotation history and provider', responses: { 200: json(free) } },
    },
    '/api/openapi.json': {
      get: { summary: 'This OpenAPI document', responses: { 200: json(free) } },
    },
    '/api/session': {
      post: {
        summary: 'Sign in (Pi access token in live mode, sandbox token otherwise); sets a SameSite=Strict session cookie',
        requestBody: body({ type: 'object', properties: { accessToken: { type: 'string' } }, additionalProperties: true }),
        responses: { 200: json(free), 401: err('Identity could not be verified'), 403: err('Cross-site request refused') },
      },
      delete: { summary: 'Sign out', responses: { 200: json(free) } },
    },
    '/api/me': {
      get: { summary: 'Current session user', responses: { 200: json(free) } },
    },
    '/api/invoices': {
      get: { summary: 'Public price book', responses: { 200: json(free) } },
      post: {
        summary: 'Publish a price (store owner only)',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['label', 'amountPi'], additionalProperties: true }),
        responses: { 201: json(free), 401: err('Session required'), 403: err('Not the store owner') },
      },
    },
    '/api/store/items/{id}/buy-plan': {
      post: {
        summary: 'Buy a store item across 2-12 installments (seller carries the credit risk)',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Item id')],
        requestBody: body({
          type: 'object',
          required: ['installments'],
          properties: { installments: { type: 'integer', minimum: 2, maximum: 12 } },
        }),
        responses: { 201: json(free), 400: err('Validation failed'), 404: err('Not found') },
      },
    },
    '/api/store/plans/mine': {
      get: {
        summary: 'Your installment plans as buyer or seller',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/partners/apply': {
      post: {
        summary: 'Apply to partner (merchant, licensed finance, charity, creator)',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['company', 'type', 'message'],
          properties: {
            company: { type: 'string' },
            type: { type: 'string', enum: ['merchant', 'finance', 'charity', 'creator'] },
            contactEmail: { type: 'string' },
            message: { type: 'string' },
          },
        }),
        responses: { 201: json(free), 400: err('Validation failed'), 401: err('Session required') },
      },
    },
    '/api/platform/revenue': {
      get: {
        summary: 'Accrued platform service fees (store owner only)',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Store owner only') },
      },
    },
    '/api/platform/settle': {
      post: {
        summary: 'Invoice a Pioneer’s accrued platform fees for settlement in Pi',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['username'],
          properties: { username: { type: 'string' } },
        }),
        responses: { 201: json(free), 400: err('Validation failed'), 401: err('Session required'), 403: err('Store owner only'), 409: err('Nothing accrued') },
      },
    },
    '/api/finance/eligibility': {
      post: {
        summary: 'Indicative facility eligibility from settled-receipt evidence (not an approval)',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['amountPi'],
          properties: { purpose: { type: 'string', enum: ['loan', 'study', 'vehicle', 'purchase'] }, amountPi: { type: 'number' } },
        }),
        responses: { 200: json(free), 400: err('Validation failed'), 401: err('Session required') },
      },
    },
    '/api/finance/facilities': {
      post: {
        summary: 'Open a documented tranche facility (tranches unlock by settlement; no funds disbursed by CoreGuard)',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['amountPi'],
          properties: {
            purpose: { type: 'string', enum: ['loan', 'study', 'vehicle', 'purchase'] },
            amountPi: { type: 'number' },
            tranches: { type: 'integer', minimum: 2, maximum: 12 },
            intervalDays: { type: 'integer', enum: [7, 30] },
            bnplValueUsd: { type: 'string', description: 'Order value in USD for a BNPL collar plan' },
            referencePriceUsd: { type: 'string', description: 'Reference Pi price; sandbox only, live mode uses the server feed' },
            quote: { type: 'object', description: 'Plan returned by POST /api/bnpl/quote (required with pq in live mode)', additionalProperties: true },
            pq: { type: 'object', description: 'Hybrid Ed25519+ML-DSA-65 attestation returned by POST /api/bnpl/quote', additionalProperties: true },
          },
        }),
        responses: { 201: json(free), 400: err('Validation failed'), 401: err('Session required'), 403: err('Not eligible') },
      },
    },
    '/api/finance/mine': {
      get: {
        summary: 'Your documented facilities and tranche progress',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/partners/mine': {
      get: {
        summary: 'Your own partner applications and their status',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/partners/{id}/status': {
      post: {
        summary: 'Store owner moves a partner application (invited/active/rejected/suspended)',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Application id')],
        requestBody: body({
          type: 'object',
          required: ['status'],
          properties: { status: { type: 'string', enum: ['invited', 'active', 'rejected', 'suspended'] } },
        }),
        responses: { 200: json(free), 400: err('Validation failed'), 401: err('Session required'), 403: err('Store owner only'), 404: err('Not found'), 409: err('Country not enabled or KYB incomplete') },
      },
    },
    '/api/pilot/metrics': {
      get: {
        summary: 'Closed-pilot metrics: overdue rate, plans, facilities, reserve allocation (owner only)',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Store owner only') },
      },
    },
    '/api/profile/{username}/export': {
      get: {
        summary: 'Portable trust export: canonical core + SHA-256 fingerprint for partner verification',
        parameters: [param('username', 'Pi username')],
        responses: { 200: json(free), 400: err('Validation failed') },
      },
    },
    '/api/profile/verify-export': {
      post: {
        summary: 'Recompute a profile fingerprint and compare (validNow)',
        requestBody: body({
          type: 'object',
          required: ['username', 'fingerprint'],
          properties: { username: { type: 'string' }, fingerprint: { type: 'string' } },
        }),
        responses: { 200: json(free), 400: err('Validation failed') },
      },
    },
    '/api/sanads/{id}/stake-apply': {
      post: {
        summary: 'Apply the settled guarantor stake against an overdue sanad (lender or owner)',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Sanad id')],
        responses: { 200: json(free), 403: err('Only lender or owner'), 404: err('Not found'), 409: err('Not overdue or no stake settled') },
      },
    },
    '/api/ads/verify': {
      post: {
        summary: 'Verify a rewarded ad with Pi mediator status (never trust the client)',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['adId'],
          properties: { adId: { type: 'string' } },
        }),
        responses: { 200: json(free), 400: err('Validation failed'), 401: err('Session required') },
      },
    },
    '/api/notifications': {
      post: {
        summary: 'Send in-app Pi notifications (store owner only, max 256)',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['notifications'],
          properties: {
            notifications: {
              type: 'array',
              items: {
                type: 'object',
                required: ['title', 'body', 'user_uid', 'subroute'],
                properties: {
                  title: { type: 'string' },
                  body: { type: 'string' },
                  user_uid: { type: 'string' },
                  subroute: { type: 'string' },
                },
              },
            },
          },
        }),
        responses: { 200: json(free), 400: err('Validation failed'), 401: err('Session required'), 403: err('Store owner only'), 422: err('Missing fields') },
      },
    },
    '/api/sanads': {
      post: {
        summary: 'Create a documented promise (sanad) for a named Pioneer borrower',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['borrowerUsername', 'amountPi', 'dueDate'],
          properties: {
            borrowerUsername: { type: 'string' },
            amountPi: { type: 'number' },
            dueDate: { type: 'string' },
            note: { type: 'string' },
          },
        }),
        responses: { 201: json(free), 400: err('Validation failed'), 401: err('Session required') },
      },
    },
    '/api/sanads/mine': {
      get: {
        summary: 'Your sanads as lender or borrower',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/sanads/{id}/guarantor-accept': {
      post: {
        summary: 'Named guarantor accepts with their verified Pi session + typed legal name',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Sanad id')],
        requestBody: body({ type: 'object', properties: { legalName: { type: 'string' } } }),
        responses: { 200: json(free), 403: err('Only the named guarantor'), 404: err('Not found'), 409: err('Already recorded') },
      },
    },
    '/api/sanads/{id}/remind': {
      post: {
        summary: 'Lender records a repayment reminder on an open sanad',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Sanad id')],
        responses: { 200: json(free), 403: err('Only the lender'), 404: err('Not found'), 409: err('Not open') },
      },
    },
    '/api/circles/{id}/rounds/{seq}/cover': {
      post: {
        summary: 'Organizer covers one missed contribution from the guarantee fund',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Circle id'), param('seq', 'Round number')],
        responses: { 200: json(free), 403: err('Only the organizer'), 404: err('Not found'), 409: err('Fund insufficient or round not open') },
      },
    },
    '/api/sanads/{id}/acknowledgment': {
      get: {
        summary: 'The digital acknowledgment (إقرار): immutable terms fingerprinted, participants only',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Sanad id')],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Not a participant'), 404: err('Not found') },
      },
    },
    '/api/circles/shield/plan': {
      post: {
        summary: 'Preview an AssuredCircle plan (position-scaled lock requirements + drip retention) and optionally evaluate one position\u2019s collateral completeness',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['memberCount', 'installmentPi'], additionalProperties: true, description: '{memberCount, installmentPi, lockPct?, releaseNowPct?, position?, lockedPi?, guarantorStakePi?}' }),
        responses: { 200: json(free), 401: err('Session required'), 422: err('Invalid plan parameters') },
      },
    },
    '/api/circles': {
      post: {
        summary: 'Create a documented savings circle (جمعية)',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['title', 'members', 'contributionPi'],
          properties: {
            title: { type: 'string' },
            members: { type: 'array', items: { type: 'string' } },
            contributionPi: { type: 'number' },
            rounds: { type: 'integer' },
            intervalDays: { type: 'integer', enum: [7, 30] },
          },
        }),
        responses: { 201: json(free), 400: err('Validation failed'), 401: err('Session required') },
      },
    },
    '/api/circles/mine': {
      get: {
        summary: 'Your savings circles as organizer or member',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/circles/{id}': {
      get: {
        summary: 'One circle with round progress (participants only)',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Circle id')],
        responses: { 200: json(free), 403: err('Not a participant'), 404: err('Not found') },
      },
    },
    '/api/circles/{id}/rounds/{seq}/open': {
      post: {
        summary: 'Organizer opens a round: one contribution invoice per member',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Circle id'), param('seq', 'Round number')],
        responses: { 200: json(free), 403: err('Only the organizer'), 404: err('Not found'), 409: err('Round is not scheduled') },
      },
    },
    '/api/sanads/{id}': {
      get: {
        summary: 'One sanad (participants only)',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Sanad id')],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Not a participant'), 404: err('Not found') },
      },
    },
    '/api/sanads/{id}/accept': {
      post: {
        summary: 'Borrower acknowledges the sanad with their verified Pi session',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Sanad id')],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Only the named borrower'), 404: err('Not found'), 409: err('Not pending') },
      },
    },
    '/api/sanads/{id}/cancel': {
      post: {
        summary: 'Lender cancels a pending sanad',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Sanad id')],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Only the lender'), 404: err('Not found'), 409: err('Not pending') },
      },
    },
    '/api/profile/{username}': {
      get: {
        summary: 'Public trust profile computed only from settled receipts and sanads',
        parameters: [param('username', 'Pi username')],
        responses: { 200: json(free) },
      },
    },
    '/api/charity/campaigns': {
      get: { summary: 'Public charity campaigns with receipt-built ledgers', responses: { 200: json(free) } },
      post: {
        summary: 'Start a verifiable donation campaign',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['title'],
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            goalPi: { type: 'number' },
          },
        }),
        responses: { 201: json(free), 400: err('Validation failed'), 401: err('Session required') },
      },
    },
    '/api/charity/campaigns/{id}': {
      get: {
        summary: 'One campaign with its donation ledger',
        parameters: [param('id', 'Campaign id')],
        responses: { 200: json(free), 404: err('Not found') },
      },
    },
    '/api/charity/campaigns/{id}/donate': {
      post: {
        summary: 'Create a donation invoice for a campaign (pay it on the app page)',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Campaign id')],
        requestBody: body({
          type: 'object',
          required: ['amountPi'],
          properties: { amountPi: { type: 'number' } },
        }),
        responses: { 201: json(free), 400: err('Validation failed'), 401: err('Session required'), 404: err('Not found') },
      },
    },
    '/api/store/items': {
      get: { summary: 'Public pioneer storefront (content stays locked until paid)', responses: { 200: json(free) } },
      post: {
        summary: 'Publish a digital item for sale (any signed-in Pioneer)',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['title', 'amountPi', 'secret'],
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            amountPi: { type: 'number' },
            kind: { type: 'string', enum: ['text', 'link'] },
            secret: { type: 'string' },
          },
        }),
        responses: { 201: json(free), 400: err('Validation failed'), 401: err('Session required') },
      },
    },
    '/api/store/items/{id}': {
      get: {
        summary: 'One store item (public metadata, never the secret)',
        parameters: [param('id', 'Item id')],
        responses: { 200: json(free), 404: err('Not found') },
      },
    },
    '/api/store/mine': {
      get: {
        summary: 'Your items and sales (signed-in seller view)',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/store/by-invoice/{invoiceId}': {
      get: {
        summary: 'Is this invoice a storefront item?',
        parameters: [param('invoiceId', 'Invoice id')],
        responses: { 200: json(free), 404: err('Not a store item') },
      },
    },
    '/api/store/unlock': {
      post: {
        summary: 'Unlock purchased content with your settled receipt (buyer only)',
        security: [{ cookieAuth: [] }],
        requestBody: body({
          type: 'object',
          required: ['receiptId'],
          properties: { receiptId: { type: 'string' } },
        }),
        responses: { 200: json(free), 401: err('Session required'), 403: err('Receipt belongs to another Pioneer or is not settled'), 404: err('Receipt not found') },
      },
    },
    '/api/invoices/{id}': {
      delete: {
        summary: 'Retire an invoice (history kept)',
        security: [{ cookieAuth: [] }],
        parameters: [param('id', 'Invoice id')],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Not the store owner'), 404: err('Not found') },
      },
    },
    '/api/intents': {
      post: {
        summary: 'Create a server-side payment intent from the price book',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['invoiceId'], properties: { invoiceId: { type: 'string' } } }),
        responses: { 201: json(free), 401: err('Session required') },
      },
    },
    '/api/payments/authorize': {
      post: {
        summary: 'Authorize a payment (ALLOW/BLOCK/UNKNOWN). With PI_PIAR1=1 a PIAR/1 receipt is issued before approval',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['intentId', 'paymentId'], additionalProperties: true }),
        responses: { 200: json(free), 401: err('Session required'), 403: err('Intent belongs to another Pioneer') },
      },
    },
    '/api/payments/complete': {
      post: {
        summary: 'Complete exactly as authorized; a refused authorization can never be completed',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['intentId', 'paymentId'], additionalProperties: true }),
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/payments/resume': {
      post: {
        summary: 'Resume an interrupted payment instead of charging twice',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['paymentId'], properties: { paymentId: { type: 'string' } } }),
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/payments/cancel': {
      post: {
        summary: 'Cancel an approved-but-unsettled payment (refused once PAID)',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['paymentId'], properties: { paymentId: { type: 'string' } } }),
        responses: { 200: json(free), 401: err('Session required'), 409: err('Already settled') },
      },
    },
    '/api/payments/a2u': {
      post: {
        summary: 'App-to-user payout under operator policy (PI_A2U_ENABLED=1, store owner only, per-payment and per-day caps)',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['toUid', 'amountPi'], additionalProperties: true }),
        responses: { 200: json(free), 401: err('Session required'), 403: err('Store owner required'), 422: err('Over a payout cap'), 503: err('A2U disabled') },
      },
    },
    '/api/receipts': {
      get: {
        summary: 'Evidence receipts, newest first, with verdict/kind filters',
        parameters: [query('limit', '1..200'), query('verdict', 'ALLOW|BLOCK|UNKNOWN'), query('kind', 'authorization|execution|attack|a2u')],
        responses: { 200: json(free) },
      },
    },
    '/api/receipts/{id}': {
      get: { summary: 'One sealed receipt by id', parameters: [param('id', 'Receipt id')], responses: { 200: json(free), 404: err('Not found') } },
    },
    '/api/verify/receipt': {
      post: {
        summary: 'Verify an evidence receipt seal (VALID/TAMPERED/INCOMPLETE)',
        requestBody: body({ type: 'object', additionalProperties: true, description: '{receipt} or {receiptId}' }),
        responses: { 200: json(free), 404: err('Receipt not found') },
      },
    },
    '/api/assurance': {
      get: {
        summary: 'Recent cg-assurance/1 cases (state, verdict, amount) — the five linked elements are recomputed by verifiers',
        responses: { 200: json(free) },
      },
    },
    '/api/assurance/authorize': {
      post: {
        summary: 'Authorize an intent: seals intent_commitment, policy decision and nonce into one durable case (idempotent)',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['intentId', 'paymentId'], properties: { intentId: { type: 'string' }, paymentId: { type: 'string' } } }),
        responses: { 200: json(free), 201: json(free), 401: err('Session required'), 403: err('Another Pioneer\'s authorization'), 404: err('Intent or invoice not found'), 422: err('Intent cannot be formed'), 409: err('Nonce or idempotency conflict') },
      },
    },
    '/api/assurance/execute': {
      post: {
        summary: 'Execute the authorized intent exactly once; a changed amount, payee or nonce is refused before the adapter runs',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['caseId'], properties: { caseId: { type: 'string' } } }),
        responses: { 200: json(free), 401: err('Session required'), 403: err('Another Pioneer\'s case'), 404: err('Case not found'), 409: err('Execution refused (INPUT_MISMATCH, AUTHORIZATION_INVALID, CASE_NOT_AUTHORIZED)') },
      },
    },
    '/api/assurance/settle': {
      post: {
        summary: 'Complete settlement through the Pi adapter, verify the platform observation and seal the verdict (UNKNOWN stays pending)',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['caseId'], additionalProperties: true, properties: { caseId: { type: 'string' }, txid: { type: 'string' } } }),
        responses: { 200: json(free), 401: err('Session required'), 403: err('Another Pioneer\'s case'), 404: err('Case not found'), 409: err('Settlement refused (TXID_MISMATCH, no txid)') },
      },
    },
    '/api/assurance/verify': {
      post: {
        summary: 'Recompute a case without trusting stored digests; returns valid/verdict/state/failures',
        requestBody: body({ type: 'object', additionalProperties: true, description: '{case} or {caseId}' }),
        responses: { 200: json(free), 404: err('Case not found') },
      },
    },
    '/api/assurance/{caseId}': {
      get: {
        summary: 'One assurance case and its independent verification',
        parameters: [param('caseId', 'Assurance case id')],
        responses: { 200: json(free), 404: err('Case not found') },
      },
    },
    '/api/proof/build': {
      post: {
        summary: 'Sign a cg-proof/1 Merkle inclusion proof over evidence items (receipts and assurance cases by default)',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', additionalProperties: true, description: 'Optional {items:[{id,type,digest}]}; defaults to recent receipts and cases' }),
        responses: { 201: json(free), 401: err('Session required'), 422: err('No evidence items or malformed item') },
      },
    },
    '/api/proof/verify': {
      post: {
        summary: 'Verify a cg-proof/1 proof: every item, inclusion path, Merkle root and pinned signature',
        requestBody: body({ type: 'object', required: ['proof'], properties: { proof: free } }),
        responses: { 200: json(free), 400: err('Proof required') },
      },
    },
    '/api/stats': {
      get: { summary: 'Receipt counts by verdict and paid total', responses: { 200: json(free) } },
    },
    '/api/metrics': {
      get: { summary: 'Aggregate operations counters (no payment data)', responses: { 200: json(free) } },
    },
    '/api/anchor': {
      get: {
        summary: 'Signed daily Merkle anchor over the day\u2019s receipts (leaves included)',
        parameters: [query('date', 'YYYY-MM-DD, defaults to today (UTC)')],
        responses: { 200: json(free), 400: err('Bad date') },
      },
    },
    '/api/anchor/verify': {
      post: {
        summary: 'Verify an anchor: recompute root + digest, check the issuer signature',
        requestBody: body({ type: 'object', required: ['anchor'], additionalProperties: true }),
        responses: { 200: json(free), 400: err('Anchor required') },
      },
    },
    '/api/anchor/publish': {
      post: {
        summary: 'Publish today\u2019s anchor to the configured external witness (PI_ANCHOR_WITNESS_URL)',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', additionalProperties: true, properties: { date: { type: 'string', description: 'YYYY-MM-DD' } } }),
        responses: { 200: json(free), 401: err('Session required'), 403: err('Store owner required'), 503: err('No witness configured') },
      },
    },
    '/api/attestations': {
      post: {
        summary: 'Issue a signed merchant attestation over the tenant\'s verified receipts (owner only, fail-closed)',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', additionalProperties: true, properties: { tenantId: { type: 'string' } } }),
        responses: { 200: json(free), 401: err('Session required'), 403: err('Tenant owner required'), 404: err('Tenant not found'), 409: err('Insufficient evidence') },
      },
    },
    '/api/attestations/{id}': {
      get: {
        summary: 'Fetch an issued attestation by id',
        parameters: [param('id', 'Attestation id')],
        responses: { 200: json(free), 404: err('Attestation not found') },
      },
    },
    '/api/attestations/verify': {
      post: {
        summary: 'Verify a merchant attestation (digest, pinned signature, window, receipt-set binding)',
        requestBody: body({ type: 'object', required: ['attestation'], additionalProperties: true }),
        responses: { 200: json(free), 400: err('Attestation required') },
      },
    },
    '/api/partners/settle/quote': {
      post: {
        summary: 'Quote a partner settlement in Pi only: tier terms from settled Pi volume plus a settlement instruction (payoutPreference is the partner\u2019s private off-platform label)',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['amountPi'], additionalProperties: true, properties: { amountPi: { type: 'string' }, payoutPreference: { type: 'string' } } }),
        responses: { 200: json(free), 401: err('Session required'), 422: err('Invalid settlement parameters') },
      },
    },
    '/api/bnpl/mine': {
      get: {
        summary: 'The caller\u2019s unified installment schedule (facility tranches + sanad installments) with outstanding total and next due date',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/bnpl/mine': {
      get: {
        summary: 'The caller\u2019s unified installment schedule grouped by source plan (each facility/sanad on its own), with outstanding total and next due date',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/partners/wall': {
      get: {
        summary: 'Public partner wall: registered stores with funding badge, founding tier/slot and fee-waiver flag, plus the partner program (first 5 founding slots fee-free forever)',
        responses: { 200: json(free) },
      },
    },
    '/api/admin/overview': {
      get: {
        summary: 'Owner-only administration overview (configured owner Pi username): known Pioneers, installment plans, total/outstanding Pi, and who currently owes what',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Restricted to the app owner') },
      },
    },
    '/api/bnpl/price': {
      get: {
        summary: 'Live Pi reference price (median of OKX/MEXC/Gate PI/USDT + Kraken official PI/USD, sourcesUsed listed) with cache/stale honesty; 502 PRICE_UNAVAILABLE when no fresh or cached value exists',
        responses: { 200: json(free), 502: err('Price unavailable') },
      },
    },
    '/api/bnpl/funding-pool': {
      get: {
        summary: 'Platform funding pool (PLATFORM_FUNDED seller guarantee): Pi-value balance, exposure cap, open funded exposure and recent movements. Rail is Pi only',
        responses: { 200: json(free) },
      },
    },
    '/api/bnpl/funding-pool/contribute': {
      post: {
        summary: 'Store owner credits the funding pool (mall financing contribution). Owner-only',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['amountUsd'], additionalProperties: true, description: '{amountUsd}' }),
        responses: { 200: json(free), 403: err('Owner required'), 422: err('Invalid amount') },
      },
    },
    '/api/bnpl/funding-pool/cap': {
      post: {
        summary: 'Store owner sets the pool exposure cap (USD value). Owner-only',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['capUsd'], additionalProperties: true, description: '{capUsd}' }),
        responses: { 200: json(free), 403: err('Owner required'), 422: err('Invalid cap') },
      },
    },
    '/api/bnpl/guarantee/{facilityId}': {
      get: {
        summary: 'Seller-guarantee state for one facility: instant payout + holdback releases, and the default waterfall cover (guarantor stake → member lock → reported residual)',
        security: [{ cookieAuth: [] }],
        parameters: [{ name: 'facilityId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: json(free), 403: err('Not a party'), 404: err('Facility not found') },
      },
    },
    '/api/partners/widget/register': {
      post: {
        summary: 'Widget auto-registration beacon: records a partner identity (name/URL/logo/color) the moment the BNPL widget mounts; self-declared, verified:false until an application is approved',
        requestBody: body({ type: 'object', required: ['name'], additionalProperties: true, description: '{name, url?, origin?, merchantId?, logoUrl?, primaryColor?, lang?}' }),
        responses: { 200: json(free), 422: err('Invalid partner payload') },
      },
    },
    '/api/partners/wall': {
      get: {
        summary: 'Public partners wall data: widget-registered partners (self-declared, verified:false) with funding badge + founding tier/slot/fee-waiver, plus the partner program (first 5 founding slots fee-free forever)',
        responses: { 200: json(free) },
      },
    },
    '/api/partners/settlement-profile': {
      post: {
        summary: 'Register/update a tenant (merchant inside a mall/app) dual-rail settlement profile: funding model (PLATFORM_FUNDED instant/hybrid vs MERCHANT_FUNDED tranche-to-merchant), hybridInstantPct, reserve cover, and payout asset/network/destination preference. Pi-only inside CoreGuard; non-Pi payout is an off-platform instruction label. Wallet rotation needs confirmWalletRotation and applies to future plans only.',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['merchantId'], additionalProperties: true, description: '{merchantId, mallId?, model?, maxTermMonths? (1-36 term ceiling), hybridInstantPct?, reserveCover?, payoutAsset? (PI|FIAT|USDT|CASH), payoutNetwork?, payoutDestination?, confirmWalletRotation?}' }),
        responses: { 200: json(free), 401: err('Session required'), 409: err('Tenant already claimed'), 422: err('Invalid settlement profile') },
      },
    },
    '/api/partners/settlement-profile/mine': {
      get: {
        summary: 'The caller\u2019s settlement profiles plus CG Points per tenant and in total (computed live from settled tranche value; engagement ledger, not a token)',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/partners/settlement-instruction/ack': {
      post: {
        summary: 'Licensed settlement partner acknowledgement of a frozen non-Pi payout instruction, authenticated with the profile settlementAckSecret (x-cg-ack-secret header, issued to the profile owner at registration). Records execution status on the instruction; CoreGuard never held the non-Pi funds.',
        requestBody: body({ type: 'object', required: ['instructionId', 'ackRef'], additionalProperties: true, description: '{instructionId, ackRef}' }),
        responses: { 200: json(free), 401: err('Invalid ack secret'), 404: err('Instruction not found'), 422: err('Invalid acknowledgement') },
      },
    },
    '/api/bnpl/direct-deal': {
      post: {
        summary: 'Open a direct P2P deal: buyer names a seller who holds a MERCHANT_FUNDED settlement profile, value, term (governed by the seller ceiling, hard max 36 months) and item. Status AWAITING_SELLER — nothing is financed until the seller accepts.',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['sellerUsername', 'amountUsd', 'tranches'], additionalProperties: true, description: '{sellerUsername, amountUsd, tranches, item?, referencePriceUsd?}' }),
        responses: { 201: json(free), 401: err('Session required'), 422: err('Invalid direct deal') },
      },
    },
    '/api/bnpl/direct-deal/accept': {
      post: {
        summary: 'Seller accepts a direct deal: originates the facility (tranches, frozen settlement instruction, reserve-cover credit when opted in) and accrues the platform direct-deal fee. Only the named seller may accept.',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['dealId'], additionalProperties: true, description: '{dealId}' }),
        responses: { 200: json(free), 401: err('Session required'), 403: err('Not the seller'), 404: err('Deal not found'), 409: err('Deal no longer awaiting acceptance'), 422: err('Buyer not eligible') },
      },
    },
    '/api/bnpl/direct-deals/mine': {
      get: {
        summary: 'The caller\u2019s direct deals as buyer and as seller, with status and linked facility',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/bnpl/subscription-rail': {
      post: {
        summary: 'Plan the interim Pi Subscription rail envelope for a facility: buyer pre-approved allowance bound (exact sum of remaining tranches), cadence from interval, and per-tranche pull schedule. Moves no funds; distinct from the platform Pro/Sprint entitlement services (IDs 588/590).',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['facilityId'], additionalProperties: true, description: '{facilityId, intervalDays?, serviceId?, serviceName?}' }),
        responses: { 200: json(free), 401: err('Session required'), 403: err('Not the borrower'), 404: err('Facility not found') },
      },
    },
    '/api/ads/reward': {
      post: {
        summary: 'Rewarded-ad fulfillment: verifies the adId with Pi Platform API (ads_network status) and credits a small rebate ONLY when mediator_ack_status is granted. Client-claimed results never credit anything.',
        security: [{ cookieAuth: [{ scopes: ['payments'] }] }],
        requestBody: body({ type: 'object', required: ['adId'], additionalProperties: true, description: '{adId}' }),
        responses: { 200: json(free), 401: err('Session required'), 422: err('Missing adId') },
      },
    },
    '/api/bnpl/notifications/preview': {
      post: { summary:'Private no-send no-save reminder rehearsal', security:[{cookieAuth:[]}], responses:{200:json(free),201:json(free),202:json(free),401:err('Session required'),403:err('Not authorized'),409:err('Evidence or reconciliation required'),422:err('Invalid request'),503:err('Activation pending')} },
    },
    '/api/bnpl/notifications/test': {
      post: { summary:'One consented self-account Pi notification test; persistent claim prevents duplicate sends', security:[{cookieAuth:[]}], responses:{200:json(free),201:json(free),202:json(free),401:err('Session required'),403:err('Not authorized'),409:err('Evidence or reconciliation required'),422:err('Invalid request'),503:err('Activation pending')} },
    },
    '/api/transfers/mine': {
      get: { summary:'Private source-linked outgoing transfers for recipient or operator', security:[{cookieAuth:[]}], responses:{200:json(free),201:json(free),202:json(free),401:err('Session required'),403:err('Not authorized'),409:err('Evidence or reconciliation required'),422:err('Invalid request'),503:err('Activation pending')} },
    },
    '/api/transfers/seller-allocation': {
      post: { summary:'Operator exact Pi reconciliation: seller net, fee, reserve and refunds must total the collected payment', security:[{cookieAuth:[]}], responses:{200:json(free),201:json(free),202:json(free),401:err('Session required'),403:err('Not authorized'),409:err('Evidence or reconciliation required'),422:err('Invalid request'),503:err('Activation pending')} },
    },
    '/api/transfers': {
      post: { summary:'Operator creates one source-linked outgoing PaymentDTO; no blockchain signing or submission; pending is not paid', security:[{cookieAuth:[]}], responses:{200:json(free),201:json(free),202:json(free),401:err('Session required'),403:err('Not authorized'),409:err('Evidence or reconciliation required'),422:err('Invalid request'),503:err('Activation pending')} },
    },
    '/api/transfers/{id}/confirm': {
      post: { summary:'Read matching completed verified Pi outgoing PaymentDTO before confirmation and receipt', security:[{cookieAuth:[]}], parameters:[param('id','Record identifier')], responses:{200:json(free),201:json(free),202:json(free),401:err('Session required'),403:err('Not authorized'),409:err('Evidence or reconciliation required'),422:err('Invalid request'),503:err('Activation pending')} },
    },
    '/api/buyer/cases': {
      get: { summary:'Own-payment refund and dispute cases', security:[{cookieAuth:[]}], responses:{200:json(free),201:json(free),202:json(free),401:err('Session required'),403:err('Not authorized'),409:err('Evidence or reconciliation required'),422:err('Invalid request'),503:err('Activation pending')} },
      post: { summary:'Buyer request on own PAID payment; request moves no money', security:[{cookieAuth:[]}], responses:{200:json(free),201:json(free),202:json(free),401:err('Session required'),403:err('Not authorized'),409:err('Evidence or reconciliation required'),422:err('Invalid request'),503:err('Activation pending')} },
    },
    '/api/refunds/{id}/approve': {
      post: { summary:'Receiver approves a requested refund; live status waits for Pi transfer', security:[{cookieAuth:[]}], parameters:[param('id','Record identifier')], responses:{200:json(free),201:json(free),202:json(free),401:err('Session required'),403:err('Not authorized'),409:err('Evidence or reconciliation required'),422:err('Invalid request'),503:err('Activation pending')} },
    },
    '/api/bnpl/notifications/opt-in': {
      post: {
        summary: 'Explicit explained consent for advance, due and overdue Pi reminders in both directions, a chosen lead time and all seven languages. The user grants in_app_notifications in Pi Browser. Automatic live delivery requires the separately configured scheduler and server API key; saving consent is not delivery confirmation.',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: [], additionalProperties: true, description: '{enabled?: boolean, leadHours?: 14|24|48|72, language?: en|ar}' }),
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/bnpl/notifications/check': {
      post: {
        summary: 'Check due Pi reminders for the authenticated account only; never initiates payment. Returns attempted/confirmed counts, honest sandbox or storage-required status.',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', additionalProperties: false }),
        responses: { 200: json(free), 401: err('Session required'), 503: err('Storage unavailable') },
      },
    },
    '/api/cron/installment-reminders': {
      get: {
        summary: 'Scheduled Pi reminder delivery. Requires deployment-specific CRON_SECRET as an Authorization Bearer value. Commits network-separated delivery claims before sending; exposes counts only, never private account records.',
        parameters: [{ name:'Authorization', in:'header', required:true, schema:{ type:'string' } }],
        responses: { 200: json(free), 401: err('Scheduler authorization required'), 503: err('Storage unavailable') },
      },
    },
    '/api/bnpl/notifications/mine': {
      get: {
        summary: 'The caller\u2019s notification consent, private DUE_SOON schedule (chosen 14/24/48/72-hour lead) and delivery status, both directions, all purchase sources',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/bnpl/early-settle': {
      post: {
        summary: 'Early settlement with zero penalty: mode=next returns the earliest pending tranche invoice; mode=all creates/reuses one consolidated payoff invoice for all remaining installments at the same agreed terms (earlySettlementFeePi is always 0). Settlement marks every covered tranche paid.',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['facilityId'], additionalProperties: true, description: '{facilityId, mode? (next|all)}' }),
        responses: { 200: json(free), 401: err('Session required'), 403: err('Not the borrower'), 404: err('Facility not found'), 409: err('Nothing to settle early') },
      },
    },
    '/api/bnpl/quote': {
      post: {
        summary: 'Quote a Pi-only BNPL plan: value-denominated installments inside a volatility collar, reserve-funded floor, origination circuit breaker; optional priceNowUsd previews the first tranche settlement',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['amountUsd', 'tranches', 'referencePriceUsd'], additionalProperties: true, description: '{amountUsd, tranches, referencePriceUsd, bandPct?, feeBps?, reserveSharePctOfFee?, priceNowUsd?}' }),
        responses: { 200: json(free), 401: err('Session required'), 422: err('Invalid BNPL parameters') },
      },
    },
    '/api/bnpl/risk-advisory': {
      get: {
        summary: 'Deterministic installment-risk advisory for facilities visible to the caller (borrower or tenant seller): LOW/WATCH/HIGH tier with evidence-based reasons and a suggested human action. Advisory only — it never moves money or dates (autoReschedule always false). Optional facilityId selects one facility (404 when not visible).',
        security: [{ cookieAuth: [] }],
        parameters: [{ name: 'facilityId', in: 'query', required: false, schema: { type: 'string' } }],
        responses: { 200: json(free), 401: err('Session required'), 404: err('Facility not found') },
      },
    },
    '/api/bnpl/default-prediction': {
      get: {
        summary: 'Deterministic 48-hour default-risk prediction for visible facilities with Smart Grace Bridge proposals (advisory only; autoReschedule always false, nothing mutates)',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required') },
      },
    },
    '/api/bnpl/grace-bridge': {
      post: {
        summary: 'Propose a consensual grace bridge (1–14 day due-date extension for one unpaid tranche) as borrower or bound seller; applies only after required acceptances, exactly once',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['facilityId'], additionalProperties: true, description: '{facilityId, seq?, days?}' }),
        responses: { 201: json(free), 401: err('Session required'), 403: err('Not a party'), 404: err('Facility not found'), 422: err('Invalid proposal') },
      },
    },
    '/api/bnpl/grace-bridge/{id}/accept': {
      post: {
        summary: 'Accept a grace bridge as borrower or bound seller; when all required consents are present the due date shifts exactly once (re-accept is idempotent)',
        security: [{ cookieAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Not a party'), 404: err('Grace bridge not found'), 409: err('Bridge closed') },
      },
    },
    '/api/bnpl/grace-bridge/{id}/reject': {
      post: {
        summary: 'Reject an open grace bridge as borrower or bound seller',
        security: [{ cookieAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Not a party'), 404: err('Grace bridge not found'), 409: err('Already applied') },
      },
    },
    '/api/bnpl/pq/keys': {
      get: {
        summary: 'Public keys for the BNPL post-quantum plan seal (Ed25519 + ML-DSA-65), so a verifier can pin them out of band',
        responses: { 200: json(free) },
      },
    },
    '/api/bnpl/pq/verify': {
      post: {
        summary: 'Verify a BNPL plan post-quantum attestation: Ed25519 AND ML-DSA-65 over the canonical plan JSON, plus the plan digest; fail-closed BLOCK on any mismatch',
        requestBody: body({ type: 'object', required: ['plan', 'attestation'], additionalProperties: true, description: '{plan, attestation} — both exactly as issued by POST /api/bnpl/quote' }),
        responses: { 200: json(free), 422: err('Attestation does not match the plan') },
      },
    },
    '/api/finance/shield/passport': {
      post: {
        summary: 'Issue the caller\u2019s repayment passport (signed receipt over verified settlements) plus deterministic RepaymentShield terms; 422 with no settled history',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', additionalProperties: true, description: 'Optional {amountPi, guarantorStakePi} to price shield terms against' }),
        responses: { 201: json(free), 401: err('Session required'), 422: err('No settled history yet') },
      },
    },
    '/api/subscriptions/me': {
      get: {
        summary: 'CoreGuard Verify Pro status for the signed-in tenant owner (trial or paid entitlement, fail-closed)',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Tenant owner required') },
      },
    },
    '/api/subscriptions/claim': {
      post: {
        summary: 'Claim a verified 5 Pi subscription payment by txid (Horizon read-back, 7-day recency, single-use)',
        security: [{ cookieAuth: [] }],
        requestBody: body({ type: 'object', required: ['txid'], additionalProperties: true }),
        responses: { 200: json(free), 400: err('Payment could not be verified'), 401: err('Session required'), 403: err('Tenant owner required'), 409: err('Txid already claimed') },
      },
    },
    '/api/piar1': {
      get: { summary: 'PIAR/1 bridge state', responses: { 200: json(free) } },
    },
    '/api/piar1/verify': {
      post: {
        summary: 'Verify a PIAR/1 receipt offline against the intent it binds (PASS/BLOCK; executionProof NOT_INCLUDED)',
        requestBody: body({ type: 'object', required: ['receipt', 'intent'], additionalProperties: true }),
        responses: { 200: json(free), 400: err('Receipt and intent required'), 503: err('PIAR/1 disabled') },
      },
    },
    '/api/x402': {
      get: { summary: 'x402/2 Pi scheme state', responses: { 200: json(free) } },
    },
    '/api/x402/requirements/{invoiceId}': {
      get: {
        summary: '402 challenge priced from the server-side book (PAYMENT-REQUIRED header)',
        parameters: [param('invoiceId', 'Invoice id')],
        responses: { 402: { description: 'Payment required', content: { 'application/json': { schema: free } } }, 404: err('Not found'), 503: err('x402 disabled') },
      },
    },
    '/api/x402/verify': {
      post: {
        summary: 'Verify an x402 Pi payment payload (PIAR/1-backed)',
        requestBody: body({ type: 'object', required: ['paymentPayload', 'paymentRequirements'], additionalProperties: true }),
        responses: { 200: json(free), 400: err('Payload and requirements required'), 503: err('x402 disabled') },
      },
    },
    '/api/x402/settle': {
      post: {
        summary: 'Settle an x402 Pi payment (sandbox settler locally; live settles by Horizon-verified txid)',
        requestBody: body({ type: 'object', required: ['paymentPayload', 'paymentRequirements'], additionalProperties: true }),
        responses: { 200: json(free), 400: err('Payload and requirements required'), 402: err('Settlement refused'), 501: err('Live settlement not configured'), 503: err('x402 disabled') },
      },
    },
    '/api/x402/settle-batch': {
      post: {
        summary: 'Settle a batch of x402 Pi payments: validate all first (one invalid item refuses the batch), then settle sequentially (sandbox locally; live by Horizon-verified txids)',
        requestBody: body({ type: 'object', required: ['items'], properties: { items: { type: 'array', items: free, maxItems: 100 } } }),
        responses: { 200: json(free), 400: err('Items required'), 402: err('Batch refused'), 501: err('Live settlement not configured'), 503: err('x402 disabled') },
      },
    },
    '/api/merchant': {
      get: { summary: 'Store identity (owner username only) and claim policy', responses: { 200: json(free) } },
    },
    '/api/merchant/claim': {
      post: {
        summary: 'One-way sandbox demo claim of an unowned store',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Claims disabled'), 409: err('Already owned') },
      },
    },
    '/api/merchant/summary': {
      get: {
        summary: 'Payment ledger summary (store owner only)',
        security: [{ cookieAuth: [] }],
        responses: { 200: json(free), 401: err('Session required'), 403: err('Not the store owner') },
      },
    },
    '/api/badge/{invoiceId}': {
      get: {
        summary: 'Boolean verified badge for an invoice (fails closed)',
        parameters: [param('invoiceId', 'Invoice id')],
        responses: { 200: json(free) },
      },
    },
    '/api/attack/scenarios': {
      get: { summary: 'Attack lab scenarios', responses: { 200: json(free) } },
    },
    '/api/attack/{id}': {
      post: {
        summary: 'Run one attack scenario; sealed receipt returned',
        parameters: [param('id', 'Scenario id')],
        responses: { 200: json(free), 404: err('Unknown scenario') },
      },
    },
    '/api/tenants': {
      get: { summary: 'List merchant tenants (owner/admin surface)', security: [{ cookieAuth: [] }], responses: { 200: json(free), 401: err('Session required') } },
      post: { summary: 'Create a merchant tenant', security: [{ cookieAuth: [] }], requestBody: body(free), responses: { 201: json(free), 401: err('Session required') } },
    },
    '/api/audit': {
      get: { summary: 'Tenant audit trail', security: [{ cookieAuth: [] }], responses: { 200: json(free), 401: err('Session required'), 403: err('Not authorized') } },
    },
    '/api/mandates': {
      get: { summary: 'List agent mandates (tenant or payer view)', security: [{ cookieAuth: [] }], responses: { 200: json(free), 401: err('Session required') } },
      post: { summary: 'Create an agent mandate (bounded spending authority)', security: [{ cookieAuth: [] }], requestBody: body(free), responses: { 201: json(free), 401: err('Session required') } },
    },
    '/api/mandates/{id}/revoke': {
      post: { summary: 'Revoke an agent mandate', security: [{ cookieAuth: [] }], parameters: [param('id', 'Mandate id')], responses: { 200: json(free), 401: err('Session required'), 404: err('Not found') } },
    },
    '/api/mandates/{id}/charge': {
      post: { summary: 'Charge against an agent mandate within its caps', security: [{ cookieAuth: [] }], parameters: [param('id', 'Mandate id')], requestBody: body(free), responses: { 200: json(free), 401: err('Session required'), 404: err('Not found') } },
    },
    '/api/refunds': {
      get: { summary: 'List refunds', security: [{ cookieAuth: [] }], responses: { 200: json(free), 401: err('Session required') } },
      post: { summary: 'Create a refund', security: [{ cookieAuth: [] }], requestBody: body(free), responses: { 201: json(free), 401: err('Session required') } },
    },
    '/api/disputes': {
      get: { summary: 'List disputes', security: [{ cookieAuth: [] }], responses: { 200: json(free), 401: err('Session required') } },
      post: { summary: 'Open a dispute', security: [{ cookieAuth: [] }], requestBody: body(free), responses: { 201: json(free), 401: err('Session required') } },
    },
    '/api/disputes/{id}/resolve': {
      post: { summary: 'Resolve a dispute', security: [{ cookieAuth: [] }], parameters: [param('id', 'Dispute id')], requestBody: body(free), responses: { 200: json(free), 401: err('Session required'), 404: err('Not found') } },
    },
    '/api/webhooks': {
      get: { summary: 'List outbound webhooks', security: [{ cookieAuth: [] }], responses: { 200: json(free), 401: err('Session required') } },
      post: { summary: 'Register an outbound webhook', security: [{ cookieAuth: [] }], requestBody: body(free), responses: { 201: json(free), 401: err('Session required') } },
    },
    '/api/webhooks/{id}/test': {
      post: { summary: 'Send a test event to a webhook', security: [{ cookieAuth: [] }], parameters: [param('id', 'Webhook id')], responses: { 200: json(free), 401: err('Session required'), 404: err('Not found') } },
    },
    '/api/exports/payments.csv': {
      get: { summary: 'Payments CSV export', security: [{ cookieAuth: [] }], responses: { 200: { description: 'CSV', content: { 'text/csv': { schema: { type: 'string' } } } }, 401: err('Session required') } },
    },
    '/api/exports/refunds.csv': {
      get: { summary: 'Refunds CSV export', security: [{ cookieAuth: [] }], responses: { 200: { description: 'CSV', content: { 'text/csv': { schema: { type: 'string' } } } }, 401: err('Session required') } },
    },
    '/api/kpi': {
      get: { summary: 'Tenant KPIs', security: [{ cookieAuth: [] }], responses: { 200: json(free), 401: err('Session required') } },
    },
  },
};
