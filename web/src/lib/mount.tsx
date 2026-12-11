/* Entry bootstrap: mount a page, then layer Arabic i18n over the DOM. */

import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { initI18n } from '../lib/i18n';
import '../styles.css';

function I18nInit({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    void initI18n();
  }, []);
  return <>{children}</>;
}

export function mountPage(element: React.ReactElement): void {
  const host = document.getElementById('root');
  if (!host) throw new Error('missing #root mount point');
  createRoot(host).render(
    <React.StrictMode>
      <I18nInit>{element}</I18nInit>
    </React.StrictMode>,
  );
}
