// The engraved lines around a project, thickened by its investments.
//
// A work starts among hairlines. What it receives swells them, until FULL makes
// them solid. The scale is fixed, not a ranking: a project never loses any
// because another one received more.
//   amount       how much ink the investment adds: its share of FULL is the
//                share of the frame it covers
//   transaction  where the swelling spreads out from
// A project is one color throughout, decided by its own id.
//
// Nothing here is random. The same investments around the same picture always
// draw the same lines, on any screen. No ink is ever spent behind the picture,
// so nothing can cover it, and all of it can be seen.
//
// Never use this on the Feed: a pattern made from an author or their wallet
// would show who is posting.

export const FULL = 20000; // CritCoin that makes the lines solid
export const UNITS = 32; // the frame is this many units on a side
const MARGIN = 4; // units always kept clear on every side of the picture
const LINES = 54; // from the top of the frame to the bottom
const SPILL = 4; // more above and below, because the lines aren't straight
const COLS = 2 * UNITS; // places along a line where its thickness is set
const SPREAD = 2.2; // how far a swelling reaches: more is wider and thinner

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

// The units set aside for a picture of this shape, in the middle of the frame.
export function pictureBox({ w, h }) {
  const room = UNITS - 2 * MARGIN;
  const fit = Math.min(room / w, room / h);
  const cols = Math.max(1, Math.round(w * fit));
  const rows = Math.max(1, Math.round(h * fit));
  return { x: Math.floor((UNITS - cols) / 2), y: Math.floor((UNITS - rows) / 2), w: cols, h: rows };
}

// How the lines flow: every work is ruled the same way. x and y run from 0 to 1.
const TURN = 2 * Math.PI;
const flow = (x, y) => y + 0.03 * Math.sin(TURN * (0.8 * x + 0.35 * y) + 0.6) + 0.014 * Math.sin(TURN * (1.7 * x - 0.6 * y) + 2.1);

// Each place on each line: where it is, how much room it has before the next
// line, and how much of that room can be seen around the picture.
const PLACES = [];
for (let i = -SPILL; i < LINES + SPILL; i++) {
  for (let j = 0; j < COLS; j++) {
    const x = (j + 0.5) / COLS;
    const top = flow(x, i / LINES);
    PLACES.push({ x, top, room: flow(x, (i + 1) / LINES) - top });
  }
}
const overlap = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));
function seen({ x, top, room }, box) {
  const inFrame = overlap(top, top + room, 0, 1);
  const beside = x * UNITS < box.x || x * UNITS > box.x + box.w;
  return beside ? inFrame : inFrame - overlap(top, top + room, box.y / UNITS, (box.y + box.h) / UNITS);
}

// The thickest a line can be, by how much of FULL has been received. A gap stays
// between the lines until the work is nearly there, so only FULL looks solid.
const thickest = (share) => 0.8 + 0.2 * share ** 3;

// `investments`: [{ key, amount }], oldest first. `key` is the transaction hash,
// or the ledger row's id when it has none. Returns { key, ink } for each: how
// much it thickens the line at each place, as a share of the room there. What
// doesn't fit there goes further out.
export function fillsFor(investments, box) {
  // Flat arrays and plain loops: a phone does this while scrolling.
  const count = PLACES.length;
  const weight = Float64Array.from(PLACES, (p) => seen(p, box));
  const all = weight.reduce((a, b) => a + b, 0);
  const open = PLACES.filter((p, k) => weight[k] > p.room / 2);
  const inked = new Float64Array(count);
  const pull = new Float64Array(count);
  let received = 0;
  return investments.map(({ key, amount }) => {
    const before = Math.min(received, FULL);
    received += amount;
    const share = Math.min(received, FULL) / FULL;
    const add = (share - before / FULL) * all;
    const most = thickest(share);
    const ink = new Float64Array(count);
    if (add <= 0) return { key, ink };
    const from = open[Math.floor(digit(String(key)) * open.length)];
    const reach = (SPREAD * add) / COLS;
    for (let k = 0; k < count; k++) {
      const [x, y] = [PLACES[k].x - from.x, PLACES[k].top - from.top];
      const near = 1 / (1 + (x * x + y * y) / reach);
      pull[k] = near * near * near * near;
    }
    // The strength that spends exactly this amount.
    let [low, high] = [-10, 80];
    for (let n = 0; n < 32; n++) {
      const mid = (low + high) / 2;
      const strength = Math.exp(mid);
      let spent = 0;
      for (let k = 0; k < count; k++) spent += weight[k] * Math.min(most - inked[k], strength * pull[k]);
      if (spent < add) low = mid; else high = mid;
    }
    const strength = Math.exp(high);
    for (let k = 0; k < count; k++) {
      ink[k] = Math.min(most - inked[k], strength * pull[k]);
      inked[k] += ink[k];
    }
    return { key, ink };
  });
}

// `size` is the canvas's width in its own pixels; `ink` as above.
function trace(ctx, size, thickness) {
  ctx.beginPath();
  for (let start = 0; start < PLACES.length; start += COLS) {
    const edge = (j, side) => {
      const p = PLACES[start + j];
      const half = thickness(start + j, p.room * size) / 2;
      return (p.top + p.room / 2) * size + side * half;
    };
    ctx.moveTo(0, edge(0, -1));
    for (let j = 0; j < COLS; j++) ctx.lineTo(PLACES[j].x * size, edge(j, -1));
    ctx.lineTo(size, edge(COLS - 1, -1));
    ctx.lineTo(size, edge(COLS - 1, 1));
    for (let j = COLS - 1; j >= 0; j--) ctx.lineTo(PLACES[j].x * size, edge(j, 1));
    ctx.lineTo(0, edge(0, 1));
    ctx.closePath();
  }
  ctx.fill();
}

export function drawHairlines(ctx, size, color) {
  const line = Math.max(1, size / 650);
  ctx.fillStyle = color;
  trace(ctx, size, () => line);
}

export function drawInk(ctx, size, ink, color, box) {
  const u = size / UNITS;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, size, size);
  ctx.rect(box.x * u, box.y * u, box.w * u, box.h * u);
  ctx.clip("evenodd");
  ctx.fillStyle = color;
  trace(ctx, size, (k, room) => {
    const width = ink[k] * room;
    if (width < 0.8) return (width * width) / 0.8; // thinner would break into dashes
    return width + 1.5 * Math.max(0, ink[k] - 0.94) / 0.06; // solid lines overlap, so no light shows between them
  });
  ctx.restore();
}
