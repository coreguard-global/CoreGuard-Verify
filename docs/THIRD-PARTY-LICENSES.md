# Third-party licences, terms and attribution

This document is the audit trail for everything this repository uses from Pi Network and elsewhere.
It is not legal advice; a lawyer should confirm terms before commercial launch.

## Pi Network developer surfaces

| Surface | Where it comes from | Terms | What that means for us |
|---|---|---|---|
| Pi SDK (`window.Pi`) | `https://sdk.minepi.com/pi-sdk.js` | Pi Network **Developer Terms of Use**; the docs state the SDK must be loaded from the script tag in every environment, including production, and that a wrapper library may not replace it | We load the SDK directly in the Pi app; the SDK is never vendored, bundled or re-implemented |
| Platform API | `https://api.minepi.com/v2` | Developer Terms of Use; `v2` may take breaking changes for security/privacy fixes without notice | All calls are isolated in `server/pi.mjs`, so a version or shape change is one file |
| Developer Portal | Pi Browser only (`pi://develop.pinet.com`) | Developer Terms of Use | App registration, API key, wallet and domain validation happen there, never in this repo |
| PiOS (Pi Open Source licence) | `github.com/pi-apps/PiOS` | Unrestricted use **only within the Pi ecosystem**; explicitly *not* MIT | One file is vendored under PiOS in `piar1/vendor/piproof/web-ed25519.js` (verify-only Ed25519), with attribution in `piar1/NOTICE` and `piar1/vendor/piproof/NOTICE`; it is used only inside the Pi ecosystem, which is the scope PiOS permits. No PiOS demo-app code is copied. If we ever reuse `github.com/pi-apps/demo`, it stays under PiOS and is attributed here |
| Reference demo app | `github.com/pi-apps/demo` | PiOS | Not vendored. Studied as a reference only |
| Community backend SDKs | `pi-backend` (Node), and PiOS-registered `pi-python`, `pi-go`, `pi-csharp`, `pi-php`, `pi-blazor` | package-specific; check each repo's `LICENSE` before use | **Not used.** This build has zero runtime dependencies, so no third-party code ships |

## Dependencies of this repository

None. `package.json` declares no `dependencies` or `devDependencies`; the server uses `node:http`,
`node:crypto` and `node:fs` only, and the frontend is plain HTML/CSS/ES modules. The `piar1/`
module is also dependency-free and uses only Node built-ins plus one vendored verify-only file
(see the PiOS row above).

Web fonts (Sora, Inter) are requested from Google Fonts at runtime via CSS `@import`. Fonts are
licensed under the SIL Open Font License 1.1. If the Pi Browser environment blocks the request the
design falls back to system UI fonts with no functional loss; self-hosting them is a launch task.

## Brand and content

- The CoreGuard name, the hexagon-shield mark and the "Verify · Protect · Empower" line belong to
  CoreGuard Global. Code is MIT; the brand is not.
- The mark in `public/assets/` is an SVG reconstruction for this product UI. The official brand
  package should replace it before public listing.
- No Pi Network logo, screenshot or trademark is used. Pi is referenced descriptively.

## Claims policy (repeated here on purpose)

`VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != VERIFIED`. No revenue, customers, partners, audits,
funding or mainnet deployment is claimed in this repository or in its UI.
