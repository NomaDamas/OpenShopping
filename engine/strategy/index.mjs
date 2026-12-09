// Tuned research strategy (the core accepts a `strategy` object through agentResearch deps).
// Evolves with the eval set in the core repository (npm run eval:prices) and with the ledger of real searches.
export const strategy = {
  foci: [
    'Korean domestic market: Coupang, Naver Shopping, 11st, Gmarket, brand stores and markets in Korea. Prefer in-stock new items.',
    'Price-comparison sites (for example Danawa, Enuri, Naver price comparison, Google Shopping): read the listed lowest price across sellers.',
    'Official brand store and overseas retailers (for example the maker site, Amazon, eBay) to cross-check the price level.'
  ]
};
/** Light mode: one agent on the broadest focus (web tier, or when the day's pool is nearly spent). */
export const lightStrategy = { foci: [strategy.foci[1]] };
