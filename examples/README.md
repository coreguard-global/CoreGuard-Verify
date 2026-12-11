# CoreGuard integration examples

Runnable samples for the paths in [llms.txt](../llms.txt).

| file | what it shows |
| --- | --- |
| `bnpl-widget.html` | A full checkout page with the branded BNPL widget. Open it in a browser. |
| `verify-receipt.mjs` | Verify a sealed receipt by id over HTTP; exit code 0 only on `VALID`. |
| `verify-offline.mjs` | Verify a PIAR/1 receipt offline with the pinned issuer key. |

## Run

```sh
# 1. Widget: replace the logo and open the file, or serve it.
python3 -m http.server 8080   # then open /examples/bnpl-widget.html

# 2. Receipt by id
node examples/verify-receipt.mjs RCPT...

# 3. Offline PIAR/1 receipt
node examples/verify-offline.mjs ./receipt.json
```

Set `CORE_GUARD_ORIGIN` to your own deployment. The default is the public
site. No secret is needed for any example. Never put an API key, password or
private key in client code.

The complete contract is in [llms-full.txt](../llms-full.txt).
