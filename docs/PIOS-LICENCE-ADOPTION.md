# PiOS licence adoption — prepared, trigger-gated

Status: **PREPARED_NOT_APPLIED**.

This repository remains under MIT until the PiOS listing process reaches
step 3. The PiOS instructions are sequential:

1. Submit a PR to the PiOS App List.
2. Pi Core Team approves the PR, creates a repository under `pi-apps`, and
   invites the submitting user as repository admin.
3. Edit the licence in the application's repository, changing only the
   copyright line.

The listing request is
[pi-apps/PiOS#374](https://github.com/pi-apps/PiOS/pull/374). It is still open,
and no CoreGuard repository has yet been created under the `pi-apps`
organisation. Applying PiOS licence terms to this canonical repository now
would precede the documented process and create an avoidable dual-licence
ambiguity.

## Why this is the professional sequence

- **One licence per published tree.** The canonical `coreguard-global` tree
  stays MIT. The future Pi-hosted tree will carry the exact PiOS text in its
  root `LICENSE` file.
- **No premature restriction.** PiOS grants use for applications for the
  official Pi Network. This project also contains reusable verification,
  robotics-guard and attestation components intended for broader ecosystem
  integration; changing the canonical licence before PiOS hosting exists
  would restrict those uses without a corresponding PiOS benefit.
- **Exact-text compliance.** PiOS requires its licence without alterations
  apart from the copyright notice. The prepared text below is therefore kept
  as a separate `.txt` artefact until the hosted repository exists.
- **Clear provenance.** Existing MIT-derived and vendored components retain
  their notices in both trees. The trademark sentence is already present in
  `NOTICE` and in the prepared licence text.

## Prepared licence artefact

[PIOS-LICENCE.txt](PIOS-LICENCE.txt) contains the official PiOS licence text
with only this copyright line completed:

```text
Copyright (C) 2026 CoreGuard
```

The holder and year intentionally match the existing root `LICENSE` file.
Do not edit any other clause when the hosted repository is created.

## Activation checklist

Run these steps only after Pi Core Team merges PiOS PR #374 and provides the
`pi-apps` repository URL:

1. Copy `docs/PIOS-LICENCE.txt` to the hosted repository's root `LICENSE`,
   byte-for-byte except for confirming the copyright line.
2. Update the hosted tree's `NOTICE` so its opening paragraph names PiOS as
   the root licence and continues to identify MIT-derived and vendored
   components separately.
3. Update the hosted tree's README licence section and `package.json`
   `license` field to `PiOS` (or the SPDX-style value used by the hosted
   repository tooling at that time). Leave the canonical repository on MIT.
4. Confirm the sentence `Pi, Pi Network and the Pi logo are trademarks of the
   Pi Community Company.` appears in both `LICENSE` and `NOTICE`.
5. Run the full test suite and claims check in the hosted tree.
6. Link the hosted repository and licence commit back on PiOS PR #374, then
   update this file's status from `PREPARED_NOT_APPLIED` to the hosted
   repository URL and commit hash.

## Official sources

- PiOS process and licence requirement:
  [pi-apps/PiOS README](https://github.com/pi-apps/PiOS#creating-a-pios-application)
- Official licence source:
  [pi-apps/PiOS LICENSE](https://github.com/pi-apps/PiOS/blob/main/LICENSE)
- Listing request: [pi-apps/PiOS#374](https://github.com/pi-apps/PiOS/pull/374)
- Brainstorm project: [brainstorm.pinet.com/project/6b16fffed95cfa6b6a791af3](https://brainstorm.pinet.com/project/6b16fffed95cfa6b6a791af3)

Pi Network does not take responsibility for a developer's use of the PiOS
licence; developers remain responsible for ensuring that it meets their
needs. This note records sequencing and text preparation only — it is not
legal advice and it does not change the licence of this repository.
