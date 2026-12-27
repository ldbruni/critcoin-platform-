// The grid around a project, filled in by its investments.
//
// The more a project receives, the more of its grid is filled, until FULL makes
// it solid. The scale is fixed, not a ranking: a project never loses any
// because another one received more.
//   amount       how much of the grid the investment fills
//   transaction  where it spreads out from
// A project is one color throughout, decided by its own id.
//
// Nothing here is random. The same investments around the same picture always
// fill the same pixels, on any screen. Pixels behind the picture are never used,
// so nothing can cover it.
//
// Never use this on the Feed: a pattern made from an author or their wallet
// would show who is posting.

export const FULL = 20000; // CritCoin that fills a grid completely
export const GRID = 32; // squares on a side
const PIXELS = 64; // pixels on a side: each square is 2 by 2
const PER = PIXELS / GRID;
const MARGIN = 4; // squares always kept clear on every side of the picture
const SCATTER = 1.5; // how far each one breaks up at its edges

// The order an 8 by 8 tile fills in to look evenly grey at every step (a Bayer
// matrix, from 0 to 1). It is what breaks the edges up into dots.
export const TILE = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21
].map((n) => n / 64);

// A well-mixed number from 0 to 1 out of any string.
function digit(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

// Which of the three colors a project is: 0, 1 or 2.
export const colorOf = (id) => Math.floor(digit(String(id)) * 3);

// The squares set aside for a picture of this shape, in the middle of the grid.
export function pictureBox({ w, h }) {
  const room = GRID - 2 * MARGIN;
  const fit = Math.min(room / w, room / h);
  const cols = Math.max(1, Math.round(w * fit));
  const rows = Math.max(1, Math.round(h * fit));
  return { x: Math.floor((GRID - cols) / 2), y: Math.floor((GRID - rows) / 2), w: cols, h: rows };
}

// `investments`: [{ key, amount }], oldest first. `key` is the transaction hash,
// or the ledger row's id when it has none. Returns { key, pixels: [[x, y], ...] }
// for each, in the order they fill.
export function fillsFor(investments, box) {
  const all = [];
  for (let y = 0; y < PIXELS; y++) {
    for (let x = 0; x < PIXELS; x++) {
      const [sx, sy] = [Math.floor(x / PER), Math.floor(y / PER)];
      if (sx < box.x || sx >= box.x + box.w || sy < box.y || sy >= box.y + box.h) all.push([x, y]);
    }
  }
  let empty = all;
  let received = 0;
  return investments.map(({ key, amount }) => {
    const before = Math.round((Math.min(received, FULL) / FULL) * all.length);
    received += amount;
    const after = Math.round((Math.min(received, FULL) / FULL) * all.length);
    const count = after - before;
    const [cx, cy] = all[Math.floor(digit(String(key)) * all.length)];
    const reach = SCATTER * Math.sqrt(count);
    const ranked = empty
      .map((p) => [Math.hypot(p[0] - cx, p[1] - cy) + reach * TILE[(p[1] % 8) * 8 + (p[0] % 8)], p])
      .sort((a, b) => a[0] - b[0])
      .map(([, p]) => p);
    empty = ranked.slice(count);
    return { key, pixels: ranked.slice(0, count) };
  });
}

// `size` is the canvas's width in its own pixels.
export function drawGrid(ctx, size, color) {
  ctx.fillStyle = color;
  const line = Math.max(1, Math.round(size / 1000));
  for (let i = 0; i <= GRID; i++) {
    const at = Math.min(size - line, Math.round((i * size) / GRID));
    ctx.fillRect(at, 0, line, size);
    ctx.fillRect(0, at, size, line);
  }
}

export function drawPixels(ctx, size, pixels, color) {
  const at = (n) => Math.round((n * size) / PIXELS);
  ctx.fillStyle = color;
  for (const [x, y] of pixels) ctx.fillRect(at(x), at(y), at(x + 1) - at(x), at(y + 1) - at(y));
}
