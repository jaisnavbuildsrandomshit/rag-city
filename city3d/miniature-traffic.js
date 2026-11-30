import * as THREE from 'three';
import { lightPoolTexture } from './miniature-light-pools.js';

function streetLoop(left, right, north, south, radius = 1.15) {
  const corners = [[left, north], [right, north], [right, south], [left, south]]
    .map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CurvePath();
  const entry = corners.map((corner, i) => corner.clone().lerp(
    corners[(i + 3) % 4], radius / corner.distanceTo(corners[(i + 3) % 4]),
  ));
  const exit = corners.map((corner, i) => corner.clone().lerp(
    corners[(i + 1) % 4], radius / corner.distanceTo(corners[(i + 1) % 4]),
  ));
  for (let i = 0; i < corners.length; i++) {
    curve.add(new THREE.QuadraticBezierCurve3(entry[i], corners[i], exit[i]));
    curve.add(new THREE.LineCurve3(exit[i], entry[(i + 1) % 4]));
  }
  return curve;
}

function makeRacer(fleet, geometry, shadowGeometry, shadowMaterial, lamps, beamMaterial) {
  const racer = new THREE.Group();
  racer.name = 'Drifting race car';
  fleet.add(racer);
  const red = new THREE.MeshStandardMaterial({ color: 0xff3928, roughness: .33 });
  const white = new THREE.MeshStandardMaterial({ color: 0xfff3d4, roughness: .44 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x212935, roughness: .62 });
  const window = new THREE.MeshStandardMaterial({ color: 0x427d97, roughness: .32 });
  function part(material, x, y, z, w, h, d, parent = racer) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.receiveShadow = true;
    parent.add(mesh);
  }
  part(red, 0, .34, 0, .87, .22, 1.66);
  part(red, 0, .49, .42, .77, .12, .69);
  part(window, 0, .57, -.12, .62, .25, .67);
  part(red, 0, .71, -.16, .55, .055, .48);
  part(dark, 0, .27, .83, .91, .08, .12);
  part(dark, 0, .72, -.74, .98, .083, .23);
  for (const side of [-1, 1]) {
    part(white, side * .095, .556, .46, .079, .013, .61);
    part(white, side * .095, .743, -.16, .079, .012, .48);
    part(lamps, side * .29, .425, .84, .21, .077, .028);
    part(dark, side * .30, .55, -.73, .075, .28, .08);
    for (const axle of [-1, 1]) part(dark, side * .43, .19, axle * .52, .14, .26, .25);
  }
  const groundShadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
  groundShadow.scale.set(1.57, 1, 2.19);
  racer.add(groundShadow);
  groundShadow.position.y = .028;
  const beam = new THREE.Mesh(shadowGeometry, beamMaterial);
  beam.position.set(0, .041, 2.57);
  beam.scale.set(2.5, 1, 3.8);
  beam.visible = false;
  racer.add(beam);

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const haze = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  haze.addColorStop(0, '#e7e9eddd');
  haze.addColorStop(.52, '#e7e9ed76');
  haze.addColorStop(1, '#e7e9ed00');
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, 32, 32);
  const smokeTexture = new THREE.CanvasTexture(canvas);
  smokeTexture.colorSpace = THREE.SRGBColorSpace;
  const smokeGroup = new THREE.Group();
  fleet.add(smokeGroup);
  const smoke = Array.from({ length: 10 }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: smokeTexture, depthWrite: false, transparent: true,
    }));
    sprite.visible = false;
    smokeGroup.add(sprite);
    return { sprite, age: 1 };
  });

  // Use the opposite lane from regular traffic, all the way around the city.
  const route = streetLoop(-32.1, 34.1, -25.1, 25.1, 2.2);
  const length = route.getLength();
  const position = new THREE.Vector3();
  const fore = new THREE.Vector3();
  const aft = new THREE.Vector3();
  const farther = new THREE.Vector3();
  const wrap = (distance) => ((distance % length) + length) % length / length;
  const angle = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
  const delta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
  let distance = length * .30;
  let speed = 13.0;
  let sideways = 0;
  let pulse = 0;
  let nextPuff = 0;
  const police = new THREE.Group();
  police.name = 'Miniature police car';
  fleet.add(police);
  const navy = new THREE.MeshStandardMaterial({ color: 0x1a4b86, roughness: .47 });
  const redBeacon = new THREE.MeshStandardMaterial({ color: 0xb82938, emissive: 0xf52738, emissiveIntensity: 0 });
  const blueBeacon = new THREE.MeshStandardMaterial({ color: 0x218ce8, emissive: 0x1a8cff, emissiveIntensity: 0 });
  part(navy, 0, .34, 0, .88, .25, 1.6, police);
  part(window, 0, .56, -.04, .65, .24, .78, police);
  part(white, 0, .70, -.04, .59, .075, .62, police);
  part(dark, 0, .77, -.04, .51, .07, .17, police);
  part(redBeacon, -.145, .835, -.04, .23, .075, .13, police);
  part(blueBeacon, .145, .835, -.04, .23, .075, .13, police);
  for (const side of [-1, 1]) {
    part(white, side * .447, .38, -.02, .025, .16, .62, police);
    part(lamps, side * .30, .38, .807, .17, .075, .025, police);
    for (const axle of [-1, 1]) part(dark, side * .43, .19, axle * .48, .14, .25, .24, police);
  }
  const policeBeam = new THREE.Mesh(shadowGeometry, beamMaterial);
  policeBeam.position.set(0, .043, 2.40);
  policeBeam.scale.set(2.15, 1, 3.5);
  police.add(policeBeam);
  const patrolPosition = new THREE.Vector3();
  const patrolAhead = new THREE.Vector3();
  let patrolAt = length * .60;
  let patrolSpeed = 7.5;
  let lateral = .94;
  let chaseTime = 0;
  let cooldown = 9 + Math.random() * 10;
  let clock = 0;

  function patrol(dt, night) {
    cooldown = Math.max(0, cooldown - dt);
    chaseTime = Math.max(0, chaseTime - dt);
    const gap = ((patrolAt - distance) % length + length) % length;
    if (cooldown === 0 && chaseTime === 0 && gap > 6 && gap < 17) {
      chaseTime = 7 + Math.random() * 4;
      cooldown = chaseTime + 20 + Math.random() * 24;
    }
    const chasing = chaseTime > 0;
    const wanted = chasing ? speed + THREE.MathUtils.clamp((gap - 5) * .9, -3, 5.8) : 7.5;
    patrolSpeed += (wanted - patrolSpeed) * (1 - Math.exp(-2.2 * dt));
    lateral += ((chasing ? 0 : .94) - lateral) * (1 - Math.exp(-2.7 * dt));
    route.getPoint(wrap(patrolAt), patrolPosition);
    route.getPoint(wrap(patrolAt - .3), patrolAhead);
    const heading = angle(patrolPosition, patrolAhead);
    police.rotation.y = heading;
    police.position.set(patrolPosition.x + Math.cos(heading) * lateral, 0,
      patrolPosition.z - Math.sin(heading) * lateral);
    patrolAt -= patrolSpeed * dt;
    policeBeam.visible = night > .045;
    police.userData.chasing = chasing;
    clock += dt;
    const flash = .5 + .5 * Math.sin(clock * Math.PI * 1.65);
    redBeacon.emissiveIntensity = chasing ? .18 + flash * 2.8 : 0;
    blueBeacon.emissiveIntensity = chasing ? .18 + (1 - flash) * 2.8 : 0;
  }
  return {
    update(dt, night) {
      beam.visible = night > .045;
      route.getPoint(wrap(distance), position);
      route.getPoint(wrap(distance - .36), fore);
      route.getPoint(wrap(distance + .36), aft);
      route.getPoint(wrap(distance - 2.7), farther);
      const roadHeading = angle(aft, fore);
      const bend = delta(angle(aft, position), angle(fore, farther));
      const turning = Math.min(1, Math.abs(bend) * 2.1);
      speed += (15.1 - 5.3 * turning - speed) * (1 - Math.exp(-7 * dt));
      sideways += (THREE.MathUtils.clamp(-bend * .65, -.46, .46) - sideways) * (1 - Math.exp(-15 * dt));
      racer.position.copy(position);
      racer.rotation.y = roadHeading + sideways;
      distance -= speed * dt;
      pulse -= dt;
      if (Math.abs(sideways) > .16 && pulse <= 0) {
        const puff = smoke[nextPuff++ % smoke.length];
        puff.age = 0;
        puff.sprite.position.set(position.x - Math.sin(racer.rotation.y) * .73, .21,
          position.z - Math.cos(racer.rotation.y) * .73);
        pulse = .038;
      }
      for (const puff of smoke) {
        puff.age += dt;
        puff.sprite.visible = puff.age < .54;
        if (!puff.sprite.visible) continue;
        const progress = puff.age / .54;
        puff.sprite.position.y += dt * .6;
        puff.sprite.scale.setScalar(.28 + .72 * progress);
        puff.sprite.material.opacity = .46 * (1 - progress);
      }
      patrol(dt, night);
    },
    dispose() {
      for (const puff of smoke) puff.sprite.material.dispose();
      for (const resource of [red, white, dark, window, navy, redBeacon, blueBeacon, smokeTexture]) resource.dispose();
    },
  };
}

export function createMiniatureTraffic(scene) {
  const fleet = new THREE.Group();
  fleet.name = 'Miniature moving traffic';
  scene.add(fleet);
  const loops = [
    { path: streetLoop(-29.8, 31.8, -22.8, 22.8), count: 11, speed: 4.0 },
    { path: streetLoop(-13.8, 15.8, -6.8, 6.8), count: 6, speed: 3.25 },
  ];
  for (const loop of loops) loop.length = loop.path.getLength();
  const count = loops.reduce((sum, loop) => sum + loop.count, 0);
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const paint = new THREE.MeshStandardMaterial({ roughness: 0.72 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x314a59, roughness: 0.42 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x222830, roughness: 1 });
  const lights = new THREE.MeshStandardMaterial({
    color: 0xf8efcf, roughness: .72, emissive: 0xffe0a6, emissiveIntensity: 0,
  });
  function batch(geo, material, size) {
    const mesh = new THREE.InstancedMesh(geo, material, size);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    fleet.add(mesh);
    return mesh;
  }
  const bodies = batch(geometry, paint, count * 2);
  const windows = batch(geometry, glass, count * 4);
  const wheels = batch(geometry, rubber, count * 4);
  const lamps = batch(geometry, lights, count * 2);
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 32;
  const ctx = shadowCanvas.getContext('2d');
  const gradient = ctx.createRadialGradient(16, 16, 3, 16, 16, 16);
  gradient.addColorStop(0, '#0009');
  gradient.addColorStop(0.55, '#0005');
  gradient.addColorStop(1, '#0000');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 32, 32);
  const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
  const shadowGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shadowMaterial = new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false });
  const shadows = batch(shadowGeometry, shadowMaterial, count);
  const beamTexture = lightPoolTexture();
  const beamMaterial = new THREE.MeshBasicMaterial({
    map: beamTexture, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const beams = batch(shadowGeometry, beamMaterial, count);
  beams.name = 'Moving vehicle headlights';
  const racer = makeRacer(fleet, geometry, shadowGeometry, shadowMaterial, lights, beamMaterial);
  const colors = [0xd97058, 0xecc26a, 0xe3e7db, 0x6c9e86, 0x539bc5, 0x8292a4];
  const vehicles = loops.flatMap((loop, row) => Array.from({ length: loop.count }, (_, slot) => ({
    loop,
    start: (slot + 0.33 + (slot % 3) * 0.11) / loop.count,
    length: slot % 5 === 1 ? 2.35 : 1.33,
    color: new THREE.Color(colors[(slot + row * 3) % colors.length]),
  })));
  vehicles.forEach((vehicle, i) => {
    bodies.setColorAt(i * 2, vehicle.color);
    bodies.setColorAt(i * 2 + 1, vehicle.color);
  });

  const position = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const transform = new THREE.Object3D();
  let elapsed = 0;
  function update(dt, night = 0) {
    elapsed += dt;
    lights.emissiveIntensity = night * 2.5;
    beams.visible = night > .045;
    beamMaterial.opacity = night * .76;
    for (const [i, vehicle] of vehicles.entries()) {
      const { path, length: distance, speed } = vehicle.loop;
      const t = (vehicle.start + elapsed * speed / distance) % 1;
      path.getPoint(t, position);
      path.getPoint((t + 0.12 / distance) % 1, ahead);
      const heading = Math.atan2(ahead.x - position.x, ahead.z - position.z);
      const cos = Math.cos(heading);
      const sin = Math.sin(heading);
      const length = vehicle.length;
      const bus = length > 2;
      const width = bus ? 0.79 : 0.67;
      const cab = length * (bus ? 0.92 : 0.55);
      const put = (mesh, index, x, z, y, w, h, d) => {
        transform.position.set(position.x + x * cos + z * sin, y, position.z - x * sin + z * cos);
        transform.rotation.y = heading;
        transform.scale.set(w, h, d);
        transform.updateMatrix();
        mesh.setMatrixAt(index, transform.matrix);
      };
      put(shadows, i, 0, 0, 0.026, width * 1.9, 1, length * 1.45);
      if (beams.visible) put(beams, i, 0, length / 2 + 1.45, .04, width * 2.8, 1, 3.25);
      put(bodies, i * 2, 0, 0, 0.37, width, 0.27, length);
      put(bodies, i * 2 + 1, 0, 0, bus ? 0.65 : 0.59, width * .88, bus ? .43 : .31, cab);
      for (let side = 0; side < 2; side++) {
        const sign = side ? 1 : -1;
        put(windows, i * 4 + side, 0, sign * (cab / 2 + .008), bus ? .68 : .62, width * .68, .17, .025);
        put(windows, i * 4 + side + 2, sign * width * .445, 0, bus ? .68 : .62, .025, .16, cab * .72);
        put(lamps, i * 2 + side, sign * width * .32, length / 2, .37, .11, .07, .025);
        for (let axle = 0; axle < 2; axle++) {
          put(wheels, i * 4 + side * 2 + axle, sign * width * .445, length * (axle ? .32 : -.32),
            .19, .13, .24, .23);
        }
      }
    }
    for (const mesh of [bodies, windows, wheels, lamps, shadows]) mesh.instanceMatrix.needsUpdate = true;
    if (beams.visible) beams.instanceMatrix.needsUpdate = true;
    racer.update(dt, night);
  }
  update(0);
  return {
    update,
    dispose() {
      fleet.removeFromParent();
      for (const mesh of [bodies, windows, wheels, lamps, shadows, beams]) mesh.dispose();
      racer.dispose();
      for (const resource of [geometry, paint, glass, rubber, lights, shadowGeometry, shadowMaterial,
        shadowTexture, beamTexture, beamMaterial]) resource.dispose();
    },
  };
}
