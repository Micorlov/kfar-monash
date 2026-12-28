// Crashes leave dents in the Terrano and in the cars it hits: the bodywork gives way where it was struck, and the paint is scraped there.
import * as THREE from 'three';

const GENTLE = 3.2, DEEPEST = .2; // Below this speed in m/s nothing bends. The most that any spot can move, in metres.
const HIGH = .66; // What the car runs into meets it at the height of the bumpers.
// Crumples. The same everywhere for one place on the car, so that neighbouring sheets stay together.
const crumple = (x, y, z) => .5*Math.sin(x*11+y*7+1.3)*Math.sin(z*9-y*5)+.35*Math.sin(x*23-z*17+y*19)+.15*Math.sin(x*41+y*37+z*43);

/** How far one blow pushes the bodywork in at a point. */
export function yielding({ x, z, force }, px, py, pz) {
  const depth = Math.min(.17, (force-GENTLE)*.0125), wide = .42+depth*2.2;
  const near = 1-((px-x)**2+((py-HIGH)*.75)**2+(pz-z)**2)/wide**2;
  return near > 0 && depth > 0 ? depth*near*near*(1+.75*crumple(px, py, pz)) : 0;
}

/** meshes share the coordinates of the car. plates are flat things on it, that move as a whole. */
export function bodywork(meshes, plates = []) {
  const parts = meshes.map(({ geometry }) => {
    const { position, normal } = geometry.attributes, color = geometry.attributes.color ?? new THREE.BufferAttribute(new Float32Array(position.count*3).fill(1), 3);
    geometry.setAttribute('color', color);
    return { position, normal, color, at: position.array.slice(), facing: normal.array.slice(), tint: color.array.slice(), moved: new Float32Array(position.count) };
  });
  const homes = plates.map(plate => ({ plate, position: plate.position.clone(), rotation: plate.rotation.clone() }));
  const facing = new THREE.Vector3(), slope = new THREE.Vector3(), way = new THREE.Vector3(), E = .012;
  const changed = part => { for (const list of [part.position, part.normal, part.color]) list.needsUpdate = true; };
  return {
    /** blow: { x, z } on the outline of the car, { nx, nz } the way in, and force in m/s. */
    dent(blow) {
      if (blow.force <= GENTLE) return;
      way.set(blow.nx, 0, blow.nz).normalize();
      for (const part of parts) {
        const { position, normal, color, moved } = part;
        let any = false;
        for (let i = 0; i < position.count; i++) {
          const x = position.getX(i), y = position.getY(i), z = position.getZ(i), full = yielding(blow, x, y, z);
          if (!full) continue;
          any = true;
          const give = Math.max(0, Math.min(full, DEEPEST-moved[i])), share = give/full;
          moved[i] += give;
          position.setXYZ(i, x+way.x*give, y, z+way.z*give);
          // The surface leans with the slope of the dent.
          slope.set(yielding(blow, x+E, y, z)-full, yielding(blow, x, y+E, z)-full, yielding(blow, x, y, z+E)-full).multiplyScalar(share/E);
          facing.fromBufferAttribute(normal, i);
          const into = way.dot(facing);
          facing.multiplyScalar(1+way.dot(slope)).addScaledVector(slope, -into).normalize();
          normal.setXYZ(i, facing.x, facing.y, facing.z);
          const worn = 1-Math.min(.62, 7*give*(.6+.6*Math.abs(crumple(x*2, y*5, z*2))));
          color.setXYZ(i, color.getX(i)*worn, color.getY(i)*worn, color.getZ(i)*worn);
        }
        if (any) changed(part);
      }
      for (const { plate } of homes) {
        const { x, y, z } = plate.position, give = yielding(blow, x, y, z);
        plate.position.addScaledVector(way, give);
        plate.rotation.z += give*1.4*Math.sign(blow.x-x || 1);
      }
    },
    repair() {
      for (const part of parts) {
        part.position.array.set(part.at);
        part.normal.array.set(part.facing);
        part.color.array.set(part.tint);
        part.moved.fill(0);
        changed(part);
      }
      for (const { plate, position, rotation } of homes) plate.position.copy(position), plate.rotation.copy(rotation);
    },
  };
}
