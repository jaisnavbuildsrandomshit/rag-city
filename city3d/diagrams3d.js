// city3d/diagrams3d.js — the slide diagrams as real objects standing in the city.
//
// export createDiagrams3D({ scene }) -> { show(slide, step, anchor), update(dt), dispose(), has(n), audit(n) }
//   anchor = { position:[x,y,z], facing:[x,y,z], width? }  centre of the diagram in open air, the
//            direction from there toward the camera, and an optional width in metres (default 20).
//
// Every diagram stands on a dark glass display panel 20 units wide. Everything is laid out flat on
// the panel plane on a grid; depth is only used for meaning (a selected passage lifts forward).
// Labels are big plates that sit well in front of every solid of their own diagram, so nothing of
// the diagram can ever clip them, while the city can still hide the whole diagram.
//
// Cost: only the active diagram exists. Solids are three InstancedMeshes (boxes, cones, balls), plus
// one panel and one sprite per label. No lights, no shadows, no per-frame allocation.
//
// Colour carries one meaning everywhere: blue = query, amber = retrieved evidence,
// violet = agent and its decisions, red = a miss, white/grey = everything else.

import * as THREE from 'three';

const Q = 0x3ab4ff;      // query
const E = 0xffbe33;      // retrieved evidence
const A = 0xb184ff;      // agent
const W = 0xeef3fb;      // plain object
const M = 0x8291ab;      // stored, not selected
const R = 0xff5d5d;      // a miss
const INK = 0x0b121e;
const DARK = 0x2a3752;   // text lines on a card
const ACCENT = 0xffd27a; // panel border

const PW = 20;           // panel width, design units (diagrams are authored 20 wide)
const DEFAULT_W = 20;    // metres
const DIM = 0.5;         // brightness of an earlier demo stage
const CAP = 1.3;         // cap height of every label, design units (about 1.3 m on a 20 m panel)
const NAME_PX = 76;
const PX = CAP / (NAME_PX * 0.7);   // design units per label-canvas pixel
const PLATE_H = 92;                  // label canvas height, px
const TITLE_SIZE = 0.62;             // the panel title is a smaller header
const LABEL_Z = 2.4;                 // labels float this far forward of the panel
const FONT = `700 ${NAME_PX}px "Segoe UI", system-ui, sans-serif`;

const BOX = 0;
const CONE = 1;
const BALL = 2;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
const backOut = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

/* ---------- shared geometry: face shading is baked, so no lights are needed ---------- */

function shaded(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  const normal = g.getAttribute('normal');
  const colour = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i++) {
    const v = Math.min(1, Math.max(0.3,
      0.4 + 0.6 * Math.max(0, normal.getZ(i)) + 0.4 * Math.max(0, normal.getY(i)) +
      0.1 * Math.max(0, normal.getX(i))));
    colour[i * 3] = colour[i * 3 + 1] = colour[i * 3 + 2] = v;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colour, 3));
  return g;
}

/* ---------- storyboard recorder ---------- */

function recorder(h) {
  const items = [];
  const labels = [];
  const pulses = [];
  let step = 0;
  let lit = null;
  let always = false;

  function add(kind, o) {
    const it = {
      kind, from: step, lit, always, delay: 0, dur: 0.5, mode: 'pop',
      x: 0, y: 0, z: 0, sx: 1, sy: 1, sz: 1, rz: 0, color: W,
      fx: 0, fy: 0, fz: 0, reject: 0, ...o,
    };
    items.push(it);
    return it;
  }

  const r = {
    items, labels, pulses, h,
    // everything recorded after this belongs to demo step `n`, and stays bright at steps in `keep`
    stage(n, keep = null) { step = n; lit = keep; },
    // chrome that is always at full strength
    chrome(on) { always = on; },

    box(x, y, w, hh, color, o = {}) {
      return add(BOX, { x, y, sx: w, sy: hh, sz: o.depth ?? 0.4, color, ...o });
    },
    ball(x, y, radius, color, o = {}) {
      return add(BALL, { x, y, sx: radius, sy: radius, sz: radius, color, ...o });
    },
    // a thick segment that grows from its first point to its second
    link(x1, y1, x2, y2, color, o = {}) {
      const z1 = o.z ?? 0;
      const z2 = o.z2 ?? z1;
      const t = o.thick ?? 0.2;
      const length = Math.hypot(x2 - x1, y2 - y1, z2 - z1);
      return add(BOX, {
        x: (x1 + x2) / 2, y: (y1 + y2) / 2, z: (z1 + z2) / 2,
        fx: x1, fy: y1, fz: z1, sx: length, sy: t, sz: t, color, mode: 'grow',
        dir: [x2 - x1, y2 - y1, z2 - z1], ...o,
      });
    },
    // polyline with an arrowhead on the last point
    arrow(points, color, o = {}) {
      const z = o.z ?? 0;
      const delay = o.delay ?? 0;
      const t = o.thick ?? 0.22;
      const dur = (o.dur ?? 0.45) / (points.length - 1);
      for (let i = 1; i < points.length; i++) {
        r.link(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1], color,
          { ...o, z, thick: t, delay: delay + (i - 1) * dur, dur });
      }
      const [ax, ay] = points[points.length - 2];
      const [bx, by] = points[points.length - 1];
      const a = Math.atan2(by - ay, bx - ax);
      const head = t * 3.2;
      add(CONE, {
        x: bx - Math.cos(a) * head / 2, y: by - Math.sin(a) * head / 2, z,
        sx: head * 0.8, sy: head, sz: head * 0.8, rz: a - Math.PI / 2, color,
        delay: delay + dur * (points.length - 1), dur: 0.25, reject: o.reject ?? 0,
      });
    },
    frame(x, y, w, hh, color, o = {}) {
      const t = o.thick ?? 0.2;
      r.box(x, y + hh / 2, w + t, t, color, { depth: t, ...o });
      r.box(x, y - hh / 2, w + t, t, color, { depth: t, ...o });
      r.box(x - w / 2, y, t, hh, color, { depth: t, ...o });
      r.box(x + w / 2, y, t, hh, color, { depth: t, ...o });
    },
    // a card with lines of text on it; the lines follow the card when it moves
    page(x, y, w, hh, color, o = {}) {
      const z = o.z ?? 0;
      const depth = o.depth ?? 0.4;
      r.box(x, y, w, hh, color, { ...o, depth });
      const n = o.rows ?? Math.max(1, Math.floor(hh / 0.75));
      const gap = hh / (n + 1);
      for (let i = 0; i < n; i++) {
        const len = (w - 0.7) * (i === n - 1 ? 0.55 : 1);
        const lx = x - (w - 0.7) / 2 + len / 2;
        const ly = y + hh / 2 - gap * (i + 1);
        const line = { ...o, depth: 0.1, z: z + depth / 2 + 0.05 };
        if (o.mode === 'fly') {
          line.fx = o.fx + (lx - x);
          line.fy = o.fy + (ly - y);
          line.fz = (o.fz ?? 0) + depth / 2 + 0.05;
        }
        r.box(lx, ly, len, Math.min(0.16, gap * 0.4), DARK, line);
      }
    },
    // a vector: a column of bars on a small base. Heights are decorative and fixed.
    vector(x, y, color, o = {}) {
      const n = o.bars ?? 5;
      const k = o.size ?? 1;
      const z = o.z ?? 0;
      const width = n * 0.4 * k;
      const fly = o.mode === 'fly';
      const part = (px, py, w, hh, c, extra) => r.box(px, py, w, hh, c, {
        ...o, depth: 0.36 * k, ...extra,
        ...(fly ? { fx: o.fx + (px - x), fy: o.fy + (py - y), fz: o.fz ?? z } : {}),
      });
      const heights = [0.9, 1.5, 1.1, 1.9, 1.3, 1.7, 1.0, 1.6];
      part(x, y - 0.9 * k, width + 0.2 * k, 0.16 * k, color, {});
      for (let i = 0; i < n; i++) {
        const hh = heights[(i + (o.seed ?? 0)) % heights.length] * k;
        part(x - width / 2 + 0.4 * k * (i + 0.5), y - 0.82 * k + hh / 2, 0.3 * k, hh, color,
          fly ? {} : { mode: 'rise', delay: (o.delay ?? 0) + i * 0.07 });
      }
    },
    check(x, y, color, o = {}) {
      const z = o.z ?? 0.7;
      const s = o.size ?? 1;
      r.link(x - 0.6 * s, y + 0.05 * s, x - 0.15 * s, y - 0.45 * s, color, { ...o, z, thick: 0.3 * s, dur: 0.2 });
      r.link(x - 0.15 * s, y - 0.45 * s, x + 0.7 * s, y + 0.55 * s, color,
        { ...o, z, thick: 0.3 * s, dur: 0.25, delay: (o.delay ?? 0) + 0.2 });
    },
    // a red cross: two bars at 45 degrees
    cross(x, y, o = {}) {
      const s = o.size ?? 1;
      const z = o.z ?? 0.7;
      const d = 0.55 * s;
      r.link(x - d, y - d, x + d, y + d, R, { ...o, z, thick: 0.3 * s, dur: 0.2 });
      r.link(x - d, y + d, x + d, y - d, R, { ...o, z, thick: 0.3 * s, dur: 0.2, delay: (o.delay ?? 0) + 0.15 });
    },
    // align: 'center' (x is the middle), 'left' (x is the left edge), 'right' (x is the right edge)
    label(text, x, y, color = W, o = {}) {
      labels.push({
        text, x, y, z: LABEL_Z, color, size: 1, align: 'center', from: step, lit, always,
        delay: 0, dur: 0.4, fx: null, fy: y, ...o,
      });
    },
    // a bead that keeps travelling along a path while its step is current
    pulse(points, color, o = {}) {
      const it = add(BALL, { color, sx: 0.32, sy: 0.32, sz: 0.32, mode: 'pulse', ...o });
      const lengths = [0];
      for (let i = 1; i < points.length; i++) {
        lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
      }
      pulses.push({ item: it, points, lengths, total: lengths[lengths.length - 1], z: o.z ?? 1.0 });
    },
  };
  return r;
}

/* ---------- labels ---------- */

let ruler = null;

function textWidth(text) {
  ruler ??= document.createElement('canvas').getContext('2d');
  ruler.font = FONT;
  return ruler.measureText(text).width;
}

// Canvas size of one label plate, px.
function labelMetrics(text) {
  return { w: Math.ceil(textWidth(text)) + 52, h: PLATE_H };
}

function makeLabel(text, color, title) {
  const { w, h } = labelMetrics(text);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const css = `#${color.toString(16).padStart(6, '0')}`;
  if (!title) {
    ctx.fillStyle = '#0b121e';           // solid: reads against any background
    ctx.strokeStyle = css;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.roundRect(4, 4, w - 8, h - 8, 24);
    ctx.fill();
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = FONT;
  ctx.fillStyle = title ? '#f4f7fb' : color === W ? '#ffffff' : css;
  ctx.fillText(text, w / 2, h / 2 + 3);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Design-unit footprint of a label plate.
function labelSize(l) {
  const { w, h } = labelMetrics(l.text);
  const k = PX * l.size;
  return { w: w * k, h: h * k };
}

function labelCentre(l, w) {
  return l.align === 'left' ? l.x + w / 2 : l.align === 'right' ? l.x - w / 2 : l.x;
}

/* ---------- storyboards ---------- */
// Panel coordinates: x -10..10, y -h/2..h/2. The title sits in the top 1.7 units.

const BOARDS = {
  2: {
    title: 'RAG workflow', h: 13,
    draw(r) {
      const ys = [3.2, -0.2, -3.6];
      ['Retrieve', 'Add context', 'Generate'].forEach((name, i) => {
        r.label(name, -4.2, ys[i], W, { align: 'left', delay: i * 0.9 + 0.2 });
      });
      // retrieval: a stored passage is picked and lifts forward
      r.page(-8.3, 3.2, 2.2, 2.6, M, { rows: 3 });
      r.page(-5.9, 3.2, 2.2, 2.6, E, { rows: 3, z: 0.8, delay: 0.3 });
      // augmentation: the query and the evidence side by side
      r.page(-8.3, -0.2, 2.2, 2.6, Q, { rows: 3, delay: 0.9 });
      r.page(-5.9, -0.2, 2.2, 2.6, E, { rows: 3, delay: 1.2, mode: 'fly', fx: -5.9, fy: 3.2, fz: 0.8, dur: 0.9 });
      // generation: the model writes an answer
      r.box(-8.3, -3.6, 2.4, 2.4, W, { depth: 1.6, delay: 1.8 });
      r.page(-5.9, -3.6, 2.2, 2.8, W, { rows: 4, delay: 2.1 });
      r.pulse([[-5.9, 3.2], [-5.9, -0.2], [-5.9, -3.6]], E, { delay: 3 });
    },
  },

  5: {
    title: 'One direction', h: 13,
    draw(r) {
      r.label('source', -9.4, 3, W, { align: 'left' });
      r.label('search', 2.2, 3, W, { align: 'left', delay: 0.7 });
      r.label('file', -9.4, -3, E, { align: 'left', delay: 1.4 });
      r.label('answer', 2.2, -3, W, { align: 'left', delay: 2.1 });
      r.arrow([[-1.6, 3], [1.8, 3]], W, { delay: 0.5 });
      r.arrow([[5.9, 1.7], [5.9, 0], [-6.7, 0], [-6.7, -1.65]], W, { delay: 1.1, dur: 0.8 });
      r.arrow([[-3.7, -3], [1.8, -3]], W, { delay: 1.8 });
      r.pulse([[-5.7, 3], [5.9, 3], [5.9, 0], [-6.7, 0], [-6.7, -3], [5.9, -3]], E, { delay: 2.7 });
    },
  },

  8: {
    title: 'Chunking', h: 13,
    draw(r) {
      r.page(-6.2, 2.3, 4.8, 4.4, W, { rows: 7 });
      for (const y of [3.1, 1.5]) r.box(-6.2, y, 5.6, 0.2, R, { z: 0.3, depth: 0.2, delay: 0.5 });
      r.label('document', -9.5, -1.9, W, { align: 'left', delay: 0.1 });
      r.arrow([[-3.1, 2.3], [-0.6, 2.3]], W, { delay: 1.0, thick: 0.3 });
      [3.2, 0.9, -1.4].forEach((y, i) => {
        const from = [3.5, 2.3, 1.1][i];
        r.page(5.6, y, 7.2, 1.9, W, { rows: 2, mode: 'fly', fx: -6.2, fy: from, fz: 0.5, delay: 1.3 + i * 0.35, dur: 0.9 });
      });
      r.label('passage', 9.5, -4.5, W, { align: 'right', delay: 2.4 });
    },
  },

  9: {
    title: 'Embedding', h: 13,
    draw(r) {
      r.page(-6.6, 1.2, 4.4, 5.6, W, { rows: 7 });
      r.arrow([[-4.0, 1.2], [-2.2, 1.2]], W, { delay: 0.5 });
      r.box(-0.4, 1.2, 2.6, 2.6, M, { depth: 1.6, delay: 0.9 });
      r.arrow([[1.2, 1.2], [2.6, 1.2]], W, { delay: 1.3 });
      r.vector(6.4, 1.2, W, { bars: 8, size: 1.5, delay: 1.7, seed: 1 });
      r.label('passage', -9.5, -3.9, W, { align: 'left', delay: 0.2 });
      r.label('vector', 9.5, -3.9, W, { align: 'right', delay: 2.0 });
      r.arrow([[2.0, -3.9], [-0.9, -3.9]], W, { delay: 2.4, dur: 0.5 });
    },
  },

  10: {
    title: 'Vector database', h: 13,
    draw(r) {
      const xs = [-8.2, -6.1, -4, -1.9, 0.2];
      [2.4, -0.4, -3.2].forEach((y, row) => {
        r.box(-4, y - 1.05, 10.8, 0.2, M, { depth: 1, delay: row * 0.15 });
        xs.forEach((x, c) => r.vector(x, y, W, { bars: 5, size: 1, seed: row * 2 + c, delay: 0.2 + c * 0.1 + row * 0.15 }));
      });
      r.label('search', 9.5, -0.4, Q, { align: 'right', delay: 1.5 });
      r.pulse([[-8.2, 2.4], [0.2, 2.4], [0.2, -0.4], [-8.2, -0.4], [-8.2, -3.2], [0.2, -3.2]], Q, { delay: 2.0, z: 0.9 });
    },
  },

  12: {
    title: 'Query becomes a vector', h: 13,
    draw(r) {
      r.label('query', -9.4, 3.2, Q, { align: 'left' });
      r.arrow([[-2.7, 3.2], [1.6, 3.2]], Q, { delay: 0.5 });
      r.vector(5.4, 3.2, Q, { bars: 5, size: 1.2, delay: 1.0, seed: 3 });
      [-7.8, -4.4, 2.6, 6.4].forEach((x, i) => r.vector(x, -1.8, M, { bars: 5, size: 1, seed: i, delay: 0.2 + i * 0.1 }));
      r.vector(-0.9, -1.8, Q, { bars: 5, size: 1, seed: 3, mode: 'fly', fx: 5.4, fy: 3.2, delay: 1.9, dur: 1.0 });
      r.label('same space', 0, -4.7, W, { delay: 1.2 });
    },
  },

  13: {
    title: 'Closeness is measured', h: 13,
    draw(r) {
      const ball = [-6.3, -1.7];
      const near = [[0.9, -0.3], [0.9, -3.1]];
      const far = [[7.2, -0.3], [7.2, -3.1]];
      r.label('close', 0.9, 2.9, E, { delay: 0.3 });
      r.label('far', 7.2, 2.9, W, { delay: 0.3 });
      far.forEach(([x, y], i) => {
        r.link(ball[0], ball[1], x, y, M, { z: -0.1, thick: 0.12, delay: 0.9, dur: 0.7 });
        r.page(x, y, 3.4, 2.1, M, { rows: 2, delay: 0.2 + i * 0.1 });
      });
      near.forEach(([x, y], i) => {
        r.link(ball[0], ball[1], x, y, E, { z: -0.1, thick: 0.4, delay: 1.7 + i * 0.25, dur: 0.6 });
        r.page(x, y, 3.4, 2.1, E, { rows: 2, delay: 0.2 + i * 0.1, z: 0 });
        r.frame(x, y, 3.8, 2.5, E, { z: 0.5, delay: 2.2 + i * 0.25, thick: 0.18 });
      });
      r.ball(ball[0], ball[1], 1.0, Q, { delay: 0.1 });
      r.label('query', -9.4, -4.9, Q, { align: 'left', delay: 0.1 });
      r.pulse([[ball[0], ball[1]], [0.9, -0.3]], Q, { delay: 3.0, z: 1.0 });
    },
  },

  14: {
    title: 'Closest passages', h: 13,
    draw(r) {
      const cx = (c) => -8.4 + c * 2.2;
      const cy = (row) => 3.0 - row * 2.2;
      for (let row = 0; row < 3; row++) {
        for (let c = 0; c < 4; c++) r.page(cx(c), cy(row), 1.8, 1.7, M, { rows: 2, delay: (row + c) * 0.06 });
      }
      [[2, 0, 2.4], [1, 2, -1.0]].forEach(([c, row, ty], i) => {
        r.page(cx(c), cy(row), 1.8, 1.7, E, { rows: 2, z: 0.8, delay: 0.9 + i * 0.5 });
        r.page(6, ty, 6.2, 2.4, E, { rows: 3, mode: 'fly', fx: cx(c), fy: cy(row), fz: 0.8, delay: 1.7 + i * 0.5, dur: 1.0 });
      });
      r.label('archive', -9.5, -4.6, W, { align: 'left', delay: 0.1 });
      r.label('closest', 9.5, -4.6, E, { align: 'right', delay: 2.6 });
    },
  },

  15: {
    title: 'Keyword vs semantic search', h: 13,
    draw(r) {
      r.label('words', -9.5, 3.0, W, { align: 'left' });
      r.label('meaning', 9.5, 3.0, W, { align: 'right', delay: 0.1 });
      const cell = (x, y, found, delay) => {
        r.page(x, y, 8.0, 2.2, found ? E : M, { rows: 2, delay, ...(found ? {} : {}) });
        if (found) r.check(x - 2.9, y, INK, { delay: delay + 0.5, size: 1.1 });
        else r.cross(x - 2.9, y, { delay: delay + 0.5, size: 1.1 });
      };
      cell(-4.8, 0.2, true, 0.5);
      cell(4.8, 0.2, true, 0.8);
      cell(-4.8, -3.0, false, 1.4);
      cell(4.8, -3.0, true, 1.7);
    },
  },

  17: {
    title: 'Augmented prompt', h: 13,
    draw(r) {
      r.frame(-4.6, -0.5, 9.4, 8.8, W, { thick: 0.26 });
      r.label('prompt', -4.6, 2.7, W, { delay: 0.2 });
      r.page(-4.6, -0.2, 8, 1.9, Q, { rows: 2, mode: 'fly', fx: -13, fy: -0.2, delay: 0.5, dur: 0.9 });
      r.page(-4.6, -2.9, 8, 1.9, E, { rows: 2, mode: 'fly', fx: -4.6, fy: -9, delay: 1.2, dur: 0.9 });
      r.arrow([[0.1, -1.5], [2.5, -1.5]], W, { delay: 2.3, thick: 0.3 });
      r.box(6.4, -1.5, 3.4, 3.4, W, { depth: 2, delay: 2.7 });
      r.label('model', 6.4, -4.7, W, { delay: 2.8 });
      r.pulse([[-4.6, -1.5], [0.1, -1.5], [6.4, -1.5]], E, { delay: 3.3, z: 1.2 });
    },
  },

  19: {
    title: 'Citation', h: 13,
    draw(r) {
      r.page(-4.8, 1.1, 8.4, 7.0, W, { rows: 9 });
      r.box(-4.8, 1.5, 7.8, 1.7, E, { z: 0.3, depth: 0.3, delay: 0.5 });
      r.page(4.8, 1.1, 8.4, 7.0, M, { rows: 9, delay: 1.3 });
      r.box(4.8, -0.9, 7.8, 1.7, E, { z: 0.3, depth: 0.3, delay: 1.7 });
      r.arrow([[-0.7, 1.5], [0, 1.5], [0, -0.9], [0.8, -0.9]], E, { delay: 0.9, dur: 0.9, thick: 0.34, z: 0.6 });
      r.label('1', -1.9, 1.5, E, { delay: 0.8, size: 0.9 });
      r.label('answer', -4.8, -4.6, W, { delay: 0.1 });
      r.label('source', 4.8, -4.6, W, { delay: 1.5 });
      r.pulse([[-0.7, 1.5], [0, 1.5], [0, -0.9], [0.8, -0.9]], W, { delay: 2.6, z: 1.0 });
    },
  },

  20: {
    title: 'Complete workflow', h: 13,
    draw(r) {
      const ys = [3.3, 0.8, -1.7, -4.2];
      ['external data', 'retrieval', 'augmentation', 'generation'].forEach((name, i) => {
        r.label(name, -9.4, ys[i], W, { align: 'left', delay: i * 0.7 });
      });
      r.page(6.2, ys[0], 2.4, 2.0, M, { rows: 2 });
      r.page(8.7, ys[0], 2.4, 2.0, E, { rows: 2, delay: 0.1 });
      r.page(7.5, ys[1], 3, 2.0, E, { rows: 2, delay: 0.7 });
      r.page(6.5, ys[2], 2.2, 2.0, Q, { rows: 2, delay: 1.4 });
      r.page(8.8, ys[2], 2.2, 2.0, E, { rows: 2, delay: 1.5 });
      r.page(7.5, ys[3], 3.4, 2.2, W, { rows: 3, delay: 2.1 });
      r.box(7.5, ys[3] - 0.5, 2.6, 0.5, E, { z: 0.3, depth: 0.2, delay: 2.6 });
      r.link(8.7, ys[0] - 1.1, 7.5, ys[1] + 1.1, E, { delay: 0.6, thick: 0.2 });
      r.link(7.5, ys[1] - 1.1, 8.8, ys[2] + 1.1, E, { delay: 1.3, thick: 0.2 });
      r.link(8.8, ys[2] - 1.1, 7.5, ys[3] + 1.2, E, { delay: 2.0, thick: 0.2 });
      r.pulse([[8.7, ys[0]], [7.5, ys[1]], [8.8, ys[2]], [7.5, ys[3]]], E, { delay: 3.0, z: 0.9 });
    },
  },

  24: {
    title: 'Demo A: leave request', h: 13,
    draw(r) {
      // 1 the request arrives
      r.stage(0, [4]);
      r.label('query', -9.4, 3.4, Q, { align: 'left', fx: -16, dur: 0.8 });

      // 2 it becomes a vector
      r.stage(1, [2]);
      r.arrow([[-2.9, 3.4], [-1.9, 3.4]], Q, { delay: 0.1 });
      r.vector(0.3, 3.4, Q, { bars: 4, size: 1, delay: 0.4, seed: 2 });
      r.arrow([[1.6, 3.4], [2.0, 3.4]], Q, { delay: 0.2, thick: 0.18 });
      r.label('vector', 9.4, 3.4, Q, { align: 'right', delay: 0.5 });

      // 3 it is matched against the store: two of three lit
      r.stage(2);
      r.arrow([[5.7, 2.1], [5.7, 1.85], [-5.7, 1.85], [-5.7, 1.45]], Q, { thick: 0.18 });
      r.label('search', -9.4, 0.2, W, { align: 'left', delay: 0.4 });
      [-0.9, 0.5, 1.9].forEach((x, i) => r.vector(x, 0.2, M, { bars: 3, size: 0.7, seed: i, delay: 0.5 + i * 0.1 }));
      r.vector(0.5, 0.2, E, { bars: 3, size: 0.7, seed: 1, z: 0.6, delay: 1.2 });
      r.vector(1.9, 0.2, E, { bars: 3, size: 0.7, seed: 2, z: 0.6, delay: 1.4 });

      // 4 the matching documents come out
      r.stage(3, [4, 6]);
      r.label('files', 9.4, 0.2, E, { align: 'right', fx: 1.2, dur: 0.9 });

      // 5 request and evidence join the prompt
      r.stage(4, [5]);
      r.arrow([[6.25, -0.9], [6.25, -1.3], [-5.7, -1.3], [-5.7, -1.7]], E, { thick: 0.18 });
      r.label('prompt', -9.4, -3.0, W, { align: 'left', delay: 0.4 });

      // 6 the model writes the answer
      r.stage(5, [6]);
      r.arrow([[-1.7, -3.0], [-0.9, -3.0]], W, { thick: 0.2 });
      r.box(0.2, -3.0, 1.9, 1.9, W, { depth: 1.4, delay: 0.3 });
      r.arrow([[1.4, -3.0], [2.0, -3.0]], W, { delay: 0.5, thick: 0.2 });
      r.label('answer', 9.4, -3.0, W, { align: 'right', delay: 0.7 });
      r.pulse([[-1.7, -3.0], [2.0, -3.0]], E, { delay: 1.4, z: 1.0 });

      // 7 citations lead back to the files
      r.stage(6);
      [7.4, 8.8].forEach((x, i) => {
        r.arrow([[x, -1.95], [x, -1.0]], E, { delay: 0.2 + i * 0.5, thick: 0.3, z: 0.9 });
      });
      r.ball(7.4, -1.95, 0.4, E, { z: 0.9, delay: 0.2 });
      r.ball(8.8, -1.95, 0.4, E, { z: 0.9, delay: 0.7 });
    },
  },

  25: {
    title: 'Traditional RAG', h: 13,
    draw(r) {
      r.label('query', -9.4, 3.3, Q, { align: 'left' });
      r.label('sources', -9.4, -0.3, W, { align: 'left', delay: 0.6 });
      r.label('answer', -9.4, -3.9, W, { align: 'left', delay: 1.2 });
      // the fixed documents and databases
      r.page(-0.5, -0.3, 2.4, 2.4, W, { rows: 3, delay: 0.8 });
      [-0.8, -0.2, 0.4].forEach((o, i) => r.box(3.0, -0.3 + o * 1.0 + 0.1, 3.0, 0.5, W, { depth: 1.4, delay: 1.0 + i * 0.1 }));
      // one rigid rail with sleepers
      r.link(8.5, 4.4, 8.5, -4.9, M, { z: -0.2, thick: 0.5, dur: 1.0 });
      for (let i = 0; i < 6; i++) r.box(8.5, 3.9 - i * 1.7, 1.8, 0.3, M, { depth: 0.3, z: -0.2, delay: 0.3 + i * 0.1 });
      r.arrow([[-6.2, 2.1], [-6.2, 1.0]], W, { delay: 0.5 });
      r.arrow([[-6.2, -1.5], [-6.2, -2.7]], W, { delay: 1.1 });
      r.pulse([[8.5, 4.2], [8.5, -4.7]], E, { delay: 2.0, z: 0.9 });
    },
  },

  26: {
    title: 'Agentic AI', h: 13,
    draw(r) {
      r.label('goal', -9.4, 3.4, A, { align: 'left' });
      r.arrow([[-3.6, 3.4], [1.7, 3.4]], A, { delay: 0.4 });
      r.label('choose', 9.4, 3.4, A, { align: 'right', delay: 0.8 });
      [-6.2, 0, 6.2].forEach((x, i) => {
        r.link(6.0, 2.2, x, 0.4, M, { thick: 0.12, delay: 1.2 });
        r.page(x, -0.7, 5.2, 2.2, M, { rows: 2, delay: 1.3 + i * 0.1, reject: i === 1 ? 0 : 2.6 });
      });
      r.link(6.0, 2.2, 0, 0.4, A, { delay: 2.5, thick: 0.4, z: 0.2 });
      r.page(0, -0.7, 5.2, 2.2, A, { rows: 2, delay: 2.7, z: 0.8 });
      r.arrow([[0, -2.3], [0, -3.0]], A, { delay: 3.1 });
      r.label('action', 0, -4.3, A, { delay: 3.2 });
    },
  },

  27: {
    title: 'Agentic RAG', h: 13,
    draw(r) {
      r.label('query', -9.4, 3.4, Q, { align: 'left' });
      r.arrow([[-2.9, 3.4], [2.6, 3.4]], Q, { delay: 0.4 });
      r.label('agent', 9.4, 3.4, A, { align: 'right', delay: 0.8 });
      const src = [['vector', -9.6, -6.2], ['API', -1.17, 1.0], ['web', 4.55, 7.0]];
      src.forEach(([name, left, cx], i) => {
        const reject = i ? 2.4 : 0;
        r.link(6.2, 2.1, cx, -0.3, M, { thick: 0.12, delay: 1.2 + i * 0.1 });
        r.label(name, left, -2.2, i ? W : W, { align: 'left', delay: 1.3 + i * 0.12, reject });
      });
      r.link(6.2, 2.1, src[0][2], -0.3, A, { delay: 2.5, thick: 0.4, z: 0.2 });
      r.frame(src[0][2], -2.2, 7.6, 3.2, A, { delay: 2.8, thick: 0.26, z: 0.8 });
      r.pulse([[-6.3, 3.4], [6.2, 3.4], [src[0][2], -2.2]], Q, { delay: 3.3, z: 1.0 });
    },
  },

  29: {
    title: 'One connected system', h: 15,
    draw(r) {
      const ys = [4.4, 1.5, -1.4, -4.3];
      r.label('agent', -9.4, ys[0], A, { align: 'left' });
      r.arrow([[-3.1, ys[0]], [1.7, ys[0]]], A, { delay: 0.4 });
      r.label('source', 9.4, ys[0], A, { align: 'right', delay: 0.8 });
      r.label('retrieval', -9.4, ys[1], E, { align: 'left', delay: 1.4 });
      r.label('augmentation', -9.4, ys[2], W, { align: 'left', delay: 2.1 });
      r.label('generation', -9.4, ys[3], W, { align: 'left', delay: 2.8 });
      r.arrow([[-6.6, ys[0] - 1.2], [-6.6, ys[1] + 1.2]], A, { delay: 1.2, thick: 0.2 });
      r.arrow([[-6.6, ys[1] - 1.2], [-6.6, ys[2] + 1.2]], W, { delay: 1.9, thick: 0.2 });
      r.arrow([[-6.6, ys[2] - 1.2], [-6.6, ys[3] + 1.2]], W, { delay: 2.6, thick: 0.2 });
      r.page(6.2, ys[1], 2.6, 2.0, E, { rows: 2, delay: 1.5 });
      r.page(6.2, ys[2], 2.2, 1.8, Q, { rows: 2, delay: 2.2 });
      r.page(8.9, ys[2], 2.2, 1.8, E, { rows: 2, delay: 2.3 });
      r.page(6.2, ys[3], 3.4, 2.2, W, { rows: 3, delay: 3.0 });
      r.pulse([[6.2, ys[1]], [7.5, ys[2]], [6.2, ys[3]]], E, { delay: 3.8, z: 0.9 });
    },
  },

  28: {
    title: 'Demo B: agent workflow', h: 17,
    draw(r) {
      const y = [5.3, 2.2, -0.9, -4.0, -7.0];
      // 1 the query arrives and the agent rewrites it
      r.stage(0, [6]);
      r.label('query', -9.4, y[0], Q, { align: 'left', fx: -16, dur: 0.8 });
      r.stage(0, [1, 2, 6]);
      r.arrow([[-2.9, y[0]], [2.7, y[0]]], A, { delay: 0.6 });
      r.label('agent', 9.4, y[0], A, { align: 'right', delay: 0.9 });
      r.arrow([[6.2, y[0] + 1.2], [6.2, y[0] + 1.9], [-6.2, y[0] + 1.9], [-6.2, y[0] + 1.3]], A,
        { delay: 1.4, dur: 0.8, thick: 0.18 });

      // 2 the agent checks for missing details
      r.stage(1);
      r.frame(6.25, y[0], 6.9, 2.6, A, { thick: 0.24, z: 0.6 });
      r.box(3.5, y[0], 0.22, 2.4, A, { z: 1.0, depth: 0.2, mode: 'fly', fx: 3.5, fy: y[0], delay: 0.2, dur: 0.1 });

      // 3 it chooses one source among three
      r.stage(2, [3]);
      r.arrow([[6.25, y[0] - 1.2], [6.25, y[1] + 2.2], [-6.2, y[1] + 2.2], [-6.2, y[1] + 1.3]], A,
        { thick: 0.18, dur: 0.6 });
      r.label('vector', -9.6, y[1], W, { align: 'left', delay: 0.3 });
      r.label('API', -1.17, y[1], W, { align: 'left', delay: 0.45, reject: 1.5 });
      r.label('web', 4.55, y[1], W, { align: 'left', delay: 0.6, reject: 1.5 });
      r.frame(-6.2, y[1], 7.6, 3.0, A, { delay: 1.5, thick: 0.3, z: 0.8 });

      // 4 evidence comes back through the chosen door
      r.stage(3, [4]);
      r.arrow([[-6.2, y[1] - 1.4], [-6.2, y[2] + 1.4]], E, { thick: 0.22, z: 0.4 });
      r.label('context', -9.4, y[2], E, { align: 'left', fx: -9.4, delay: 0.4 });
      r.page(-1.2, y[2], 3.2, 2.0, E, { rows: 2, mode: 'fly', fx: -6.2, fy: y[1], fz: 0.8, delay: 0.3, dur: 1.0 });

      // 5 the refined query and the context are combined
      r.stage(4, [5]);
      r.arrow([[0.6, y[2]], [2.0, y[2]]], W, { delay: 0.4 });
      r.label('prompt', 9.4, y[2], W, { align: 'right', delay: 0.7 });

      // 6 the model writes a response
      r.stage(5, [6]);
      r.arrow([[6.25, y[2] - 1.2], [6.25, y[2] - 1.55], [-8.6, y[2] - 1.55], [-8.6, y[3] + 1.2]], W,
        { thick: 0.18, dur: 0.8 });
      r.box(-8.6, y[3], 1.8, 1.8, W, { depth: 1.6, delay: 0.8 });
      r.arrow([[-7.5, y[3]], [-6.9, y[3]]], W, { delay: 1.1, thick: 0.2 });
      r.label('answer', -6.6, y[3], W, { align: 'left', delay: 1.3 });

      // 7 validate, with the way back to the agent
      r.stage(6);
      r.arrow([[1.0, y[3]], [2.8, y[3]]], A, { thick: 0.24 });
      r.label('check', 9.4, y[3], A, { align: 'right', delay: 0.3 });
      const loop = [[9.5, y[3]], [9.8, y[3]], [9.8, y[0]], [9.5, y[0]]];
      r.arrow(loop, A, { delay: 0.8, dur: 1.3, thick: 0.3 });
      for (let i = 0; i < 3; i++) r.pulse(loop, W, { delay: 2.2, phase: i / 3, z: 1.0 });

      // 8 only a validated answer leaves
      r.stage(7);
      r.arrow([[6.25, y[3] - 1.2], [6.25, y[4] + 1.25]], W, { thick: 0.24 });
      r.label('final', 9.4, y[4], W, { align: 'right', delay: 0.5 });
      r.check(3.2, y[4], W, { delay: 0.9, z: 1.0, size: 1.2 });
    },
  },
};

// Pairs of labels that would touch when viewed up to `angle` degrees off-axis, or that leave the
// panel. Sprites face the camera, so only the spacing between their centres foreshortens.
function auditBoard(n, angle = 35, gap = 0.25) {
  const board = BOARDS[n];
  const rec = recorder(board.h);
  board.draw(rec);
  const c = Math.cos((angle * Math.PI) / 180);
  const rects = rec.labels.map((l) => {
    const { w, h } = labelSize(l);
    return { l, w, h, x: labelCentre(l, w) };
  });
  const bad = [];
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j];
      if (a.l.from === b.l.from || true) {
        const dx = Math.abs(a.x - b.x) * c;
        const dy = Math.abs(a.l.y - b.l.y);
        if (dx < (a.w + b.w) / 2 + gap && dy < (a.h + b.h) / 2 + gap) bad.push(`${a.l.text} / ${b.l.text}`);
      }
    }
    if (a.x - a.w / 2 < -PW / 2 + 0.1 || a.x + a.w / 2 > PW / 2 - 0.1 ||
        a.l.y + a.h / 2 > board.h / 2 - 1.9 && !a.l.title || a.l.y - a.h / 2 < -board.h / 2 + 0.3) bad.push(`${a.l.text} outside`);
  }
  // title strip
  const t = labelSize({ text: board.title, size: TITLE_SIZE });
  if (t.w > PW - 1) bad.push(`title too wide (${t.w.toFixed(1)})`);
  return bad;
}

/* ---------- the layer ---------- */

function glassTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  const pane = ctx.createLinearGradient(0, 0, 420, 390);
  pane.addColorStop(0, '#537692');
  pane.addColorStop(.48, '#1b3149');
  pane.addColorStop(1, '#2b5270');
  ctx.beginPath();
  ctx.roundRect(3, 3, 506, 354, 23);
  ctx.fillStyle = pane;
  ctx.fill();
  const rim = ctx.createLinearGradient(0, 0, 480, 380);
  rim.addColorStop(0, '#f3fcff');
  rim.addColorStop(.48, '#b5deff88');
  rim.addColorStop(1, '#dbf4ff');
  ctx.strokeStyle = rim;
  ctx.lineWidth = 3;
  ctx.stroke();
  const glow = ctx.createLinearGradient(0, 0, 0, 116);
  glow.addColorStop(0, '#ddf4ff80');
  glow.addColorStop(1, '#ddf4ff00');
  ctx.clip();
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 116);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createDiagrams3D({ scene, camera, miniature = false }) {
  const geometries = [
    shaded(new THREE.BoxGeometry(1, 1, 1)),
    shaded(new THREE.ConeGeometry(0.7, 1, 12)),
    shaded(new THREE.SphereGeometry(1, 16, 10)),
  ];
  const solid = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });
  const panelGeometry = new THREE.PlaneGeometry(1, 1);
  const glassMap = miniature ? glassTexture() : null;
  const panelMaterial = new THREE.MeshBasicMaterial({
    color: miniature ? 0xffffff : 0x0a1220, map: glassMap, transparent: true,
    opacity: 0, depthWrite: false, toneMapped: false, fog: false,
    side: THREE.DoubleSide,
  });
  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const typography = miniature ? document.createElement('div') : null;
  if (typography) {
    typography.className = 'citydiagram-type';
    typography.setAttribute('aria-hidden', 'true');
    document.body.append(typography);
  }
  const screenPoint = new THREE.Vector3();

  // scratch objects, so update() allocates nothing
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const ink = new THREE.Color(INK);
  const tint = new THREE.Color();
  const X = new THREE.Vector3(1, 0, 0);
  const Z = new THREE.Vector3(0, 0, 1);
  const UP = new THREE.Vector3(0, 1, 0);
  const goalPosition = new THREE.Vector3();
  const goalQuaternion = new THREE.Quaternion();
  let goalScale = 1;

  let active = null;
  let disposed = false;

  function aim(anchor) {
    if (!anchor) return;
    goalPosition.fromArray(anchor.position);
    position.fromArray(anchor.facing || [0, 0, 1]);
    if (position.lengthSq() < 1e-6) position.set(0, 0, 1);
    position.normalize();
    // lookAt(eye, target, up) points local +Z from target to eye: here, along `facing`.
    // The higher miniature-city camera looks down into the display.
    if (!miniature) position.y = 0;
    if (position.lengthSq() < 1e-6) position.set(0, 0, 1);
    matrix.lookAt(position, scale.set(0, 0, 0), UP);
    goalQuaternion.setFromRotationMatrix(matrix);
    goalScale = (anchor.width || DEFAULT_W) / PW;
  }

  function build(n) {
    const board = BOARDS[n];
    const H = board.h;
    const rec = recorder(H);
    // the panel: a thin accent border and a title along the top edge, always at full strength
    rec.chrome(true);
    if (!miniature) {
      const b = 0.16;
      rec.box(0, H / 2 - b / 2, PW, b, ACCENT, { depth: 0.3, z: -0.1, mode: 'still' });
      rec.box(0, -H / 2 + b / 2, PW, b, ACCENT, { depth: 0.3, z: -0.1, mode: 'still' });
      rec.box(-PW / 2 + b / 2, 0, b, H, ACCENT, { depth: 0.3, z: -0.1, mode: 'still' });
      rec.box(PW / 2 - b / 2, 0, b, H, ACCENT, { depth: 0.3, z: -0.1, mode: 'still' });
      rec.box(0, H / 2 - 1.75, PW - 1, 0.1, ACCENT, { depth: 0.2, z: -0.05, mode: 'still' });
    }
    const size = miniature ? Math.min(.76, 19 / labelSize({ text: board.title, size: 1 }).w) : TITLE_SIZE;
    rec.label(board.title, 0, H / 2 - (miniature ? 1.12 : 0.9), W,
      { size, title: true, mode: 'still', dur: 0.01 });
    rec.chrome(false);
    board.draw(rec);

    const group = new THREE.Group();
    group.name = `diagram-${n}`;

    const counts = [0, 0, 0];
    for (const it of rec.items) it.index = counts[it.kind]++;
    const meshes = counts.map((count, kind) => {
      if (!count) return null;
      const mesh = new THREE.InstancedMesh(geometries[kind], solid, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      for (let i = 0; i < count; i++) {
        mesh.setMatrixAt(i, matrix.makeScale(0, 0, 0));
        mesh.setColorAt(i, ink);
      }
      group.add(mesh);
      return mesh;
    });

    for (const it of rec.items) {
      it.base = new THREE.Color(it.color);
      it.q = new THREE.Quaternion();
      if (it.mode === 'grow') {
        it.dir = new THREE.Vector3().fromArray(it.dir);
        it.q.setFromUnitVectors(X, position.copy(it.dir).normalize());
      } else if (it.rz) {
        it.q.setFromAxisAngle(Z, it.rz);
      }
      it.k = 0;
    }

    const labels = rec.labels.map((l) => {
      const texture = miniature ? null : makeLabel(l.text, l.color, l.title);
      const material = new THREE.SpriteMaterial({
        map: texture, transparent: true, depthWrite: false, toneMapped: false, fog: false, opacity: 0,
      });
      const sprite = new THREE.Sprite(material);
      let word = null;
      if (typography) {
        material.visible = false;
        word = document.createElement('span');
        word.className = l.title ? 'citydiagram-word citydiagram-heading' : 'citydiagram-word';
        word.textContent = l.text;
        word.hidden = true;
        typography.append(word);
      }
      sprite.renderOrder = 10;
      sprite.visible = false;
      const { w, h } = labelSize(l);
      const cx = labelCentre(l, w);
      sprite.scale.set(w, h, 1);
      sprite.position.set(cx, l.y, l.z);
      sprite.userData.capM = CAP * l.size;       // cap height in design units, for checks
      sprite.userData.title = Boolean(l.title);
      group.add(sprite);
      return { ...l, cx, fcx: l.fx === null ? cx : labelCentre({ ...l, x: l.fx }, w),
        sprite, material, texture, word, k: 0 };
    });

    const panel = new THREE.Mesh(panelGeometry, panelMaterial);
    panel.position.set(0, 0, -0.35);
    panel.scale.set(miniature ? PW * 1.12 : PW, miniature ? H + .6 : H, 1);
    panel.renderOrder = 1;
    group.add(panel);
    panelMaterial.opacity = 0;

    scene.add(group);
    return {
      n, h: H, group, meshes, items: rec.items, labels, pulses: rec.pulses,
      step: -2, time: 0, end: 0, settled: false,
    };
  }

  function release() {
    if (!active) return;
    scene.remove(active.group);
    for (const mesh of active.meshes) mesh?.dispose();
    for (const l of active.labels) {
      l.texture?.dispose();
      l.material.dispose();
      l.word?.remove();
    }
    active = null;
  }

  function setStep(step) {
    active.step = step;
    active.time = 0;
    active.settled = false;
    let end = 0;
    for (const list of [active.items, active.labels]) {
      for (const it of list) {
        if (it.from === step && !it.always) end = Math.max(end, it.delay + it.dur, it.reject + 0.5);
      }
    }
    active.end = end + 0.8;
  }

  // brightness the item is heading for: 0 hidden, DIM earlier stage, 1 current
  function wanted(it, step, time) {
    if (it.from > step) return 0;
    if (it.always) return 1;
    const rejected = it.reject && (it.from < step || time > it.reject) ? 0.45 : 1;
    if (it.from === step || it.lit?.includes(step)) return rejected;
    return DIM * (rejected < 1 ? 0.8 : 1);
  }

  function writeItem(it, step, time, blend) {
    const mesh = active.meshes[it.kind];
    const shown = it.from <= step;
    const t = !shown ? 0 : it.always || it.from < step ? 1 : clamp01((time - it.delay) / it.dur);
    const target = wanted(it, step, time);
    it.k = target === 0 ? 0 : it.k === 0 ? (it.from < step || it.always ? target : 1) : it.k + (target - it.k) * blend;

    let sx = it.sx; let sy = it.sy; let sz = it.sz;
    position.set(it.x, it.y, it.z);
    if (t <= 0) {
      sx = sy = sz = 0;
    } else if (t < 1 && it.mode !== 'still') {
      const e = easeOut(t);
      if (it.mode === 'grow') {
        position.set(it.fx + it.dir.x * e / 2, it.fy + it.dir.y * e / 2, it.fz + it.dir.z * e / 2);
        sx *= e;
      } else if (it.mode === 'fly') {
        position.set(it.fx + (it.x - it.fx) * e, it.fy + (it.y - it.fy) * e, it.fz + (it.z - it.fz) * e);
      } else if (it.mode === 'rise') {
        position.y = it.y - (it.sy * (1 - e)) / 2;
        sy *= e;
      } else {
        const k = backOut(t);
        sx *= k; sy *= k; sz *= k;
      }
    }
    mesh.setMatrixAt(it.index, matrix.compose(position, it.q, scale.set(sx, sy, sz)));
    mesh.setColorAt(it.index, tint.copy(ink).lerp(it.base, it.k));
  }

  function writeLabel(l, step, time, blend) {
    const shown = l.from <= step;
    const t = !shown ? 0 : l.always || l.from < step ? 1 : clamp01((time - l.delay) / l.dur);
    const target = wanted(l, step, time);
    l.k = target === 0 ? 0 : l.k === 0 ? target : l.k + (target - l.k) * blend;
    const e = easeOut(t);
    l.sprite.visible = t > 0;
    l.material.opacity = e * (l.k >= 1 ? 1 : 0.3 + 0.7 * l.k);
    l.sprite.position.x = l.fcx + (l.cx - l.fcx) * e;
  }

  function writePulse(p, step, time) {
    const it = p.item;
    const mesh = active.meshes[it.kind];
    const on = it.from === step && time >= it.delay && !reduced.matches;
    if (on) {
      const d = ((time - it.delay) * 5 + (it.phase || 0) * p.total) % p.total;
      let i = 1;
      while (i < p.lengths.length - 1 && p.lengths[i] < d) i++;
      const span = p.lengths[i] - p.lengths[i - 1];
      const f = span > 0 ? (d - p.lengths[i - 1]) / span : 0;
      const a = p.points[i - 1];
      const bb = p.points[i];
      position.set(a[0] + (bb[0] - a[0]) * f, a[1] + (bb[1] - a[1]) * f, p.z);
      scale.set(it.sx, it.sy, it.sz);
    } else {
      position.set(0, 0, 0);
      scale.set(0, 0, 0);
    }
    mesh.setMatrixAt(it.index, matrix.compose(position, it.q, scale));
    mesh.setColorAt(it.index, it.base);
  }

  function flag() {
    for (let i = 0; i < 3; i++) {
      const mesh = active.meshes[i];
      if (!mesh) continue;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
  }

  function update(dt) {
    if (!active || disposed) return;
    const instant = reduced.matches;
    const d = Math.min(0.1, Math.max(0, dt || 0));
    const group = active.group;

    // glide to the anchor of the current stop (demos move between stops)
    const glide = instant ? 1 : 1 - Math.exp(-d / 0.35);
    group.position.lerp(goalPosition, glide);
    group.quaternion.slerp(goalQuaternion, glide);
    group.scale.setScalar(group.scale.x + (goalScale - group.scale.x) * glide);
    if (panelMaterial.opacity < 0.9) panelMaterial.opacity = instant ? 0.9 : Math.min(0.9, panelMaterial.opacity + d * 2.5);

    active.time += d;
    if (instant) active.time = Math.max(active.time, active.end);
    const { step, time, items, labels, pulses } = active;

    if (!active.settled) {
      const done = time >= active.end;
      const blend = done || instant ? 1 : 1 - Math.exp(-d / 0.12);
      for (let i = 0; i < items.length; i++) {
        if (items[i].mode !== 'pulse') writeItem(items[i], step, time, blend);
      }
      for (let i = 0; i < labels.length; i++) writeLabel(labels[i], step, time, blend);
      active.settled = done;
    } else if (!pulses.length) {
      return;
    }
    for (let i = 0; i < pulses.length; i++) writePulse(pulses[i], step, time);
    flag();
  }

  function updateTypography() {
    if (!typography || !active || !camera) return;
    const height = window.innerHeight;
    const projection = camera.projectionMatrix.elements[5];
    for (const { word, material, sprite, title } of active.labels) {
      if (!sprite.visible) { word.hidden = true; continue; }
      sprite.getWorldPosition(screenPoint);
      const z = -screenPoint.applyMatrix4(camera.matrixWorldInverse).z;
      const px = sprite.scale.y * active.group.scale.x * projection * height / (2 * z);
      screenPoint.applyMatrix4(camera.projectionMatrix);
      word.hidden = z < 1 || px < 12 || screenPoint.x < -.95 || screenPoint.x > .95 || Math.abs(screenPoint.y) > .9;
      if (word.hidden) continue;
      word.style.left = `${(screenPoint.x + 1) * 50}%`;
      word.style.top = `${(1 - screenPoint.y) * 50}%`;
      word.style.opacity = material.opacity;
      word.style.fontSize = `${Math.min(title ? 23 : 32, px * (title ? .86 : .74))}px`;
    }
  }

  function show(slide, step = 0, anchor) {
    if (disposed) return;
    const n = slide?.n;
    if (!BOARDS[n]) {
      release();
      return;
    }
    const last = slide.steps ? slide.steps.length - 1 : 0;
    const wantedStep = slide.steps ? Math.max(0, Math.min(last, Math.trunc(Number(step)) || 0)) : 0;
    const fresh = !active || active.n !== n;
    aim(anchor);
    if (fresh) {
      release();
      active = build(n);
      active.group.position.copy(goalPosition);
      active.group.quaternion.copy(goalQuaternion);
      active.group.scale.setScalar(goalScale);
    }
    if (fresh || active.step !== wantedStep) {
      setStep(wantedStep);
      update(0);
    }
  }

  function dispose() {
    if (disposed) return;
    release();
    disposed = true;
    for (const g of geometries) g.dispose();
    panelGeometry.dispose();
    solid.dispose();
    panelMaterial.dispose();
    glassMap?.dispose();
    typography?.remove();
  }

  return { show, update, updateTypography, dispose, has: (n) => Boolean(BOARDS[n]), audit: auditBoard };
}
