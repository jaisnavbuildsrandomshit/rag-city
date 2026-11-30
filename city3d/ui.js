// city3d/ui.js - controls only: bar, dialogs, input and loading state.
// Slide text and diagrams live in the 3D city (scenetext.js).
// Touches no 3D code. All navigation is requested through onGo(stopIndex, { instant }).

const SWIPE_PX = 50;
const SWIPE_MS = 900;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function button(className, text, label) {
  const b = el('button', className, text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  return b;
}

const pad = (n) => String(n).padStart(2, '0');

function parseReference(line) {
  const m = /^(.*?):\s*(https?:\/\/\S+)\s*$/.exec(line);
  return m ? { name: m[1], url: m[2] } : { name: line, url: null };
}

function externalLink(text, url) {
  const a = el('a', null, text);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

const CREDITS = [
  ['City model: '],
  ['Downtown Toronto (Yonge and Dundas)', 'https://sketchfab.com/3d-models/downtown-toronto-yonge-and-dundas-a867077e68b8443297d682bf4a21a1af'],
  [' by Daniel Boxer, '],
  ['CC BY-NC 4.0', 'https://creativecommons.org/licenses/by-nc/4.0/'],
  ['; textures resized and re-encoded. Sky: Kloppenheim 05 Pure Sky, Poly Haven, CC0; downscaled.'],
];

function creditLine(miniature) {
  const p = el('p', 'cityui-credits');
  if (miniature) {
    p.textContent = 'City model: original miniature built for RAG City. Sky: Kloppenheim 05 Pure Sky, Poly Haven, CC0; downscaled.';
    return p;
  }
  for (const [text, url] of CREDITS) p.append(url ? externalLink(text, url) : text);
  return p;
}

function referenceList(lines) {
  const list = el('ol', 'cityui-refs');
  for (const line of lines) {
    const { name, url } = parseReference(line);
    const item = el('li');
    if (url) {
      item.append(externalLink(name, url));
    } else {
      item.textContent = name;
    }
    list.append(item);
  }
  return list;
}

export function createUI({ slides, stops, onGo, miniature = false, onFlyover = null, onLighting = null }) {
  const listeners = [];
  const listen = (target, type, fn, options) => {
    target.addEventListener(type, fn, options);
    listeners.push(() => target.removeEventListener(type, fn, options));
  };

  /* ---------- stop → slide / step mapping ---------- */

  const slideIndexOf = (ref) =>
    slides.findIndex((s) => s.n === ref || s.id === ref || String(s.n) === String(ref));

  // info[i] = { slide, step } where step is a 0-based index into slide.steps, or -1.
  const info = stops.map((stop) => ({ slide: slides[slideIndexOf(stop.slide)] || null, step: -1, raw: stop.step }));
  for (const slide of slides) {
    if (!slide.steps) continue;
    const own = info.filter((e) => e.slide === slide);
    const numbers = own.map((e) => e.raw).filter((v) => v !== null && v !== undefined && v !== '').map(Number);
    // Steps are read as 1-based unless the stops clearly count 0 … length-1.
    const zeroBased = numbers.includes(0) && Math.max(...numbers) === slide.steps.length - 1;
    for (const e of own) {
      if (e.raw === null || e.raw === undefined || e.raw === '') continue;
      const k = Number(e.raw) - (zeroBased ? 0 : 1);
      if (k >= 0 && k < slide.steps.length) e.step = k;
    }
  }
  const firstStopOf = (slide) => info.findIndex((e) => e.slide === slide);
  const displayNumber = (slide) => miniature ? slides.indexOf(slide) + 1 : slide.n;

  const sourcesSlide = slides.find((s) => s.n === 30) || slides[slides.length - 1];

  /* ---------- stylesheet ---------- */

  let ownStylesheet = null;
  const cssUrl = new URL('./ui.css', import.meta.url).href;
  if (![...document.querySelectorAll('link[rel="stylesheet"]')].some((l) => l.href === cssUrl)) {
    ownStylesheet = el('link');
    ownStylesheet.rel = 'stylesheet';
    ownStylesheet.href = cssUrl;
    document.head.append(ownStylesheet);
  }

  /* ---------- DOM ---------- */

  const root = el('div', 'cityui');
  // Keeps the unstyled DOM from flashing if the stylesheet arrives late.
  if (ownStylesheet) {
    root.style.visibility = 'hidden';
    const reveal = () => { root.style.visibility = ''; };
    listen(ownStylesheet, 'load', reveal);
    listen(ownStylesheet, 'error', reveal);
  }

  const bar = el('nav', 'cityui-bar');
  bar.setAttribute('aria-label', 'Presentation controls');
  const prevBtn = button('cityui-btn cityui-arrow', '‹', 'Previous');
  const readout = el('div', 'cityui-readout');
  const readoutSlide = el('span', null, `-- / ${slides.length}`);
  const readoutStep = el('span', 'cityui-readout-step');
  readout.append(readoutSlide, readoutStep);
  const nextBtn = button('cityui-btn cityui-arrow', '›', 'Next');
  const indexBtn = button('cityui-btn', 'Index', 'Index of slides');
  const notesBtn = button('cityui-btn', 'Notes', 'Notes for the presenter');
  const sourcesBtn = button('cityui-btn', 'Sources', 'Sources for this slide');
  const fullBtn = button('cityui-btn', 'Fullscreen', 'Enter fullscreen');
  for (const b of [indexBtn, notesBtn, sourcesBtn]) b.setAttribute('aria-haspopup', 'dialog');
  const pager = el('div', 'cityui-group');
  pager.append(prevBtn, readout, nextBtn);
  const tools = el('div', 'cityui-group');
  // × tucks the whole bar away to the right; a small tab on the edge brings it back.
  const hideBtn = button('cityui-btn cityui-hide', '×', 'Hide controls (H)');
  tools.append(indexBtn, notesBtn, sourcesBtn, fullBtn, hideBtn);
  bar.append(pager, tools);
  const showTab = button('cityui-showtab', '‹', 'Show controls (H)');
  showTab.hidden = true;

  const announcer = el('div', 'cityui-sr');
  announcer.setAttribute('aria-live', 'polite');

  const loading = el('div', 'cityui-loading');
  loading.hidden = true;
  const loadingBox = el('div', 'cityui-loading-box');
  const loadingLabel = el('p', 'cityui-loading-label', 'Loading the city');
  const track = el('div', 'cityui-track');
  track.setAttribute('role', 'progressbar');
  track.setAttribute('aria-label', 'Loading progress');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  const fill = el('div', 'cityui-fill');
  track.append(fill);
  const percent = el('p', 'cityui-percent');
  loadingBox.append(loadingLabel, track, percent);
  loading.append(loadingBox);

  function makeDialog(id, heading) {
    const dialog = el('dialog', `cityui-dialog cityui-dialog-${id}`);
    const title = el('h2', null, heading);
    title.id = `cityui-${id}-title`;
    dialog.setAttribute('aria-labelledby', title.id);
    const head = el('header');
    const close = button('cityui-btn', 'Close', `Close ${heading.toLowerCase()}`);
    head.append(title, close);
    const body = el('div', 'cityui-dialog-body');
    dialog.append(head, body);
    listen(close, 'click', () => dialog.close());
    // A click on the backdrop lands on the dialog element itself.
    listen(dialog, 'click', (e) => { if (e.target === dialog) dialog.close(); });
    return { dialog, body };
  }
  const indexDialog = makeDialog('index', 'Index');
  const notesDialog = makeDialog('notes', 'Notes');
  const sourcesDialog = makeDialog('sources', 'Sources');
  const dialogs = [indexDialog.dialog, notesDialog.dialog, sourcesDialog.dialog];

  root.append(bar, showTab, loading, announcer, ...dialogs);
  document.body.append(root);

  let barHidden = false;
  function setBarHidden(hide) {
    barHidden = hide;
    bar.classList.toggle('cityui-bar-tucked', hide);
    bar.inert = hide || busy;
    showTab.hidden = !hide;
    try { localStorage.setItem('ragcity.barHidden', hide ? '1' : '0'); } catch { /* private mode */ }
  }
  listen(hideBtn, 'click', () => setBarHidden(true));
  listen(showTab, 'click', () => setBarHidden(false));
  listen(showTab, 'mousedown', (e) => e.preventDefault());
  try { if (localStorage.getItem('ragcity.barHidden') === '1') setBarHidden(true); } catch { /* ignore */ }

  /* ---------- state ---------- */

  let target = -1;       // current stop; Previous/Next count from here
  let busy = false;
  let destroyed = false;

  /* ---------- position readout ---------- */

  // The app calls this when the current stop changes. show(-1) is accepted and ignored.
  function show(stopIndex) {
    if (destroyed || !info[stopIndex]?.slide) return;
    target = stopIndex;
    const { slide, step } = info[stopIndex];
    readoutSlide.textContent = `${pad(displayNumber(slide))} / ${slides.length}`;
    readoutStep.textContent = step >= 0 ? `${step + 1}/${slide.steps.length}` : '';
    prevBtn.setAttribute('aria-disabled', String(target <= 0));
    nextBtn.setAttribute('aria-disabled', String(target >= stops.length - 1));
    announcer.textContent = step >= 0
      ? `Slide ${displayNumber(slide)}, step ${step + 1} of ${slide.steps.length}: ${slide.steps[step].label}`
      : `Slide ${displayNumber(slide)}: ${slide.title}`;
  }
  /* ---------- navigation requests ---------- */

  function go(index, instant = false) {
    if (busy || destroyed) return;
    const i = Math.max(0, Math.min(stops.length - 1, index));
    if (i !== target) onGo(i, { instant }); // the app answers with show()
  }
  const next = () => go(target + 1);
  const previous = () => go(target < 0 ? 0 : target - 1);

  /* ---------- dialogs ---------- */

  const anyDialogOpen = () => dialogs.some((d) => d.open);
  const currentSlide = () => (info[target] && info[target].slide) || slides[0];

  function openIndex() {
    const current = currentSlide();
    const list = el('ol', 'cityui-index');
    let currentButton = null;
    for (const slide of slides) {
      const item = el('li');
      const b = button('cityui-entry');
      b.append(el('span', 'cityui-entry-n', pad(displayNumber(slide))), el('span', null, slide.title));
      const stop = firstStopOf(slide);
      b.disabled = stop < 0;
      b.dataset.stop = String(stop);
      if (slide === current) {
        b.setAttribute('aria-current', 'true');
        currentButton = b;
      }
      item.append(b);
      list.append(item);
    }
    const cityLink = el('a', 'cityui-city-switch', miniature ? 'Switch to Downtown Toronto' : 'Switch to Miniature City');
    const url = new URL(location.href);
    if (miniature) url.searchParams.delete('city');
    else url.searchParams.set('city', 'miniature');
    cityLink.href = url.href;
    indexDialog.body.replaceChildren(cityLink, list);
    if (onFlyover) indexDialog.body.insertBefore(flyoverButton, list);
    if (onLighting) indexDialog.body.insertBefore(lightingButton, list);
    indexDialog.dialog.showModal();
    if (currentButton) {
      currentButton.focus({ preventScroll: true });
      currentButton.scrollIntoView({ block: 'center' });
    }
  }

  function openNotes() {
    const slide = currentSlide();
    notesDialog.body.replaceChildren(
      el('p', 'cityui-eyebrow', `Slide ${displayNumber(slide)} / ${slides.length}`),
      el('h3', null, slide.title),
      el('p', null, slide.notes),
    );
    notesDialog.dialog.showModal();
  }

  function openSources() {
    const slide = currentSlide();
    sourcesDialog.body.replaceChildren(
      el('p', 'cityui-eyebrow', `Slide ${displayNumber(slide)}`),
      el('p', 'cityui-source-label', slide.sourceLabel),
      el('h3', null, 'References'),
      referenceList(sourcesSlide.body),
      creditLine(miniature),
    );
    sourcesDialog.dialog.showModal();
  }

  function openOnly(open) {
    if (!anyDialogOpen()) open();
  }

  function toggleFullscreen() {
    const request = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen?.();
    request?.catch?.(() => {}); // the browser may refuse; the deck carries on windowed
  }

  /* ---------- events ---------- */

  listen(prevBtn, 'click', previous);
  listen(nextBtn, 'click', next);
  listen(indexBtn, 'click', () => openOnly(openIndex));
  const flyoverButton = button('cityui-btn', 'Replay city flyover', 'Replay city flyover');
  listen(flyoverButton, 'click', () => {
    indexDialog.dialog.close();
    document.activeElement?.blur?.();
    onFlyover?.();
  });
  const lightingButton = button('cityui-btn', 'Lighting: Auto', 'Lighting: Auto');
  listen(lightingButton, 'click', () => {
    const mode = onLighting?.();
    if (!mode) return;
    lightingButton.textContent = `Lighting: ${mode}`;
    lightingButton.setAttribute('aria-label', lightingButton.textContent);
  });
  listen(notesBtn, 'click', () => openOnly(openNotes));
  listen(sourcesBtn, 'click', () => openOnly(openSources));
  listen(fullBtn, 'click', toggleFullscreen);
  if (!document.fullscreenEnabled) fullBtn.disabled = true;
  listen(document, 'fullscreenchange', () => {
    const on = Boolean(document.fullscreenElement);
    fullBtn.setAttribute('aria-label', on ? 'Exit fullscreen' : 'Enter fullscreen');
    fullBtn.setAttribute('aria-pressed', String(on));
  });

  // A mouse click must not leave focus on a bar button, or the arrow keys would go quiet.
  listen(bar, 'mousedown', (e) => e.preventDefault());

  listen(indexDialog.body, 'click', (e) => {
    const entry = e.target.closest('.cityui-entry');
    if (!entry) return;
    indexDialog.dialog.close();
    document.activeElement?.blur?.();
    go(Number(entry.dataset.stop), true);
  });

  // Keys pressed inside the UI stay with the UI's own handler on window.
  listen(window, 'keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (anyDialogOpen()) return; // the native dialog handles Escape
    const focused = e.target instanceof Element ? e.target : null;
    const control = focused?.closest('button, a[href], input, select, textarea, summary, [contenteditable]:not([contenteditable="false"])');
    if (control) {
      if (e.key === 'Escape') control.blur();
      return;
    }
    if (busy) return;

    const actions = {
      ArrowRight: next,
      ' ': next,
      PageDown: next,
      ArrowLeft: previous,
      PageUp: previous,
      Backspace: previous,
      Home: () => go(0, true),
      End: () => go(stops.length - 1, true),
      o: () => openIndex(),
      n: () => openNotes(),
      f: toggleFullscreen,
      h: () => setBarHidden(!barHidden),
    };
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (!Object.hasOwn(actions, key)) return;
    e.preventDefault();
    if (!e.repeat) actions[key]();
  });

  // Swipe or drag across the canvas. Touch events are used for fingers because
  // pointer events are cancelled when the browser claims the gesture.
  let swipe = null;
  const onCanvas = (t) =>
    t instanceof HTMLCanvasElement || t === document.body || t === document.documentElement;
  const startSwipe = (x, y) => { swipe = { x, y, time: performance.now() }; };
  const endSwipe = (x, y) => {
    if (!swipe) return;
    const dx = x - swipe.x;
    const dy = y - swipe.y;
    const quick = performance.now() - swipe.time < SWIPE_MS;
    swipe = null;
    if (busy || anyDialogOpen() || !quick) return;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0) next(); else previous();
  };
  listen(window, 'touchstart', (e) => {
    swipe = null;
    if (e.touches.length === 1 && onCanvas(e.target)) startSwipe(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  listen(window, 'touchmove', (e) => { if (e.touches.length > 1) swipe = null; }, { passive: true });
  listen(window, 'touchend', (e) => {
    const t = e.changedTouches[0];
    endSwipe(t.clientX, t.clientY);
  }, { passive: true });
  listen(window, 'touchcancel', () => { swipe = null; }, { passive: true });
  listen(window, 'pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button === 0 && onCanvas(e.target)) startSwipe(e.clientX, e.clientY);
  });
  listen(window, 'pointerup', (e) => {
    if (e.pointerType === 'mouse') endSwipe(e.clientX, e.clientY);
  });

  /* ---------- loading ---------- */

  function setBusy(isLoading, fraction, label) {
    if (destroyed) return;
    busy = Boolean(isLoading);
    loading.hidden = !busy;
    root.classList.toggle('is-busy', busy);
    bar.inert = busy || barHidden;
    if (!busy) return;
    if (label) loadingLabel.textContent = label;
    const known = Number.isFinite(fraction);
    track.classList.toggle('is-indeterminate', !known);
    if (known) {
      const f = Math.max(0, Math.min(1, fraction));
      fill.style.transform = `scaleX(${f})`;
      percent.textContent = `${Math.round(f * 100)}%`;
      track.setAttribute('aria-valuenow', String(Math.round(f * 100)));
    } else {
      fill.style.transform = '';
      percent.textContent = '';
      track.removeAttribute('aria-valuenow');
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    for (const d of dialogs) if (d.open) d.close();
    for (const off of listeners.splice(0)) off();
    root.remove();
    ownStylesheet?.remove();
  }
  return { show, setBusy, destroy };
}
