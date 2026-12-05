/*
 * Official Pi SDK wrapper.
 *
 * The Pi SDK is delivered by Pi as window.Pi from https://sdk.minepi.com/pi-sdk.js.
 * It must be included on every page, but its actions (authenticate, payments)
 * only work inside Pi Browser. This wrapper is the one place that decides:
 *
 *   - init(): once, with the network's sandbox flag;
 *   - authenticate(): real Pi auth in Pi Browser, null elsewhere so the app can
 *     fall back to its sandbox lane instead of throwing;
 *   - createPayment(): only in Pi Browser, and only with a payment scope;
 *   - nativeFeatures(): what this Pi Browser build supports.
 *
 * Pi Wallet is not a separate SDK: payments are approved and signed inside Pi
 * Browser with the Pioneer's wallet, and the server only ever sees payment ids
 * and txids. This file never touches a key or a secret.
 */
(() => {
  const PI_SDK_URL = 'https://sdk.minepi.com/pi-sdk.js';
  const isPiBrowser = () => /Pi Browser/i.test(navigator.userAgent || '');
  const sdk = () => (typeof window !== 'undefined' ? window.Pi : undefined);

  let initialized = false;
  let sandbox = true;

  function init({ sandbox: isSandbox = true } = {}) {
    sandbox = isSandbox;
    const Pi = sdk();
    if (!Pi || initialized) return !!Pi;
    try {
      Pi.init({ version: '2.0', sandbox });
      initialized = true;
      return true;
    } catch (err) {
      console.warn('Pi.init failed', err);
      return false;
    }
  }

  /**
   * @param {string[]} scopes  ['username','payments'] (+ 'wallet_address')
   * @param {(payment:object)=>void} onIncompletePaymentFound
   * @returns {Promise<{accessToken:string,user:object}|null>} null outside Pi Browser
   */
  async function authenticate(scopes = ['username'], onIncompletePaymentFound = () => {}) {
    if (!isPiBrowser()) return null;
    init({ sandbox });
    const Pi = sdk();
    if (!Pi) return null;
    const auth = await Pi.authenticate(scopes, onIncompletePaymentFound);
    return { accessToken: auth.accessToken, user: auth.user };
  }

  /**
   * Start a U2A payment. The callbacks are the server's approval/completion
   * contract; nothing is delivered until the server says so.
   */
  function createPayment(paymentData, callbacks) {
    if (!isPiBrowser()) throw new Error('Pi payments run inside Pi Browser');
    init({ sandbox });
    const Pi = sdk();
    if (!Pi) throw new Error('the Pi SDK is not loaded');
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
    isPiBrowser,
    init,
    authenticate,
    createPayment,
    nativeFeatures,
    sdkUrl: PI_SDK_URL,
  };
})();
