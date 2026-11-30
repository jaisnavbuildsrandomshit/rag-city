/*
 * flight.js - camera rig and route for RAG CITY 3D (Agent C).
 *
 * Pure maths and camera state: no DOM, no events, no loading, no rendering.
 * The app calls update(dt) once per frame. Coordinates are glTF/three.js Y-up metres.
 *
 * How it works
 *  - Every pair of neighbouring stops is a "leg". Legs chain into one route measured
 *    by a single distance coordinate (sigma). Next/Back only changes the sigma being
 *    aimed for, so rapid presses read as one continuous flight along the authored path.
 *  - Jumps of more than DIRECT_JUMP stops (slide index) and moves that start off the
 *    route fly a "hop" from the current pose: up above the roofline, across, down.
 *  - A short output filter rounds any corner where two move styles meet at speed.
 *
 * Self-test: `import { __selfTest } from './flight.js'; console.log(__selfTest())`
 */
import * as THREE from 'three';

const FLOOR_Y = 1.65;          // hard minimum camera height
const MIN_DURATION = 1.4;
const MAX_DURATION = 5.0;
const MAX_DT = 1 / 20;         // a stalled frame never advances more than this
const FILTER_TAU = 0.09;       // output smoothing time constant, seconds
const CARRY_TIME = 1.0;        // how long leftover momentum takes to die away
const MAX_CARRY_SPEED = 120;   // m/s
const DIRECT_JUMP = 3;         // farther than this many stops: hop, don't retrace
const LUT_SIZE = 64;
const CRUISE_Y = 130;          // hops cross at least this high
const ROOF_Y = 115;            // above this, nothing near the route is in the way
const CLIMB_CORNER = 35;       // metres of climb/descent used to round each corner
const CROSS_CORNER = 90;       // metres of crossing used to round each corner
const LOW_CARRY_TIME = 0.35;   // below the roofline, leftover momentum dies quickly
const MAX_HOP_DURATION = 6.5;
const DRIFT_POS = 0.04;        // metres
const DRIFT_ANGLE = THREE.MathUtils.degToRad(0.15);
const TAU = Math.PI * 2;

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = (x) => x * x * (3 - 2 * x);
const smoother = (x) => x * x * x * (x * (x * 6 - 15) + 10);
const bump = (q) => Math.max(0, Math.sin(Math.PI * q));

/** Duration in seconds for a move covering `d` metres. 30 m -> 2.4 s, 400 m -> 5 s. */
const autoDuration = (d) => clamp(MIN_DURATION + 0.18 * Math.sqrt(d), MIN_DURATION, MAX_DURATION);

/*
 * Easing: quintic from 0 to 1 with initial slope m and zero final slope/acceleration.
 * m = 0 is exactly smootherstep. Monotonic for 0 <= m <= 2.5.
 */
const ease = (u, m) => smoother(u) + m * u * (1 - u * u * (6 - u * (8 - 3 * u)));
const easeSlope = (u, m) => (1 - u) * (1 - u) * (m + 2 * m * u + (30 - 15 * m) * u * u);

// Almost constant travel speed, with short eased starts and stops.
const RAMP = .21;
function cruiseEase(u) {
  if (u > 1 - RAMP) return 1 - cruiseEase(1 - u);
  if (u >= RAMP) return (u - RAMP / 2) / (1 - RAMP);
  const q = u / RAMP;
  return (q ** 3 - .5 * q ** 4) * RAMP / (1 - RAMP);
}
const cruiseSlope = (u) => smooth(Math.min(u, 1 - u, RAMP) / RAMP) / (1 - RAMP);

/* Leftover velocity: starts at 0 with slope 1, ends at 0 with zero slope. */
const carry = (t, T) => (t >= T ? 0 : t * (1 - t / T) ** 3);
const carrySlope = (t, T) => (t >= T ? 0 : (1 - t / T) ** 2 * (1 - (4 * t) / T));

/*
 * Aspect-independent framing. A pose's fov is the vertical fov AT 16:9. Narrower than
 * 16:9 the horizontal fov of that 16:9 view is preserved:
 *   hfov = 2*atan(tan(vfov/2) * 16/9);  vfov' = 2*atan(tan(hfov/2) / aspect) = 2*atan(tan(vfov/2) * (16/9) / aspect)
 * capped at MAX_VFOV. At 16:9 or wider the fov is unchanged.
 */
const REF_ASPECT = 16 / 9;
const MAX_VFOV = 85;
function framedFov(vfov, aspect) {
  if (!(aspect > 0) || aspect >= REF_ASPECT) return vfov;
  const wide = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(vfov) / 2) * REF_ASPECT / aspect);
  return Math.max(vfov, Math.min(MAX_VFOV, THREE.MathUtils.radToDeg(wide)));
}

const makePose = () => ({ pos: new THREE.Vector3(), tgt: new THREE.Vector3(), fov: 55 });

function copyPose(out, p) {
  out.pos.copy(p.pos);
  out.tgt.copy(p.tgt);
  out.fov = p.fov;
  return out;
}

function toVector(a, fallback) {
  if (Array.isArray(a) && a.length >= 3 && a.slice(0, 3).every(Number.isFinite)) {
    return new THREE.Vector3(a[0], a[1], a[2]);
  }
  return fallback ? fallback.clone() : null;
}

function normaliseStops(stops, defaultFov) {
  const out = [];
  let prevPos = new THREE.Vector3(0, 80, 250);
  let prevTgt = new THREE.Vector3(0, 10, 0);
  for (const raw of Array.isArray(stops) ? stops : []) {
    const s = raw || {};
    const pos = toVector(s.position, prevPos);
    pos.y = Math.max(pos.y, FLOOR_Y);
    const tgt = toVector(s.target, prevTgt);
    if (pos.distanceToSquared(tgt) < 0.01) tgt.z -= 10;
    out.push({
      pos,
      tgt,
      fov: Number.isFinite(s.fov) ? clamp(s.fov, 15, 100) : defaultFov,
      move: ['fly', 'track', 'orbit', 'push', 'descend'].includes(s.move) ? s.move : 'fly',
      duration: Number.isFinite(s.duration) && s.duration > 0 ? s.duration : null,
      via: (Array.isArray(s.via) ? s.via : []).map((v) => toVector(v)).filter(Boolean),
      lookVia: (Array.isArray(s.lookVia) ? s.lookVia : []).map((v) => toVector(v)).filter(Boolean),
    });
    prevPos = pos;
    prevTgt = tgt;
  }
  return out;
}

const apart = (a, b) => a.distanceToSquared(b) > 0.0025;

/* Centripetal Catmull-Rom through `chain`, with `pre`/`post` only shaping the tangents. */
function spline(chain, pre, post) {
  const pts = [chain[0]];
  for (const p of chain) if (apart(p, pts[pts.length - 1])) pts.push(p);
  if (pts.length === 1) {
    const a = chain[0];
    const b = chain[chain.length - 1];
    return (q, out) => out.lerpVectors(a, b, q);
  }
  const n = pts.length;
  const before = pre || pts[0].clone().multiplyScalar(2).sub(pts[1]);
  const after = post || pts[n - 1].clone().multiplyScalar(2).sub(pts[n - 2]);
  const curve = new THREE.CatmullRomCurve3([before, ...pts, after], false, 'centripetal');
  return (q, out) => curve.getPoint((1 + q * (n - 1)) / (n + 1), out);
}

/* Nearest point in `list`, walking from `from` in direction `dir`, that differs from `ref`. */
function neighbour(list, from, dir, ref) {
  for (let i = from; i >= 0 && i < list.length; i += dir) {
    if (apart(list[i], ref)) return list[i];
  }
  return null;
}

/* Leg k runs from stop k-1 to stop k and takes its style, vias and duration from stop k. */
function makeLeg(stops, k, calm = false) {
  const a = stops[k - 1];
  const b = stops[k];
  const positions = stops.map((s) => s.pos);
  const targets = stops.map((s) => s.tgt);
  const posCurve = spline(
    [a.pos, ...b.via, b.pos],
    calm ? null : neighbour(positions, k - 2, -1, a.pos),
    calm ? null : neighbour(positions, k + 1, 1, b.pos),
  );
  const tgtCurve = spline(
    [a.tgt, ...(b.lookVia.length === b.via.length ? b.lookVia : []), b.tgt],
    calm ? null : neighbour(targets, k - 2, -1, a.tgt),
    calm ? null : neighbour(targets, k + 1, 1, b.tgt),
  );
  const straight = a.pos.distanceTo(b.pos);
  const routed = b.via.length > 0;
  const lift = calm ? 0 : clamp((straight - 25) * 0.12, 0, 35);
  const pivot = b.tgt;
  const r0 = Math.hypot(a.pos.x - pivot.x, a.pos.z - pivot.z);
  const r1 = Math.hypot(b.pos.x - pivot.x, b.pos.z - pivot.z);
  const th0 = Math.atan2(a.pos.x - pivot.x, a.pos.z - pivot.z);
  let swing = Math.atan2(b.pos.x - pivot.x, b.pos.z - pivot.z) - th0;
  swing = Math.atan2(Math.sin(swing), Math.cos(swing)); // shortest way round

  /* q is the geometric parameter, 0 at stop k-1 and 1 at stop k. */
  function at(q, out) {
    tgtCurve(q, out.tgt);
    out.fov = lerp(a.fov, b.fov, smooth(q));
    switch (b.move) {
      case 'track':
        if (routed) posCurve(q, out.pos);
        else out.pos.lerpVectors(a.pos, b.pos, q);
        out.pos.y = lerp(a.pos.y, b.pos.y, smooth(q));
        break;
      case 'orbit':
        if (routed || r0 < 1 || r1 < 1) {
          posCurve(q, out.pos);
        } else {
          const r = lerp(r0, r1, q);
          const th = th0 + swing * q;
          out.pos.set(pivot.x + r * Math.sin(th), lerp(a.pos.y, b.pos.y, q), pivot.z + r * Math.cos(th));
        }
        break;
      case 'push':
        if (routed) posCurve(q, out.pos);
        else out.pos.lerpVectors(a.pos, b.pos, q);
        out.fov -= 4 * bump(q) ** 2;
        break;
      case 'descend': {
        // Get over the destination early, lose the height late.
        posCurve(routed ? q : 1 - (1 - q) ** 1.6, out.pos);
        if (!routed) out.pos.y = lerp(a.pos.y, b.pos.y, q ** 1.6);
        out.tgt.y -= clamp(Math.abs(a.pos.y - b.pos.y) * 0.15, 0, 8) * bump(q) ** 2;
        break;
      }
      default: // fly
        posCurve(q, out.pos);
        out.pos.y += lift * bump(q) ** 2;
    }
    out.pos.y = Math.max(out.pos.y, FLOOR_Y);
    return out;
  }

  // Arc-length table so speed is even along the leg and continuous across stops.
  const lut = new Float64Array(LUT_SIZE + 1);
  const p = makePose();
  const prev = copyPose(makePose(), at(0, p));
  const d0 = new THREE.Vector3();
  const d1 = new THREE.Vector3();
  for (let i = 1; i <= LUT_SIZE; i++) {
    at(i / LUT_SIZE, p);
    d0.subVectors(prev.tgt, prev.pos);
    d1.subVectors(p.tgt, p.pos);
    // A turn on the spot still counts as distance (30 m per radian).
    lut[i] = lut[i - 1] + Math.max(p.pos.distanceTo(prev.pos), d0.angleTo(d1) * 30);
    copyPose(prev, p);
  }
  const travelled = lut[LUT_SIZE];
  const length = Math.max(travelled, 1);

  function sample(fraction, out) {
    if (travelled < 1e-3) return at(fraction, out);
    const d = clamp(fraction, 0, 1) * travelled;
    let lo = 0;
    let hi = LUT_SIZE;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (lut[mid] < d) lo = mid;
      else hi = mid;
    }
    const span = lut[hi] - lut[lo];
    return at((lo + (span > 1e-9 ? (d - lut[lo]) / span : 0)) / LUT_SIZE, out);
  }

  return { length, sample, duration: b.duration };
}

/* Height profile of a hop as [across, height] points: up, rounded corner, over, rounded corner, down. */
function hopProfile(flat, startY, endY, cruise) {
  const rise = Math.min(CLIMB_CORNER, cruise - startY);
  const fall = Math.min(CLIMB_CORNER, cruise - endY);
  const run = Math.min(CROSS_CORNER, flat / 2);
  const pts = [[0, startY]];
  const corner = (p0, p1, p2) => {
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const a = (1 - t) * (1 - t);
      const b = 2 * t * (1 - t);
      const c = t * t;
      pts.push([a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]]);
    }
  };
  corner([0, cruise - rise], [0, cruise], [run, cruise]);
  corner([flat - run, cruise], [flat, cruise], [flat, cruise - fall]);
  pts.push([flat, endY]);
  return pts;
}

/*
 * Flight between two arbitrary poses, used where there is no authored path. The
 * camera climbs above the roofline before it goes sideways and comes down only once
 * it is over the destination. Corners are rounded so it reads as one swoop.
 */
function makeHop(from, to, roof = ROOF_Y, cruise = CRUISE_Y) {
  const a = copyPose(makePose(), from);
  const b = copyPose(makePose(), to);
  const flat = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z);
  // Already above everything, or practically the same spot: go straight.
  const direct = flat < 3 || Math.min(a.pos.y, b.pos.y) >= roof;
  const pts = direct ? null : hopProfile(flat, a.pos.y, b.pos.y, Math.max(cruise, a.pos.y, b.pos.y));

  const along = [0];
  for (let i = 1; pts && i < pts.length; i++) {
    along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const length = pts ? along[along.length - 1] : a.pos.distanceTo(b.pos);

  // The view turns by heading and pitch, so it never flips when passing over a target.
  const view = (p) => {
    const d = p.tgt.clone().sub(p.pos);
    const reach = d.length();
    return { reach, yaw: Math.atan2(d.x, d.z), pitch: Math.asin(clamp(d.y / (reach || 1), -1, 1)) };
  };
  const va = view(a);
  const vb = view(b);
  const turn = Math.atan2(Math.sin(vb.yaw - va.yaw), Math.cos(vb.yaw - va.yaw));

  function place(s, out) {
    if (!pts) return out.lerpVectors(a.pos, b.pos, s);
    const d = clamp(s, 0, 1) * length;
    let i = 1;
    while (i < pts.length - 1 && along[i] < d) i++;
    const span = along[i] - along[i - 1];
    const f = span > 1e-9 ? clamp((d - along[i - 1]) / span, 0, 1) : 1;
    const across = flat > 0 ? lerp(pts[i - 1][0], pts[i][0], f) / flat : 0;
    out.lerpVectors(a.pos, b.pos, across);
    out.y = lerp(pts[i - 1][1], pts[i][1], f);
    return out;
  }

  return {
    duration: pts
      ? clamp(1.8 + 0.16 * Math.sqrt(Math.max(length, Math.abs(turn) * 30)), MIN_DURATION, MAX_HOP_DURATION)
      : autoDuration(Math.max(length, Math.abs(turn) * 30)),
    sample(s, out) {
      place(s, out.pos);
      out.pos.y = Math.max(FLOOR_Y, out.pos.y);
      const k = smooth(clamp(s, 0, 1));
      const yaw = va.yaw + turn * k;
      let pitch = lerp(va.pitch, vb.pitch, k);
      if (pts) pitch = lerp(pitch, -0.45, 0.7 * bump(s) ** 2); // glance down over the city
      const reach = lerp(va.reach, vb.reach, k);
      out.tgt.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
        .multiplyScalar(reach)
        .add(out.pos);
      out.fov = lerp(a.fov, b.fov, k);
      return out;
    },
  };
}
export function createFlight({ camera, stops, miniature = false }) {
  const roof = miniature ? 17 : ROOF_Y;
  const cruise = miniature ? 27 : CRUISE_Y;
  const list = normaliseStops(stops, 55);
  const legs = [];
  const cum = [0]; // cum[i] = route coordinate of stop i
  for (let k = 1; k < list.length; k++) {
    const leg = makeLeg(list, k, miniature);
    legs.push(leg);
    cum.push(cum[k - 1] + leg.length);
  }
  const total = cum[cum.length - 1] || 0;

  const listeners = new Set();
  let index = -1;
  let move = null;
  let sigma = null;     // route coordinate while on the route, otherwise null
  let sigmaVel = 0;
  let clock = 0;
  let driftWeight = 0;

  // goal: where the planner wants the camera. shown: filtered pose actually applied.
  const goal = makePose();
  const prevGoal = makePose();
  const shown = makePose();
  const wanted = makePose();
  const vel = { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), fov: 0 };

  camera.getWorldDirection(goal.tgt).multiplyScalar(50).add(camera.position);
  goal.pos.copy(camera.position);
  goal.fov = camera.fov;
  copyPose(shown, goal);

  const side = new THREE.Vector3();
  const rise = new THREE.Vector3();
  const view = new THREE.Vector3();

  function routePose(s, out) {
    if (!legs.length) return stopPose(0, out);
    let k = 1;
    while (k < legs.length && s > cum[k]) k++;
    const leg = legs[k - 1];
    return leg.sample((s - cum[k - 1]) / leg.length, out);
  }

  function stopPose(i, out) {
    return copyPose(out, list[i]);
  }

  function routeDuration(from, to) {
    const d = Math.abs(to - from);
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    // An authored duration applies when the whole move lies within one leg.
    for (let k = 1; k < cum.length; k++) {
      if (lo >= cum[k - 1] - 1e-6 && hi <= cum[k] + 1e-6) {
        const leg = legs[k - 1];
        if (leg.duration) return Math.max(0.6, leg.duration * Math.sqrt(clamp(d / leg.length, 0, 1)));
        break;
      }
    }
    return autoDuration(d);
  }

  function startRoute(i) {
    const delta = cum[i] - sigma;
    const T = routeDuration(sigma, cum[i]);
    // Momentum in the direction of travel goes into the ease; the rest dies away separately.
    const m = Math.abs(delta) > 1e-3 ? clamp((sigmaVel * T) / delta, 0, 2.4) : 0;
    const residual = clamp(sigmaVel - (m * delta) / T, -MAX_CARRY_SPEED, MAX_CARRY_SPEED);
    move = { route: true, t: 0, T, from: sigma, delta, m, residual, Tc: Math.min(CARRY_TIME, T) };
  }

  function startFree(i) {
    const hop = makeHop(goal, list[i], roof, cruise);
    const T = miniature ? hop.duration * 1.35 : hop.duration;
    // Speed already heading the new way goes into the ease; the remainder dies away.
    const ahead = hop.sample(0.001, makePose());
    const dPos = ahead.pos.sub(goal.pos).multiplyScalar(1000); // path slope per unit progress
    const dTgt = ahead.tgt.sub(goal.tgt).multiplyScalar(1000);
    const slopeSq = dPos.lengthSq();
    const m = slopeSq > 1e-6 ? clamp((vel.pos.dot(dPos) * T) / slopeSq, 0, 2.4) : 0;
    const v = {
      pos: vel.pos.clone().addScaledVector(dPos, -m / T).clampLength(0, MAX_CARRY_SPEED),
      tgt: vel.tgt.clone().addScaledVector(dTgt, -m / T).clampLength(0, MAX_CARRY_SPEED),
      fov: vel.fov,
    };
    const carryTime = goal.pos.y < roof ? LOW_CARRY_TIME : CARRY_TIME;
    move = { route: false, t: 0, T, hop, m, v, Tc: Math.min(carryTime, T) };
    sigma = null;
    sigmaVel = 0;
  }

  function goTo(i, { instant = false } = {}) {
    if (!list.length || !Number.isFinite(i)) return;
    i = clamp(Math.round(i), 0, list.length - 1);

    if (instant) {
      index = i;
      move = null;
      sigma = cum[i];
      sigmaVel = 0;
      driftWeight = 0;
      vel.pos.set(0, 0, 0);
      vel.tgt.set(0, 0, 0);
      vel.fov = 0;
      stopPose(i, goal);
      copyPose(shown, goal);
      apply();
      emit();
      return;
    }
    if (i === index) return;

    const jump = index < 0 ? Infinity : Math.abs(i - index);
    index = i;
    if (sigma !== null && jump <= DIRECT_JUMP) startRoute(i);
    else startFree(i);
  }

  // An opening shot is independent of the slide route: interrupting it uses
  // the same free-flight handoff as interrupting any other off-route move.
  function playIntro(waypoints, duration) {
    const route = normaliseStops(waypoints, list[0].fov).concat(list[0]);
    const segments = [];
    let distance = 0;
    for (let k = 1; k < route.length; k++) {
      const leg = makeLeg(route, k, miniature);
      segments.push({ start: distance, leg });
      distance += leg.length;
    }
    const hop = {
      sample(fraction, out) {
        const d = fraction * distance;
        const segment = segments.findLast((s) => s.start <= d) ?? segments[0];
        return segment.leg.sample((d - segment.start) / segment.leg.length, out);
      },
    };
    copyPose(goal, route[0]);
    copyPose(shown, goal);
    index = 0;
    sigma = null;
    move = {
      route: false, t: 0, T: duration, hop, m: 0, Tc: 0,
      v: { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), fov: 0 },
    };
    apply();
  }

  function emit() {
    for (const cb of listeners) cb(index, stops[index]);
  }

  function step(dt) {
    move.t = Math.min(move.t + dt, move.T);
    const { t, T, Tc } = move;
    const u = t / T;
    const cruise = miniature && move.m < .05;
    const progress = cruise ? cruiseEase(u) : ease(u, move.m);
    if (move.route) {
      const raw = move.from + move.delta * progress + move.residual * carry(t, Tc);
      sigma = clamp(raw, 0, total);
      sigmaVel = (move.delta * (cruise ? cruiseSlope(u) : easeSlope(u, move.m))) / T + move.residual * carrySlope(t, Tc);
      routePose(sigma, goal);
    } else {
      move.hop.sample(progress, goal);
      const c = carry(t, Tc);
      goal.pos.addScaledVector(move.v.pos, c);
      goal.tgt.addScaledVector(move.v.tgt, c);
      goal.fov += move.v.fov * c;
      goal.pos.y = Math.max(goal.pos.y, FLOOR_Y);
    }
    if (t >= T) {
      move = null;
      sigma = cum[index];
      sigmaVel = 0;
      stopPose(index, goal);
      return true;
    }
    return false;
  }

  /* Slow breathing offset so a held frame never looks like a still photograph. */
  function addDrift(out) {
    const w = driftWeight;
    out.pos.x += w * DRIFT_POS * Math.sin((TAU * clock) / 11);
    out.pos.y += w * DRIFT_POS * 0.6 * Math.sin((TAU * clock) / 8.5 + 2.1);
    out.pos.z += w * DRIFT_POS * Math.sin((TAU * clock) / 13 + 4.2);
    view.subVectors(out.tgt, out.pos);
    const reach = view.length() * Math.tan(DRIFT_ANGLE) * w;
    side.crossVectors(view, camera.up).normalize();
    rise.crossVectors(side, view).normalize();
    out.tgt.addScaledVector(side, reach * Math.sin((TAU * clock) / 14 + 1.3));
    out.tgt.addScaledVector(rise, reach * 0.6 * Math.sin((TAU * clock) / 10 + 3.7));
  }

  function apply() {
    camera.position.copy(shown.pos);
    camera.position.y = Math.max(camera.position.y, FLOOR_Y);
    camera.lookAt(shown.tgt);
    const fov = framedFov(shown.fov, camera.aspect);
    if (Math.abs(camera.fov - fov) > 1e-3) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  function update(dt) {
    if (index < 0 || !(dt > 0)) return;
    dt = Math.min(dt, MAX_DT);
    clock += dt;

    let arrived = false;
    if (move) {
      copyPose(prevGoal, goal);
      arrived = step(dt);
      vel.pos.subVectors(goal.pos, prevGoal.pos).divideScalar(dt);
      vel.tgt.subVectors(goal.tgt, prevGoal.tgt).divideScalar(dt);
      vel.fov = (goal.fov - prevGoal.fov) / dt;
    } else {
      vel.pos.set(0, 0, 0);
      vel.tgt.set(0, 0, 0);
      vel.fov = 0;
    }

    driftWeight += ((move ? 0 : 1) - driftWeight) * (1 - Math.exp(-dt / (move ? 0.5 : 1.5)));
    copyPose(wanted, goal);
    addDrift(wanted);

    const k = 1 - Math.exp(-dt / FILTER_TAU);
    shown.pos.lerp(wanted.pos, k);
    shown.tgt.lerp(wanted.tgt, k);
    shown.fov += (wanted.fov - shown.fov) * k;
    apply();

    if (arrived) emit();
  }

  return {
    goTo,
    playIntro,
    update,
    get current() { return index; },
    get isMoving() { return move !== null; },
    get length() { return list.length; },
    onArrive(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

/*
 * Headless check, no renderer needed. Flies between two stops, then hammers
 * Next/Back, and reports whether progress is monotonic, the floor holds, and the
 * largest single-frame step stays small (no teleports).
 */
export function __selfTest() {
  const stops = [
    { position: [0, 1.7, 0], target: [0, 5, -50] },
    { position: [200, 1.7, 0], target: [200, 5, -50] },
    { position: [200, 0, 60], target: [230, 5, 60], move: 'push' },
    { position: [260, 60, 60], target: [230, 5, 60], move: 'orbit' },
    { position: [260, 1.7, 160], target: [260, 3, 200], move: 'descend', via: [[300, 40, 110]] },
    { position: [260, 1.7, 160], target: [300, 3, 160], move: 'track' },
    { position: [-200, 1.7, -200], target: [0, 20, 0] },
  ];
  const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 2000);
  const flight = createFlight({ camera, stops });
  const dt = 1 / 60;
  const last = new THREE.Vector3();
  let minY = Infinity;
  let maxStep = 0;
  let finite = true;
  const run = (seconds, each) => {
    for (let i = 0; i < Math.round(seconds / dt); i++) {
      last.copy(camera.position);
      flight.update(dt);
      const p = camera.position;
      finite = finite && [p.x, p.y, p.z, camera.quaternion.w, camera.fov].every(Number.isFinite);
      minY = Math.min(minY, p.y);
      maxStep = Math.max(maxStep, p.distanceTo(last));
      if (each) each(p);
    }
  };

  let arrivals = 0;
  flight.onArrive(() => arrivals++);
  flight.goTo(0, { instant: true });
  let monotonic = true;
  let x = camera.position.x;
  flight.goTo(1);
  run(7, (p) => {
    if (flight.isMoving && p.x < x - 1e-6) monotonic = false;
    x = p.x;
  });
  const landed = camera.position.distanceTo(new THREE.Vector3(200, 1.7, 0));

  for (const [i, wait] of [[2, 0.3], [3, 0.3], [4, 0.5], [3, 0.2], [4, 0.2], [5, 1], [6, 8], [0, 1], [1, 0.4], [6, 8]]) {
    flight.goTo(i);
    run(wait);
  }
  const final = camera.position.distanceTo(new THREE.Vector3(-200, 1.7, -200));

  const result = { monotonic, finite, minY, maxStep, landed, final, arrivals, current: flight.current, isMoving: flight.isMoving };
  result.pass = monotonic && finite && minY >= 1.6 && maxStep < 6 && landed < 0.2 && final < 0.2 && !flight.isMoving;
  return result;
}
