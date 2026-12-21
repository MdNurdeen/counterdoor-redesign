# CounterDoor, redesigned

Two apps on one engine, in plain HTML, CSS and JavaScript. There is no build step.

| Page | Folder | Who uses it |
| --- | --- | --- |
| Ordering page | `/` | Customers |
| Restaurant app | `/restaurant/` | Staff, managers and the owner |

Live: https://mdnurdeen.github.io/counterdoor-redesign/ and https://mdnurdeen.github.io/counterdoor-redesign/restaurant/

## What is where

- `index.html`, `styles.css`, `app.js`: the ordering page.
- `restaurant/index.html`, `app.css`, `app.js`, `look.js`: the restaurant app.
- `counterdoor-engine.js` (one in each folder): data, orders, sign-in and payments. These are unchanged copies from `counterdoor-preview`. The two are not the same file, so do not swap them.
- `theme.js`: light or dark, following the host website first.
- `DESIGN.md`: the design rules. Read it before changing how anything looks.

## Before a real launch

- Payments run in Stripe test mode. No real money is charged.
- The food photos are samples found online (see `images/CREDITS.md`). Replace them with the restaurant's own.

## Releasing a change

Change `3.2.11` everywhere it appears: `index.html`, `app.js` and `sw.js` in both folders. That is what makes phones pick up the new version.
