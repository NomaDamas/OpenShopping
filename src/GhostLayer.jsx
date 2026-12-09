import React, { useEffect, useRef, useState } from 'react';
import { toScreen } from './lib/camera-scene.js';
import { intrinsics, worldDirection, projectDirection, edgePoint, watchOrientation, uncertainty } from './lib/gyro-world.js';
import { t, useLang } from './lib/i18n.js';
import { Halo } from './Glow.jsx';
import { createFrameMotion } from './lib/frame-motion.js';
import { smoothContoursPath } from './lib/smooth-path.js';

// Persistence on any phone, no WebXR needed. While an object is visually tracked, every point of its cut-out outline is
// turned into a world direction (refreshed each frame, which cancels gyro drift). When tracking is lost, or the user
// turns away, those directions are projected again with the current phone orientation: a soft outline is drawn
// on the plane where the object is, a small tag names it, and when it is outside the view an arrow points to it.
// Rotation only: walking changes parallax, so confidence decays with time (see uncertainty()).
// Without motion sensors (a laptop, or permission not given) the outline is held briefly then released cleanly so
// turning away never drags messy afterimages across the screen.
const HOLD_SECONDS = 3.5;
const MAX_POINTS = 96;
const thin = ring => ring.length <= MAX_POINTS ? ring : ring.filter((_, i) => i % Math.ceil(ring.length / MAX_POINTS) === 0);

export default function GhostLayer({ enabled, jobs, video, size, label, filter, onBreak }) {
  useLang();
  const pose = useRef(null), motion = useRef(null), [ghosts, setGhosts] = useState([]);
  if (!motion.current) motion.current = createFrameMotion();
  useEffect(() => { if (!enabled) { pose.current = null; return; } return watchOrientation(R => { pose.current = R; }); }, [enabled]);
  useEffect(() => {
    let raf = 0, last = 0;
    const loop = now => {
      raf = requestAnimationFrame(loop);
      if (now - last < 40 || !video.current?.videoWidth || !video.current?.videoHeight || !video.current.srcObject?.getVideoTracks?.().some(t => t.readyState === 'live' && t.enabled && !t.muted)) return; last = now;
      const sm = motion.current.update(video.current), R = pose.current; if (sm.event) onBreak?.(sm.event, !!R);
      const cam = intrinsics(60, size.width / Math.max(size.height, 1)), out = [];
      for (const o of jobs.current.values()) {
        if (o.position) {
          o.ghostCenter = null;
          const s = toScreen(o.position, size, video.current);
          o.screenRings = (s.contours?.length ? s.contours : [s.polygon]).map(thin); o.screenCenter = { x: s.x + s.width / 2, y: s.y + s.height / 2 };
          if (R) { o.worldDir = worldDirection(R, o.screenCenter, cam); o.worldRings = o.screenRings.map(r => r.map(p => worldDirection(R, p, cam))); }
          continue;
        }
        if (filter != null && o.id !== filter) continue;
        if (!R || !o.worldDir) {           // no sensors: the outline rides with the scene (frame-to-frame motion), so it leaves the screen when the camera pans away
          const held = o.lostAt ? (performance.now() - o.lostAt) / 1000 : 0;
          if (o.ghostMotionAt !== o.lostAt) { o.ghostMotionAt = o.lostAt; o.ghostMotion = { ...sm }; }
          if (!o.screenRings || held >= HOLD_SECONDS) continue;
          const vw = video.current.videoWidth, vh = video.current.videoHeight, k = Math.max(size.width / vw, size.height / vh);
          const dx = (sm.x - o.ghostMotion.x) * vw * k / size.width, dy = (sm.y - o.ghostMotion.y) * vh * k / size.height;
          const rings = o.screenRings.map(r => r.map(p => ({ x: p.x + dx, y: p.y + dy })));
          const c = { x: o.screenCenter.x + dx, y: o.screenCenter.y + dy };
          const inView = rings.some(r => r.some(p => p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1));
          o.ghostCenter = inView ? c : null;
          if (inView) out.push({ o, center: { ...c, inView }, age: held, rings, inView, edge: null, angle: 0 });   // off screen without sensors: nothing to draw
          continue;
        }
        const center = projectDirection(R, o.worldDir, cam);
        o.ghostCenter = center.inView && !center.behind ? { x: center.x, y: center.y } : null;   // where the lost object should be now: seed for re-segmentation
        const age = o.lostAt ? (performance.now() - o.lostAt) / 1000 : 0;
        // Outline: project each stored direction; points behind the lens are skipped.
        const rings = (o.worldRings || []).map(r => r.map(d => projectDirection(R, d, cam))).filter(r => r.length > 2 && r.every(p => !p.behind));
        out.push({ o, center, age, rings, inView: center.inView || rings.some(r => r.some(p => p.inView)), edge: center.inView ? null : edgePoint(center), angle: center.edge });
      }
      setGhosts(prev => prev.length === 0 && out.length === 0 ? prev : out);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [enabled, size.width, size.height, filter]);
  if (!ghosts.length) return null;
  const path = rings => smoothContoursPath(rings);
  return <>
    <svg className="contours ghost cutout-outline" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
      {ghosts.filter(g => g.inView && g.rings.length).map(g => <g key={g.o.id} style={{ opacity: uncertainty(g.age).opacity }}><Halo d={path(g.rings)} strong={.8} /></g>)}
    </svg>
    <div className="ghost-layer" aria-label={t('ghost.aria')}>
      {ghosts.map(({ o, center, age, inView, edge, angle }) => inView
        ? <div key={o.id} className="ghost-tag" style={{ left: center.x * size.width, top: center.y * size.height, opacity: uncertainty(age).opacity }} data-object-id={o.id}><span>{label(o)}</span></div>
        : <div key={o.id} className="ghost-arrow" style={{ left: edge.x * size.width, top: edge.y * size.height }} data-object-id={o.id}><b style={{ transform: `rotate(${-angle}rad)` }}>➤</b><span>{label(o)}</span></div>)}
    </div>
  </>;
}
