# v0.45.21 — branded page-transition splash; language panel clamped on-screen

Two defects from mobile screenshots, plus the requested transition
experience:

## 1. Branded splash on load and navigation

Every page now opens with the CoreGuard brand splash — shield badge on
the orange brand gradient (deliberately **not** black), CoreGuard
wordmark, the phrase **"Value comes from daily use"** in the active
language, and an indeterminate loading bar — then fades out. Internal
header/app navigation shows the same splash briefly before navigating
(plain clicks only; modified/middle clicks, downloads, new-tab links and
in-page anchors are never intercepted). The phrase is translated in all
six locale dictionaries (AR/FR/ES/PT/ID/HI), so it renders in the
selected language with no English fallback in any supported locale.
Reduced-motion preferences disable the splash animations.

## 2. Language panel can no longer leave the viewport

Physical `right: 0` anchoring (v0.45.19) still overflowed when the
trigger button itself sat at the viewport's left edge on wrapped mobile
headers. The panel now measures real geometry on open
(`useLayoutEffect`): desired left = clamp(buttonRight − panelWidth,
12px, viewportWidth − panelWidth − 12px), applied relative to the menu
container. It stays fully on-screen in LTR, RTL, desktop and mobile.

## Verification

- `npm run check:p5` — **94/94** (coverage still 225/225; index weight
  377.9KB of the 380KB budget after splash styles).
- `npm run smoke` — **134/134**.
- `npm run verify` — **578/578**, including a guard that the splash +
  phrase exist in Layout and in every locale dictionary.

## What this release does not claim

The splash is a brand/transition layer, not a loading guarantee: pages
render immediately underneath it. Non-Arabic locales remain partial
dictionaries by design (phrase itself is translated in all six).
