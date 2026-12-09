/* CoreGuard verification badge — embeddable, fail-closed.
 *
 * <div id="cg-badge"></div>
 * <script src="https://your-host/embed-badge.js" data-invoice="inv_checkout_50" data-target="cg-badge" data-tenant="default"></script>
 *
 * data-tenant names the merchant whose invoice this is; leave it off for the
 * default store. The badge endpoint is tenant-scoped, so an embed that names the
 * wrong tenant gets nothing rather than another merchant's numbers.
 *
 * The badge is rendered from settled (PAID) receipts only. If the store has no
 * proven payment, or the verification call fails, nothing is rendered. A badge
 * that appears when it should not is worse than no badge.
 */
(function () {
  var script = document.currentScript;
  if (!script) return;
  var invoiceId = script.dataset.invoice || '';
  var targetId = script.dataset.target || 'cg-badge';
  var tenant = script.dataset.tenant || '';
  var origin = new URL(script.src, location.href).origin;

  function mount() {
    var host = document.getElementById(targetId);
    if (!host) return;
    fetch(origin + '/api/badge/' + encodeURIComponent(invoiceId) + (tenant ? '?tenant=' + encodeURIComponent(tenant) : ''), { credentials: 'omit' })
      .then(function (r) {
        if (!r.ok) throw new Error('badge unavailable');
        return r.json();
      })
      .then(function (data) {
        if (!data || !data.verified) {
          host.innerHTML = '';
          host.setAttribute('data-cg-badge', 'unverified');
          return;
        }
        host.innerHTML =
          '<div style="display:flex;align-items:center;gap:12px;padding:13px 16px;border-radius:14px;' +
          'background:linear-gradient(135deg,rgba(255,176,58,.14),rgba(255,90,31,.05));' +
          'border:1px solid rgba(255,138,0,.36);font-family:Inter,system-ui,sans-serif;">' +
          '<svg width="30" height="30" viewBox="0 0 64 64" aria-hidden="true">' +
          '<path d="M32 3 58 16.5v27L32 61 6 43.5v-27L32 3Z" fill="#0B0F14" stroke="#FF8A00" stroke-width="4.5" stroke-linejoin="round"/>' +
          '<text x="32" y="42.5" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-size="30" font-weight="800" fill="#F5F7FA">G</text></svg>' +
          '<div><div style="font-weight:700;font-size:13.5px;color:#F5F7FA;letter-spacing:-.01em">CoreGuard verified merchant</div>' +
          '<div style="font-family:ui-monospace,monospace;font-size:10.5px;color:#93A1B4;letter-spacing:.05em">' +
          data.payments + ' settled · ' + data.amountPi + ' Pi proven · receipts verifiable</div></div></div>';
        host.setAttribute('data-cg-badge', 'verified');
        host.setAttribute('data-cg-payments', String(data.payments || 0));
      })
      .catch(function () {
        var host2 = document.getElementById(targetId);
        if (!host2) return;
        host2.innerHTML = '';
        host2.removeAttribute('data-cg-payments');
        host2.setAttribute('data-cg-badge', 'unavailable');
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
