// The online price a card is compared by: the low end of what the card shows.
// Type estimate ("model unknown") → its minimum; otherwise the lowest offer the server marked, then the representative minimum,
// then the cheapest offer. Never the first offer: offers come in relevance order, and the first is often not the cheapest
// (a dearer item won a comparison that way).
export function comparePrice(result) {
  const offers = Array.isArray(result?.offers) ? result.offers.filter(x => Number(x?.price) > 0) : [];
  const cheapest = offers.reduce((a, x) => (!a || Number(x.price) < Number(a.price) ? x : a), null);
  const lowest = offers.find(x => x.id === result?.lowest) || null;
  const est = result?.pricingMode === 'type_estimate' && Number(result?.estimate?.min) > 0 ? result.estimate : null;
  if (est) return { price: Number(est.min), currency: est.currency || cheapest?.currency || '', offer: cheapest };
  if (lowest) return { price: Number(lowest.price), currency: lowest.currency || '', offer: lowest };
  const rep = result?.representative;
  if (Number(rep?.min) > 0) return { price: Number(rep.min), currency: rep.currency || cheapest?.currency || '', offer: cheapest };
  if (cheapest) return { price: Number(cheapest.price), currency: cheapest.currency || '', offer: cheapest };
  return { price: null, currency: '', offer: null };
}
