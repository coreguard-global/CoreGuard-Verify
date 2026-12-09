/*
 * Official Pi SDK wrapper (TypeScript port of the vanilla pi-sdk.js).
 *
 * The Pi SDK is delivered by Pi as window.Pi from https://sdk.minepi.com/pi-sdk.js
 * (a classic script tag in the app/merchant/demo shells). Environment
 * detection mirrors what the real SDK does internally:
 *   - Sandbox mode: ancestor origin sandbox.minepi.com, host
 *     sandbox.minepi.com, or ?sandbox=true.
 *   - Pi Browser bridge: pinet/minepi referrer or ancestor, pi-node
 *     behaviors hash, or a PiBrowser user-agent. A plain user-agent check
 *     is NOT sufficient: Pi Sandbox pages run in a desktop browser.
 *
 * Sandbox flag rule: inside Pi Sandbox -> true; server not live -> true;
 * production URL in Pi Browser -> false. Leaving sandbox:true on in
 * production breaks real authentication; both directions fail closed.
 */

export interface PiAuthResult {
  accessToken: string;
  user: { uid: string; username: string; [key: string]: unknown };
}

interface PiSdk {
  init: (cfg: { version: string; sandbox: boolean }) => unknown;
  authenticate: (scopes: string[], onIncomplete?: (payment: unknown) => void) => Promise<PiAuthResult>;
  createPayment: (data: unknown, callbacks: unknown) => unknown;
  nativeFeaturesList?: () => Promise<unknown>;
}

declare global {
  interface Window {
    Pi?: PiSdk;
    CGPi?: CGPiApi;
  }
}

export interface CGPiApi {
  isPiBrowser: () => boolean;
  bridgeLikely: () => boolean;
  detectSandboxEnv: () => boolean;
  init: (opts?: { sandbox?: boolean }) => boolean;
  initForMode: (serverMode?: string) => boolean;
  authenticate: (scopes?: string[], onIncomplete?: (payment: unknown) => void) => Promise<PiAuthResult | null>;
  createPayment: (data: unknown, callbacks: unknown) => unknown;
  nativeFeatures: () => unknown;
  sdkLoaded: () => boolean;
  sandboxFlag: () => boolean | null;
  sdkUrl: string;
}

const PI_SDK_URL = 'https://sdk.minepi.com/pi-sdk.js';
const sdk = (): PiSdk | undefined => (typeof window !== 'undefined' ? window.Pi : undefined);

function detectSandboxEnv(): boolean {
  try {
    const host = String(window.location?.hostname || '').toLowerCase();
    if (host === 'sandbox.minepi.com') return true;
    const ancestors = window.location?.ancestorOrigins;
    if (ancestors) {
      for (let i = 0; i < ancestors.length; i += 1) {
        if (String(ancestors[i]).includes('sandbox.minepi.com')) return true;
      }
    }
    return new URLSearchParams(window.location.search).get('sandbox') === 'true';
  } catch {
    return false;
  }
}

function bridgeLikely(): boolean {
  if (detectSandboxEnv()) return true;
  try {
    const ua = navigator.userAgent || '';
    if (/Pi\s?Browser/i.test(ua)) return true;
    const ancestors = window.location?.ancestorOrigins;
    if (ancestors) {
      for (let i = 0; i < ancestors.length; i += 1) {
        if (/minepi\.com|pinet\.com/.test(String(ancestors[i]))) return true;
      }
    }
    if (/pinet\.com|minepi\.com/.test(document.referrer || '')) return true;
    const hash = new URLSearchParams(String(window.location.hash || '').slice(1));
    if (hash.get('behaviors')) {
      const behaviors = JSON.parse(decodeURIComponent(hash.get('behaviors') as string)) as {
        platform?: { hostApp?: string };
      };
      if (behaviors?.platform?.hostApp === 'pi-node') return true;
    }
  } catch {
    /* heuristics only — the SDK remains the authority */
  }
  return false;
}

let initialized = false;
let sandbox: boolean | null = null;

function init({ sandbox: isSandbox }: { sandbox?: boolean } = {}): boolean {
  const Pi = sdk();
  if (!Pi) return false;
  if (initialized) return true;
  sandbox = isSandbox === undefined ? detectSandboxEnv() : Boolean(isSandbox);
  try {
    Pi.init({ version: '2.0', sandbox });
    initialized = true;
    return true;
  } catch (err) {
    console.warn('Pi.init failed', err);
    return false;
  }
}

function initForMode(serverMode?: string): boolean {
  return init({ sandbox: detectSandboxEnv() || serverMode !== 'live' });
}

async function authenticate(
  scopes: string[] = ['username'],
  onIncompletePaymentFound: (payment: unknown) => void = () => {},
): Promise<PiAuthResult | null> {
  const Pi = sdk();
  if (!Pi) return null;
  init({ sandbox: sandbox ?? detectSandboxEnv() });
  const auth = await Pi.authenticate(scopes, onIncompletePaymentFound);
  return { accessToken: auth.accessToken, user: auth.user };
}

function createPayment(paymentData: unknown, callbacks: unknown): unknown {
  const Pi = sdk();
  if (!Pi) throw new Error('the Pi SDK is not loaded — open this app in Pi Browser');
  init({ sandbox: sandbox ?? detectSandboxEnv() });
  return Pi.createPayment(paymentData, callbacks);
}

function nativeFeatures(): unknown {
  const Pi = sdk();
  try {
    return Pi && typeof Pi.nativeFeaturesList === 'function'
      ? Pi.nativeFeaturesList().catch(() => [])
      : [];
  } catch {
    return [];
  }
}

const CGPi: CGPiApi = {
  isPiBrowser: bridgeLikely,
  bridgeLikely,
  detectSandboxEnv,
  init,
  initForMode,
  authenticate,
  createPayment,
  nativeFeatures,
  sdkLoaded: () => !!sdk(),
  sandboxFlag: () => sandbox,
  sdkUrl: PI_SDK_URL,
};

if (typeof window !== 'undefined') {
  window.CGPi = CGPi;
}

export default CGPi;
