# Pi Next Judge Demo Plan

**Not claiming a working demo exists yet.**

## Goal
Judge sees a working `Verified Pi Commerce` Pi app using CoreGuard, not 1000 lines docs. No `PASS=SAFE`; no production. 

## Steps (reproducible, no secrets in repo)
1. `Pi Next Technical & Product Gap Audit`. 
2. User: Pi auth + pay 50 Pi + see status + verification receipt. 
3. Merchant: invoice + payment + evidence. 
4. Developer: API/SDK quick-start + reproducible integration. 
5. Successful `ALLOW` + server-side completion + intent match + `Evidence Receipt` + independent verify. 
6. Adversarial: 50→100, recipient, duplicate, replayed auth, uncertain, missing evidence, verification service failure → `BLOCK`/`UNKNOWN`, no fake success. 

## Evidence
CI + reproducible commands. `integration=NOT_BUILT` until named evidence. no `proofBackend`, no `PASS=SAFE`, no `VERIFIED=SAFE`. 

## Limits
No Pi protocol-level interception/protection. No production/customers/funding/partnerships. 
