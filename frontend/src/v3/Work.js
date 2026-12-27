// A picture among engraved lines, thickened by its investments.
//
// The canvas is behind the picture, and no ink is spent there (lines.js).
// Whatever shape the picture is, the frame stays the same square, so nothing
// shifts when it loads or is turned.
//
// Each frame is drawn once, when it comes near the screen, at the screen's own
// resolution, then scrolls as a flat image, so its lines can't shimmer. Frames
// far away are emptied to save a phone's memory.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { colorOf, drawHairlines, drawInk, fillsFor, pictureBox, UNITS } from "./lines";

const FILL_MS = 1400;
const HOLD_MS = 900; // how long a new investment stays in another color
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// `id`: the project's, which decides its color.
// `investments`: [{ key, amount }] oldest first, or null while they're loading.
export default function Work({ id, src, srcSet, sizes, alt, investments }) {
  const frame = useRef(null);
  const canvas = useRef(null);
  const known = useRef(null); // investments already drawn
  const [size, setSize] = useState(0);
  const [shape, setShape] = useState(null); // the picture's own { w, h }
  const [near, setNear] = useState(false);
  const [visible, setVisible] = useState(false);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    const resize = new ResizeObserver(([e]) => setSize(e.contentRect.width));
    const around = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: "1200px 0px" });
    const inside = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.35 });
    const watching = [resize, around, inside];
    watching.forEach((o) => o.observe(frame.current));
    return () => watching.forEach((o) => o.disconnect());
  }, []);
  useEffect(() => { setBroken(false); }, [src]);

  const box = pictureBox(shape || { w: 1, h: 1 });
  const list = JSON.stringify(investments);
  // Worked out once, when it's first near the screen, not each time it passes.
  const wanted = useRef(false);
  wanted.current = wanted.current || near;
  const ready = wanted.current && Boolean(investments) && (!src || Boolean(shape) || broken);
  const fills = useMemo(() => (ready ? fillsFor(investments, box) : null), [ready, list, box.x, box.y, box.w, box.h]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const c = canvas.current;
    if (!near) { c.width = c.height = 0; return undefined; }
    if (!size) return undefined;
    const px = Math.round(size * Math.max(2, Math.min(window.devicePixelRatio || 1, 3)));
    c.width = c.height = px;
    const ctx = c.getContext("2d");
    const hair = css("--grid");
    drawHairlines(ctx, px, hair);
    if (!fills) return undefined;

    const color = css(`--fill-${colorOf(id) + 1}`);
    // One that arrives has to stand out from the ones already there.
    const move = css("--move") === color ? css("--ink") : css("--move");
    if (!known.current || still()) known.current = new Set(fills.map((f) => f.key));
    const arriving = fills.filter((f) => !known.current.has(f.key));
    const settled = new Float64Array(fills[0]?.ink.length || 0);
    fills.forEach((f) => { if (known.current.has(f.key)) f.ink.forEach((n, k) => { settled[k] += n; }); });
    if (fills.length) drawInk(ctx, px, settled, color, box);
    // One that arrives off screen waits until its picture is in view.
    if (!arriving.length || !visible) return undefined;

    // The lines swell in the other color, under the ink already there, then
    // all of it becomes the work's own.
    const swollen = (progress) => settled.map((n, k) => n + progress * arriving.reduce((sum, f) => sum + f.ink[k], 0));
    const redraw = (progress, tint) => {
      ctx.clearRect(0, 0, px, px);
      drawHairlines(ctx, px, hair);
      drawInk(ctx, px, swollen(progress), tint, box);
      if (tint !== color) drawInk(ctx, px, settled, color, box);
    };
    let start = null, running, held = false;
    const step = (now) => {
      start = start ?? now;
      const progress = Math.min(1, (now - start) / FILL_MS);
      if (!held) redraw(progress, move);
      held = progress === 1;
      if (now - start < FILL_MS + HOLD_MS) { running = requestAnimationFrame(step); return; }
      redraw(1, color);
      arriving.forEach((f) => known.current.add(f.key));
    };
    running = requestAnimationFrame(step);
    return () => cancelAnimationFrame(running);
  }, [near, visible, size, fills]); // eslint-disable-line react-hooks/exhaustive-deps

  const share = (n) => `${(n / UNITS) * 100}%`;
  return (
    <div className="work" ref={frame}>
      <canvas ref={canvas} aria-hidden="true" />
      {broken ? <p className="missing">Image not available</p> : src && (
        <img
          src={src} srcSet={srcSet} sizes={sizes} alt={alt} loading="lazy" decoding="async"
          style={{ left: share(box.x), top: share(box.y), width: share(box.w), height: share(box.h) }}
          onLoad={(e) => setShape({ w: e.target.naturalWidth, h: e.target.naturalHeight })}
          onError={() => setBroken(true)}
        />
      )}
    </div>
  );
}
