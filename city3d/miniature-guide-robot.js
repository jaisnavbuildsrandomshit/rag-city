import * as THREE from 'three';

export function createGuideRobot(scene, camera) {
  const layer = new THREE.Group();
  layer.name = 'City guide robot walkthrough';
  layer.visible = false;
  scene.add(layer);
  const model = new THREE.Group();
  model.name = 'City guide robot';
  layer.add(model);

  const shell = new THREE.MeshStandardMaterial({
    color: 0xe5f0ee, roughness: .34, emissive: 0x7cb1ad, emissiveIntensity: .17,
  });
  const dark = new THREE.MeshStandardMaterial({ color: 0x243546, roughness: .65 });
  const teal = new THREE.MeshStandardMaterial({ color: 0x299a8b, roughness: .38 });
  const glow = new THREE.MeshBasicMaterial({ color: 0x80fff0, toneMapped: false });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const sphere = new THREE.SphereGeometry(1, 16, 12);
  const tyre = new THREE.CylinderGeometry(.31, .31, .29, 20).rotateZ(Math.PI / 2);

  function part(parent, geometry, material, x, y, z, sx = 1, sy = 1, sz = 1) {
    const piece = new THREE.Mesh(geometry, material);
    piece.position.set(x, y, z);
    piece.scale.set(sx, sy, sz);
    piece.receiveShadow = true;
    parent.add(piece);
    return piece;
  }
  const head = new THREE.Group();
  head.position.y = 1.74;
  model.add(head);
  part(model, box, teal, 0, .49, 0, 1.34, .44, .96);
  part(model, sphere, shell, 0, .94, 0, .69, .56, .53);
  part(model, box, teal, 0, 1.37, 0, .53, .21, .47);
  part(model, sphere, glow, 0, 1.05, .47, .13, .13, .08);
  part(head, sphere, shell, 0, 0, 0, .73, .43, .51);
  part(head, sphere, dark, 0, -.015, .35, .62, .29, .21);
  part(head, box, dark, .33, .48, -.11, .075, .35, .075);
  part(head, sphere, glow, .33, .68, -.11, .108, .108, .108);
  for (const side of [-1, 1]) {
    part(head, sphere, glow, side * .24, .02, .54, .105, .103, .028);
    part(head, sphere, teal, side * .68, -.02, 0, .13, .23, .23);
    part(model, sphere, teal, side * .74, .96, .06, .16, .37, .18);
    for (const axle of [-1, 1]) {
      part(model, tyre, dark, side * .66, .27, axle * .32);
      part(model, sphere, shell, side * .815, .27, axle * .32, .042, .15, .15);
    }
  }
  const ringGeometry = new THREE.RingGeometry(.99, 1.05, 44).rotateX(-Math.PI / 2);
  const ringMaterial = new THREE.MeshBasicMaterial({
    color: 0x69ffe2, transparent: true, opacity: .78, toneMapped: false, depthWrite: false,
  });
  const ring = part(layer, ringGeometry, ringMaterial, 0, 0, 0);
  const markers = new THREE.Group();
  layer.add(markers);
  for (let i = 0; i < 16; i++) {
    part(markers, sphere, glow, 0, 0, 0, .107, .055, .107).visible = false;
  }

  let path = null;
  let elapsed = 0;
  let duration = 0;
  let clock = 0;
  let current = null;
  const position = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const vector = (xyz) => new THREE.Vector3(...xyz);

  function routeBetween(from, destination, via) {
    const points = [from.clone(), ...via.map(vector), destination];
    const curve = new THREE.CurvePath();
    for (let i = 1; i < points.length; i++) curve.add(new THREE.LineCurve3(points[i - 1], points[i]));
    return curve;
  }

  function show(stage, instant, moveDuration) {
    layer.visible = Boolean(stage);
    if (!stage) { current = null; return; }
    const goal = vector(stage.position);
    const reverse = current?.via && !stage.via;
    const via = reverse ? [...current.via].reverse() : (stage.via || []);
    path = current && !instant && model.position.distanceTo(goal) > .02
      ? routeBetween(model.position, goal, via) : null;
    elapsed = 0;
    duration = moveDuration;
    current = stage;
    if (!path) {
      model.position.copy(goal);
      model.rotation.y = Math.PI;
    }
    markers.children.forEach((marker, i) => {
      marker.visible = Boolean(path);
      if (!path) return;
      path.getPoint((i + 1) / (markers.children.length + 1), marker.position);
      marker.position.y += .018;
    });
    update(0);
  }

  function update(dt) {
    if (!layer.visible) return;
    clock += dt;
    if (path) {
      elapsed = Math.min(duration, elapsed + dt);
      const p = elapsed / duration;
      const t = p * p * (3 - 2 * p);
      path.getPoint(t, position);
      path.getPoint(Math.min(1, t + .015), forward);
      model.position.copy(position);
      if (t < .999) {
        const yaw = Math.atan2(forward.x - position.x, forward.z - position.z);
        const difference = Math.atan2(Math.sin(yaw - model.rotation.y), Math.cos(yaw - model.rotation.y));
        model.rotation.y += difference * (1 - Math.exp(-8 * dt));
      }
    }
    const facing = Math.atan2(camera.position.x - model.position.x, camera.position.z - model.position.z);
    const wanted = !path || elapsed >= duration ? facing - model.rotation.y : .16 * Math.sin(clock * 1.7);
    const turn = Math.atan2(Math.sin(wanted - head.rotation.y), Math.cos(wanted - head.rotation.y));
    head.rotation.y += turn * (1 - Math.exp(-3.2 * dt));
    ring.position.copy(model.position);
    ring.position.y += .025;
    ring.scale.setScalar(1 + .075 * Math.sin(clock * 3));
  }

  return {
    show, update,
    get position() { return layer.visible ? model.position : null; },
    dispose() {
      layer.removeFromParent();
      for (const resource of [box, sphere, tyre, ringGeometry, shell, dark, teal, glow, ringMaterial]) resource.dispose();
    },
  };
}
