import React from 'react';

/**
 * Rounded phone-bezel rainbow gradient (pure Gaussian-blurred rounded SVG perimeter — zero hard edges on any browser/WKWebView).
 * - Always mounted for smooth fade-in / fade-out.
 * - working: 2x thick luminous rainbow hugging the rounded phone bezel, humming at 3x frequency (~0.85s hum, 1.5s color spin).
 * - listening: thickness & brightness dynamically pulse along the rounded phone walls with voice loudness (`amp`, 0..1).
 */
const viewport = () => ({ w: Math.max(200, Math.round(window.innerWidth || 390)), h: Math.max(300, Math.round(window.innerHeight || 844)) });
export default function EdgeAura({ state = 'idle', amp = 0 }) {
  // Match the drawing to the real screen so the 48px corner radius stays circular on every phone (not stretched).
  const [vb, setVb] = React.useState(() => typeof window === 'undefined' ? { w: 390, h: 844 } : viewport());
  React.useEffect(() => { const on = () => setVb(viewport()); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  const level = state === 'listening' ? Math.max(0, Math.min(1, Number(amp) || 0)) : 0;
  // 2x thicker than the previous 18px wall: ~36px visible soft bloom when working, expanding to ~68px with voice loudness.
  const strokeW = state === 'listening' ? 32 + level * 42 : 38;
  const blurPx = state === 'listening' ? 16 + level * 8 : 17;
  const style = {
    '--amp': level.toFixed(3),
    '--blur': `${blurPx.toFixed(1)}px`,
  };
  return (
    <div className={`edge-aura ${state}`} style={style} aria-hidden="true">
      <div className="bezel-blur">
        <svg className="bezel-svg" viewBox={`0 0 ${vb.w} ${vb.h}`} preserveAspectRatio="none">
          <defs>
            <linearGradient id="bezelGradA" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#a974ff" />
              <stop offset="28%" stopColor="#5ce1e6" />
              <stop offset="56%" stopColor="#ff9fd6" />
              <stop offset="82%" stopColor="#ff6ec7" />
              <stop offset="100%" stopColor="#6c8cff" />
            </linearGradient>
            <linearGradient id="bezelGradB" x1="100%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#ff6ec7" />
              <stop offset="33%" stopColor="#6c8cff" />
              <stop offset="66%" stopColor="#5ce1e6" />
              <stop offset="100%" stopColor="#ff9fd6" />
            </linearGradient>
          </defs>
          <rect className="bezel-stroke a" x="0" y="0" width={vb.w} height={vb.h} rx="48" ry="48" fill="none" stroke="url(#bezelGradA)" strokeWidth={strokeW.toFixed(1)} />
          <rect className="bezel-stroke b" x="0" y="0" width={vb.w} height={vb.h} rx="48" ry="48" fill="none" stroke="url(#bezelGradB)" strokeWidth={(strokeW * 0.85).toFixed(1)} />
        </svg>
      </div>
    </div>
  );
}
