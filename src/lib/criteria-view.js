// What a card shows for the shopper's criteria (#94): the chips, the listing that fits best with one line why, the listings
// re-ordered, and the alternatives the specialist found — all ranked in code (criteria.js). Without criteria: null (the card
// stays as it is: lowest real total).
import { t } from './i18n.js';
import { amount, countryName } from './price-card.js';
import { cleanCriteria, rankByCriteria, whyParts, formatWhy, criterionId } from './criteria.js';

/** A chip's words: "무설탕", "리뷰 좋은", "₩30,000 이하". */
export function criterionText(c, currency = 'KRW') {
  if (c.key === 'ingredient') return t('crit.ing.' + c.value);
  if (c.key === 'brand') return c.value;
  if (c.key === 'budget') return t('crit.budget', { p: amount(c.value, currency) || String(c.value) });
  if (c.key === 'origin') return c.value === 'domestic' ? t('crit.origin') : t('crit.originOf', { c: countryName(c.value) || c.value });
  if (c.key === 'size' || c.key === 'condition') return t(`crit.${c.key}.${c.value}`);
  return t('crit.' + c.key);
}
/** One line why: "리뷰 4.8 · 1,200개, ₩500 더 비쌈". evidenceOnly: without the price part (rows of a list). */
export function whyText(entry, ranking, currency, { evidenceOnly = false } = {}) {
  const parts = whyParts(entry, ranking).filter(p => !evidenceOnly || !['more', 'lowest'].includes(p.k));
  return formatWhy(parts, t, (a, c) => amount(a, c || currency), c => criterionText(c, currency));
}

/** The criteria view of a card (o: a job with o.criteria, o.result, o.sellers). ctx: { region, currency, lang, listings? (the
 *  rows a detail lists; default: the result's offers and the sellers) }. */
export function criteriaView(o, ctx = {}) {
  const criteria = cleanCriteria(o?.criteria), r = o?.result;
  if (!criteria.length || !r) return null;
  const currency = r.representative?.currency || r.estimate?.currency || r.offers?.[0]?.currency || ctx.currency || 'KRW';
  const rctx = { region: ctx.region, currency, lang: ctx.lang };
  const sellers = Array.isArray(o.sellers) ? o.sellers : [];
  const listings = (Array.isArray(ctx.listings) ? ctx.listings : [...(r.offers || []), ...sellers]).filter((a, i, all) => a && a.url && all.findIndex(b => b.url === a.url) === i && a.availability !== 'sold_out');
  const rank = rankByCriteria(listings, criteria, rctx);
  const top = rank.ranked[0] || null;
  const altRank = Array.isArray(r.alternatives) && r.alternatives.length ? rankByCriteria(r.alternatives, criteria, rctx) : null;
  return {
    criteria, currency, rank, top,
    why: top ? whyText(top, rank, currency) : '',
    rows: [...rank.ranked.map(e => ({ ...e, fits: true })), ...rank.excluded.map(e => ({ ...e, fits: false }))].map(e => ({ ...e, why: whyText(e, rank, currency, { evidenceOnly: true }) })),
    alternatives: altRank ? altRank.ranked.slice(0, 3).map(e => ({ ...e, why: whyText(e, altRank, currency, { evidenceOnly: true }) })) : [],
    unknown: criteria.filter(c => rank.unknown.includes(criterionId(c))),
    usedNotFound: r.usedNotFound === true && criteria.some(c => c.key === 'condition' && c.value === 'used'),
    busy: Boolean(o.criteriaBusy), failed: Boolean(o.criteriaFailed),
  };
}
