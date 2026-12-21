/* Shared API types — the wire shapes the server actually returns. */

export interface SessionUser {
  uid: string;
  username: string;
  liveVerified?: boolean;
  verified?: boolean;
  mode?: string;
  walletAddress?: string;
}

export interface PublicConfig {
  name?: string;
  version?: string;
  oauthClientId?: string | null;
  adsEnabled?: boolean;
  pqReceiptPublicKeyHex?: string | null;
  mode: string;
  network: string;
  lane?: string;
  laneGuard?: string;
  lanes?: {
    current?: string;
    testnet?: string | null;
    mainnet?: string | null;
    other?: string;
    guard?: string;
  };
  wallet?: string;
  capabilities?: Record<string, string>;
  pinet?: {
    hosting?: string;
    validationKeyConfigured?: boolean;
    subdomain?: string | null;
    url?: string | null;
    rule?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface Invoice {
  id: string;
  label: string;
  amountPi: number;
  memo?: string;
  settled?: boolean;
  tenantId?: string;
  [key: string]: unknown;
}

export interface Intent {
  id: string;
  invoiceId: string;
  amountPi: number;
  nonce: string;
  mode?: string;
  memo?: string;
  [key: string]: unknown;
}

export interface Check {
  label: string;
  pass: boolean;
  detail?: string;
}

export interface ReceiptStep {
  seq: number;
  kind: string;
  payload?: {
    verdict?: string;
    txid?: string;
    receiptDigest?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface Receipt {
  receiptId: string;
  schemaVersion?: string;
  network?: string;
  mode?: string;
  verdict?: string;
  chainHead?: string;
  signature?: string;
  subject?: {
    invoiceLabel?: string;
    amountPi?: number;
    paymentId?: string;
    uid?: string;
    [key: string]: unknown;
  };
  steps?: ReceiptStep[];
  [key: string]: unknown;
}

export interface VerdictResult {
  verdict: string;
  reason?: string;
  checks?: Check[];
  receipt?: Receipt;
  idempotent?: boolean;
  [key: string]: unknown;
}
