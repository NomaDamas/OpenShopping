# HowMuch — product direction (owner-approved, 2026-12-09)

The reference every feature is checked against. Earlier decisions: `PRODUCT_DECISIONS.md`.

## The problem

In a store, standing in front of a product, a shopper wants to know: *what is this, what is a fair price, should I buy it here?*
Today that means taking a photo, switching apps, typing a search, comparing shops, converting units and currencies — by hand,
standing, one-handed, in a few seconds, in front of many products. The gap between **seeing** a product and **knowing** its
price is closed by the shopper's own work.

## The answer: point and know — then let the agent finish the shopping

HowMuch closes that gap: hold the phone at a product (no shutter) and what it is and its market price appear next to it. From
there it grows into a **shopping agent** that finishes the task — decides, remembers, adds to a cart and pays on the shopper's
approval.

| Stage | What the agent does | Status (2026-12-09) |
|---|---|---|
| 1. Know | Point → which exact product (label, size, option read from the print) → market price, as an AR tag | done |
| 2. Decide | Store tag vs online, unit price, two items or a whole shelf, the right option, the shopper's own criteria ("가성비", "무설탕") | partly; criteria search = #94 |
| 3. Remember | What I saw where, at what price; compare later | partly (background memory) |
| 4. Buy | Add to a cart with the exact option and the real total (shipping, membership price); pay for the whole cart at once through the agent, the shopper approving the payment | building (#101) |
| 5. Everywhere | Other chat apps and agents use HowMuch (MCP); any country — where the shopper is now, compared with where they live | basic MCP; countries done |

## Principles

- **UX is the essence.** The shopper never searches by hand. The first answer comes fast — the name at once and a price the
  shopper can act on within a few seconds; speed of the first answer is part of the experience, not an optimisation for later.
- **The agent corrects, by research.** A quick price can be wrong (another size, a reseller, out of stock). The agent checks it
  — opens the shop pages, follows options, runs deeper research when results disagree — and corrects the price on screen.
  What is not confirmed is said plainly ("type only", "no seller found"), never guessed.
- **On the shopper's side.** The best choice across all shops and the store in front of them, not one platform's catalogue.
- **Any tool that helps the agent.** Image search, shop pages, bookshop pages, caches — the agent decides; the tools fetch.
- **The shopper approves every payment.** The agent prepares the cart and the checkout; money moves only after the shopper's
  explicit confirmation in the payment provider's own approval step (biometric / provider UI). No card numbers in the app.
- **Any country.** Shops and currency of the country the shopper is in; the home country's price when asked.

## What HowMuch is not

- Not a search engine or an image index — those are tools the agent uses.
- Not one shop's app — it does not hide a cheaper option elsewhere.
- Not "the lowest price at any cost" — the lowest price for the exact item the shopper wants, delivered, from a shop they trust.
