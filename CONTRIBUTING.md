# Contributing to HowMuch

Thanks for helping. HowMuch is AGPL-3.0; contributions are accepted under the same licence.

- **Before you start:** open an issue describing the change; for product behaviour, check `docs/PRODUCT_DIRECTION.md` — the
  agent is on the shopper's side (neutral ranking, verified prices, the shopper approves every payment).
- **Run it:** see README → "Run localhost". `npm test` must pass; UI changes also run the matching browser script in `scripts/`
  (`node scripts/ui-browser.mjs`, `camera-browser.mjs`, `label-scan-browser.mjs`, …).
- **Rules:** never commit keys, tokens or personal data (use the shell environment or an untracked env file; see `.env.example`).
  Numbers (unit prices, filters, verdicts) are computed in code, not by the model. Prices shown as final must be verified on a
  product page.
- **Style:** small, focused pull requests with a clear description of what the shopper sees and how it was tested.
