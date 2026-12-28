// What stands in the way of someone walking. A plain ray has to look at every triangle of the meshes around, millions of them,
// at every step. Here each mesh keeps a box around every 64 triangles, and only those near the ray are looked at.
import * as THREE from 'three';

const RUN = 64;
const boxes = new WeakMap(); // By list of triangles, since some meshes get a new list: west, east, north, south, low, high of each run, in the world.
const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), end = new THREE.Vector3();

const corner = (geometry, i) => geometry.index ? geometry.index.getX(i) : i;

function measure({ geometry, matrixWorld }) {
  const { position } = geometry.attributes, count = (geometry.index ?? position).count;
  const made = new Float32Array(Math.ceil(count/3/RUN)*6);
  for (let run = 0; run < made.length/6; run++) {
    const box = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
    for (let i = run*RUN*3; i < Math.min(count, (run+1)*RUN*3); i++) {
      a.fromBufferAttribute(position, corner(geometry, i)).applyMatrix4(matrixWorld);
      box[0] = Math.min(box[0], a.x); box[1] = Math.max(box[1], a.x);
      box[2] = Math.min(box[2], a.z); box[3] = Math.max(box[3], a.z);
      box[4] = Math.min(box[4], a.y); box[5] = Math.max(box[5], a.y);
    }
    made.set(box, run*6);
  }
  return made;
}

/** Every triangle that a ray meets within `far` metres, as { object, face: { a }, point }. The meshes stand still. */
export function meets(meshes, ray, far) {
  const found = [];
  end.copy(ray.origin).addScaledVector(ray.direction, far);
  const [west, east] = [Math.min(ray.origin.x, end.x)-.01, Math.max(ray.origin.x, end.x)+.01], [north, south] = [Math.min(ray.origin.z, end.z)-.01, Math.max(ray.origin.z, end.z)+.01];
  const [low, high] = [Math.min(ray.origin.y, end.y)-.01, Math.max(ray.origin.y, end.y)+.01];
  for (const object of meshes) {
    const { geometry, matrixWorld } = object, { position } = geometry.attributes, list = geometry.index ?? position;
    let box = boxes.get(list);
    if (!box) {
      object.updateWorldMatrix(true, false);
      boxes.set(list, box = measure(object));
    }
    const { count } = list;
    for (let i = 0; i < box.length; i += 6) {
      if (box[i] > east || box[i+1] < west || box[i+2] > south || box[i+3] < north || box[i+4] > high || box[i+5] < low) continue;
      for (let t = i/6*RUN*3; t < Math.min(count, (i/6+1)*RUN*3); t += 3) {
        const at = corner(geometry, t);
        a.fromBufferAttribute(position, at).applyMatrix4(matrixWorld);
        b.fromBufferAttribute(position, corner(geometry, t+1)).applyMatrix4(matrixWorld);
        c.fromBufferAttribute(position, corner(geometry, t+2)).applyMatrix4(matrixWorld);
        const point = ray.intersectTriangle(a, b, c, false, new THREE.Vector3());
        if (point && point.distanceTo(ray.origin) <= far) found.push({ object, face: { a: at }, point });
      }
    }
  }
  return found;
}
