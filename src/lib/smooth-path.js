// Convert a closed polygon ring into a smooth organic rounded SVG path (quadratic Bézier midpoint spline).
// Eliminates sharp pointy corners from SAM / Vision masks while preserving the starting `M<x> <y>` and closing `Z`.

function simplifyRing(ring, minDist = 0.006) {
  if (!Array.isArray(ring) || ring.length <= 4) return ring || [];
  const out = [ring[0]];
  for (let i = 1; i < ring.length; i++) {
    const prev = out[out.length - 1], cur = ring[i];
    if (Math.hypot(cur.x - prev.x, cur.y - prev.y) >= minDist) out.push(cur);
  }
  if (out.length > 3 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < minDist * 0.6) {
    out.pop();
  }
  return out.length >= 3 ? out : ring;
}

const f = n => Number(n.toFixed(4));

/** Closed quadratic Bézier spline through edge midpoints: every vertex becomes a smooth rounded curve. */
export function smoothRingPath(ring) {
  const pts = simplifyRing(ring);
  const n = pts.length;
  if (n < 3) return '';
  const m0x = (pts[n - 1].x + pts[0].x) * 0.5;
  const m0y = (pts[n - 1].y + pts[0].y) * 0.5;
  let d = `M${f(m0x)} ${f(m0y)}`;
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    const mx = (p.x + q.x) * 0.5, my = (p.y + q.y) * 0.5;
    d += ` Q${f(p.x)} ${f(p.y)} ${f(mx)} ${f(my)}`;
  }
  return d + 'Z';
}

export function smoothContoursPath(rings) {
  if (!Array.isArray(rings)) return '';
  return rings.map(smoothRingPath).filter(Boolean).join(' ');
}
