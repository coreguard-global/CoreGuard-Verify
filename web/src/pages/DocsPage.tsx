/* API documentation rendered from the live OpenAPI document.
 * Wrapped in PageChrome with collapsible endpoint groups so mobile stays short. */

import React, { useEffect, useMemo, useState } from 'react';
import { PageChrome, ModeChip } from '../components/Layout';
import { Fold } from '../components/Experience';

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

  const needle = filter.trim().toLowerCase();

  const groups = useMemo(() => {
    if (!spec) return null;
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
  }, [spec, needle]);

  return (
    <PageChrome extraLinks={[{ href: '/docs', label: 'API Docs' }]}>
      <main id="main" className="page">
        <div className="wrap wrap-narrow">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              <span>API REFERENCE · OPENAPI</span> <ModeChip prefix />
            </span>
            <h1>API documentation</h1>
            <p>
              Every endpoint the server exposes, generated from{' '}
              <a href="/api/openapi.json">
                <code>/api/openapi.json</code>
              </a>
              . <span>Tap any group to expand, or filter below.</span>
            </p>
          </div>

          <div className="docs-controls">
            <input
              className="docs-search"
              id="docs-filter"
              type="search"
              placeholder="Filter by path or summary…"
              aria-label="Filter endpoints"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>

          <div id="docs-root" className="fold-list">
            {failed ? (
              <p className="doc-empty">Could not load /api/openapi.json. The server may be down.</p>
            ) : !groups ? (
              <p className="doc-empty">Loading the OpenAPI document…</p>
            ) : !groups.size ? (
              <p className="doc-empty">No endpoints match.</p>
            ) : (
              [...groups.entries()].map(([tag, ops], idx) => (
                <Fold
                  key={`${tag}-${needle ? 'open' : 'idle'}`}
                  icon="docs"
                  title={tag}
                  badge={String(ops.length)}
                  compact
                  open={!!needle || idx === 0}
                >
                  <div className="stack-sm">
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
                  </div>
                </Fold>
              ))
            )}
          </div>
          <noscript>
            <p>
              This page needs JavaScript to render the spec. The raw document is at{' '}
              <a href="/api/openapi.json">/api/openapi.json</a>.
            </p>
          </noscript>
        </div>
      </main>
    </PageChrome>
  );
}
