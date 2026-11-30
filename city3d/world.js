// city3d/world.js — scene, lighting, loading and adaptive quality (see BUILD.md).
import * as THREE from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { RGBELoader } from './vendor/RGBELoader.js';
import { createStreetLighting } from './miniature-light-pools.js';

const FALLBACK_SKY_URL = new URL('./assets/sky.hdr', import.meta.url).href;
const SKY_URL = new URL('./assets/sky-lowsun.hdr', import.meta.url).href;   // sun direction is measured from whichever loads
const CITY_URL = new URL('./assets/downtown-hero/downtown.gltf', import.meta.url).href;
const MINIATURE_URL = new URL('./assets/miniature-city.glb', import.meta.url);
MINIATURE_URL.searchParams.set('v', '5');

// Look
const EXPOSURE = 0.85;
// Visible sky colours as seen on screen (the sky is not tone mapped): [elevation deg, sRGB].
const SKY_STOPS = [[0, 0xc3e1f8], [4, 0x9fd0f7], [12, 0x72b4f2], [30, 0x4795e8], [90, 0x2463c4]];
const BELOW_HORIZON = 0xb3cde6;
const GROUND_BOUNCE = [0.40, 0.36, 0.31];  // linear light reflected up from sunlit streets
const ENV_INTENSITY = 0.92;     // image-based fill light
const ENV_CLAMP = 12;           // removes the HDRI sun disc from the fill light
const SUN_INTENSITY = 4.5;
const SUN_COLOR = 0xffe9cc;
const SUN_DIR = new THREE.Vector3(0, 1, 0);   // set from the HDR at load (findSun)
// Resolution
const MAX_PIXEL_RATIO = 1.0;

// Shadows (never switched off; lower tiers use a smaller map and box)
const SHADOW_HALF_STEPS = [64, 88, 116];   // metres; quantised so texels stay stable
const SHADOW_DISTANCE = 300;
const SHADOW_STEP = 0.16;       // box moves in steps of this fraction of its half-size
const SHADOW_BIAS = -0.00015;
const SHADOW_NORMAL_BIAS = 1.1; // in shadow texels
// Batching
const CELL_SIZE = 160;          // metres; merged batches stay small enough to frustum cull
const SPLIT_MIN_TRIS = 6000;    // lighter materials are not worth splitting into cells
// Small repeated props are batched apart from buildings so they can be dropped by
// distance. Each pixel dissolves between 85% and 100% of the distance, so nothing pops.
// `far` is beyond anything in view from any stop in city-stops.json (max seen: cars
// 658 m, furniture 696 m, trees 491 m). `lowFar` applies only on the lowest quality levels.
const PROPS = [
  { name: 'cars', match: /Wheel|Alma|car paint|car side|tail light|brake light/i, far: 800, lowFar: 450 },
  { name: 'trees', match: /PineLeaves|bark/i, far: 750, lowFar: 500 },
  { name: 'furniture', match: /Street_Lamp|street lamp|traffic|signal|sign|Null/i, far: 850, lowFar: 500 },
];
const FADE_START = 0.85;
// Adaptive quality
const SLOW_MS = 22;
const FAST_MS = 17.5;
const SLOW_SECONDS = 2;
const FAST_SECONDS = 8;

export async function createWorld({ canvas, onProgress, miniature = false }) {
  const report = (f, label) => { if (onProgress) onProgress(Math.min(1, f), label); };

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = EXPOSURE;
  // Shading cost is per pixel and dominates on integrated graphics: 1.5 missed the frame
// budget by itself, so the ratio is capped at 1.0 (MSAA still smooths edges).
  const basePixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
  renderer.setPixelRatio(basePixelRatio);
  const startW = canvas.clientWidth || window.innerWidth;
  const startH = canvas.clientHeight || window.innerHeight;
  renderer.setSize(startW, startH, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;   // static city: redraw only when the shadow box moves

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, startW / startH, 0.5, 2000);
  camera.position.set(-150, 95, 260);
  camera.lookAt(0, 10, 40);

  // ---- loading -----------------------------------------------------------
  report(0.02, 'Loading');
  const manager = new THREE.LoadingManager();
  let fraction = 0.1;
  manager.onProgress = (url, loaded, total) => {
    fraction = Math.max(fraction, 0.1 + 0.65 * (loaded / total));
    report(fraction, 'Loading city');
  };
  // Fetch the model while the sky is being prepared.
  const loading = new GLTFLoader(manager).loadAsync(miniature ? MINIATURE_URL.href : CITY_URL);
  loading.catch(() => {});   // reported by the await below
  const rgbe = new RGBELoader();
  const sky = await rgbe.loadAsync(SKY_URL).catch((error) => {
    if (SKY_URL === FALLBACK_SKY_URL) throw error;
    return rgbe.loadAsync(FALLBACK_SKY_URL);
  });
  sky.mapping = THREE.EquirectangularReflectionMapping;
  SUN_DIR.copy(findSun(sky));
  // The HDR lights the city. The visible sky is drawn separately (see makeSky),
  // because this HDR is slate and hazy at the elevations the camera actually sees.
  const dome = makeSky(sky, miniature);
  scene.add(dome);

  const pmrem = new THREE.PMREMGenerator(renderer);
  // The directional light supplies the sun, so the disc is clamped out of the fill light
  // to avoid lighting twice. Below the horizon, a warm bounce replaces the HDR's blank
  // blue-grey so shaded facades are not muddy. (r160 has no scene.environmentIntensity.)
  const fill = gradeSky(sky, (rgb, up) => {
    const ground = Math.min(1, Math.max(0, -up / 0.15));
    for (let c = 0; c < 3; c++) {
      const lit = Math.min(rgb[c], ENV_CLAMP);
      rgb[c] = (lit + (GROUND_BOUNCE[c] - lit) * ground) * ENV_INTENSITY;
    }
  });
  const envTarget = pmrem.fromEquirectangular(fill);
  scene.environment = envTarget.texture;
  fill.dispose();
  pmrem.dispose();
  sky.dispose();
  const gltf = await loading;
  report(0.78, 'Preparing city');
  await nextTick();
  const textures = prepareMaterials(gltf.scene, Math.min(4, renderer.capabilities.getMaxAnisotropy()));
  // The miniature is already batched offline by material, with named screen meshes.
  const city = miniature ? gltf.scene : batchScene(gltf.scene);
  if (miniature) {
    city.traverse((object) => {
      if (!object.isMesh) return;
      if (object.name.startsWith('mini-')) {
        object.visible = false;
        return;
      }
      object.castShadow = object.name !== 'grass' && object.name !== 'road';
      object.receiveShadow = true;
    });
  }
  scene.add(city);
  scene.matrixAutoUpdate = false;   // otherwise it forces a world-matrix walk every frame
  const props = city.children.filter((m) => m.userData.range);
  // ---- sun ---------------------------------------------------------------
  const sun = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY);
  sun.castShadow = true;
  sun.shadow.bias = SHADOW_BIAS;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = SHADOW_DISTANCE * 2;  scene.add(sun, sun.target);
  const lighting = miniature ? createCityLighting(scene, city, dome, sun) : null;

  const lightZ = SUN_DIR.clone();
  const lightX = new THREE.Vector3(0, 1, 0).cross(lightZ).normalize();
  const lightY = lightZ.clone().cross(lightX);
  const forward = new THREE.Vector3();
  const focus = new THREE.Vector3();
  const centre = new THREE.Vector3();
  const lastCentre = new THREE.Vector3(Infinity, 0, 0);
  let halfIndex = 0;
  let lastHalf = 0;

  function updateShadowBox() {
    camera.getWorldDirection(forward);
    const height = Math.max(0, camera.position.y);
    // Larger box from higher up, with hysteresis so it does not flip back and forth.
    const wanted = 60 + height * 0.7;
    while (halfIndex < SHADOW_HALF_STEPS.length - 1 && wanted > SHADOW_HALF_STEPS[halfIndex] + 6) halfIndex++;
    while (halfIndex > 0 && wanted < SHADOW_HALF_STEPS[halfIndex - 1] - 6) halfIndex--;
    const half = SHADOW_HALF_STEPS[halfIndex] * quality.shadowExtent;
    // Centre the box ahead of the camera: where the view ray meets the street,
    // capped so the ground just in front of the camera stays covered.
    const flat = Math.hypot(forward.x, forward.z);
    let ahead = half * 0.7;
    if (forward.y < -0.01) ahead = Math.min(ahead, height * flat / -forward.y);
    focus.set(camera.position.x, 0, camera.position.z);
    if (flat > 1e-4) {
      focus.x += (forward.x / flat) * ahead;
      focus.z += (forward.z / flat) * ahead;
    }

    // Move in coarse steps of whole texels: no edge shimmer, and no redraw while the
    // camera idles or drifts. The box is far larger than one step.
    const texel = (2 * half) / quality.shadowMap;
    const step = texel * Math.round(SHADOW_STEP * half / texel);
    const u = Math.round(focus.dot(lightX) / step) * step;
    const v = Math.round(focus.dot(lightY) / step) * step;
    const w = Math.round(focus.dot(lightZ) / step) * step;
    centre.set(0, 0, 0).addScaledVector(lightX, u).addScaledVector(lightY, v).addScaledVector(lightZ, w);
    if (half === lastHalf && centre.distanceToSquared(lastCentre) < 1e-8) return;
    if (half !== lastHalf) {
      const c = sun.shadow.camera;
      c.left = -half; c.right = half; c.top = half; c.bottom = -half;
      c.updateProjectionMatrix();
      sun.shadow.normalBias = (miniature ? 0.35 : SHADOW_NORMAL_BIAS) * texel;
    }
    lastHalf = half;
    lastCentre.copy(centre);
    sun.target.position.copy(centre);
    sun.position.copy(centre).addScaledVector(SUN_DIR, SHADOW_DISTANCE);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
    renderer.shadowMap.needsUpdate = true;
  }

  // Skip prop batches whose every pixel has already dissolved.
  function cullProps() {
    for (const mesh of props) {
      const { center, radius } = mesh.geometry.boundingSphere;
      mesh.visible = center.distanceTo(camera.position) - radius < mesh.userData.range.y;
    }
  }
  // ---- adaptive quality --------------------------------------------------
  // Step-down order: shadow map size, shadow box extent, nearer prop distances, then
  // resolution. Shadows stay on at every level.
  const levels = [
    { tier: 'high', pixelRatio: basePixelRatio, shadows: true, shadowMap: 2048, shadowExtent: 1, nearProps: false },
    { tier: 'medium', pixelRatio: basePixelRatio, shadows: true, shadowMap: 1024, shadowExtent: 1, nearProps: false },
    { tier: 'low', pixelRatio: basePixelRatio, shadows: true, shadowMap: 1024, shadowExtent: 0.65, nearProps: false },
    { tier: 'low', pixelRatio: basePixelRatio, shadows: true, shadowMap: 1024, shadowExtent: 0.65, nearProps: true },
    { tier: 'low', pixelRatio: basePixelRatio * 0.8, shadows: true, shadowMap: 1024, shadowExtent: 0.65, nearProps: true },
  ];
  const quality = { ...levels[0] };
  let level = 0;
  let ceiling = 0;               // best level still allowed
  let averageMs = 16.7;
  let slowFor = 0;
  let fastFor = 0;
  let lastTime = 0;
  let settle = 2.5;              // seconds ignored after load or a tier change
  let sinceUpgrade = Infinity;

  function applyShadowMap() {
    if (sun.shadow.mapSize.x === quality.shadowMap) return;
    sun.shadow.mapSize.setScalar(quality.shadowMap);
    if (sun.shadow.map) sun.shadow.map.dispose();
    sun.shadow.map = null;
  }

  function applyLevel(next) {
    level = next;
    Object.assign(quality, levels[level]);
    if (renderer.getPixelRatio() !== quality.pixelRatio) renderer.setPixelRatio(quality.pixelRatio);
    applyShadowMap();
    lastHalf = 0;   // redraw the shadow map with the new size and extent
    for (const { userData } of props) {
      const far = quality.nearProps ? userData.prop.lowFar : userData.prop.far;
      userData.range.set(far * FADE_START, far);   // the same vector the shader reads
    }    slowFor = fastFor = 0;
    settle = 1;
  }

  function adapt() {
    const now = performance.now();
    const ms = lastTime ? now - lastTime : 0;
    lastTime = now;
    // Long gaps are tab switches or pauses, not rendering cost.
    if (ms <= 0 || ms > 250) return;
    const s = ms / 1000;
    averageMs += (ms - averageMs) * Math.min(1, s / 0.5);
    sinceUpgrade += s;
    if (settle > 0) { settle -= s; return; }

    slowFor = averageMs > SLOW_MS ? slowFor + s : 0;
    fastFor = averageMs < FAST_MS ? fastFor + s : 0;
    if (slowFor >= SLOW_SECONDS && level < levels.length - 1) {
      // An upgrade that did not hold is never retried.
      if (sinceUpgrade < 20) ceiling = level + 1;
      sinceUpgrade = Infinity;
      applyLevel(level + 1);
    } else if (fastFor >= FAST_SECONDS && level > ceiling) {
      sinceUpgrade = 0;
      applyLevel(level - 1);
    }
  }

  applyShadowMap();

  // ---- warm up: compile shaders and upload everything ----------------------
  report(0.86, 'Compiling shaders');
  await nextTick();
  await renderer.compileAsync(scene, camera);

  report(0.93, 'Uploading textures');
  let uploaded = 0;
  for (const texture of textures) {
    renderer.initTexture(texture);
    if (++uploaded % 12 === 0) {
      report(0.93 + 0.06 * (uploaded / textures.size), 'Uploading textures');
      await nextTick();
    }
  }
  // Draw everything once, unculled: compiling alone is not enough, because Direct3D
  // finishes shaders at first draw. The oversized shadow box covers every caster.
  city.children.forEach((m) => { m.frustumCulled = false; });
  const shadowBox = (half) => {
    const c = sun.shadow.camera;
    c.left = c.bottom = -half;
    c.right = c.top = half;
    c.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
  };
  updateShadowBox();
  shadowBox(600);
  renderer.render(scene, camera);
  shadowBox(lastHalf);
  city.children.forEach((m) => { m.frustumCulled = true; });
  renderer.render(scene, camera);
  report(1, 'Ready');
  return {
    scene,
    camera,
    renderer,
    quality,
    lighting,

    render(dt = 0) {
      // Depth precision falls with distance; raise the near plane with altitude.
      const near = Math.min(4, Math.max(0.5, Math.round(camera.position.y * 0.02 * 4) / 4));
      if (near !== camera.near) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
      adapt();
      cullProps();
      updateShadowBox();
      lighting?.update(dt);
      renderer.render(scene, camera);
    },

    resize(width, height) {
      const w = Math.max(1, Math.floor(width));
      const h = Math.max(1, Math.floor(height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    },

    stats() {
      return {
        fps: Math.round(1000 / averageMs),
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
      };
    },

    dispose() {
      const materials = new Set();
      city.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.dispose();
        materials.add(o.material);
      });
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => {
        t.dispose();
        if (t.source.data && t.source.data.close) t.source.data.close();
      });
      sun.dispose();
      dome.geometry.dispose();
      dome.material.uniforms.clouds.value.dispose();
      dome.material.dispose();
      lighting?.dispose();
      envTarget.dispose();
      scene.clear();
      scene.environment = null;
      renderer.dispose();
    },
  };
}

const LIGHT_PHASES = ['Auto', 'Day', 'Dusk', 'Night'];

function createCityLighting(scene, city, dome, sun) {
  const streetLights = createStreetLighting(scene);
  const moonlight = new THREE.HemisphereLight(0x89b8ff, 0x475266, 0);
  scene.add(moonlight);
  const materials = new Set();
  city.traverse((object) => {
    if (object.isMesh && object.material.isMeshStandardMaterial) materials.add(object.material);
  });
  const windows = [...materials].find((material) => material.name === 'lit-glass');
  const lamps = [...materials].find((material) => material.name === 'lamp-glow');
  windows?.emissive.setHex(0xffc777);
  lamps?.emissive.setHex(0xffdfaa);
  const dayColor = sun.color.clone();
  const duskColor = new THREE.Color(0xff945d);
  const smooth = THREE.MathUtils.smoothstep;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let mode = 0;
  let slideProgress = 0;
  let night = 0;
  let dusk = 0;
  let cloudTime = 0;
  function update(dt, instant = false) {
    const p = slideProgress;
    const dark = smooth(p, .32, .70) * (1 - smooth(p, .965, 1));
    const twilight = Math.max(smooth(p, .24, .49) * (1 - smooth(p, .53, .73)),
      smooth(p, .96, .984) * (1 - smooth(p, .99, 1)));
    const amount = instant ? 1 : 1 - Math.exp(-(mode === 0 ? .72 : 2.6) * dt);
    night += ((mode === 0 ? dark : [0, 0, .39, 1][mode]) - night) * amount;
    dusk += ((mode === 0 ? twilight : mode === 2 ? 1 : 0) - dusk) * amount;
    dome.material.uniforms.night.value = night;
    dome.material.uniforms.twilight.value = dusk;
    if (!reducedMotion.matches) cloudTime = (cloudTime + dt) % 2500;
    dome.material.uniforms.wind.value.set((cloudTime * .0020) % 1, (cloudTime * .0012) % 1);
    sun.color.copy(dayColor).lerp(duskColor, dusk * .88);
    sun.intensity = SUN_INTENSITY * (1 - night * .964);
    moonlight.intensity = night * .57;
    for (const material of materials) material.envMapIntensity = 1 - .80 * night;
    if (windows) windows.emissiveIntensity = night * 1.23;
    if (lamps) lamps.emissiveIntensity = night * 2.12;
    streetLights.update(night);
  }
  update(0);
  return {
    update,
    get night() { return night; },
    dispose() { streetLights.dispose(); },
    setSlideProgress(progress, instant = false) {
      slideProgress = THREE.MathUtils.clamp(progress, 0, 1);
      if (instant) update(0, true);
    },
    nextMode() {
      mode = (mode + 1) % LIGHT_PHASES.length;
      return LIGHT_PHASES[mode];
    },
  };
}

function nextTick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// Direction of the sun: brightness-weighted centre of the sun disc in the HDR.
function findSun(sky) {
  const { data, width, height } = sky.image;
  const read = data instanceof Uint16Array ? THREE.DataUtils.fromHalfFloat : (v) => v;
  const luminance = new Float32Array(width * height);
  let peak = 0;
  for (let i = 0; i < luminance.length; i++) {
    luminance[i] = 0.2126 * read(data[i * 4]) + 0.7152 * read(data[i * 4 + 1]) + 0.0722 * read(data[i * 4 + 2]);
    if (luminance[i] > peak) peak = luminance[i];
  }
  const sum = new THREE.Vector3();
  for (let i = 0; i < luminance.length; i++) {
    if (luminance[i] < peak * 0.1) continue;
    const elevation = Math.PI * (0.5 - (Math.floor(i / width) + 0.5) / height);
    const azimuth = (((i % width) + 0.5) / width - 0.5) * 2 * Math.PI;
    const weight = luminance[i] * Math.cos(elevation);
    sum.x += weight * Math.cos(elevation) * Math.cos(azimuth);
    sum.y += weight * Math.sin(elevation);
    sum.z += weight * Math.cos(elevation) * Math.sin(azimuth);
  }
  return sum.normalize();
}

// Cloud coverage taken from the HDR: pixels redder (whiter) than the clear sky in
// their row. The area around the sun is excluded so its glare is not read as cloud.
function cloudMask(sky) {
  const { data, width, height } = sky.image;
  const read = data instanceof Uint16Array ? THREE.DataUtils.fromHalfFloat : (v) => v;
  const mask = new Uint8Array(width * height);
  const row = new Float32Array(width);
  for (let y = 0; y < height; y++) {
    const elevation = Math.PI * (0.5 - (y + 0.5) / height);
    if (elevation < 0) break;
    for (let x = 0; x < width; x++) row[x] = read(data[(y * width + x) * 4]);
    const clear = Float32Array.from(row).sort()[width >> 1];
    for (let x = 0; x < width; x++) {
      const azimuth = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
      const toSun = Math.cos(elevation) * (Math.cos(azimuth) * SUN_DIR.x + Math.sin(azimuth) * SUN_DIR.z) +
        Math.sin(elevation) * SUN_DIR.y;
      const cover = THREE.MathUtils.smoothstep((row[x] - clear) / clear, 0.12, 0.9) *
        (1 - THREE.MathUtils.smoothstep(toSun, 0.86, 0.95));
      // Texture row 0 is the bottom (v = 0).
      mask[(height - 1 - y) * width + x] = Math.round(cover * 255);
    }
  }
  const texture = new THREE.DataTexture(mask, width, height, THREE.RedFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Blue gradient + HDR clouds + sun, drawn behind everything and not tone mapped.
function makeSky(sky, miniature) {
  const colours = SKY_STOPS.map(([, hex]) => new THREE.Color(hex));
  const angles = SKY_STOPS.map(([degrees]) => THREE.MathUtils.degToRad(degrees));
  const material = new THREE.ShaderMaterial({
    name: 'sky',
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      clouds: { value: cloudMask(sky) },
      colours: { value: colours },
      angles: { value: angles },
      below: { value: new THREE.Color(BELOW_HORIZON) },
      sunDirection: { value: SUN_DIR },
      night: { value: 0 },
      twilight: { value: 0 },
      wind: { value: new THREE.Vector2() },
      cloudLayers: { value: miniature ? 1 : 0 },
    },
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position.z = gl_Position.w;  // always at the far plane
      }`,
    fragmentShader: `
      uniform sampler2D clouds;
      uniform vec3 colours[${SKY_STOPS.length}];
      uniform float angles[${SKY_STOPS.length}];
      uniform vec3 below;
      uniform vec3 sunDirection;
      uniform float night;
      uniform float twilight;
      uniform vec2 wind;
      uniform float cloudLayers;
      varying vec3 vDirection;
      void main() {
        vec3 d = normalize(vDirection);
        float elevation = asin(clamp(d.y, -1.0, 1.0));
        vec3 colour = colours[0];
        for (int i = 1; i < ${SKY_STOPS.length}; i++) {
          colour = mix(colour, colours[i], clamp((elevation - angles[i - 1]) / (angles[i] - angles[i - 1]), 0.0, 1.0));
        }
        // Sample a little above the true elevation: skips the HDR's grey horizon band
        // and stretches the small clouds so they read as clouds.
        vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, (0.045 + max(elevation, 0.0) * 0.75) * 0.31830989 + 0.5);
        vec2 cloudUV = vec2(uv.x - wind.x, uv.y);
        float primary = texture2D(clouds, cloudUV).r;
        if (cloudLayers > .5) {
          primary = (primary * 2.0 +
            texture2D(clouds, cloudUV + vec2(.0036,.002)).r +
            texture2D(clouds, cloudUV - vec2(.0036,.002)).r +
            texture2D(clouds, cloudUV + vec2(-.004,.003)).r +
            texture2D(clouds, cloudUV + vec2(.004,-.003)).r) / 6.0;
          primary = smoothstep(.055,.77,primary) * .88;
        }
        float distant = texture2D(clouds, vec2(uv.x + .31 - wind.y, uv.y * .92 + .038)).r;
        float cover = max(primary, smoothstep(.22, .79, distant) * .44 * cloudLayers)
          * smoothstep(0.0, 0.04, elevation);
        colour = mix(colour, vec3(0.84, 0.91, 0.97), cover);
        float sun = max(dot(d, sunDirection), 0.0);
        colour += (1.0 - night) * vec3(1.0, 0.9, 0.7) * (pow(sun, 1500.0) + 0.12 * pow(sun, 24.0));
        colour = mix(colour, below, 1.0 - smoothstep(-0.1, 0.0, elevation));
        float low = exp(-7.0 * max(elevation, 0.0));
        colour = mix(colour, mix(vec3(.045,.065,.16), vec3(.72,.22,.087), low), twilight * .72);
        vec3 midnight = mix(vec3(.004,.010,.030), vec3(.018,.038,.077), low);
        if (night > .05 && elevation > 0.0) {
          vec2 starUV = vec2(atan(d.z,d.x) * 100.0, elevation * 104.0);
          vec2 tile = floor(starUV);
          float random = fract(sin(dot(tile, vec2(53.27,211.73))) * 17652.91);
          float spark = (1.0 - smoothstep(.045,.14,length(fract(starUV) - .5))) * step(.94,random);
          float moon = max(dot(d, normalize(vec3(-.46,.54,-.70))),0.0);
          midnight += vec3(.77,.85,1.0) * (spark * .48 + smoothstep(.99975,.99989,moon) * .91);
          midnight += vec3(.07,.11,.25) * pow(moon,135.0);
          midnight = mix(midnight, vec3(.035,.052,.082), cover * .49);
        }
        colour = mix(colour, midnight, night);
        gl_FragColor = vec4(colour, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000;   // after opaque geometry, so covered pixels cost nothing
  return mesh;
}

// Returns a copy of the sky with `edit(rgb, up)` applied to each pixel's linear RGB.
function gradeSky(sky, edit) {
  const { data, width, height } = sky.image;
  const half = data instanceof Uint16Array;
  const read = half ? THREE.DataUtils.fromHalfFloat : (v) => v;
  const write = half ? THREE.DataUtils.toHalfFloat : (v) => v;
  const out = new data.constructor(data);
  const rgb = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    const up = Math.sin(Math.PI * (0.5 - (Math.floor(i / 4 / width) + 0.5) / height));
    for (let c = 0; c < 3; c++) rgb[c] = read(data[i + c]);
    edit(rgb, up);
    for (let c = 0; c < 3; c++) out[i + c] = write(Math.min(rgb[c], 65000));
  }
  const texture = new THREE.DataTexture(out, width, height, sky.format, sky.type);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = sky.colorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = sky.flipY;
  texture.needsUpdate = true;
  return texture;
}
// Replaces costly shading features, fixes texture settings and returns all textures.
function prepareMaterials(root, anisotropy) {
  const replacements = new Map();
  const textures = new Set();
  const srgbSlots = ['map', 'emissiveMap'];
  const linearSlots = ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap'];

  root.traverse((o) => {
    if (!o.isMesh) return;
    let material = replacements.get(o.material);
    if (!material) {
      material = simplify(o.material);
      replacements.set(o.material, material);
      replacements.set(material, material);
      for (const slot of [...srgbSlots, ...linearSlots]) {
        const texture = material[slot];
        if (!texture) continue;
        texture.colorSpace = srgbSlots.includes(slot) ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        texture.anisotropy = anisotropy;
        textures.add(texture);
      }
    }
    o.material = material;
  });
  return textures;
}

// Transmission forces an extra full-scene pass every frame, and physical
// materials cost more per pixel; none of it reads at city scale.
function simplify(source) {
  let m = source;
  if (source.isMeshPhysicalMaterial) {
    m = new THREE.MeshStandardMaterial();
    THREE.MeshStandardMaterial.prototype.copy.call(m, source);
    if (source.clearcoat > 0) m.roughness = 0.18;
    if (source.specularIntensity === 0) m.roughness = Math.max(m.roughness, 0.95);
    if (source.transmission > 0) {
      // Plain alpha blending stands in for transmission. Glass keeps its authored
      // alpha; lamp lenses stay nearly solid so their colour survives.
      m.transparent = true;
      if (!source.transparent) m.opacity = 0.9;
      m.depthWrite = !source.transparent;
    }
    source.dispose();
  }
  const name = m.name || '';
  if (/white_light/i.test(name)) m.emissiveIntensity = 0.5;
  else if (/brake light/i.test(name)) m.emissiveIntensity = 0.8;
  else if (/signal light lit/i.test(name)) m.emissiveIntensity = 2;

  if (/PineLeaves/i.test(name)) {
    // Cut-out instead of blending: no sorting errors, and leaves cast proper shadows.
    m.transparent = false;
    m.depthWrite = true;
    m.alphaTest = 0.4;
    m.side = THREE.DoubleSide;
  }
  // Ground-level layers sit within 3 cm of each other. Explicit draw priority, back to
  // front: ground (+4, set in batchScene), sidewalk (+2), asphalt (0), markings (-3).
  const layer = /^RoadsideMaterial$/i.test(name) ? 2 : /^Asphalt$/i.test(name) ? 0
    : /road arrows|RoadMarking/i.test(name) ? -3 : null;
  if (layer !== null) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = layer;
    m.polygonOffsetUnits = layer;
    if (layer < 0 && m.transparent) m.depthWrite = false;
  }
  return m;
}

// The source has 7,502 nodes and about 8,000 draw calls because props repeat all over
// the map. Every mesh is baked into world space and merged by material and map cell, so
// culling still works at cell level. UVs are copied untouched: texture transforms live
// on the material, and only meshes sharing a material (or untextured ones) are merged.
// Nothing is moved or re-scaled.
function batchScene(root) {
  root.updateMatrixWorld(true);

  // Untextured materials that differ only in colour share one vertex-coloured material.
  const families = new Map();
  const familyFor = (m, category) => {
    if (m.map || m.normalMap || m.roughnessMap || m.metalnessMap || m.aoMap || m.emissiveMap ||
        m.alphaMap || m.transparent || m.vertexColors) return m;
    const key = [category, m.roughness, m.metalness, m.side, m.flatShading,
      m.emissive.getHexString(), m.emissiveIntensity].join('|');
    let shared = families.get(key);
    if (!shared) {
      shared = m.clone();
      shared.name = `flat ${key}`;
      shared.color.set(0xffffff);
      shared.vertexColors = true;
      families.set(key, shared);
    }
    return shared;
  };

  const groups = new Map();
  const groundMaterials = new Map();
  const totals = new Map();
  const centre = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const geometry = o.geometry;
    const name = o.material.name || '';
    let source = o.material;
    // The ground plane shares the sidewalk material; give it its own, pushed furthest back.
    for (let p = o; p; p = p.parent) {
      if (/^Ground/i.test(p.name)) {
        if (!groundMaterials.has(source)) {
          const clone = source.clone();
          clone.name = `${source.name} (ground)`;
          clone.polygonOffsetFactor = clone.polygonOffsetUnits = 4;
          groundMaterials.set(source, clone);
        }
        source = groundMaterials.get(source);
        break;
      }
    }
    const prop = PROPS.find((p) => p.match.test(name));
    const category = prop ? prop.name : 'static';
    const material = familyFor(source, category);
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    // Everything with height casts; roads and pavements only receive.
    const casts = !/asphalt|RoadMarking|road arrows|Roadside/i.test(name);
    const layout = Object.keys(geometry.attributes).sort()
      .map((n) => n + geometry.attributes[n].itemSize).join(',');
    const base = `${material.uuid}|${layout}|${casts}`;
    const triangles = (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
    totals.set(base, (totals.get(base) || 0) + triangles);
    centre.copy(geometry.boundingSphere.center).applyMatrix4(o.matrixWorld);
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push({
      geometry,
      matrix: o.matrixWorld,
      colour: material === source ? null : source.color,
      material,
      casts,
      prop,
      cell: `${Math.floor(centre.x / CELL_SIZE)},${Math.floor(centre.z / CELL_SIZE)}`,
    });
  });

  const chunks = new Map();
  for (const [base, items] of groups) {
    const split = totals.get(base) > SPLIT_MIN_TRIS;
    for (const item of items) {
      const key = split ? `${base}|${item.cell}` : base;
      if (!chunks.has(key)) chunks.set(key, []);
      chunks.get(key).push(item);
    }
  }

  const city = new THREE.Group();
  city.name = 'downtown';
  const sources = new Set();
  const ranges = new Map();   // one live fade range per prop category
  for (const items of chunks.values()) {
    const { material, casts, prop } = items[0];
    let range = null;
    if (prop) {
      if (!ranges.has(prop)) ranges.set(prop, new THREE.Vector2(prop.far * FADE_START, prop.far));
      range = ranges.get(prop);
      addDistanceFade(material, range);
    }
    const mesh = new THREE.Mesh(mergeItems(items), material);
    mesh.name = material.name;
    mesh.castShadow = casts;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.userData.prop = prop;
    mesh.userData.range = range;
    city.add(mesh);
    items.forEach((i) => sources.add(i.geometry));
  }
  sources.forEach((g) => g.dispose());

  // Static from here on: compute world matrices once and never walk them again.
  city.updateMatrixWorld(true);
  city.matrixAutoUpdate = false;
  city.matrixWorldAutoUpdate = false;
  return city;
}

// Screen-door dissolve by view distance: no blending, sorting or visible switch.
function addDistanceFade(material, range) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.fadeRange = { value: range };
    shader.fragmentShader = `uniform vec2 fadeRange;\n${shader.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      {
        float fade = (length(vViewPosition) - fadeRange.x) / (fadeRange.y - fadeRange.x);
        float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (fade > noise) discard;
      }`,
    )}`;
  };
  material.customProgramCacheKey = () => 'distance-fade';
}

function mergeItems(items) {
  let vertexCount = 0;
  let indexCount = 0;
  for (const { geometry } of items) {
    vertexCount += geometry.attributes.position.count;
    indexCount += geometry.index ? geometry.index.count : geometry.attributes.position.count;
  }
  const names = Object.keys(items[0].geometry.attributes);
  const out = {};
  for (const name of names) {
    const size = items[0].geometry.attributes[name].itemSize;
    out[name] = new THREE.BufferAttribute(new Float32Array(vertexCount * size), size);
  }
  const colours = items[0].colour ? new Float32Array(vertexCount * 3) : null;
  const index = vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  const normalMatrix = new THREE.Matrix3();
  const v = new THREE.Vector3();

  let vertexOffset = 0;
  let indexOffset = 0;
  for (const { geometry, matrix, colour } of items) {
    const count = geometry.attributes.position.count;
    const mirrored = matrix.determinant() < 0;
    normalMatrix.getNormalMatrix(matrix);

    for (const name of names) {
      const src = geometry.attributes[name];
      const dst = out[name];
      const size = dst.itemSize;
      let o = vertexOffset * size;
      if (name === 'position') {
        for (let i = 0; i < count; i++, o += 3) {
          v.fromBufferAttribute(src, i).applyMatrix4(matrix).toArray(dst.array, o);
        }
      } else if (name === 'normal') {
        for (let i = 0; i < count; i++, o += 3) {
          v.fromBufferAttribute(src, i).applyMatrix3(normalMatrix).normalize().toArray(dst.array, o);
        }
      } else if (name === 'tangent') {
        for (let i = 0; i < count; i++, o += 4) {
          v.fromBufferAttribute(src, i).transformDirection(matrix).toArray(dst.array, o);
          dst.array[o + 3] = mirrored ? -src.getW(i) : src.getW(i);
        }
      } else if (src.array instanceof Float32Array && !src.isInterleavedBufferAttribute) {
        dst.array.set(src.array.subarray(0, count * size), o);
      } else {
        for (let i = 0; i < count; i++, o += size) {
          dst.array[o] = src.getX(i);
          if (size > 1) dst.array[o + 1] = src.getY(i);
          if (size > 2) dst.array[o + 2] = src.getZ(i);
          if (size > 3) dst.array[o + 3] = src.getW(i);
        }
      }
    }
    if (colours) {
      for (let i = 0; i < count; i++) colour.toArray(colours, (vertexOffset + i) * 3);
    }

    const source = geometry.index;
    const n = source ? source.count : count;
    for (let i = 0; i < n; i++) {
      // A mirrored transform reverses winding; swap two corners to keep faces outward.
      const k = mirrored && i % 3 ? i + (i % 3 === 1 ? 1 : -1) : i;
      index[indexOffset + i] = (source ? source.getX(k) : k) + vertexOffset;
    }
    vertexOffset += count;
    indexOffset += n;
  }

  const merged = new THREE.BufferGeometry();
  for (const name of names) merged.setAttribute(name, out[name]);
  if (colours) merged.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  merged.setIndex(new THREE.BufferAttribute(index, 1));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}
