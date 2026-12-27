// A picture on its grid, filled in by its investments.
//
// The canvas is behind the picture, and pixels behind the picture are never
// used (squares.js). Whatever shape the picture is, the grid stays the same
// square, so nothing shifts when it loads or is turned.
//
// Each grid is drawn once, when it comes near the screen, then scrolls as a flat
// image. Grids far away are emptied to save a phone's memory.
import React, { useEffect, useRef, useState } from "react";
import { colorOf, drawGrid, drawPixels, fillsFor, GRID, pictureBox } from "./squares";

const FILL_MS = 1400;
const HOLD_MS = 900; // how long a new investment stays in another color
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// `id`: the project's, which decides its color.
// `investments`: [{ key, amount }] oldest first, or null while they're loading.
export default function Work({ id, src, srcSet, sizes, alt, investments }) {
  const frame = useRef(null);
  const canvas = useRef(null);
  const known = useRef(null); // investments already on the grid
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
  useEffect(() => {
    const c = canvas.current;
    if (!near) { c.width = c.height = 0; return undefined; }
    if (!size) return undefined;
    const px = Math.round(size * Math.min(window.devicePixelRatio || 1, 2));
    c.width = c.height = px;
    const ctx = c.getContext("2d");
    drawGrid(ctx, px, css("--grid"));
    if ((src && !shape && !broken) || !investments) return undefined;

    const fills = fillsFor(investments, box);
    const color = css(`--fill-${colorOf(id) + 1}`);
    // One that arrives has to stand out from the ones already there.
    const move = css("--move") === color ? css("--ink") : css("--move");
    const draw = (f, color, from = 0, to = f.pixels.length) => drawPixels(ctx, px, f.pixels.slice(from, to), color);
    if (!known.current || still()) known.current = new Set(fills.map((f) => f.key));
    const arriving = fills.filter((f) => !known.current.has(f.key));
    fills.filter((f) => known.current.has(f.key)).forEach((f) => draw(f, color));
    // One that arrives off screen waits until its picture is in view.
    if (!arriving.length || !visible) return undefined;

    const done = arriving.map(() => 0);
    let start = null, running;
    const step = (now) => {
      start = start ?? now;
      const progress = Math.min(1, (now - start) / FILL_MS);
      arriving.forEach((f, i) => {
        const to = Math.ceil(f.pixels.length * progress);
        if (to > done[i]) { draw(f, move, done[i], to); done[i] = to; }
      });
      if (now - start < FILL_MS + HOLD_MS) { running = requestAnimationFrame(step); return; }
      arriving.forEach((f) => { draw(f, color); known.current.add(f.key); });
    };
    running = requestAnimationFrame(step);
    return () => cancelAnimationFrame(running);
  }, [near, visible, size, shape, broken, list]); // eslint-disable-line react-hooks/exhaustive-deps

  const share = (n) => `${(n / GRID) * 100}%`;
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
