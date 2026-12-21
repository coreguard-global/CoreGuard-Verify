/* Pi Ad Network integration (official SDK Ads module).
 *
 * Exclusivity per Pi Ad Network terms: Pi Ads are the ONLY ad network
 * in this app — no other provider is loaded anywhere.
 *  - Interstitial: shown between flows (never mid-transaction).
 *  - Rewarded: user watches by choice; the reward is granted ONLY
 *    after the system confirms mediator_ack_status === 'granted'
 *    via the Platform API (client result alone is never trusted).
 *  - Availability is probed via nativeFeaturesList ('ad_network')
 *    and isAdReady/requestAd per the official advanced-usage flow.
 * The whole surface is gated by cfg.adsEnabled (server env
 * PI_ADS_ENABLED=1 on the MAINNET deployment only), so testnet
 * stays ad-free unless explicitly enabled there too.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { adNetworkSupported } from '../lib/pi';
import { api, toast } from '../lib/api';
import { currentLang } from '../lib/i18n';

export function useAdsEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch('/api/config');
        if (!res.ok) return;
        const data = await res.json();
        if (alive && data?.adsEnabled === true) setEnabled(true);
      } catch {
        /* stay hidden */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return enabled;
}

export function AdRewardButton({ className = 'btn btn-ghost btn-sm' }: { className?: string }) {
  const enabled = useAdsEnabled();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const onWatch = useCallback(async () => {
    setBusy(true);
    setNote('');
    try {
      if (!(await adNetworkSupported())) {
        setNote('Open inside Pi Browser (updated) to watch rewarded ads.');
        return;
      }
      const cg = (window as any).CGPi;
      if (!cg?.sdkLoaded?.()) throw new Error('Pi SDK is not loaded here');
      const ready = await cg.isAdReady('rewarded').catch(() => ({ ready: false }));
      if (!ready?.ready) {
        const loaded = await cg.requestAd('rewarded').catch(() => ({ result: 'AD_NOT_AVAILABLE' }));
        if (loaded?.result !== 'AD_LOADED') {
          setNote('Rewarded ads are temporarily unavailable — try again later.');
          return;
        }
      }
      const shown = await cg.showAd('rewarded');
      if (shown.result !== 'AD_REWARDED' || !shown.adId) {
        setNote(`Ad ended without a reward (${shown.result}). Nothing is granted client-side — ever.`);
        return;
      }
      const verified = await api<{ granted: boolean; rewardPi?: string }>('/api/ads/reward', {
        method: 'POST',
        body: { adId: shown.adId },
      });
      setNote(
        verified.granted
          ? `Reward verified with Pi — thank you for watching.`
          : 'Pi mediator has not granted this ad yet.',
      );
      if (verified.granted) toast('Rewarded ad verified system-side', 'ok');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ad flow failed';
      setNote(message);
      toast(message, 'error');
    } finally {
      setBusy(false);
    }
  }, []);
  if (!enabled) return null;
  return (
    <span className="inline-flex flex-wrap items-center" style={{ gap: 8 }}>
      <button type="button" className={className} disabled={busy} onClick={() => void onWatch()}>
        {busy ? 'Loading ad…' : 'Watch an ad · earn a small reward'}
      </button>
      {note && <span className="tiny dim">{note}</span>}
    </span>
  );
}

export async function showInterstitialAd(): Promise<boolean> {
  try {
    if (!(await adNetworkSupported())) return false;
    const cg = (window as any).CGPi;
    if (!cg?.sdkLoaded?.()) return false;
    const ready = await cg.isAdReady('interstitial').catch(() => ({ ready: false }));
    if (!ready?.ready) {
      const loaded = await cg.requestAd('interstitial').catch(() => ({ result: 'AD_NOT_AVAILABLE' }));
      if (loaded?.result !== 'AD_LOADED') return false;
    }
    const shown = await cg.showAd('interstitial');
    return shown?.result === 'AD_CLOSED';
  } catch {
    return false;
  }
}

export function AdRewardHint() {
  const enabled = useAdsEnabled();
  if (!enabled) return null;
  return (
    <p className="tiny dim" data-no-i18n={currentLang() === 'ar' ? undefined : undefined}>
      Ads are served exclusively by Pi Ad Network. Rewards are verified by our system with Pi before anything is granted.
    </p>
  );
}
