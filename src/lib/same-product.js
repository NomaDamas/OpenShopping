// Same product, one card. Name first: the label read returns an identity key ("jinro chamisul fresh 360ml") that is the same
// from any angle; research names are compared when there is no key. Photo second: a look-alike only merges when the names agree
// (one name just lacks a word), never on its own; names that differ in flavour / variant / size are different products.

// Sizes / counts carry a unit ("360ml", "1.5l", "8pack", "x6"); a bare number is part of the name ("AirPods Pro 2", "PS5").
// Category words a reader may or may not add ("beer", "소주") never decide.
const SIZE_TOKEN = /^(\d+([.,]\d+)?(ml|l|g|kg|mg|oz|개|입|매|캔|병|팩|p|pcs|ea|구|롤|pack|packs|can|cans|bottle|bottles)|x\d+|\d+x)$/i;
const FILLER = new Set(['beer', 'lager', 'soju', 'wine', 'water', 'drink', 'beverage', 'noodles', 'noodle', 'ramen', 'snack', 'toothpaste', 'shampoo', 'juice', 'milk', 'coffee', 'tea', 'the', 'of', 'pack', 'packs', 'can', 'cans', 'bottle', 'bottles', '맥주', '소주', '음료', '라면', '치약', '샴푸', '우유', '커피', '차', '팩', '캔', '병', '묶음']);
export const tokensOf = x => String(x || '').toLowerCase().normalize('NFKC')
  .replace(/(\d)\s+(ml|l|g|kg|개|입|매|캔|병|팩|pack|packs|can|cans|bottle|bottles)(?![\p{L}])/giu, '$1$2')
  .split(/[^\p{L}\p{N}.]+/u).filter(w => w && w !== 'x');

/** Do two product names / identity keys name the same product? lookAlike: the photos match too. */
export function sameName(a, b, lookAlike = false) {
  const A = new Set(tokensOf(a)), B = new Set(tokensOf(b));
  if (!A.size || !B.size) return false;
  const sizesA = [...A].filter(w => SIZE_TOKEN.test(w)), sizesB = [...B].filter(w => SIZE_TOKEN.test(w));
  if (sizesA.length && sizesB.length && !sizesA.some(w => B.has(w))) return false;   // both name a size, and they differ
  const core = w => !SIZE_TOKEN.test(w) && !FILLER.has(w);
  const onlyA = [...A].filter(w => !B.has(w) && core(w)), onlyB = [...B].filter(w => !A.has(w) && core(w));
  const shared = [...A].filter(w => B.has(w) && core(w)).length;
  if (shared < 1) return false;
  if (!onlyA.length && !onlyB.length) return true;             // same words apart from a size / category word one read added
  if (onlyA.length && onlyB.length) return false;              // each has a word the other lacks: another flavour / variant
  return lookAlike && shared >= 2;                             // "참이슬" vs "참이슬 fresh": only when the photos match too
}

/** Photo signature: 8×8 colour grid of a box of the source canvas, brightness-normalised (unit vector). */
export function lookOf(src, b) {
  try {
    const c = document.createElement('canvas'); c.width = 8; c.height = 8;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, b.x * src.width, b.y * src.height, Math.max(1, b.width * src.width), Math.max(1, b.height * src.height), 0, 0, 8, 8);
    const d = x.getImageData(0, 0, 8, 8).data, f = [];
    for (let i = 0; i < d.length; i += 4) f.push(d[i], d[i + 1], d[i + 2]);
    return lookVector(f);
  } catch { return null; }
}
export function lookVector(f) { const m = f.reduce((a, v) => a + v, 0) / f.length, z = f.map(v => v - m), n = Math.hypot(...z) || 1; return z.map(v => v / n); }
/** Cosine similarity of two photo signatures (1 = same picture). */
export const lookSim = (a, b) => { if (!a || !b || a.length !== b.length) return 0; let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
export const LOOK_ALIKE = 0.86;
