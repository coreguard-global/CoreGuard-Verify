/* One accurate payment-environment label, used everywhere.
 *
 * It is read from the deployment itself (public config, confirmed by the
 * health probe) and never hard-coded: the mainnet app says "MAINNET live",
 * the testnet app says "TESTNET live". When the deployment cannot be read
 * the label says so — unknown is never presented as a known network.
 */

import React, { useEffect, useState } from 'react';

import { useLaneHealth } from '../lib/lane';
import { currentLang, onLangChange, t } from '../lib/i18n';
import { environmentLabel } from '../lib/trust-plan';

/** Re-render a component when the visitor switches language. */
export function useLangTick(): string {
  const [lang, setLang] = useState<string>(currentLang());
  useEffect(() => onLangChange((l) => setLang(l)), []);
  return lang;
}

export function useEnvironment(): { text: string; known: boolean; lane: string; mode: string; checking: boolean } {

  const health = useLaneHealth();
  const lane = health?.ok ? String(health.lane || '').toLowerCase() : '';
  const mode = health?.ok ? String(health.mode || '').toLowerCase() : '';
  return { ...environmentLabel(lane, mode), lane, mode, checking: health === null };
}

export function EnvLabel({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  useLangTick();
  const env = useEnvironment();
  const title = env.known
    ? t('Payment environment of this app, read from the system itself.')
    : t('The payment environment could not be read. Unknown is never shown as a network.');
  return (
    <span className={`env-label env-${size} ${env.known ? env.lane : 'unknown'}`} title={title} data-env={env.known ? `${env.lane}-${env.mode}` : 'unknown'} data-no-i18n>
      <span className="env-dot" aria-hidden="true" />
      {env.known ? (
        <>
          <b dir="ltr">{env.lane.toUpperCase()}</b> <span dir="ltr">{env.mode}</span>
        </>
      ) : (
        <span>{t(env.checking ? 'Checking network…' : 'Network unconfirmed')}</span>
      )}
    </span>
  );
}
