/* CoreGuard verification overlay — prototype for Pi Browser DApps.
 *
 *   <script src="https://your-host/js/overlay.js"></script>
 *
 * Floats a small verification-state chip over any DApp page: server mode
 * (SANDBOX/LIVE from /api/config) plus a link into the receipt verifier.
 * Fail-closed display: until /api/config answers, and whenever it fails,
 * the chip reads "UNKNOWN — verification unavailable" in grey. It never
 * shows a green/verified state it has not actually fetched, and it never
 * blocks the host page. Opt out with data-cg-overlay="off" on the script.
 */
(function () {
  var script = document.currentScript;
  if (!script || script.dataset.cgOverlay === "off") return;
  var origin = new URL(script.src, location.href).origin;

  function render(label, tone) {
    var host = document.getElementById("cg-overlay");
    if (!host) {
      host = document.createElement("div");
      host.id = "cg-overlay";
      host.setAttribute(
        "style",
        "position:fixed;right:14px;bottom:14px;z-index:2147483000;" +
          "display:flex;align-items:center;gap:9px;padding:9px 13px;border-radius:999px;" +
          "background:rgba(10,12,16,.92);border:1px solid rgba(255,138,0,.45);" +
          "font-family:Inter,system-ui,sans-serif;font-size:12px;color:#e8ecf3;" +
          "box-shadow:0 8px 28px rgba(0,0,0,.45);backdrop-filter:blur(6px);",
      );
      document.body.appendChild(host);
    }
    var dot = tone === "live" ? "#2ecc71" : tone === "sandbox" ? "#f5a623" : "#8a93a3";
    host.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 64 64" aria-hidden="true">' +
      '<path d="M32 4 56 14v20c0 14-10 24-24 26C18 58 8 48 8 34V14Z" fill="none" stroke="#ff8a00" stroke-width="5"/>' +
      '<path d="M22 32l7 7 13-14" fill="none" stroke="#ff8a00" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
      "</svg>" +
      '<span aria-hidden="true" style="width:8px;height:8px;border-radius:50%;background:' + dot + '"></span>' +
      "<span>CoreGuard Verify · <strong>" + label + "</strong></span>" +
      '<a href="' + origin + '/verify.html" style="color:#ffb03a;text-decoration:none;font-weight:600;">Verify a receipt →</a>';
    host.setAttribute("data-cg-overlay-state", tone);
  }

  // Fail-closed initial paint; upgraded only by a real /api/config answer.
  render("UNKNOWN — verification unavailable", "unknown");

  fetch(origin + "/api/config", { credentials: "omit" })
    .then(function (r) {
      if (!r.ok) throw new Error("config unavailable");
      return r.json();
    })
    .then(function (cfg) {
      if (cfg && cfg.mode === "live") render("LIVE", "live");
      else if (cfg && cfg.mode === "sandbox") render("SANDBOX", "sandbox");
      // Any other shape keeps the UNKNOWN state — never guess green.
    })
    .catch(function () {
      /* keep UNKNOWN */
    });
})();
