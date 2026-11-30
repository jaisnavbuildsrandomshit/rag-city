import * as THREE from 'three';

export function lightPoolTexture(warm = false) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const pool = warm ? ctx.createRadialGradient(32, 32, 2, 32, 32, 31)
    : ctx.createRadialGradient(32, 18, 1, 32, 23, 36);
  pool.addColorStop(0, warm ? '#ffd89ace' : '#ffefbfed');
  pool.addColorStop(.45, warm ? '#ffcb6659' : '#ffe4ab78');
  pool.addColorStop(1, '#ffe1a800');
  ctx.fillStyle = pool;
  if (!warm) {
    ctx.beginPath();
    ctx.moveTo(29, 0);
    ctx.lineTo(35, 0);
    ctx.bezierCurveTo(62, 34, 63, 62, 32, 64);
    ctx.bezierCurveTo(1, 62, 2, 34, 29, 0);
    ctx.clip();
  }
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createStreetLighting(scene) {
  const material = new THREE.MeshBasicMaterial({
    map: lightPoolTexture(true), transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const pools = new THREE.InstancedMesh(geometry, material, 24);
  const pose = new THREE.Object3D();
  pose.scale.set(3.1, 1, 3.6);
  let index = 0;
  for (const x of [-23, -7, 9, 25]) {
    for (const z of [-16, 0, 16]) {
      for (const [dx, dz] of [[-5.56, -4.18], [5.55, 4.72]]) {
        pose.position.set(x + dx, .158, z + dz);
        pose.updateMatrix();
        pools.setMatrixAt(index++, pose.matrix);
      }
    }
  }
  pools.name = 'Street lamp light pools';
  pools.visible = false;
  scene.add(pools);
  return {
    update(night) {
      pools.visible = night > .045;
      material.opacity = night * .44;
    },
    dispose() {
      pools.removeFromParent();
      pools.dispose();
      geometry.dispose();
      material.map.dispose();
      material.dispose();
    },
  };
}
