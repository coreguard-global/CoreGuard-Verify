/*
 * Official Pi SDK wrapper.
 *
 * The Pi SDK is delivered by Pi as window.Pi from https://sdk.minepi.com/pi-sdk.js.
 * It must be included on every page, but its actions (authenticate, payments)
 * only work inside Pi Browser. This wrapper is the one place that decides:
 *
 *   - init(): once, with the sandbox flag derived from the environment the
 *     page is actually running in (see below);
 *   - authenticate(): real Pi auth through the SDK bridge whenever the SDK is
 *     loaded. The SDK itself decides bridge vs. redirect and throws a clear
 *     error outside Pi Browser — this wrapper never invents a token;
 *   - createPayment(): only through the SDK, only with a payment scope;
 *   - nativeFeatures(): what this Pi Browser build supports.
 *
 * Environment detection mirrors what the real SDK does internally
 * (verified against sdk.minepi.com/pi-sdk.js):
 *   - Sandbox mode is detected when an ancestor origin is
 *     sandbox.minepi.com, the host is sandbox.minepi.com, or the URL carries
 *     ?sandbox=true. In that environment the SDK must run with
 *     sandbox: true and Pi Browser hands back a real (testnet) access token
 *     for the signed-in Pioneer.
 *   - The Pi Browser bridge is also signalled by a *.pinet.com /
 *     minepi.com referrer or ancestor, a pi-node behaviors hash, or a
 *     PiBrowser user-agent. A plain user-agent substring check is NOT
 *     sufficient: the Pi Sandbox pages run in a desktop browser whose
 *     user-agent does not contain "Pi Browser" at all.
 *
 * The sandbox flag rule, in order:
 *   1. inside the Pi Sandbox environment            -> sandbox: true
 *   2. server mode is not live (local sandbox lane) -> sandbox: true
 *   3. otherwise (production URL in Pi Browser)     -> sandbox: false
 * Leaving sandbox: true on in production breaks real authentication, and
 * sending a sandbox token to the live server can never verify — both
 * directions fail closed here instead of degrading into a fake identity.
 *
 * Pi Wallet is not a separate SDK: payments are approved and signed inside Pi
 * Browser with the Pioneer's wallet, and the server only ever sees payment ids
 * and txids. This file never touches a key or a secret.
 */
(() => {
  const PI_SDK_URL = 'https://sdk.minepi.com/pi-sdk.js';
  const sdk = () => (typeof window !== 'undefined' ? window.Pi : undefined);

  function detectSandboxEnv() {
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

  function bridgeLikely() {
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
      // pi-node host apps signal themselves in the URL hash behaviors.
      const hash = new URLSearchParams(String(window.location.hash || '').slice(1));
      if (hash.get('behaviors')) {
        const behaviors = JSON.parse(decodeURIComponent(hash.get('behaviors')));
        if (behaviors?.platform?.hostApp === 'pi-node') return true;
      }
    } catch {
      /* heuristics only — the SDK remains the authority */
    }
    return false;
  }

  let initialized = false;
  let sandbox = null;

  function init({ sandbox: isSandbox } = {}) {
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

  /** init() with the flag derived from the server mode this page booted against. */
  function initForMode(serverMode) {
    return init({ sandbox: detectSandboxEnv() || serverMode !== 'live' });
  }

  /**
   * Real Pi authentication through the SDK. Returns null only when the SDK
   * script itself is not loaded; outside Pi Browser the SDK throws its own
   * clear error, which callers surface instead of substituting a fake token.
   * @param {string[]} scopes  ['username','payments'] (+ 'wallet_address')
   * @param {(payment:object)=>void} onIncompletePaymentFound
   * @returns {Promise<{accessToken:string,user:object}|null>}
   */
  async function authenticate(scopes = ['username'], onIncompletePaymentFound = () => {}) {
    const Pi = sdk();
    if (!Pi) return null;
    init({ sandbox: sandbox ?? detectSandboxEnv() });
    const auth = await Pi.authenticate(scopes, onIncompletePaymentFound);
    return { accessToken: auth.accessToken, user: auth.user };
  }

  /**
   * Start a U2A payment. The callbacks are the server's approval/completion
   * contract; nothing is delivered until the server says so.
   */
  function createPayment(paymentData, callbacks) {
    const Pi = sdk();
    if (!Pi) throw new Error('the Pi SDK is not loaded — open this app in Pi Browser');
    init({ sandbox: sandbox ?? detectSandboxEnv() });
    return Pi.createPayment(paymentData, callbacks);
  }

  function nativeFeatures() {
    const Pi = sdk();
    try {
      return Pi && typeof Pi.nativeFeaturesList === 'function' ? Pi.nativeFeaturesList() : [];
    } catch {
      return [];
    }
  }

  window.CGPi = {
    // Historical name kept for callers; it now reports "the Pi bridge is
    // plausibly here" using the SDK's own signals, not just the user-agent.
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
})();
