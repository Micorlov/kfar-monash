// Cars that drive around the village and people on its sidewalks. traffic.py writes the routes and the models.
import * as THREE from 'three';
import { contactShade } from './contact.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const LENGTHS = { hatch: 3.78, sedan: 4.47, suv: 4.37, van: 4.38 }, WIDTH = 2; // Metres.
const AXLES = 2.5; // Between the axles, near enough for all of them.
const PULL = 1.6, BRAKES = 3, HARDEST = 9; // m/s²
const GAP = 1.8; // Metres left in front of a standing car.
export const TERRANO = { ahead: 3.3, behind: .9, half: .95 }; // Around its rear axle, where its place is measured.

/** Is a point inside a car or person, grown by some metres? Their front is towards -z when yaw is 0. */
export function covers({ x, z, yaw, ahead, behind, half }, px, pz, grow = 0) {
  const s = Math.sin(yaw), c = Math.cos(yaw), dx = px-x, dz = pz-z;
  const right = dx*c - dz*s, forward = -dx*s - dz*c;
  return Math.abs(right) < half+grow && forward < ahead+grow && forward > -behind-grow;
}

/** Everything that moves by itself, without any graphics. player is a shape for covers(), or null. */
export function simulate({ drives, strolls, people }) {
  const at = (route, s, k, wide) => { // One column of a closed route, between two of its points.
    const count = route.length/wide, i = Math.floor(s), t = s-i;
    return route[(i%count+count)%count*wide+k]*(1-t) + route[((i+1)%count+count)%count*wide+k]*t;
  };
  const cars = drives.flatMap(({ points, junctions, cars }) => cars.map(({ model, paint, at: s }) => {
    const length = LENGTHS[model];
    return { points, junctions, model, paint, s, speed: 0, metres: 0, ahead: (length+AXLES)/2, behind: (length-AXLES)/2, half: WIDTH/2, total: points.length/4 };
  }));
  const queues = []; // At each junction, the cars in the order they came. Only the first may go.
  const place = (car, s = car.s) => {
    const [x, z, fx, fz] = [at(car.points, s, 0, 4), at(car.points, s, 1, 4), at(car.points, s+AXLES, 0, 4), at(car.points, s+AXLES, 1, 4)];
    return { x, z, yaw: Math.atan2(x-fx, z-fz) };
  };
  const walkers = people.map(person => {
    const points = strolls[person.loop];
    const [x, z] = [at(points, person.at*2, 0, 3), at(points, person.at*2, 1, 3)];
    return { ...person, points, total: points.length/3, s: person.at*2, x, z, yaw: 0, speed: 0, step: person.at*7, blocked: 0, ahead: .25, behind: .25, half: .28 };
  });
  for (const car of cars) Object.assign(car, place(car));

  /** Free metres in front of a car, along its route. */
  function room(car, player, far) {
    const others = cars.filter(other => other !== car && Math.hypot(other.x-car.x, other.z-car.z) < far+8);
    if (player && Math.hypot(player.x-car.x, player.z-car.z) < far+8) others.push(player);
    if (!others.length) return Infinity;
    for (let d = .5; d < far; d += .5) {
      const s = car.s+car.ahead+d, x = at(car.points, s, 0, 4), z = at(car.points, s, 1, 4);
      if (others.some(other => covers(other, x, z, car.half+.12))) return Math.max(0, d-car.half-.12);
    }
    return Infinity;
  }
  const stopping = (metres, brakes = BRAKES) => Math.sqrt(2*brakes*Math.max(0, metres));

  function driveOn(car, player, dt) {
    const far = 6 + car.speed**2/(2*BRAKES)*1.5 + car.speed;
    const free = room(car, player, far);
    let wanted = Math.min(at(car.points, car.s, 3, 4), stopping(free-GAP));
    const front = car.s+car.ahead, wrap = s => (s%car.total+car.total)%car.total;
    for (const [junction, from, to] of car.junctions) {
      const away = wrap(from-front), length = to-from;
      const within = wrap(front-from) < length+car.ahead+car.behind; // Until its tail has left.
      const queue = queues[junction] ??= [], place = queue.indexOf(car);
      // A car that is held up before the junction leaves it to the others.
      const coming = within || away < far && free > away+GAP;
      if (coming && place < 0) queue.push(car);
      if (!coming && place >= 0) queue.splice(place, 1);
      if (!within && away < far && queue[0] !== car) wanted = Math.min(wanted, stopping(away-.8));
    }
    const change = THREE.MathUtils.clamp(wanted-car.speed, -(free < GAP+2 ? HARDEST : BRAKES*1.6)*dt, PULL*dt);
    car.speed = Math.max(0, car.speed+change);
    const next = place(car, car.s+car.speed*dt);
    // Whatever jumps in front of the car stops it at once.
    if (car.speed && player && touches({ ...car, ...next }, player) && !touches(car, player)) { car.speed = 0; return; }
    car.s = wrap(car.s+car.speed*dt);
    car.metres += car.speed*dt;
    Object.assign(car, next);
  }

  function walkOn(person, player, dt) {
    const { points, total } = person;
    let wanted = person.pace*person.size;
    for (const other of walkers) if (other !== person && other.points === points) { // Nobody walks through the one in front.
      const lead = ((other.s-person.s)%total+total)%total/2;
      if (lead < 1.4) wanted = Math.min(wanted, other.speed*lead/1.4);
    }
    const x = at(points, person.s+2.2, 0, 3), z = at(points, person.s+2.2, 1, 3);
    if (player && (covers(player, x, z, .45) || covers(player, person.x-Math.sin(person.yaw)*.6, person.z-Math.cos(person.yaw)*.6, .4))) {
      wanted = 0;
      person.blocked += dt;
      if (person.blocked > 2.5) { // Turn round and go back along the other side of the walk.
        person.s = (total-person.s)%total;
        person.blocked = 0;
      }
    } else person.blocked = 0;
    person.speed += THREE.MathUtils.clamp(wanted-person.speed, -4*dt, 1.5*dt);
    person.s = (person.s+person.speed*dt*2)%total; // Two points a metre.
    const goal = [at(points, person.s+.4, 0, 3), at(points, person.s+.4, 1, 3)];
    const dx = goal[0]-person.x, dz = goal[1]-person.z, gone = Math.hypot(dx, dz);
    const move = Math.min(gone, Math.max(person.speed, gone > .5 ? .7 : 0)*dt); // Also while stepping to the other side.
    if (gone > .01 && move > 0) {
      const next = { ...person, x: person.x+dx/gone*move, z: person.z+dz/gone*move };
      if (!player || !covers(player, next.x, next.z, .3) || covers(player, person.x, person.z, .3)) Object.assign(person, { x: next.x, z: next.z });
      const turn = Math.atan2(-dx, -dz)-person.yaw;
      person.yaw += Math.atan2(Math.sin(turn), Math.cos(turn))*Math.min(1, 5*dt);
    }
    person.step += move/person.size;
  }
  for (const person of walkers) {
    const [fx, fz] = [at(person.points, person.s+1, 0, 3), at(person.points, person.s+1, 1, 3)];
    person.yaw = Math.atan2(person.x-fx, person.z-fz);
  }

  return {
    cars, walkers,
    lift: (thing, ahead = 0) => thing.pace ? at(thing.points, thing.s, 2, 3) : at(thing.points, thing.s+ahead, 2, 4),
    /** Where the route of a car faces, some metres ahead of its rear axle. */
    heading: (car, ahead) => Math.atan2(at(car.points, car.s+ahead, 0, 4)-at(car.points, car.s+ahead+1, 0, 4), at(car.points, car.s+ahead, 1, 4)-at(car.points, car.s+ahead+1, 1, 4)),
    step(dt, player) {
      for (const car of cars) driveOn(car, player, dt);
      for (const person of walkers) walkOn(person, player, dt);
    },
  };
}

/** Do two cars overlap? Looks at points along the edge of each. */
export function touches(a, b) {
  if (Math.hypot(a.x-b.x, a.z-b.z) > 9) return false;
  const edge = ({ x, z, yaw, ahead, behind, half }) => {
    const s = Math.sin(yaw), c = Math.cos(yaw), out = [];
    for (let k = 0; k <= 8; k++) for (const side of [-half, 0, half]) {
      const forward = -behind+(ahead+behind)*k/8;
      out.push([x+side*c-forward*s, z-side*s-forward*c]);
    }
    return out;
  };
  return edge(a).some(([x, z]) => covers(b, x, z)) || edge(b).some(([x, z]) => covers(a, x, z));
}

/** Swing the joints of a person. step is the distance walked, pace from 0 (standing) to 1. */
function pose(bones, step, pace) {
  const swing = step*Math.PI/.72, s = Math.sin(swing)*pace, bend = Math.cos(swing);
  const legs = .42;
  for (const [side, sign] of [['l', 1], ['r', -1]]) {
    const lifted = Math.max(0, bend*sign)*pace;
    bones['leg_'+side].rotation.x = legs*s*sign + .28*lifted;
    bones['shin_'+side].rotation.x = -.95*lifted - .06*pace;
    bones['foot_'+side].rotation.x = .30*lifted - .16*Math.max(0, -s*sign);
    bones['arm_'+side].rotation.x = -.42*s*sign;
    bones['arm_'+side].rotation.z = sign*-.10; // The model holds its arms out.
    bones['hand_'+side].rotation.x = .16+.22*pace+.18*Math.max(0, -s*sign);
  }
  bones.hips.position.y = .95-.05*Math.abs(s)-.004;
  bones.hips.rotation.y = .07*s;
  bones.chest.rotation.set(-.035*pace, -.15*s, 0);
  bones.head.rotation.y = .08*s;
}

const PARTS = ['skin', 'hair', 'top', 'bottom', 'shoes', 'sleeves', 'calves', 'dark', 'lips'];

/** Loads the models and returns the moving group. The cars use the finish of the parked ones in map. */
export async function startTraffic(map, heightAt) {
  const [data, { scene: models }] = await Promise.all([
    fetch('assets/traffic.json').then(response => response.json()),
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('assets/traffic.glb'),
  ]);
  const group = new THREE.Group(), town = simulate(data);
  const part = name => models.getObjectByName(name);
  const finish = Object.fromEntries(['paint', 'glass', 'trim'].map(kind => [kind, map.getObjectByName('parked_'+kind).material]));

  /** The same shape in other colours: only the colours take new memory. */
  function painted(geometry, colour) {
    const copy = new THREE.BufferGeometry(), { count } = geometry.attributes.position, array = new Uint8Array(count*4).fill(255), c = new THREE.Color();
    for (const [name, attribute] of Object.entries(geometry.attributes)) copy.setAttribute(name, attribute);
    for (let i = 0; i < count; i++) {
      colour(c, i);
      [c.r, c.g, c.b].forEach((v, k) => { array[i*4+k] = Math.round(Math.min(1, v)*255); });
    }
    copy.setAttribute('color', new THREE.BufferAttribute(array, 4, true));
    copy.setIndex(geometry.index);
    geometry.boundingSphere ?? geometry.computeBoundingSphere();
    copy.boundingSphere = geometry.boundingSphere;
    return copy;
  }
  const plain = {};
  const white = name => plain[name] ??= painted(part(name).geometry, c => c.set('#ffffff'));
  function mesh(geometry, material) {
    const node = new THREE.Mesh(geometry, material);
    node.castShadow = node.receiveShadow = true;
    return node;
  }

  for (const car of town.cars) {
    const node = car.node = new THREE.Group(), paint = new THREE.Color('#'+car.paint);
    node.add(mesh(painted(part(car.model+'_paint').geometry, c => c.copy(paint)), finish.paint),
      mesh(white(car.model+'_glass'), finish.glass), mesh(white(car.model+'_trim'), finish.trim));
    car.wheels = [0, 1, 2, 3].map(i => {
      const wheel = mesh(white(`${car.model}_wheel_${i}`), finish.trim);
      wheel.position.copy(part(`${car.model}_wheel_${i}`).position);
      wheel.rotation.order = 'YXZ';
      node.add(wheel);
      return wheel;
    });
    node.add(contactShade(2.4, car.ahead+car.behind+.5));
    group.add(node);
  }

  const cloth = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .86 });
  const names = Object.keys(data.joints);
  for (const person of town.walkers) {
    const { geometry } = part(person.model), { uv, _bones, position } = geometry.attributes;
    if (!geometry.attributes.skinIndex) {
      const index = new Uint8Array(position.count*4), weight = new Float32Array(position.count*4);
      for (let i = 0; i < position.count; i++) {
        index.set([Math.round(_bones.getX(i)), Math.round(_bones.getY(i))], i*4);
        weight.set([1-_bones.getZ(i), _bones.getZ(i)], i*4);
      }
      geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
      geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
    }
    const colours = { ...person, dark: '1c1512', lips: person.skin };
    const palette = PARTS.map(name => new THREE.Color('#'+colours[name]));
    palette[8].multiply(new THREE.Color(.82, .58, .56));
    const body = new THREE.SkinnedMesh(painted(geometry, (c, i) => c.copy(palette[Math.round(uv.getX(i))]).multiplyScalar(.5+.5*uv.getY(i))), cloth);
    const bones = person.bones = {};
    for (const [name, [parent, [x, y, z]]] of Object.entries(data.joints)) {
      const bone = bones[name] = new THREE.Bone(), [px, py, pz] = parent ? data.joints[parent][1] : [0, 0, 0];
      bone.position.set(x-px, y-py, z-pz);
      (parent ? bones[parent] : body).add(bone);
    }
    body.updateMatrixWorld(true);
    body.bind(new THREE.Skeleton(names.map(name => bones[name])));
    body.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, .9, 0), 1.2);
    body.castShadow = body.receiveShadow = true;
    body.scale.setScalar(person.size);
    body.add(contactShade(.75, .75));
    person.node = body;
    group.add(body);
  }

  const forward = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), basis = new THREE.Matrix4();
  function put(car) {
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw), fx = car.x-s*AXLES, fz = car.z-c*AXLES;
    const rear = heightAt(car.x, car.z)+town.lift(car), front = heightAt(fx, fz)+town.lift(car, AXLES);
    const mx = (car.x+fx)/2, mz = (car.z+fz)/2;
    forward.set(-s*AXLES, front-rear, -c*AXLES).normalize();
    right.set(c*1.5, heightAt(mx+c*.75, mz-s*.75)-heightAt(mx-c*.75, mz+s*.75), -s*1.5).normalize();
    up.crossVectors(right, forward).normalize();
    right.crossVectors(forward, up);
    car.node.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, forward.negate()));
    car.node.position.set(mx, (rear+front)/2, mz);
    const bend = place => { const turn = place-car.yaw; return Math.atan2(Math.sin(turn), Math.cos(turn)); };
    const next = town.heading(car, AXLES);
    car.wheels.forEach((wheel, i) => {
      wheel.rotation.x = -car.metres/.31;
      if (i%2) wheel.rotation.y = bend(next);
    });
  }

  let beside = []; // What the player could run into.
  return Object.assign(town, {
    group,
    pictures: [finish.paint.map.name],
    near: ({ x, y, z }, metres) => group.visible && town.cars.some(car => Math.hypot(car.x-x, car.node.position.y-y, car.z-z) < metres),
    /** Returns whether something moved within reach metres of a point. */
    update(dt, middle, player, moving, reach) {
      group.visible = moving; // Like the swifts, nothing moves by itself for those who asked for less motion.
      if (!moving) { beside = []; return false; }
      town.step(dt, player);
      let close = false;
      for (const car of town.cars) {
        put(car);
        close ||= car.speed > 0 && Math.hypot(car.x-middle.x, car.z-middle.z) < reach;
      }
      for (const person of town.walkers) {
        const away = Math.hypot(person.x-middle.x, person.z-middle.z);
        person.node.position.set(person.x, heightAt(person.x, person.z)+town.lift(person), person.z);
        person.node.rotation.y = person.yaw;
        if (away < 250) pose(person.bones, person.step, Math.min(1, person.speed/.9));
        close ||= person.speed > 0 && away < reach;
      }
      beside = player ? [...town.cars, ...town.walkers].filter(thing => Math.hypot(thing.x-player.x, thing.z-player.z) < 12) : [];
      return close;
    },
    /** Is there a car or person at this point close to the player? */
    solid: (x, z) => beside.some(thing => covers(thing, x, z)),
  });
}
