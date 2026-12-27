// Fine engraved lines flowing across the page behind everything, swelling where
// one of three pale clouds passes: the original design's soft color blobs, as
// line work. Decoration only. It uses no data, and it stays paler and slower than
// the lines an investment thickens, and out of their frames, so it can't be
// mistaken for one. Never on Admin.
//
// The canvas is fixed to the screen, so scrolling never moves the lines. On a
// phone they also hold still until the scrolling stops, which leaves the phone
// nothing to draw meanwhile. The lines themselves never move: only their
// thickness changes, too slowly to see it happen.
import React, { useEffect, useRef } from "react";

const EVERY_MS = 125;
const SETTLE_MS = 250; // after the last scroll
const GAP = 6; // css pixels from one line to the next
const STEP = 24; // css pixels between the places where a line's thickness is set
const HAIR = 0.7; // css pixels, where there is no cloud
const SWELL = 0.45; // of the gap, at the middle of a cloud
// Where each cloud wanders: how many seconds a trip across and down takes, where
// it begins, and its size as a share of the longer side of the screen.
const CLOUDS = [
  { color: "--drift-1", across: 97, down: 131, from: 0.1, size: 0.42 },
  { color: "--drift-2", across: 139, down: 89, from: 2.4, size: 0.34 },
  { color: "--drift-3", across: 113, down: 157, from: 4.3, size: 0.38 }
];
const BEND = 46; // how far a line strays from straight
const flow = (x, y) => y + BEND * Math.sin(x / 210 + y / 330) + 0.4 * BEND * Math.sin(x / 97 - y / 260 + 2);

function draw(ctx, w, h, scale, colors, seconds) {
  const reach = Math.max(w, h);
  const clouds = CLOUDS.map((c) => ({
    x: w * (0.5 + 0.5 * Math.sin((seconds / c.across) * 2 * Math.PI + c.from)),
    y: h * (0.5 + 0.5 * Math.cos((seconds / c.down) * 2 * Math.PI + c.from * 1.7)),
    r: c.size * reach
  }));
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = colors[0];
  ctx.fillRect(0, 0, w, h);
  clouds.forEach((c, i) => {
    if (!i) return;
    const tint = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.r);
    tint.addColorStop(0, colors[i]);
    tint.addColorStop(0.5, colors[i]);
    tint.addColorStop(1, `${colors[i]}00`);
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, w, h);
  });

  // Keep that color only where there is a line.
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = "#000"; // solid: only the shape counts
  ctx.beginPath();
  const last = Math.ceil(w / STEP);
  for (let row = -2 * BEND; row < h + 2 * BEND; row += GAP) {
    const lower = [];
    for (let i = 0; i <= last; i++) {
      const x = i * STEP;
      const y = flow(x, row);
      let most = 0;
      for (const c of clouds) most = Math.max(most, 1 - Math.hypot(x - c.x, y - c.y) / c.r);
      const half = (HAIR + SWELL * GAP * most) / 2;
      if (i) ctx.lineTo(x, y - half); else ctx.moveTo(x, y - half);
      lower.push(x, y + half);
    }
    for (let i = lower.length - 2; i >= 0; i -= 2) ctx.lineTo(lower[i], lower[i + 1]);
    ctx.closePath();
  }
  ctx.fill();
}

export default function Drift() {
  const canvas = useRef(null);
  useEffect(() => {
    const c = canvas.current;
    const ctx = c.getContext("2d");
    const root = getComputedStyle(document.documentElement);
    const colors = CLOUDS.map(({ color }) => root.getPropertyValue(color).trim());
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    const touch = window.matchMedia("(pointer: coarse)").matches;
    let timer = null;
    let scrolled = -SETTLE_MS;
    let size = null; // { w, h, scale }
    const paint = () => { if (size) draw(ctx, size.w, size.h, size.scale, colors, performance.now() / 1000); };
    const tick = () => { if (!touch || performance.now() - scrolled > SETTLE_MS) paint(); };
    const fit = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      size = c.clientWidth && c.clientHeight ? { w: c.clientWidth, h: c.clientHeight, scale } : null;
      c.width = Math.round(c.clientWidth * scale);
      c.height = Math.round(c.clientHeight * scale);
      paint();
    };
    // With reduced motion the lines are drawn once and stay as they are.
    const run = () => {
      clearInterval(timer);
      if (!calm.matches && !document.hidden) timer = setInterval(tick, EVERY_MS);
    };
    const onScroll = () => { scrolled = performance.now(); };
    const resize = new ResizeObserver(fit);
    resize.observe(c);
    run();
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", run);
    calm.addEventListener?.("change", run); // older iPhones can't listen
    return () => {
      clearInterval(timer);
      resize.disconnect();
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", run);
      calm.removeEventListener?.("change", run);
    };
  }, []);
  return <canvas className="drift" ref={canvas} aria-hidden="true" />;
}
