// Tyre marks behind the Terrano: rubber on asphalt and torn earth on open ground.
import * as THREE from 'three';
import { TRACK, WHEELBASE, slipping } from './car.js';

const MAX = 1600, STEP = .22, HALF_TREAD = .1; // Marks kept, and the length and half width of one in metres.
const RUBBER = [.012, .012, .013], EARTH = [.05, .03, .016];

/** Marks as one mesh. Once all are in use, the oldest make way. */
export function skidMarks(heightAt, lift) {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(MAX*12), 3).setUsage(THREE.DynamicDrawUsage);
  const color = new THREE.BufferAttribute(new Float32Array(MAX*16), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position).setAttribute('color', color);
  geometry.setIndex(Array.from({ length: MAX }, (_, i) => [0, 1, 2, 2, 1, 3].map(k => i*4+k)).flat());
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  }));
  mesh.name = 'skid_marks';
  mesh.frustumCulled = false; // Its bounds change with every mark.
  const last = [null, null, null, null];
  let next = 0;

  /** Call once a frame after the car has moved. rolls hears of each wheel: its number, place, slip and whether it is on paving. */
  mesh.follow = (car, handbrake, rolls) => {
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw), [rear, front] = slipping(car, handbrake);
    last.forEach((from, i) => {
      const x = (i%2 ? 1 : -1)*TRACK/2, z = i < 2 ? 0 : -WHEELBASE;
      const at = { x: car.x + x*c + z*s, z: car.z - x*s + z*c };
      const paved = lift(at.x, at.z) > .04, slip = i < 2 ? rear : front;
      rolls?.(i, at, slip, paved);
      if (slip < (paved ? .12 : .04)) { last[i] = null; return; }
      const dx = at.x-(from ?? at).x, dz = at.z-(from ?? at).z, length = Math.hypot(dx, dz);
      if (from && length < STEP) return;
      at.alpha = Math.min(paved ? .75 : .6, .15 + slip);
      if (!from || length > 3) { last[i] = at; return; } // After a jump, such as a reset, no mark joins the two places.
      const nx = -dz/length*HALF_TREAD, nz = dx/length*HALF_TREAD;
      // Consecutive marks share an edge, so a bend shows no gaps.
      const edge = (p, side) => [p.x + side*nx, 0, p.z + side*nz];
      const corners = [...from.edge ?? [edge(from, 1), edge(from, -1)], edge(at, 1), edge(at, -1)];
      corners.forEach(([px, , pz], k) => {
        position.setXYZ(next*4+k, px, heightAt(px, pz) + lift(px, pz) + .012, pz);
        color.setXYZW(next*4+k, ...(paved ? RUBBER : EARTH), k < 2 ? from.alpha : at.alpha);
      });
      at.edge = corners.slice(2);
      last[i] = at;
      next = (next+1) % MAX;
      position.needsUpdate = color.needsUpdate = true;
    });
  };
  return mesh;
}
