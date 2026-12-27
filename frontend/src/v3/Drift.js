// Pale clouds of large pixels drifting behind the page: the original design's
// soft color blobs, made digital. Decoration only. It uses no data, and it stays
// paler, larger and slower than the pixels an investment fills in, and out of
// their grids, so it can't be mistaken for one. Never on Admin.
//
// The canvas has one real pixel for each block and the browser enlarges it, so
// a phone has about a thousand pixels to draw, ten times a second.
import React, { useEffect, useRef } from "react";
import { TILE } from "./squares";

const BLOCK = 16; // css pixels
const EVERY_MS = 100;
// Where each cloud wanders: how many seconds a trip across and down takes, where
// it begins, and its size as a share of the longer side of the screen.
const CLOUDS = [
  { color: "--drift-1", across: 97, down: 131, from: 0.1, size: 0.42 },
  { color: "--drift-2", across: 139, down: 89, from: 2.4, size: 0.34 },
  { color: "--drift-3", across: 113, down: 157, from: 4.3, size: 0.38 }
];

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function draw(ctx, w, h, colors, seconds) {
  const image = ctx.createImageData(w, h);
  const reach = Math.max(w, h);
  const clouds = CLOUDS.map((c) => ({
    x: w * (0.5 + 0.5 * Math.sin((seconds / c.across) * 2 * Math.PI + c.from)),
    y: h * (0.5 + 0.5 * Math.cos((seconds / c.down) * 2 * Math.PI + c.from * 1.7)),
    r: c.size * reach
  }));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let most = 0, which = 0;
      clouds.forEach((c, i) => {
        const strength = 1 - Math.hypot(x - c.x, y - c.y) / c.r;
        if (strength > most) { most = strength; which = i; }
      });
      // Each block fades in and out as the cloud's edge passes, instead of blinking.
      const shown = Math.max(0, Math.min(1, (most * 1.1 - TILE[(y % 8) * 8 + (x % 8)]) * 6));
      if (shown) image.data.set([...colors[which], Math.round(shown * 255)], (y * w + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
}

export default function Drift() {
  const canvas = useRef(null);
  useEffect(() => {
    const c = canvas.current;
    const ctx = c.getContext("2d");
    const root = getComputedStyle(document.documentElement);
    const colors = CLOUDS.map(({ color }) => rgb(root.getPropertyValue(color).trim()));
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer = null;
    const tick = () => draw(ctx, c.width, c.height, colors, performance.now() / 1000);
    const fit = () => {
      c.width = Math.ceil(c.clientWidth / BLOCK);
      c.height = Math.ceil(c.clientHeight / BLOCK);
      if (!calm.matches && c.width && c.height) tick();
    };
    const run = () => {
      clearInterval(timer);
      if (calm.matches) ctx.clearRect(0, 0, c.width, c.height);
      else if (!document.hidden) timer = setInterval(tick, EVERY_MS);
    };
    const resize = new ResizeObserver(fit);
    resize.observe(c);
    run();
    document.addEventListener("visibilitychange", run);
    calm.addEventListener?.("change", run); // older iPhones can't listen
    return () => {
      clearInterval(timer);
      resize.disconnect();
      document.removeEventListener("visibilitychange", run);
      calm.removeEventListener?.("change", run);
    };
  }, []);
  return <canvas className="drift" ref={canvas} aria-hidden="true" />;
}
