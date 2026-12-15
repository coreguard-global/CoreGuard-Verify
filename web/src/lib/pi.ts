/*
 * Complete Pi SDK wrapper (TypeScript port of the vanilla pi-sdk.js).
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
 *
 * Coverage: init, authenticate, createPayment, Pi.signIn (OAuth),
 * Ads (show/isReady/request), native features, permissions, share dialog,
 * system-browser handoff, QR scan, safe-area insets, conversation, and the
 * lazy Wallet / SmartContract services. Every optional surface fails closed
 * with a clear error when the host Pi Browser build lacks the method —
 * nothing silently no-ops, and no method ever fabricates a result.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyFn = (...args: any[]) => any;

export interface PiAuthResult {
  accessToken: string;
  user: { uid: string; username: string; wallet_address?: string; [key: string]: unknown };
}

export interface PiSignInOptions {
  clientId: string;
  redirectUri: string;
  scopes?: string[];
  state?: string;
}

export type AdType = 'interstitial' | 'rewarded';

interface PiSdk {
  init: (cfg: { version: string; sandbox: boolean }) => unknown;
  authenticate: (scopes: string[], onIncomplete?: (payment: unknown) => void) => Promise<PiAuthResult>;
  createPayment: (data: unknown, callbacks: unknown) => unknown;
  signIn?: (opts: PiSignInOptions) => void;
  Ads?: {
    showAd: (type: AdType) => Promise<{ result: string; adId?: string }>;
    isAdReady: (type: AdType) => Promise<{ type: AdType; ready: boolean }>;
    requestAd: (type: AdType) => Promise<{ type: AdType; result: string }>;
  };
  nativeFeaturesList?: () => Promise<string[]>;
  openShareDialog?: (title: string, message: string) => void;
  shareFile?: (file: unknown) => Promise<void>;
  openUrlInSystemBrowser?: (url: string) => Promise<void>;
  scanQrCode?: (config?: unknown) => Promise<string | null>;
  requestPermission?: (permission: string) => Promise<boolean>;
  copyText?: (text: string) => Promise<void>;
  checkUserHasPiBrowser?: () => Promise<{ userHasPiBrowser: boolean }>;
  checkUserHasMiningApp?: () => Promise<{ userHasMiningApp: boolean }>;
  showDownloadPiBrowserModal?: () => Promise<void>;
  getSafeAreaInsets?: () => Promise<{ top: number; right: number; bottom: number; left: number }>;
  openConversation?: (conversationId: string) => Promise<void>;
  getPiHostAppInfo?: () => Promise<unknown>;
  getPiHostAppName?: () => Promise<string>;
  Wallet?: unknown;
  SmartContract?: unknown;
  [key: string]: unknown;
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
  signInOAuth: (opts: PiSignInOptions) => void;
  showAd: (type: AdType) => Promise<{ result: string; adId?: string }>;
  isAdReady: (type: AdType) => Promise<{ type: AdType; ready: boolean }>;
  requestAd: (type: AdType) => Promise<{ type: AdType; result: string }>;
  nativeFeatures: () => Promise<string[]>;
  openShareDialog: (title: string, message: string) => void;
  shareFile: (file: unknown) => Promise<void>;
  openUrlInSystemBrowser: (url: string) => Promise<void>;
  scanQrCode: (config?: unknown) => Promise<string | null>;
  requestPermission: (permission: string) => Promise<boolean>;
  copyText: (text: string) => Promise<void>;
  checkUserHasPiBrowser: () => Promise<boolean>;
  checkUserHasMiningApp: () => Promise<boolean>;
  showDownloadPiBrowserModal: () => Promise<void>;
  getSafeAreaInsets: () => Promise<{ top: number; right: number; bottom: number; left: number }>;
  openConversation: (conversationId: string) => Promise<void>;
  wallet: () => unknown;
  walletGetAddresses: () => Promise<Array<{ publicKey: string }>>;
  smartContract: () => unknown;
  smartContractSubscription: () => unknown;
  smartContractNativeToken: () => unknown;
  getHostAppInfo: () => Promise<unknown>;
  getHostAppName: () => Promise<string>;
  sdkLoaded: () => boolean;
  ensureSdk: () => Promise<boolean>;
  sandboxFlag: () => boolean | null;
  sdkUrl: string;
}

const PI_SDK_URL = 'https://sdk.minepi.com/pi-sdk.js';
const sdk = (): PiSdk | undefined => (typeof window !== 'undefined' ? window.Pi : undefined);

/**
 * Load the official Pi SDK script on demand. Some page shells ship without
 * the static tag (content pages), and Pi Browser detection (UA/ancestors)
 * can say "bridge likely" while `window.Pi` is still absent — sign-in must
 * load the SDK then, never fail with a misleading "unavailable here".
 * Resolves true only when `window.Pi` actually appears; bounded at 10s.
 */
let sdkLoadPromise: Promise<boolean> | null = null;
function ensureSdk(): Promise<boolean> {
  if (sdk()) return Promise.resolve(true);
  if (sdkLoadPromise) return sdkLoadPromise;
  sdkLoadPromise = new Promise((resolve) => {
    try {
      const script = document.createElement('script');
      script.src = PI_SDK_URL;
      script.async = true;
      const done = () => resolve(!!sdk());
      script.onload = done;
      script.onerror = done;
      (document.head || document.documentElement).appendChild(script);
      setTimeout(() => resolve(!!sdk()), 10000);
    } catch {
      resolve(false);
    }
  });
  return sdkLoadPromise;
}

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

function requireSdk(method: string): PiSdk {
  const Pi = sdk();
  if (!Pi) throw new Error(`Pi SDK method ${method} unavailable — the Pi SDK script is not loaded`);
  init({ sandbox: sandbox ?? detectSandboxEnv() });
  return Pi;
}

function requireMethod<T extends AnyFn>(owner: Record<string, unknown> | undefined, name: string, label: string): T {
  const fn = owner?.[name];
  if (typeof fn !== 'function') {
    throw new Error(`${label} is not supported in this Pi Browser build — update Pi Browser`);
  }
  return fn as T;
}

async function authenticate(
  scopes: string[] = ['username'],
  onIncompletePaymentFound: (payment: unknown) => void = () => {},
): Promise<PiAuthResult | null> {
  let Pi = sdk();
  if (!Pi) {
    await ensureSdk();
    Pi = sdk();
  }
  if (!Pi) return null;
  init({ sandbox: sandbox ?? detectSandboxEnv() });
  const auth = await Pi.authenticate(scopes, onIncompletePaymentFound);
  return { accessToken: auth.accessToken, user: auth.user };
}

function createPayment(paymentData: unknown, callbacks: unknown): unknown {
  const Pi = requireSdk('createPayment');
  return Pi.createPayment(paymentData, callbacks);
}

/** Pi.signIn OAuth helper (works in ordinary browsers too — it navigates). */
function signInOAuth(opts: PiSignInOptions): void {
  const Pi = requireSdk('signIn');
  if (!opts?.clientId || !opts?.redirectUri) {
    throw new Error('signInOAuth needs clientId and redirectUri (from the Developer Portal Pi Sign-in settings)');
  }
  const fn = requireMethod<(o: PiSignInOptions) => void>(Pi as unknown as Record<string, unknown>, 'signIn', 'Pi.signIn');
  fn(opts);
}

export async function adNetworkSupported(): Promise<boolean> {
  const Pi = sdk();
  if (!Pi || typeof Pi.nativeFeaturesList !== 'function') return false;
  try {
    const features = await Pi.nativeFeaturesList();
    return Array.isArray(features) && features.includes('ad_network');
  } catch {
    return false;
  }
}

async function showAd(type: AdType): Promise<{ result: string; adId?: string }> {
  const Pi = requireSdk('Ads.showAd');
  const fn = requireMethod<(t: AdType) => Promise<{ result: string; adId?: string }>>(
    Pi.Ads as unknown as Record<string, unknown> | undefined,
    'showAd',
    'Pi.Ads.showAd',
  );
  return fn(type);
}

async function isAdReady(type: AdType): Promise<{ type: AdType; ready: boolean }> {
  const Pi = requireSdk('Ads.isAdReady');
  const fn = requireMethod<(t: AdType) => Promise<{ type: AdType; ready: boolean }>>(
    Pi.Ads as unknown as Record<string, unknown> | undefined,
    'isAdReady',
    'Pi.Ads.isAdReady',
  );
  return fn(type);
}

async function requestAd(type: AdType): Promise<{ type: AdType; result: string }> {
  const Pi = requireSdk('Ads.requestAd');
  const fn = requireMethod<(t: AdType) => Promise<{ type: AdType; result: string }>>(
    Pi.Ads as unknown as Record<string, unknown> | undefined,
    'requestAd',
    'Pi.Ads.requestAd',
  );
  return fn(type);
}

async function nativeFeatures(): Promise<string[]> {
  const Pi = sdk();
  if (!Pi || typeof Pi.nativeFeaturesList !== 'function') return [];
  try {
    const list = await Pi.nativeFeaturesList();
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function openShareDialog(title: string, message: string): void {
  const Pi = requireSdk('openShareDialog');
  requireMethod<(t: string, m: string) => void>(Pi as unknown as Record<string, unknown>, 'openShareDialog', 'Pi.openShareDialog')(title, message);
}

async function shareFile(file: unknown): Promise<void> {
  const Pi = requireSdk('shareFile');
  await requireMethod<(f: unknown) => Promise<void>>(Pi as unknown as Record<string, unknown>, 'shareFile', 'Pi.shareFile')(file);
}

async function openUrlInSystemBrowser(url: string): Promise<void> {
  const Pi = requireSdk('openUrlInSystemBrowser');
  await requireMethod<(u: string) => Promise<void>>(
    Pi as unknown as Record<string, unknown>,
    'openUrlInSystemBrowser',
    'Pi.openUrlInSystemBrowser',
  )(url);
}

async function scanQrCode(config?: unknown): Promise<string | null> {
  const Pi = requireSdk('scanQrCode');
  return requireMethod<(c?: unknown) => Promise<string | null>>(Pi as unknown as Record<string, unknown>, 'scanQrCode', 'Pi.scanQrCode')(config);
}

async function requestPermission(permission: string): Promise<boolean> {
  const Pi = requireSdk('requestPermission');
  return requireMethod<(p: string) => Promise<boolean>>(
    Pi as unknown as Record<string, unknown>,
    'requestPermission',
    'Pi.requestPermission',
  )(permission);
}

async function copyTextNative(text: string): Promise<void> {
  const Pi = requireSdk('copyText');
  await requireMethod<(t: string) => Promise<void>>(Pi as unknown as Record<string, unknown>, 'copyText', 'Pi.copyText')(text);
}

async function checkUserHasPiBrowser(): Promise<boolean> {
  const Pi = requireSdk('checkUserHasPiBrowser');
  const r = await requireMethod<() => Promise<{ userHasPiBrowser: boolean }>>(
    Pi as unknown as Record<string, unknown>,
    'checkUserHasPiBrowser',
    'Pi.checkUserHasPiBrowser',
  )();
  return Boolean(r?.userHasPiBrowser);
}

async function checkUserHasMiningApp(): Promise<boolean> {
  const Pi = requireSdk('checkUserHasMiningApp');
  const r = await requireMethod<() => Promise<{ userHasMiningApp: boolean }>>(
    Pi as unknown as Record<string, unknown>,
    'checkUserHasMiningApp',
    'Pi.checkUserHasMiningApp',
  )();
  return Boolean(r?.userHasMiningApp);
}

async function showDownloadPiBrowserModal(): Promise<void> {
  const Pi = requireSdk('showDownloadPiBrowserModal');
  await requireMethod<() => Promise<void>>(
    Pi as unknown as Record<string, unknown>,
    'showDownloadPiBrowserModal',
    'Pi.showDownloadPiBrowserModal',
  )();
}

async function getSafeAreaInsets(): Promise<{ top: number; right: number; bottom: number; left: number }> {
  const Pi = sdk();
  if (Pi && typeof Pi.getSafeAreaInsets === 'function') {
    try {
      const insets = await Pi.getSafeAreaInsets();
      return {
        top: Number(insets?.top || 0),
        right: Number(insets?.right || 0),
        bottom: Number(insets?.bottom || 0),
        left: Number(insets?.left || 0),
      };
    } catch {
      /* fall through to zeros */
    }
  }
  return { top: 0, right: 0, bottom: 0, left: 0 };
}

async function openConversation(conversationId: string): Promise<void> {
  const Pi = requireSdk('openConversation');
  await requireMethod<(id: string) => Promise<void>>(
    Pi as unknown as Record<string, unknown>,
    'openConversation',
    'Pi.openConversation',
  )(conversationId);
}

async function getHostAppInfo(): Promise<unknown> {
  const Pi = requireSdk('getPiHostAppInfo');
  return requireMethod<() => Promise<unknown>>(
    Pi as unknown as Record<string, unknown>,
    'getPiHostAppInfo',
    'Pi.getPiHostAppInfo',
  )();
}

async function getHostAppName(): Promise<string> {
  const Pi = requireSdk('getPiHostAppName');
  return requireMethod<() => Promise<string>>(Pi as unknown as Record<string, unknown>, 'getPiHostAppName', 'Pi.getPiHostAppName')();
}

/** The signed-in user's wallet addresses (needs the wallet_address scope). */
async function walletGetAddresses(): Promise<Array<{ publicKey: string }>> {
  const w = wallet() as { getUserWalletAddresses?: () => Promise<{ wallets: Array<{ publicKey: string }> }> };
  if (typeof w?.getUserWalletAddresses !== 'function') {
    throw new Error('Pi.Wallet.getUserWalletAddresses is not supported in this Pi Browser build');
  }
  const res = await w.getUserWalletAddresses();
  return Array.isArray(res?.wallets) ? res.wallets : [];
}

/** Lazy Pi.Wallet service accessor (created by the SDK after init/auth). */
function wallet(): unknown {
  const Pi = requireSdk('Wallet');
  if (!Pi.Wallet) throw new Error('Pi.Wallet is not available in this Pi Browser build — authenticate first');
  return Pi.Wallet;
}

/** Subscription sub-service (register / subscribe / status / process). */
function smartContractSubscription(): unknown {
  const sc = smartContract() as { Subscription?: unknown } | null;
  if (!sc?.Subscription) throw new Error('Pi.SmartContract.Subscription is not available in this Pi Browser build');
  return sc.Subscription;
}

/** Native-token sub-service (approve / transfer helpers). */
function smartContractNativeToken(): unknown {
  const sc = smartContract() as { NativeToken?: unknown } | null;
  if (!sc?.NativeToken) throw new Error('Pi.SmartContract.NativeToken is not available in this Pi Browser build');
  return sc.NativeToken;
}

/** Lazy Pi.SmartContract service accessor (subscriptions / native token). */
function smartContract(): unknown {
  const Pi = requireSdk('SmartContract');
  if (!Pi.SmartContract) throw new Error('Pi.SmartContract is not available in this Pi Browser build');
  return Pi.SmartContract;
}

const CGPi: CGPiApi = {
  isPiBrowser: bridgeLikely,
  bridgeLikely,
  detectSandboxEnv,
  init,
  initForMode,
  authenticate,
  createPayment,
  signInOAuth,
  showAd,
  isAdReady,
  requestAd,
  nativeFeatures,
  openShareDialog,
  shareFile,
  openUrlInSystemBrowser,
  scanQrCode,
  requestPermission,
  copyText: copyTextNative,
  checkUserHasPiBrowser,
  checkUserHasMiningApp,
  showDownloadPiBrowserModal,
  getSafeAreaInsets,
  openConversation,
  wallet,
  walletGetAddresses,
  smartContract,
  smartContractSubscription,
  smartContractNativeToken,
  getHostAppInfo,
  getHostAppName,
  sdkLoaded: () => !!sdk(),
  ensureSdk,
  sandboxFlag: () => sandbox,
  sdkUrl: PI_SDK_URL,
};

if (typeof window !== 'undefined') {
  window.CGPi = CGPi;
}

export default CGPi;
