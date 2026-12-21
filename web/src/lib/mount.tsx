/* Entry bootstrap: mount a page behind an error boundary, then layer i18n over the DOM. */

import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { initI18n } from '../lib/i18n';
import '../styles.css';
import '../flat.css';

function I18nInit({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    void initI18n();
  }, []);
  return <>{children}</>;
}

/**
 * A render error used to unmount the whole page and leave an empty dark
 * screen (browser auto-translate rewriting the DOM is the usual trigger).
 * Now the Pioneer always sees the brand, the reason and a way back.
 */
class PageBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('[coreguard] page crashed', error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    const ar = document.documentElement.lang === 'ar';
    return (
      <main className="crash" role="alert">
        <img src="/assets/brand/cg-logo.svg" alt="" width={72} height={72} />
        <h1>{ar ? 'الصفحة ما اتحمّلتش' : "This page didn't load"}</h1>
        <p>
          {ar
            ? 'لو ترجمة المتصفح التلقائية شغالة، اقفلها للموقع ده وحمّل الصفحة تاني.'
            : 'If your browser is auto-translating this page, turn translation off for this site and reload.'}
        </p>
        <div className="crash-actions">
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
            {ar ? 'حمّل تاني' : 'Reload'}
          </button>
          <a className="btn btn-ghost" href="/">
            {ar ? 'الرئيسية' : 'Home'}
          </a>
        </div>
        <code className="crash-detail">{String(this.state.error.message || this.state.error).slice(0, 200)}</code>
      </main>
    );
  }
}

export function mountPage(element: React.ReactElement): void {
  const host = document.getElementById('root');
  if (!host) throw new Error('missing #root mount point');
  createRoot(host).render(
    <React.StrictMode>
      <PageBoundary>
        <I18nInit>{element}</I18nInit>
      </PageBoundary>
    </React.StrictMode>,
  );
  (window as unknown as { __cgMounted?: boolean }).__cgMounted = true;
}
