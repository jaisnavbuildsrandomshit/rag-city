// city3d/app.js — wiring: data, world, flight, UI, the render loop, deep links and history.
//
// Panel timing: the slide panel stays up at all times. A new stop's text goes on screen as the
// camera sets off and stays through the flight.
//
// History: navigation requested through the UI pushes an entry; the first load, arrivals and
// route changes only replace it. popstate and hashchange share one handler, route().

const MAX_DT = 1 / 20;        // seconds; a long stall slows the flight instead of jumping it
const RESIZE_MS = 150;

const canvas = document.getElementById('city');
const miniature = new URLSearchParams(location.search).get('city') === 'miniature';
const FLYOVER_DURATION = 15;
let introWaypoints = null;

let world = null;
let flight = null;
let ui = null;
let text = null;              // billboard text (scenetext.js); optional
let diagrams = null;          // 3D diagrams (diagrams3d.js); optional
let glass = null;
let traffic = null;
let guideRobot = null;
let slides = [];
let stops = [];
let current = -1;             // stop most recently requested
let ready = false;
let failed = false;
let frameId = 0;
let lastTime = -1;            // -1: the next frame has no previous timestamp, so dt = 0
let resizeTimer = 0;

/* ---------- failure ---------- */

function fail(message, error) {
  if (failed) return;
  failed = true;
  ready = false;
  stopLoop();
  if (error) console.error(message, error);
  else console.error(message);
  try { ui?.destroy(); } catch (e) { console.error(e); }
  try { text?.dispose?.(); } catch (e) { console.error(e); }
  try { diagrams?.dispose?.(); } catch (e) { console.error(e); }
  try { glass?.dispose(); } catch (e) { console.error(e); }
  try { traffic?.dispose(); } catch (e) { console.error(e); }
  try { guideRobot?.dispose(); } catch (e) { console.error(e); }
  try { world?.dispose?.(); } catch (e) { console.error(e); }
  canvas.hidden = true;
  const detail = error?.message ? ` (${String(error.message).replace(/\s+/g, ' ').slice(0, 200)})` : '';
  document.getElementById('fallback-message').textContent = message + detail;
  document.getElementById('fallback').hidden = false;
}

// Runs one boundary step; any throw ends in the readable fallback. Resolves to undefined on failure.
async function attempt(message, fn) {
  try {
    return await fn();
  } catch (error) {
    fail(`${message}.`, error);
    return undefined;
  }
}

/* ---------- data ---------- */

async function loadJSON(path) {
  const response = await fetch(new URL(path, import.meta.url), { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

async function loadModule(file, name) {
  const module = await import(file);
  if (typeof module[name] !== 'function') throw new Error(`${file} does not export ${name}()`);
  return module[name];
}

function hasWebGL() {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
}

/* ---------- deep links ---------- */

const clampIndex = (i) => Math.max(0, Math.min(stops.length - 1, Math.trunc(Number(i)) || 0));

function indexFromHash(hash) {
  let text = hash.replace(/^#/, '').toLowerCase();
  try { text = decodeURIComponent(text); } catch { return 0; }
  const find = (id) => stops.findIndex((s) => String(s.id).toLowerCase() === id);

  let i = find(text);
  if (i >= 0) return i;

  const match = /^s(\d{1,3})(?:\.(\d{1,3}))?$/.exec(text);
  if (!match) return 0;
  const slide = `s${String(Number(match[1])).padStart(2, '0')}`;
  const step = match[2] === undefined ? null : Number(match[2]);
  if (step !== null) {
    i = find(`${slide}.${step}`);
    // A slide's first step may carry the bare slide id.
    if (i < 0 && step === 1) i = find(slide);
    if (i < 0 && miniature && (slide === 's24' || slide === 's28')) {
      i = stops.findLastIndex((s) => s.id.startsWith(`${slide}.`));
    }
  } else {
    i = find(slide);
    if (i < 0) i = stops.findIndex((s) => String(s.id).toLowerCase().startsWith(`${slide}.`));
  }
  return i >= 0 ? i : 0;
}

function writeHash(index, push) {
  const hash = `#${stops[index].id}`;
  if (location.hash === hash) return;
  history[push ? 'pushState' : 'replaceState'](null, '', hash);
}

/* ---------- navigation ---------- */

// ui.js fades the card out before showing a different slide: its own go() drops the card, and
// show() on a visible card waits 160 ms. Hiding and showing in the same task swaps the text with
// no hidden frame painted. Steps within one slide keep the card and change only the step block.
// Shows the billboard and 3D diagram for a stop. Both are optional extras: a throw in either is
// logged and switched off, so the deck stays navigable.
function showScene(index, instant = false, snapLighting = false) {
  const stop = stops[index];
  const slideIndex = slides.findIndex((s) => s.n === stop.slide || s.id === stop.slide);
  const slide = slides[slideIndex];
  if (slide) world.lighting?.setSlideProgress(slideIndex / Math.max(1, slides.length - 1), snapLighting);
  if (text) {
    try { text.show(index); } catch (error) { console.error('Billboard text failed; switching it off.', error); text = null; }
  }
  if (diagrams && slide) {
    try {
      const step = miniature ? stop.step : Math.max(0, text ? text.stepFor(index) : -1);
      if (stop.robot) diagrams.show(null);
      else diagrams.show(slide, step, diagramAnchor(index));
    } catch (error) { console.error('3D diagrams failed; switching them off.', error); diagrams = null; }
  }
  guideRobot?.show(stop.robot, instant, stop.duration);
  if (glass && slide) glass.show(slide, stop, Boolean(diagrams?.has(slide.n)), slideIndex + 1);
}

// An authored stops[i].diagram wins. Otherwise the diagram stands beside the stop's billboard,
// on the side the camera is on, in open air and turned to face the camera.
function diagramAnchor(index) {
  const stop = stops[index];
  const cam = stop.position;
  if (stop.diagram) {
    // Authored anchors specify a camera point; diagrams3d expects a direction vector.
    const { position, facing } = stop.diagram;
    return {
      width: 20,
      ...stop.diagram,
      facing: facing && position ? facing.map((v, i) => v - position[i]) : facing,
    };
  }
  const info = text?.boardInfo(index);
  if (!cam) return null;
  if (!info) {
    // No billboard for this stop (the demos): hang the diagram in the view, 28 m or less ahead.
    const tgt = stop.target || [cam[0], cam[1], cam[2] - 1];
    const d = [tgt[0] - cam[0], tgt[1] - cam[1], tgt[2] - cam[2]];
    const flat = Math.hypot(d[0], d[2]) || 1;
    const reach = Math.min(28, flat);
    const pos = [cam[0] + (d[0] / flat) * reach, Math.max(8, tgt[1]), cam[2] + (d[2] / flat) * reach];
    return { position: pos, facing: [-d[0] / flat, 0, -d[2] / flat], width: 20 };
  }
  const n = info.normal;
  const flat = Math.hypot(n.x, n.z) || 1;
  let tx = n.z / flat;           // horizontal tangent: up x normal
  let tz = -n.x / flat;
  if (tx * (cam[0] - info.centre.x) + tz * (cam[2] - info.centre.z) < 0) { tx = -tx; tz = -tz; }
  const side = info.width / 2 + 12;
  const pos = [
    info.centre.x + tx * side + n.x * 6,
    Math.max(8, info.centre.y + n.y * 6),
    info.centre.z + tz * side + n.z * 6,
  ];
  const f = [cam[0] - pos[0], cam[1] - pos[1], cam[2] - pos[2]];
  const len = Math.hypot(...f) || 1;
  return { position: pos, facing: f.map((v) => v / len), width: 20 };
}

// ui.js fades the card out before showing a different slide: its own go() drops the card, and
// show() on a visible card waits 160 ms. Hiding and showing in the same task swaps the text with
// no hidden frame painted. Steps within one slide keep the card and change only the step block.
function travel(index, instant) {
  const newSlide = stops[current].slide !== stops[index].slide;
  current = index;
  if (newSlide) ui.show(-1);
  ui.show(index);
  glass?.setFlyover(false);
  showScene(index, instant);
  flight.goTo(index, { instant });
}
function onGo(requested, opts) {
  if (!ready) return;
  try {
    const index = clampIndex(requested);
    if (index === current) {
      ui.show(index);              // restores the card if the UI dropped it for this request
      return;
    }
    writeHash(index, true);
    travel(index, Boolean(opts?.instant));
  } catch (error) {
    fail('Navigation in the 3D city failed.', error);
  }
}

function replayFlyover() {
  if (!ready || !introWaypoints) return;
  onGo(0, { instant: true });
  glass?.setFlyover(true);
  flight.playIntro(introWaypoints, FLYOVER_DURATION);
}

// The one handler for popstate and hashchange. Both may fire for a single Back press;
// the second finds the stop already current and does nothing.
function route() {
  if (!ready) return;
  try {
    const index = indexFromHash(location.hash);
    writeHash(index, false);
    if (index !== current) travel(index, false);
  } catch (error) {
    fail('Navigation in the 3D city failed.', error);
  }
}

/* ---------- render loop ---------- */

function frame(time) {
  frameId = requestAnimationFrame(frame);
  const dt = lastTime < 0 ? 0 : Math.min(MAX_DT, Math.max(0, (time - lastTime) / 1000));
  lastTime = time;
  try {
    flight.update(dt);
    text?.update(dt);
    diagrams?.update(dt);
    traffic?.update(dt, world.lighting?.night ?? 0);
    guideRobot?.update(dt);
    world.render(dt);
    diagrams?.updateTypography();
    glass?.update(world.lighting?.night, guideRobot?.position);
  } catch (error) {
    fail('The 3D city stopped rendering.', error);
  }
}

function startLoop() {
  if (frameId || !ready || document.hidden) return;
  lastTime = -1;
  frameId = requestAnimationFrame(frame);
}

function stopLoop() {
  if (frameId) cancelAnimationFrame(frameId);
  frameId = 0;
}

function resize() {
  if (!ready) return;
  try {
    world.resize(window.innerWidth, window.innerHeight);
  } catch (error) {
    fail('The 3D city could not be resized.', error);
  }
}

/* ---------- start ---------- */

function progress(value, label) {
  if (failed) return;
  // Accepts (fraction, label) or ({ fraction, label }).
  if (value !== null && typeof value === 'object') {
    label = value.label ?? label;
    value = value.fraction ?? value.progress;
  }
  ui.setBusy(true, value, label);
}

async function start() {
  if (!hasWebGL()) {
    fail('The 3D city needs WebGL, which is not available in this browser.');
    return;
  }

  const data = await attempt('The presentation content could not be loaded', () => Promise.all([
    loadJSON('../content/manifest.json'),
    loadJSON('../content/city-stops.json'),
  ]));
  if (!data) return;

  const [manifest, tour] = data;
  slides = Array.isArray(manifest) ? manifest : manifest?.slides;
  stops = Array.isArray(tour) ? tour : tour?.stops;
  if (!Array.isArray(slides) || !slides.length || !Array.isArray(stops) || !stops.length) {
    fail('The presentation content is empty or has an unexpected format.');
    return;
  }
  const locations = await attempt('The presentation locations could not be loaded', async () => {
    if (!miniature) return (await loadJSON('../content/billboards.json')).billboards;
    const [stations, { miniatureRoute, miniatureFlyover }, { withRobotExample }] = await Promise.all([
      loadJSON('../content/miniature-stations.json'),
      import('./miniature-route.js'),
      import('./miniature-robot-story.js'),
    ]);
    stops = miniatureRoute(stops, stations);
    slides = withRobotExample(slides);
    const orderedSlides = [...new Set(stops.map((stop) => stop.slide))];
    slides = orderedSlides.map((number) => slides.find((slide) => slide.n === number));
    introWaypoints = miniatureFlyover;
    return stations;
  });
  if (!locations) return;

  ui = await attempt('The slide interface (ui.js) could not start', async () => {
    const createUI = await loadModule('./ui.js', 'createUI');
    return createUI({
      slides, stops, onGo, miniature,
      onFlyover: miniature ? replayFlyover : null,
      onLighting: miniature ? () => world?.lighting?.nextMode() : null,
    });
  });
  if (!ui) return;
  await attempt('The slide interface (ui.js) could not start', () => ui.setBusy(true, 0, 'Loading the city'));

  world = await attempt('The 3D city model could not be loaded', async () => {
    const createWorld = await loadModule('./world.js', 'createWorld');
    return createWorld({ canvas, onProgress: progress, miniature });
  });
  if (!world || failed) return;

  const flyIn = miniature && !location.hash && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  flight = await attempt('The camera flight (flight.js) could not start', async () => {
    const createFlight = await loadModule('./flight.js', 'createFlight');
    return createFlight({ camera: world.camera, stops, miniature });
  });
  if (!flight || failed) return;

  await attempt('The 3D city could not be shown', async () => {
    if (miniature) {
      const [{ createMiniatureGlass }, { createMiniatureTraffic }, { createGuideRobot }] = await Promise.all([
        import('./miniature-glass.js'),
        import('./miniature-traffic.js'),
        import('./miniature-guide-robot.js'),
      ]);
      glass = createMiniatureGlass(world.camera, locations);
      traffic = createMiniatureTraffic(world.scene);
      guideRobot = createGuideRobot(world.scene, world.camera);
    } else {
      try {
        const createSceneText = await loadModule('./scenetext.js', 'createSceneText');
        const root = world.scene.children.find((o) => o.name === 'downtown') || world.scene;
        text = createSceneText({ scene: world.scene, root, camera: world.camera, stops, slides, billboards: locations });
      } catch (error) { console.error('Billboard text unavailable.', error); text = null; }
    }
    try {
      const createDiagrams3D = await loadModule('./diagrams3d.js', 'createDiagrams3D');
      diagrams = createDiagrams3D({ scene: world.scene, camera: world.camera, miniature });
    } catch (error) { console.error('3D diagrams unavailable.', error); diagrams = null; }

    flight.onArrive?.(() => {
      glass?.setFlyover(false);
      writeHash(current, false);
    });
    world.resize(window.innerWidth, window.innerHeight);
    const index = indexFromHash(location.hash);
    writeHash(index, false);
    current = index;
    if (flyIn) {
      glass?.setFlyover(true);
      flight.playIntro(introWaypoints, FLYOVER_DURATION);
    }
    else flight.goTo(index, { instant: true });
    flight.update(0);
    showScene(index, true, true);
    world.render(0);
    ui.setBusy(false);
    ui.show(index);
    glass?.update(world.lighting?.night, guideRobot?.position);
    // Inspection hook for diagnosing the live scene; only with ?debug in the URL.
    if (new URLSearchParams(location.search).has('debug')) window.__rag = { world, flight, text, diagrams, stops, slides };
    ready = true;
    startLoop();
  });
}

window.addEventListener('popstate', route);
window.addEventListener('hashchange', route);
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(resize, RESIZE_MS);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopLoop();
  else startLoop();
});

start().catch((error) => fail('The 3D city presentation could not start.', error));
