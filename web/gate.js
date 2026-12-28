// The sliding beam of the yellow south gate. landmarks.py models it standing open.
import * as THREE from 'three';

// GATE_FRAME of landmarks.py as (east, south), and the way into the village.
const X = -105.37, Z = 481.81, LENGTH = Math.hypot(.2, .98), EAST = .2/LENGTH, NORTH = .98/LENGTH;
const TRAVEL = 7.4; // From the open place to the post on the east side.
const WAIT = 1.2, SLIDE = 4.5; // Seconds.

export const gateYaw = -Math.atan2(EAST, NORTH);
/** Scene x and z, from metres right of the road's middle and metres into the village. */
export const atGate = (right, inward) => [X + right*NORTH + inward*EAST, Z + right*EAST - inward*NORTH];

/** Move the beam's triangles from the village mesh to a mesh of their own, so that it can slide. */
export function cutBeam(mesh, heightAt) {
  const { position } = mesh.geometry.attributes, index = mesh.geometry.index.array;
  const inBeam = i => {
    const x = position.getX(i), z = position.getZ(i), right = (x-X)*NORTH + (z-Z)*EAST, inward = (x-X)*EAST - (z-Z)*NORTH;
    if (right < -14.25 || right > -4.35 || inward < .22 || inward > .46) return false;
    const height = position.getY(i) - heightAt(x, z);
    return height > .8 && height < 1.1;
  };
  const moving = [];
  for (let i = 0; i < index.length; i += 3) {
    const triangle = [index[i], index[i+1], index[i+2]];
    if (!triangle.every(inBeam)) continue;
    moving.push(...triangle);
    index.fill(0, i, i+3); // In place, since belongings.js knows the triangles by their number.
  }
  if (!moving.length) console.warn('The beam of the south gate was not found, so it stays open.');
  mesh.geometry.index.needsUpdate = true;
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) geometry.setAttribute(name, attribute);
  const beam = new THREE.Mesh(geometry.setIndex(moving), mesh.material);
  beam.name = 'gate_beam';
  beam.castShadow = beam.receiveShadow = true;
  const [x0, z0] = atGate(-4.4, .35), [x1, z1] = atGate(-4.4+TRAVEL, .35);
  const shut = new THREE.Vector3(x1-x0, heightAt(x1, z1)-heightAt(x0, z0), z1-z0);
  /** Place the beam this long after the car came to the gate. Returns whether the road is clear. */
  beam.slide = seconds => {
    const open = THREE.MathUtils.smootherstep(seconds, WAIT, WAIT+SLIDE);
    beam.position.copy(shut).multiplyScalar(1-open);
    return open === 1;
  };
  beam.slide(0);
  return beam;
}
