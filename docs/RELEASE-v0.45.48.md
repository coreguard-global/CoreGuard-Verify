# v0.45.48 — PiNet Backend URL recorded (deployment origin)

When Metadata Support Type = `backend`, the console asks for the
Backend URL. For CoreGuard the answer is the single production
origin (one Node deployment serves frontend + API + metadata; the
PiNet subdomain proxies to it):

```
https://coreguard-verify.vercel.app
```

Recorded verbatim in `docs/DEVELOPERS-LISTING.md` next to the
backend decision (no trailing path; update only if the API is ever
split to its own host). Docs-only change.
