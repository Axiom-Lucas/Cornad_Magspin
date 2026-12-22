/* Short exposure of the outward edge of each orbiting cylinder. */
(() => {
  'use strict';
  window.MagSpinTrace = { create };

  function create(T, scene, { shaftCenter, cylinders, radius }) {
    // Use the actual outer silhouette, just above the lower bearing. The
    // polished shell spins independently; only its orbit describes this arc.
    const rims = cylinders.map(({ box }) => {
      const center = box.getCenter(new T.Vector3());
      const x = center.x - shaftCenter.x, z = center.z - shaftCenter.z;
      const scale = 1 + (box.max.x - box.min.x) / (2 * Math.hypot(x, z));
      return { x: x * scale, y: box.min.y + (box.max.y - box.min.y) * .085, z: z * scale };
    });

    // Linear RGB and coverage across a thin ice-white filament, its teal
    // shoulders and a soft transparent fringe. One unlit, depth-tested mesh.
    const profile = [
      [-1,    .01, .49, .51, 0],
      [-.46,  .01, .67, .61, .16],
      [-.20,  .00, .32, .33, .82],
      [-.10,  .01, .65, .63, .94],
      [0,     .77, 1.0, .98, 1],
      [ .10,  .01, .65, .63, .94],
      [ .20,  .00, .32, .33, .82],
      [ .46,  .01, .67, .61, .16],
      [1,     .01, .49, .51, 0]
    ];
    const exposure = 1.6, interval = 1 / 50, capacity = Math.ceil(exposure / interval);
    const lanes = profile.length, stride = lanes * rims.length;
    const vertices = (capacity + 1) * stride;
    const geometry = new T.BufferGeometry();
    const positions = new T.Float32BufferAttribute(new Float32Array(vertices * 3), 3);
    const colors = new T.Float32BufferAttribute(new Float32Array(vertices * 4), 4);
    geometry.setAttribute('position', positions.setUsage(35048)); // DYNAMIC_DRAW
    geometry.setAttribute('color', colors.setUsage(35048));
    const indices = [];
    for (let i = 0; i < vertices; i++) {
      const lane = i % lanes, ink = profile[lane];
      colors.setXYZW(i, ink[1], ink[2], ink[3], 0);
      if (lane + 1 < lanes && i + stride < vertices) {
        indices.push(i, i + stride, i + 1, i + 1, i + stride, i + stride + 1);
      }
    }
    geometry.setIndex(indices);
    const material = new T.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthTest: true, depthWrite: false,
      side: T.DoubleSide, toneMapped: false
    });
    material.forceSinglePass = true;
    const mesh = new T.Mesh(geometry, material);
    mesh.name = 'Cylinder motion trace';
    mesh.frustumCulled = false;
    scene.add(mesh);

    const eye = new T.Vector3(), normal = new T.Vector3();
    const history = new Float64Array(capacity);
    let cursor, count, remainder, previous, idle, disposed = false;
    function clear() {
      cursor = count = remainder = 0;
      previous = null;
      idle = exposure;
      mesh.visible = false;
      geometry.setDrawRange(0, 0);
    }
    function record(phase) {
      history[cursor] = phase;
      cursor = (cursor + 1) % capacity;
      if (count < capacity) count++;
    }

    function slice(row, phase, age) {
      const sine = Math.sin(phase), cosine = Math.cos(phase);
      // Also taper the oldest samples while the history is still filling.
      const fade = Math.max(0, 1 - age / exposure) * Math.min(1, (row + 1) / 7);
      const width = radius * .032 * (.42 + .58 * fade);
      let vertex = row * stride;
      for (let i = 0; i < rims.length; i++) {
        const rim = rims[i];
        const x = rim.x * cosine + rim.z * sine, z = rim.z * cosine - rim.x * sine;
        const px = shaftCenter.x + x, pz = shaftCenter.z + z, py = rim.y;
        // Tangent (z,0,-x) crossed with the view: the filament stays legible
        // when orbiting the camera without dragging the recorded path along.
        normal.set(x * (eye.y - py), -x * (eye.x - px) - z * (eye.z - pz), z * (eye.y - py));
        if (normal.lengthSq() < 1e-12) normal.set(0, 1, 0);
        else normal.normalize();
        for (let j = 0; j < lanes; j++, vertex++) {
          const offset = width * profile[j][0];
          positions.setXYZ(vertex, px + normal.x * offset, py + normal.y * offset, pz + normal.z * offset);
          colors.setW(vertex, profile[j][4] * fade * (1.6 - .6 * fade));
        }
      }
    }

    function update(dt, phase, camera) {
      if (disposed) return false;
      if (!camera || !Number.isFinite(phase)) { clear(); return false; }
      // The viewer advances by at most 250 ms. Never bridge an external seek,
      // a reset or a discontinuity in the simulation clock.
      if (!Number.isFinite(dt) || dt < 0 || dt > .25 || (!dt && phase !== previous)) clear();
      if (previous === null) { record(phase); previous = phase; return false; }
      const delta = Math.atan2(Math.sin(phase - previous), Math.cos(phase - previous));
      if (Math.abs(delta) > 1e-9) idle = 0;
      else idle += dt;
      if (idle >= exposure) { clear(); record(phase); previous = phase; return false; }

      // Uniform time samples along the shortest angular interval between
      // observed poses. No predicted angles, no dependence on display rate.
      remainder += dt;
      while (remainder >= interval) {
        remainder -= interval;
        record(phase - delta * remainder / dt);
      }
      previous = phase;
      camera.getWorldPosition(eye);
      for (let row = 0; row < count; row++) {
        const index = (cursor - count + row + capacity) % capacity;
        slice(row, history[index], (count - row - 1) * interval + remainder);
      }
      slice(count, phase, 0);
      positions.needsUpdate = colors.needsUpdate = true;
      geometry.setDrawRange(0, count * rims.length * (lanes - 1) * 6);
      mesh.visible = true;
      return true;
    }
    function dispose() {
      if (disposed) return;
      clear();
      disposed = true;
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    }
    clear();
    return { update, clear, dispose };
  }
})();
