/* API documentation rendered from the live OpenAPI document. */

import React, { useEffect, useMemo, useState } from 'react';
import { ConfigProvider, FooterLine, Header, ToastHost } from '../components/Layout';

interface Operation {
  summary?: string;
  parameters?: Array<{ name: string }>;
  responses?: Record<string, unknown>;
}
type Spec = { paths?: Record<string, Record<string, Operation>> };

export default function DocsPage() {
  const [spec, setSpec] = useState<Spec | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let alive = true;
    fetch('/api/openapi.json')
      .then((res) => res.json())
      .then((doc: Spec) => {
        if (alive) setSpec(doc);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const groups = useMemo(() => {
    if (!spec) return null;
    const needle = filter.trim().toLowerCase();
    const map = new Map<string, Array<{ method: string; path: string; op: Operation }>>();
    for (const [path, item] of Object.entries(spec.paths || {})) {
      for (const [method, op] of Object.entries(item)) {
        const haystack = `${method} ${path} ${op.summary || ''}`.toLowerCase();
        if (needle && !haystack.includes(needle)) continue;
        const tag = path.split('/').filter(Boolean)[1] || 'core';
        if (!map.has(tag)) map.set(tag, []);
        map.get(tag)?.push({ method, path, op });
      }
    }
    return map;
  }, [spec, filter]);

  return (
    <ConfigProvider>
      <Header extraLinks={[{ href: '/docs.html', label: 'API Docs' }]} />
      <main id="main" className="docs-wrap">
        <h1>API documentation</h1>
        <p className="lede">
          Every endpoint the server exposes, generated from{' '}
          <a href="/api/openapi.json">
            <code>/api/openapi.json</code>
          </a>
          . The spec is checked against the routes in CI, so what you read here is what runs.
        </p>
        <p>
          <input
            className="docs-search"
            id="docs-filter"
            type="search"
            placeholder="Filter by path or summary…"
            aria-label="Filter endpoints"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </p>
        <div id="docs-root">
          {failed ? (
            <p className="doc-empty">Could not load /api/openapi.json. The server may be down.</p>
          ) : !groups ? (
            <p className="doc-empty">Loading the OpenAPI document…</p>
          ) : !groups.size ? (
            <p className="doc-empty">No endpoints match.</p>
          ) : (
            [...groups.entries()].map(([tag, ops]) => (
              <section className="docs-group" key={tag}>
                <h2>{tag}</h2>
                {ops.map(({ method, path, op }) => (
                  <article className="doc-op" key={method + path}>
                    <div className="doc-op-head">
                      <span className={`doc-method ${method}`}>{method.toUpperCase()}</span>
                      <code className="doc-path">{path}</code>
                    </div>
                    <span className="doc-summary">{op.summary || ''}</span>
                    {!!op.parameters?.length && (
                      <div className="doc-meta">Parameters: {op.parameters.map((p) => p.name).join(', ')}</div>
                    )}
                    <div className="doc-meta doc-codes">
                      Responses: {Object.keys(op.responses || {}).join(' · ') || '—'}
                    </div>
                  </article>
                ))}
              </section>
            ))
          )}
        </div>
        <noscript>
          <p>
            This page needs JavaScript to render the spec. The raw document is at{' '}
            <a href="/api/openapi.json">/api/openapi.json</a>.
          </p>
        </noscript>
      </main>
      <FooterLine>
        <div className="wrap foot-in">
          <span>© 2026 CoreGuard Global · MIT code · Protected brand</span>
          <span>VERIFIED ≠ SAFE · UNKNOWN ≠ success</span>
        </div>
      </FooterLine>
      <ToastHost />
    </ConfigProvider>
  );
}
