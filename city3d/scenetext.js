// city3d/scenetext.js — slides shown on the city's own billboards.
//
// For the current stop the slide is drawn once into a canvas and put on a real billboard
// mesh. Boards not in use show a quiet presentation graphic.
// Canvases are drawn only when content changes; the wipe between pictures runs in a shader,
// so nothing is redrawn or re-uploaded per frame.

import * as THREE from 'three';

let LONG_EDGE = 4096;          // lowered at start-up if the GPU's texture limit is smaller
let MAX_ANISOTROPY = 8;
const WIPE_SECONDS = 0.4;
const FONT = '"Segoe UI Variable Display", "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
const INK = '#0b121e';
const WHITE = '#ffffff';
// Palette shared with the 3D diagrams: blue = query, amber = evidence, violet = agent.
const SOFT = '#d3dded';
const AMBER = '#ffd27a';

/* ---------- finding the boards ---------- */

// Measures a billboard mesh: UV rectangle, main flat face, physical size and facing.
function measureBoard(mesh) {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const index = geometry.index;
  if (!position || !uv) return null;
  const corners = index ? index.count : position.count;
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const t = [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()];
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const rect = new THREE.Box2();
  const faces = [];
  mesh.updateWorldMatrix(true, false);

  for (let c = 0; c + 2 < corners; c += 3) {
    for (let k = 0; k < 3; k++) {
      const i = index ? index.getX(c + k) : c + k;
      p[k].fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      t[k].fromBufferAttribute(uv, i);
      rect.expandByPoint(t[k]);
    }
    e1.subVectors(p[1], p[0]);
    e2.subVectors(p[2], p[0]);
    const normal = new THREE.Vector3().crossVectors(e1, e2);
    const area = normal.length() / 2;
    const du1 = t[1].x - t[0].x;
    const dv1 = t[1].y - t[0].y;
    const du2 = t[2].x - t[0].x;
    const dv2 = t[2].y - t[0].y;
    const det = du1 * dv2 - du2 * dv1;
    if (area < 1e-3 || Math.abs(det) < 1e-9) continue;
    faces.push({
      area,
      normal: normal.normalize(),
      // metres per unit of u and of v
      perU: e1.clone().multiplyScalar(dv2).addScaledVector(e2, -dv1).divideScalar(det).length(),
      perV: e2.clone().multiplyScalar(du1).addScaledVector(e1, -du2).divideScalar(det).length(),
      uMin: Math.min(t[0].x, t[1].x, t[2].x),
      uMax: Math.max(t[0].x, t[1].x, t[2].x),
      centroid: p[0].clone().add(p[1]).add(p[2]).divideScalar(3),
    });
  }
  if (!faces.length) return null;

  // Main face: the set of near-parallel triangles with the most area. Text on a curved
  // board stays inside it.
  let main = [];
  let mainArea = 0;
  for (const seed of faces) {
    const group = faces.filter((f) => f.normal.dot(seed.normal) > 0.994);
    const area = group.reduce((sum, f) => sum + f.area, 0);
    if (area > mainArea) {
      main = group;
      mainArea = area;
    }
  }
  const weighted = (key) => main.reduce((sum, f) => sum + f[key] * f.area, 0) / mainArea;
  const size = rect.getSize(new THREE.Vector2());
  const flatFrom = (Math.min(...main.map((f) => f.uMin)) - rect.min.x) / size.x;
  const flatTo = (Math.max(...main.map((f) => f.uMax)) - rect.min.x) / size.x;

  const normal = new THREE.Vector3();
  const centre = new THREE.Vector3();
  for (const f of main) {
    normal.addScaledVector(f.normal, f.area);
    centre.addScaledVector(f.centroid, f.area / mainArea);
  }
  const width = size.x * weighted('perU');
  const height = size.y * weighted('perV');
  const scale = LONG_EDGE / Math.max(width, height);

  return {
    uvRect: new THREE.Vector4(rect.min.x, rect.min.y, 1 / size.x, 1 / size.y),
    safe: { from: Math.max(0, flatFrom), to: Math.min(1, flatTo) },
    canvasWidth: Math.round(width * scale),
    canvasHeight: Math.round(height * scale),
    width: width * (flatTo - flatFrom),
    height,
    normal: normal.normalize(),
    centre,
  };
}

const baseName = (s) => String(s || '').replace(/^.*[\\/]/, '').replace(/\.\w+$/, '').toLowerCase();

// The ad texture may sit on `map` or `emissiveMap`, and its name may be on the texture or only
// on its image source.
function adNames(material) {
  const names = [];
  for (const slot of ['map', 'emissiveMap']) {
    const t = material[slot];
    if (!t) continue;
    names.push(baseName(t.name), baseName(t.source?.data?.src), baseName(t.image?.src), baseName(t.image?.currentSrc));
  }
  return names.filter(Boolean);
}

function findBoards(root, billboards) {
  const wanted = billboards.filter((b) => !b._small);
  const boards = new Map();
  const meshes = [];
  root.updateMatrixWorld(true);
  root.traverse((mesh) => {
    if (mesh.isMesh && !Array.isArray(mesh.material) && !mesh.material.isShaderMaterial) meshes.push(mesh);
  });
  const box = new THREE.Box3();
  const half = new THREE.Vector3();
  const centre = new THREE.Vector3();

  for (const entry of wanted) {
    const image = baseName(entry.image);
    // 1. by texture name; 2. by overlap with the board's authored position and size
    let mesh = meshes.find((m) => image ? adNames(m.material).includes(image) : m.name === entry.node);
    if (!mesh) {
      centre.fromArray(entry.centre);
      half.fromArray(entry.extent).multiplyScalar(0.5).addScalar(1.5);
      let best = Infinity;
      for (const m of meshes) {
        if (!m.material.map && !m.material.emissiveMap) continue;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        box.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
        if (!box.containsPoint(centre) && box.distanceToPoint(centre) > half.length() * 0.4) continue;
        const size = box.getSize(new THREE.Vector3());
        const score = Math.abs(size.x - entry.extent[0]) + Math.abs(size.y - entry.extent[1]) + Math.abs(size.z - entry.extent[2]);
        if (score < best) { best = score; mesh = m; }
      }
      if (mesh) console.warn(`Billboard ${entry.id} matched by position, not by texture name.`);
    }
    if (!mesh) continue;
    const shape = measureBoard(mesh);
    const original = mesh.material;
    const ad = original.map || original.emissiveMap;
    if (shape && (ad || entry.node === entry.id)) {
      boards.set(entry.id, { id: entry.id, mesh, original, compact: !ad, ...shape });
    }
  }
  const missing = wanted.filter((b) => !boards.has(b.id)).map((b) => b.id);
  if (missing.length) console.warn(`Billboards not found in the model: ${missing.join(', ')}`);
  return boards;
}
/* ---------- drawing a slide ---------- */

// Words may also break after a hyphen, which matters on narrow boards.
function wrap(ctx, text, width) {
  const parts = text.split(/(\s+)/).flatMap((word) => word.split(/(?<=\w-)(?=\w)/));
  const lines = [];
  let line = '';
  let fits = true;
  for (const part of parts) {
    if (!part) continue;
    const candidate = line + part;
    if (line.trim() && ctx.measureText(candidate.trimEnd()).width > width) {
      lines.push(line.trim());
      line = part.trimStart();
    } else {
      line = candidate;
    }
    if (ctx.measureText(line.trim()).width > width) fits = false;
  }
  if (line.trim()) lines.push(line.trim());
  return { lines, fits };
}

// Two lines of similar length look better than one full line and a stub.
function balance(ctx, text, width) {
  const full = wrap(ctx, text, width);
  if (full.lines.length < 2 || !full.fits) return full;
  let low = width * 0.5;
  let high = width;
  for (let i = 0; i < 8; i++) {
    const mid = (low + high) / 2;
    const trial = wrap(ctx, text, mid);
    if (trial.fits && trial.lines.length <= full.lines.length) high = mid;
    else low = mid;
  }
  return wrap(ctx, text, high);
}

// ---- content: what goes on a board ----
// Title verbatim, one key sentence, nothing else. The full body stays in the speaker Notes.
// Demo steps show the step counter, label and caption. Slide 30 lists the sources.
const CAP = { title: 54, body: 32, label: 26 };    // minimum cap heights, screen px at 1920 x 1080

function shorten(text) {
  const first = text.split(/,\s|;\s|\s+and\s/)[0].replace(/[.,;]+$/, '');
  return first.length > 12 ? `${first}.` : text;
}

function contentFor(slide, step, short) {
  const label = slide.section ? `${String(slide.n).padStart(2, '0')}  ·  ${slide.section.toUpperCase()}` : String(slide.n);
  if (/^sources$/i.test(slide.title)) {
    return { label, title: slide.title, lines: slide.body.map((l) => l.replace(/:\s*https?:\/\/\S+\s*$/, '')), list: true };
  }
  if (slide.steps && step >= 0) {
    const s = slide.steps[step];
    return {
      label, step: `STEP ${step + 1} / ${slide.steps.length}`, meter: [slide.steps.length, step],
      title: s.label, lines: [short ? shorten(s.caption) : s.caption],
    };
  }
  return { label, title: slide.title, lines: slide.body.length ? [slide.body[0]] : [] };
}

// Lays the content out for title font size `t`. Sizes never fall below their minimum.
function arrange(ctx, content, t, min, width, compact) {
  const body = Math.max(min.body, t * 0.52);
  const label = Math.max(min.label, Math.min(t * 0.4, min.label * 1.3));
  const gap = t * 0.3;
  const rows = [];
  let height = 0;
  let fits = true;
  const text = (str, size, weight, colour, spacing, balanced, leading) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.letterSpacing = `${(size * spacing).toFixed(2)}px`;
    const wrapped = (balanced ? balance : wrap)(ctx, str, width);
    fits &&= wrapped.fits;
    rows.push({ kind: 'text', lines: wrapped.lines, size, weight, colour, spacing, leading: size * leading });
    height += size * leading * wrapped.lines.length;
  };
  const space = (v) => { rows.push({ kind: 'space', v }); height += v; };

  text(content.label, label, 800, AMBER, 0.08, false, 1.1);
  space(gap * 0.9);
  if (content.step) {
    text(content.step, body, 800, AMBER, 0.06, false, 1.1);
    space(t * 0.12);
    const [n, done] = content.meter;
    rows.push({ kind: 'meter', n, done, h: Math.max(8, t * 0.1) });
    height += Math.max(8, t * 0.1);
    space(gap * 0.7);
  }
  text(content.title, t, 800, WHITE, 0.012, true, 1.1);
  space(gap * (compact ? 1.3 : 1));
  if (!compact) {
    rows.push({ kind: 'rule', h: Math.max(8, t * 0.09), w: Math.min(width * 0.3, t * 3) });
    height += Math.max(8, t * 0.09);
    space(gap);
  }
  content.lines.forEach((line, i) => {
    if (i) space(body * (content.list ? 0.3 : 0.45));
    text(line, body, content.list ? 700 : 600, content.list ? WHITE : SOFT, 0, false, content.list ? 1.2 : 1.32);
  });
  return { rows, height, fits, sizes: { title: t, body, label } };
}

// `k` is screen pixels per canvas pixel at the stop's resting camera at 1920 x 1080.
function drawSlide(board, slide, step, k, dry = false) {
  const canvas = document.createElement('canvas');
  // A dry run only fits the text: the canvas stays tiny and nothing is painted.
  canvas.width = dry ? 1 : board.canvasWidth;
  canvas.height = dry ? 1 : board.canvasHeight;
  const ctx = canvas.getContext('2d', { alpha: false });
  const W = board.canvasWidth;
  const H = board.canvasHeight;

  ctx.fillStyle = INK;
  if (!dry) ctx.fillRect(0, 0, W, H);

  const left = board.safe.from * W;
  const faceWidth = (board.safe.to - board.safe.from) * W;
  const margin = Math.min(faceWidth, H) * (board.compact ? 0.047 : 0.06);
  const x = left + margin;
  const width = faceWidth - 2 * margin;
  const top = margin * 1.2;
  const room = H - top - margin * 1.2;

  ctx.fillStyle = AMBER;
  if (!dry) ctx.fillRect(0, 0, W, Math.max(10, margin * 0.3));

  // Cap height of this font, as a share of the font size.
  ctx.font = `800 100px ${FONT}`;
  const ratio = ctx.measureText('H').actualBoundingBoxAscent / 100 || 0.7;
  const min = { title: CAP.title / k / ratio, body: CAP.body / k / ratio, label: CAP.label / k / ratio };

  const attempt = (short) => {
    const content = contentFor(slide, step, short);
    let lo = min.title;
    let hi = Math.max(min.title, Math.min(width * 0.2, H * 0.2));
    let best = arrange(ctx, content, lo, min, width, board.compact);
    const ok = best.fits && best.height <= room;
    if (ok) {
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        const trial = arrange(ctx, content, mid, min, width, board.compact);
        if (trial.fits && trial.height <= room) { lo = mid; best = trial; } else hi = mid;
      }
    }
    return { best, ok, content };
  };
  let { best, ok, content } = attempt(false);
  let shortened = false;
  if (!ok && slide.steps && step >= 0) {
    ({ best, ok, content } = attempt(true));
    shortened = true;
  }

  // Below the targets the text still has to be complete: use the largest size that fits whole.
  if (!ok && !dry) {
    const content2 = contentFor(slide, step, shortened);
    let lo = 8;
    let hi = min.title;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      const f = mid / min.title;
      const trial = arrange(ctx, content2, mid, { title: mid, body: min.body * f, label: min.label * f }, width, board.compact);
      if (trial.fits && trial.height <= room) lo = mid; else hi = mid;
    }
    const f = lo / min.title;
    best = arrange(ctx, content2, lo, { title: lo, body: min.body * f, label: min.label * f }, width, board.compact);
  }

  const metricsOf = () => ({
    titlePx: +(best.sizes.title * ratio * k).toFixed(1),
    bodyPx: +(best.sizes.body * ratio * k).toFixed(1),
    labelPx: +(best.sizes.label * ratio * k).toFixed(1),
    shortened,
    pass: ok,
  });
  if (dry) return { canvas, metrics: metricsOf() };

  ctx.textBaseline = 'top';
  let y = top + Math.max(0, (room - best.height) * 0.4);
  for (const row of best.rows) {
    if (row.kind === 'space') y += row.v;
    else if (row.kind === 'rule') { ctx.fillStyle = AMBER; ctx.fillRect(x, y, row.w, row.h); y += row.h; }
    else if (row.kind === 'meter') {
      const gapPx = row.h * 0.8;
      const piece = (width - gapPx * (row.n - 1)) / row.n;
      for (let i = 0; i < row.n; i++) {
        ctx.fillStyle = i <= row.done ? AMBER : '#46536a';
        ctx.fillRect(x + i * (piece + gapPx), y, piece, row.h);
      }
      y += row.h;
    } else {
      ctx.font = `${row.weight} ${row.size}px ${FONT}`;
      ctx.letterSpacing = `${(row.size * row.spacing).toFixed(2)}px`;
      ctx.fillStyle = row.colour;
      row.lines.forEach((line, i) => ctx.fillText(line, x, y + i * row.leading + (row.leading - row.size) / 2));
      y += row.leading * row.lines.length;
    }
  }
  ctx.letterSpacing = '0px';

  const metrics = metricsOf();
  return { canvas, metrics };
}

function textureFrom(canvas) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;                       // same UV convention as the glTF ad it replaces
  texture.anisotropy = MAX_ANISOTROPY;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

/* ---------- the screen material ---------- */

// Unlit and not tone mapped: the board emits its picture like an LED wall, so sunlight
// cannot wash it grey. A or B may each be a slide or the original ad.
function screenMaterial(board, backdrop) {
  return new THREE.ShaderMaterial({
    name: `slide screen ${board.id}`,
    side: board.original.side,
    toneMapped: false,
    uniforms: {
      backdrop: { value: backdrop },
      slideA: { value: null },
      slideB: { value: null },
      hasA: { value: 0 },
      hasB: { value: 0 },
      progress: { value: 0 },
      rect: { value: board.uvRect },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D backdrop;
      uniform sampler2D slideA;
      uniform sampler2D slideB;
      uniform float hasA;
      uniform float hasB;
      uniform float progress;
      uniform vec4 rect;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - rect.xy) * rect.zw;
         vec3 original = texture2D(backdrop, p).rgb;
        vec3 a = mix(original, texture2D(slideA, p, -0.4).rgb, hasA);
        vec3 b = mix(original, texture2D(slideB, p, -0.4).rgb, hasB);
        float edge = progress * 1.12 - 0.06;
        vec3 colour = mix(a, b, 1.0 - smoothstep(edge - 0.04, edge + 0.04, p.x));
        float line = (1.0 - smoothstep(0.0, 0.025, abs(p.x - edge))) * step(0.001, progress) * step(progress, 0.999);
        // LED glow: slight over-drive so whites reach true white in direct sun (not tone mapped).
        gl_FragColor = vec4(colour * 1.1 + vec3(1.0, 0.65, 0.2) * line * 0.7, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/* ---------- public API ---------- */

// Reads the GPU's limits from a throwaway context, so no renderer is needed here.
function probeGpu() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return;
    LONG_EDGE = gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 4096 ? 4096 : 2048;
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    MAX_ANISOTROPY = aniso ? gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* keep the defaults */ }
}

export function createSceneText({ scene, root, camera, stops, slides, billboards }) {
  probeGpu();
  const list = Array.isArray(billboards) ? billboards : billboards?.billboards || [];
  const boards = findBoards(root || scene, list);
  // Replace the large unrelated advertisements with a quiet, presentation-themed
  // schematic. The active board still receives the actual slide and transitions.
  const backdrop = document.createElement('canvas');
  backdrop.width = 1024;
  backdrop.height = 512;
  const bg = backdrop.getContext('2d');
  bg.fillStyle = '#0b121e';
  bg.fillRect(0, 0, 1024, 512);
  bg.strokeStyle = '#334b68';
  bg.lineWidth = 8;
  bg.beginPath();
  bg.moveTo(245, 256);
  bg.lineTo(779, 256);
  bg.stroke();
  for (const [x, color] of [[235, '#3ab4ff'], [512, '#ffbe33'], [789, '#b184ff']]) {
    bg.fillStyle = color;
    bg.beginPath();
    bg.arc(x, 256, 55, 0, Math.PI * 2);
    bg.fill();
  }
  bg.fillStyle = '#d3dded';
  bg.font = '700 40px "Segoe UI", sans-serif';
  bg.textAlign = 'center';
  bg.fillText('QUERY', 235, 370);
  bg.fillText('EVIDENCE', 512, 370);
  bg.fillText('ANSWER', 789, 370);
  const backdropTexture = textureFrom(backdrop);
  for (const board of boards.values()) {
    const base = screenMaterial(board, backdropTexture);
    base.uniforms.slideB.value = backdropTexture;
    base.uniforms.hasB.value = 1;
    base.uniforms.progress.value = 1;
    board.baseScreen = base;
    board.mesh.material = base;
  }
  let active = null;           // board showing the current slide
  let activeKey = '';
  let disposed = false;

  const slideFor = (ref) => slides.find((s) => s.n === ref || s.id === ref || String(s.n) === String(ref));

  function stepFor(index, slide) {
    if (!slide.steps) return -1;
    const numbers = stops.filter((s) => slideFor(s.slide) === slide).map((s) => Number(s.step));
    const base = numbers.includes(0) && Math.max(...numbers) === slide.steps.length - 1 ? 0 : 1;
    return Math.max(-1, Math.min(slide.steps.length - 1, Number(stops[index].step) - base));
  }

  /* ----- which board ----- */

  const probe = new THREE.PerspectiveCamera();
  const projected = new THREE.Vector3();
  const toEye = new THREE.Vector3();

  // The stop's own `billboard` wins; otherwise the board that reads best from its resting view.
  function boardFor(index) {
    const stop = stops[index];
    const wantedIds = [].concat(stop.billboard || []);
    const named = wantedIds.find((id) => boards.has(id));
    if (named) return boards.get(named);
    if (wantedIds.length) console.warn(`Stop ${stop.id}: billboard ${wantedIds.join(', ')} is unavailable; using the nearest board.`);

    probe.fov = stop.fov || 55;
    probe.aspect = camera.aspect || 16 / 9;
    probe.position.fromArray(stop.position);
    probe.lookAt(...stop.target);
    probe.updateProjectionMatrix();
    probe.updateMatrixWorld();

    let best = null;
    let bestScore = -Infinity;
    for (const board of boards.values()) {
      toEye.subVectors(probe.position, board.centre);
      const distance = toEye.length();
      const facing = board.normal.dot(toEye) / distance;
      projected.copy(board.centre).project(probe);
      const inView = projected.z < 1 && Math.abs(projected.x) < 0.9 && Math.abs(projected.y) < 0.9;
      let score;
      if (facing > 0.25 && inView) {
        const apparent = (board.width * board.height * facing) / (distance * distance);
        score = 1 + apparent * (1 - 0.4 * Math.hypot(projected.x, projected.y));
      } else {
        // Nothing suitable on screen: the nearest board that at least faces the camera.
        score = (facing > 0.25 ? 0 : -1) - distance / 10000;
      }
      if (score > bestScore) {
        best = board;
        bestScore = score;
      }
    }
    return best;
  }

  // Screen pixels per canvas pixel on the board's flat face, seen from the stop's resting
  // camera at 1920 x 1080 (the size the readability targets are set for).
  const WORLD_UP = new THREE.Vector3(0, 1, 0);
  const across = new THREE.Vector3();
  const pointA = new THREE.Vector3();
  const pointB = new THREE.Vector3();
  function screenScale(board, stop) {
    probe.fov = stop.fov || 55;
    probe.aspect = 1920 / 1080;
    probe.position.fromArray(stop.position);
    probe.lookAt(...stop.target);
    probe.updateProjectionMatrix();
    probe.updateMatrixWorld();
    const pixels = (axis, length) => {
      pointA.copy(board.centre).addScaledVector(axis, length / 2).project(probe);
      pointB.copy(board.centre).addScaledVector(axis, -length / 2).project(probe);
      return Math.hypot((pointA.x - pointB.x) * 960, (pointA.y - pointB.y) * 540);
    };
    across.crossVectors(WORLD_UP, board.normal).normalize();
    const flatCanvasWidth = (board.safe.to - board.safe.from) * board.canvasWidth;
    const k = Math.min(pixels(across, board.width) / flatCanvasWidth, pixels(WORLD_UP, board.height) / board.canvasHeight);
    return Number.isFinite(k) && k > 1e-4 ? k : 1e-4;
  }

  // Rendered text sizes for a stop (cap heights in px at 1920 x 1080); draws nothing on screen.
  function measureStop(stopIndex) {
    const slide = slideFor(stops[stopIndex]?.slide);
    const board = slide && boardFor(stopIndex);
    if (!board) return null;
    const step = stepFor(stopIndex, slide);
    const k = screenScale(board, stops[stopIndex]);
    const { metrics } = drawSlide(board, slide, step, k, true);
    // How many times larger the board must appear on screen for the text to fit at the targets.
    let need = 1;
    if (!metrics.pass) {
      let low = 1;
      let high = 8;
      for (let i = 0; i < 10; i++) {
        const mid = (low + high) / 2;
        if (drawSlide(board, slide, step, k * mid, true).metrics.pass) high = mid; else low = mid;
      }
      need = high;
    }
    return { id: stops[stopIndex].id, board: board.id, ...metrics, needScale: +need.toFixed(2) };
  }

  /* ----- showing and restoring ----- */

  // Starts a wipe from whatever the board shows now to `texture` (null = the original ad).
  function wipeTo(board, texture) {
    if (!board.screen) {
      if (!texture) return;
      board.screen = screenMaterial(board, backdropTexture);
      board.from = null;
      board.to = null;
      board.mesh.material = board.screen;
    }
    const u = board.screen.uniforms;
    board.from?.dispose();
    board.from = board.to;
    board.to = texture;
    board.progress = 0;
    u.slideA.value = board.from;
    u.hasA.value = board.from ? 1 : 0;
    u.slideB.value = texture;
    u.hasB.value = texture ? 1 : 0;
    u.progress.value = 0;
  }

  function release(board) {
    board.mesh.material = board.baseScreen;
    board.screen?.dispose();
    board.from?.dispose();
    board.to?.dispose();
    board.screen = board.from = board.to = null;
  }

  function show(stopIndex) {
    if (disposed || !stops[stopIndex]) return;
    const slide = slideFor(stops[stopIndex].slide);
    const board = slide && boardFor(stopIndex);
    if (!board) return;
    const step = stepFor(stopIndex, slide);
    const key = `${board.id}/${slide.n}/${step}`;
    if (key === activeKey) return;
    const { canvas, metrics } = drawSlide(board, slide, step, screenScale(board, stops[stopIndex]));
    if (!metrics.pass) console.warn(`Stop ${stops[stopIndex].id}: text on ${board.id} is below the size targets (title ${metrics.titlePx}px, body ${metrics.bodyPx}px).`);
    board.metrics = metrics;
    const texture = textureFrom(canvas);
    if (active && active !== board) wipeTo(active, null);
    wipeTo(board, texture);
    active = board;
    activeKey = key;
  }

  // Advances running wipes. Costs nothing when no wipe is running.
  function update(dt) {
    if (disposed || !(dt > 0)) return;
    for (const board of boards.values()) {
      if (!board.screen || board.progress >= 1) continue;
      board.progress = Math.min(1, board.progress + dt / WIPE_SECONDS);
      board.screen.uniforms.progress.value = board.progress;
      if (board.progress < 1) continue;
      if (!board.to) {
        release(board);
      } else if (board.from) {
        board.from.dispose();
        board.from = null;
        board.screen.uniforms.slideA.value = null;
        board.screen.uniforms.hasA.value = 0;
        // Both sides now hold the new picture, so A can safely mean "ad" until the next wipe.
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const board of boards.values()) {
      if (board.screen) release(board);
      board.mesh.material = board.original;
      board.baseScreen?.dispose();
    }
    backdropTexture.dispose();
    boards.clear();
    active = null;
  }

  // Extra, read-only: where the board for a stop is, for anything placed beside it.
  function boardInfo(stopIndex) {
    const board = stops[stopIndex] && boardFor(stopIndex);
    if (!board) return null;
    const { id, width, height } = board;
    return { id, width, height, centre: board.centre.clone(), normal: board.normal.clone() };
  }

  // 0-based demo step of a stop (-1 when the slide has no steps), for driving the 3D diagrams.
  const stepOf = (stopIndex) => {
    const slide = stops[stopIndex] && slideFor(stops[stopIndex].slide);
    return slide ? stepFor(stopIndex, slide) : -1;
  };

  return { show, update, dispose, boardInfo, measureStop, stepFor: stepOf };
}
