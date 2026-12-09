export function clamp01(value) { return Math.max(0, Math.min(1, value)); }
export function normalizePolygon(points) {
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0, polygon: [] };
  const xs = points.map((point) => clamp01(point.x));
  const ys = points.map((point) => clamp01(point.y));
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), polygon: points.map((point) => ({ x: clamp01(point.x), y: clamp01(point.y) })) };
}
export function overlayPlacement(anchor, cardSize = { width: 190, height: 150 }) {
  const side = anchor.x > 0.62 ? 'left' : 'right';
  const cardWidth = cardSize.width / 480;
  const x = side === 'right' ? clamp01(Math.min(anchor.x + 0.08, 1 - cardWidth - 0.02)) : clamp01(Math.max(anchor.x - cardWidth - 0.08, 0.02));
  return { side, x, y: clamp01(Math.min(Math.max(anchor.y - 0.08, 0.12), 0.72)), cardSize };
}
export function cropDataUrl(video, selection) {
  const canvas = document.createElement('canvas');
  const width = video.videoWidth || 480;
  const height = video.videoHeight || 900;
  const sx = Math.max(0, Math.floor(selection.x * width));
  const sy = Math.max(0, Math.floor(selection.y * height));
  const sw = Math.max(1, Math.floor(selection.width * width));
  const sh = Math.max(1, Math.floor(selection.height * height));
  canvas.width = sw; canvas.height = sh;
  canvas.getContext('2d')?.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
  return canvas.toDataURL('image/jpeg', .78);
}
export function coverTransform(viewport, media) {
  const scale = Math.max(viewport.width / media.width, viewport.height / media.height);
  const rendered = { width: media.width * scale, height: media.height * scale };
  return { scale, offsetX: (rendered.width - viewport.width) / 2, offsetY: (rendered.height - viewport.height) / 2 };
}
export function screenToMediaSelection(selection, viewport, media) {
  const transform = coverTransform(viewport, media);
  const sx = selection.x * viewport.width + transform.offsetX;
  const sy = selection.y * viewport.height + transform.offsetY;
  const sw = selection.width * viewport.width;
  const sh = selection.height * viewport.height;
  const polygon = (selection.polygon || []).map((point) => ({ x: clamp01((point.x * viewport.width + transform.offsetX) / renderedWidth(media, transform.scale)), y: clamp01((point.y * viewport.height + transform.offsetY) / renderedHeight(media, transform.scale)) }));
  return { x: clamp01(sx / renderedWidth(media, transform.scale)), y: clamp01(sy / renderedHeight(media, transform.scale)), width: clamp01(sw / renderedWidth(media, transform.scale)), height: clamp01(sh / renderedHeight(media, transform.scale)), polygon };
}
export function cropLocalSelection(mediaSelection, polygon = []) {
  const width = Math.max(mediaSelection.width, 0.0001);
  const height = Math.max(mediaSelection.height, 0.0001);
  const result = { x: 0, y: 0, width: 1, height: 1 };
  if (polygon.length >= 3) result.polygon = polygon.map((point) => ({ x: clamp01((point.x - mediaSelection.x) / width), y: clamp01((point.y - mediaSelection.y) / height) }));
  return result;
}
function renderedWidth(media, scale) { return media.width * scale; }
function renderedHeight(media, scale) { return media.height * scale; }

/** A drawn stroke either goes around an object (a closed loop with real area inside) or is rubbed over it (anything else).
 *  -> { loop: true } or { loop: false, points } with at most `max` points spread evenly along the stroke. */
export function readStroke(path, max = 12) {
  const xs = path.map(p => p.x), ys = path.map(p => p.y), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), a = path[0], b = path.at(-1);
  let area = 0, length = 0; const at = [0];
  for (let i = 0; i < path.length; i++) { const p = path[i], q = path[(i + 1) % path.length]; area += p.x * q.y - q.x * p.y; if (i) { length += Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y); at.push(length); } }
  if (Math.hypot(a.x - b.x, a.y - b.y) < .3 * Math.hypot(w, h) && Math.abs(area) / 2 > .45 * w * h) return { loop: true };
  const n = Math.min(max, Math.max(2, path.length)), points = []; let j = 0;
  for (let i = 0; i < n; i++) { const d = length * i / (n - 1); while (j < path.length - 1 && at[j] < d) j++; points.push({ x: Math.min(1, Math.max(0, path[j].x)), y: Math.min(1, Math.max(0, path[j].y)) }); }
  return { loop: false, points };
}
