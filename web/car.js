// Red 2002 Nissan Terrano, the short three-door. Origin: on the ground under the rear axle, facing -Z.
import { ease } from './turns.js';
import { bodywork } from './dents.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const WHEELBASE = 2.45, TRACK = 1.455;
const WHEEL = .368;
const HALF_BASE = WHEELBASE/2; // The centre of mass lies midway between the axles.
// An arcade car, quicker and grippier than the real one. Metres, seconds and radians, for a car of mass 1.
const TOP_SPEED = 46, POWER = 6.1, BRAKES = 11, REVERSE = 12, GRIP = 11, LOCK = .62, INERTIA = 1.6;
const LIMIT = 1285;
export const OPEN_GROUND = .6; // Grip of grass and earth against asphalt.

// Points around the car at bumper height, closer together than one cell of the collision grid.
const OUTLINE = [];
for (let z = -3.1; z <= 1; z += .41) OUTLINE.push([-.8, z], [.8, z]);
for (const x of [-.43, 0, .43]) OUTLINE.push([x, -3.1], [x, 1]);

export function blockedPoints(car, solid) {
  const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
  return OUTLINE.filter(([x, z]) => solid(car.x + x*c + z*s, car.z - x*s + z*c)).length;
}

/** Sideways push of an axle: it peaks at about 8 degrees of slip and then fades, which lets the car drift. */
function tyre(across, along, grip, dt) {
  const push = grip * Math.sin(1.5*Math.atan(12*Math.atan2(across, Math.abs(along))));
  const enough = Math.abs(across)/(2*dt); // More than this would throw a slow car from side to side.
  return -THREE.MathUtils.clamp(push, -enough, enough);
}

/** Bounce the velocity { x, z, turn } off whatever the pose runs into, so that the car glances off and spins.
 *  Returns where the car was struck, which way in and how fast, in its own coordinates. */
function bounce(velocity, pose, solid) {
  const s = Math.sin(pose.yaw), c = Math.cos(pose.yaw);
  const hits = OUTLINE.filter(([x, z]) => solid(pose.x + x*c + z*s, pose.z - x*s + z*c));
  const px = hits.reduce((sum, [x]) => sum + x, 0)/hits.length, pz = hits.reduce((sum, [, z]) => sum + z, 0)/hits.length;
  // Seen from a little inside the car, a wall of any thickness lies on one side.
  const ix = px*.3, iz = -HALF_BASE + (pz+HALF_BASE)*.7;
  const fromX = pose.x + ix*c + iz*s, fromZ = pose.z - ix*s + iz*c;
  let nx = 0, nz = 0;
  for (let dx = -1.25; dx <= 1.25; dx += .25) for (let dz = -1.25; dz <= 1.25; dz += .25) {
    if (Math.hypot(dx, dz) <= 1.25 && solid(fromX+dx, fromZ+dz)) { nx -= dx; nz -= dz; }
  }
  if (Math.hypot(nx, nz) < .01) { nx = -velocity.x; nz = -velocity.z; }
  const length = Math.hypot(nx, nz) || 1;
  nx /= length;
  nz /= length;
  const rx = px*c + (pz+HALF_BASE)*s, rz = -px*s + (pz+HALF_BASE)*c; // From the centre of mass to the dent.
  const along = (x, z) => (velocity.x + velocity.turn*rz)*x + (velocity.z - velocity.turn*rx)*z;
  const push = (x, z, impulse) => {
    velocity.x += impulse*x;
    velocity.z += impulse*z;
    velocity.turn += impulse*(rz*x - rx*z)/INERTIA;
  };
  const give = (x, z) => 1 + (rz*x - rx*z)**2/INERTIA;
  const into = along(nx, nz);
  if (into >= 0) return;
  const hit = -into*(into < -1 ? 1.25 : 1)/give(nx, nz);
  push(nx, nz, hit);
  push(-nz, nx, THREE.MathUtils.clamp(-along(-nz, nx)/give(-nz, nx), -.25*hit, .25*hit));
  return { x: px, z: pz, nx: nx*c-nz*s, nz: nx*s+nz*c, force: -into };
}

function step(car, { throttle, steer, handbrake }, dt, solid, hold) {
  const grip = GRIP*hold;
  const slowing = handbrake || throttle * car.speed < -.3; // Below that a turned wheel can nudge a starting car backwards.
  let pull;
  if (slowing || !throttle) {
    const brakes = handbrake ? 6 : slowing ? BRAKES : .6 + Math.abs(car.speed)*.05;
    pull = -Math.sign(car.speed) * Math.min(brakes*hold, Math.abs(car.speed)/dt);
  } else if (throttle > 0) pull = POWER * (1 - car.speed/TOP_SPEED);
  else pull = car.speed > -REVERSE ? -5 : 0;
  // Soft ground drags on the wheels, so the car is slower there.
  pull -= Math.sign(car.speed) * Math.min((1-hold)*(3 + .2*Math.abs(car.speed)), Math.max(0, Math.abs(car.speed)/dt - Math.abs(pull)));

  // At speed the wheels turn little further than the tyres can hold. In a slide they turn into it by themselves.
  const lock = Math.min(LOCK, Math.atan(grip * WHEELBASE / Math.max(car.speed**2, .01)) + .07);
  const slide = car.speed > 3 && !handbrake ? Math.atan2(-car.side, car.speed) : 0;
  car.steer += THREE.MathUtils.clamp(THREE.MathUtils.clamp(steer*lock + slide*.6, -LOCK, LOCK) - car.steer, -3*dt, 3*dt);

  // Braking loads the front tyres and lightens the rear. The handbrake takes most of the rear grip away.
  const sin = Math.sin(car.steer), cos = Math.cos(car.steer), ahead = .5 - pull*.025;
  const nose = car.side - car.turn*HALF_BASE, rear = car.side + car.turn*HALF_BASE;
  const front = tyre(nose*cos + car.speed*sin, car.speed*cos - nose*sin, grip*ahead, dt);
  const back = tyre(rear, car.speed, grip*(1-ahead)*(handbrake ? .5 : 1.2), dt);
  const speed = car.speed + (pull + front*sin)*dt, side = car.side + (front*cos + back)*dt;

  const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
  const velocity = { x: side*c - speed*s, z: -side*s - speed*c, turn: car.turn + (back - front*cos)*HALF_BASE/INERTIA*dt };
  const move = (aside = 0, turn = velocity.turn) => {
    const yaw = car.yaw + turn*dt;
    return {
      yaw,
      x: THREE.MathUtils.clamp(car.x + (Math.sin(yaw)-s)*HALF_BASE + velocity.x*dt + c*aside, -LIMIT, LIMIT),
      z: THREE.MathUtils.clamp(car.z + (Math.cos(yaw)-c)*HALF_BASE + velocity.z*dt - s*aside, -LIMIT, LIMIT),
    };
  };
  // A car that already touches something may still move away from it.
  const touching = blockedPoints(car, solid), free = pose => blockedPoints(pose, solid) <= touching;
  const { x: wasX, z: wasZ } = velocity;
  let next = move();
  for (let i = 0; i < 3 && !free(next); i++) {
    const blow = bounce(velocity, next, solid);
    if (blow) car.blows.push(blow);
    next = move();
  }
  // Beside a trunk or pole a turn would swing a corner into it, so try going straight and scraping past as well.
  if (!free(next)) next = [0, .05, -.05, .12, -.12, .2, -.2].map(aside => move(aside, 0)).find(free);
  if (next) Object.assign(car, next);
  else Object.assign(velocity, { x: 0, z: 0, turn: 0 });
  car.hit = Math.max(car.hit, Math.hypot(velocity.x-wasX, velocity.z-wasZ));

  const s1 = Math.sin(car.yaw), c1 = Math.cos(car.yaw);
  car.speed = -velocity.x*s1 - velocity.z*c1;
  car.side = velocity.x*c1 - velocity.z*s1;
  car.turn = velocity.turn;
  car.spin += car.speed / WHEEL * dt;
  car.braking = slowing && Math.abs(car.speed) > .01;
}

/**
 * Advance the car. input: throttle and steer from -1 to 1 (left is +1), and handbrake.
 * The car has a speed forward, a speed to its right (side) and a rate of turning left (turn).
 * hit is the speed in m/s that the hardest knock of this call took from it, blows are all of them, see bounce.
 * hold is the grip of the ground: 1 on asphalt, OPEN_GROUND beside it.
 */
export function drive(car, input, dt, solid = () => false, hold = 1) {
  const steps = Math.ceil(dt*120);
  car.hit = 0;
  car.blows = [];
  for (let i = 0; i < steps; i++) step(car, input, dt/steps, solid, hold);
}

/** How much the rear and front tyres slip, from 0 up: they slide sideways, brake hard or are locked by the handbrake. */
export function slipping(car, handbrake) {
  const pace = Math.abs(car.speed), swing = car.turn*HALF_BASE;
  const rear = Math.abs(car.side + swing);
  const front = Math.abs((car.side - swing)*Math.cos(car.steer) + car.speed*Math.sin(car.steer));
  const braking = !handbrake && car.braking ? Math.min(.45, (pace-6)/20) : 0;
  return [Math.max((rear-1.5)/5, handbrake ? pace/12 : braking, 0), Math.max(Math.min(.5, (front-1.2)/4), braking, 0)];
}

const CELL = .5, HALF = 1300, SIZE = 2*HALF/CELL;

const inside = (x, z) => Math.abs(x) < HALF && Math.abs(z) < HALF;
const cell = (x, z) => Math.floor((z+HALF)/CELL)*SIZE + Math.floor((x+HALF)/CELL);

/** Visit points all over the low parts of the meshes with their height above the terrain. Pauses now and then, see turns.js. */
function scan(meshes, heightAt, visit) {
  // The triangles as they are now: belongings.js blanks some of them again at the next picture.
  return walk(meshes, meshes.map(mesh => mesh.geometry.index?.array.slice()), heightAt, visit);
}
function* walk(meshes, lists, heightAt, visit) {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const [k, mesh] of meshes.entries()) {
    mesh.updateWorldMatrix(true, false);
    const { position } = mesh.geometry.attributes, index = lists[k];
    for (let i = 0; i < (index?.length ?? position.count); i += 3) {
      if (i%300 === 0) yield;
      [a, b, c].forEach((v, k) => v.fromBufferAttribute(position, index ? index[i+k] : i+k).applyMatrix4(mesh.matrixWorld));
      if ([a, b, c].every(v => v.y > heightAt(v.x, v.z) + 2.5)) continue;
      const steps = Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / (CELL*.8));
      for (let u = 0; u <= steps; u++) for (let v = 0; v <= steps-u; v++) {
        const s = u/steps, t = v/steps, r = 1-s-t;
        const x = a.x*r + b.x*s + c.x*t, z = a.z*r + b.z*s + c.z*t;
        if (inside(x, z)) visit(cell(x, z), a.y*r + b.y*s + c.y*t - heightAt(x, z));
      }
    }
  }
}

/** Everything between bumper and bonnet height, so that a lookup costs nothing while driving. */
export function solidMap(meshes, trunks, heightAt) {
  const grid = new Uint8Array(SIZE*SIZE);
  const mark = more => scan(more, heightAt, (i, height) => { if (height > .45 && height < 1.6) grid[i] = 1; });
  for (const _ of mark(meshes));
  for (const [x, z] of trunks) if (inside(x, z)) grid[cell(x, z)] = 1;
  return Object.assign((x, z) => grid[cell(x, z)] === 1, { ease: more => ease(mark(more)) });
}

/** Height of asphalt and paving above the terrain. Open ground is drawn 4 cm up. */
export function surfaceMap(meshes, heightAt) {
  const grid = new Uint8Array(SIZE*SIZE).fill(4);
  const mark = more => scan(more, heightAt, (i, height) => { if (height < .3) grid[i] = Math.max(grid[i], Math.round(height*100)); });
  for (const _ of mark(meshes));
  return Object.assign((x, z) => grid[cell(x, z)] / 100, { ease: more => ease(mark(more)) });
}

function label(text, color, background, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512*height/width;
  const draw = canvas.getContext('2d');
  draw.fillStyle = background;
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.fillStyle = color;
  draw.font = `bold ${canvas.height*.72}px Arial, sans-serif`;
  draw.textAlign = 'center';
  draw.textBaseline = 'middle';
  draw.fillText(text, 256, canvas.height*.54, 470);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshStandardMaterial({ map, roughness: .5 }));
}

/** The model is prepared by scripts/prepare_cars.py: paint, glass, tail, trim and four loose wheels. */
export async function buildTerrano(envMap) {
  const { scene: model } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('assets/terrano.glb');
  const car = new THREE.Group(), body = new THREE.Group();
  car.add(body);
  const part = name => model.getObjectByName(name);
  const { map } = part('trim').material;
  map.anisotropy = 8;
  const finish = extra => ({ map, envMap, side: THREE.DoubleSide, shadowSide: THREE.BackSide, ...extra });
  const trim = new THREE.MeshStandardMaterial(finish({ roughness: .7, envMapIntensity: .35 }));
  const tail = new THREE.MeshStandardMaterial(finish({ roughness: .25, envMapIntensity: .35, emissiveMap: map, emissive: '#ffffff', emissiveIntensity: 0 }));
  part('paint').material = new THREE.MeshPhysicalMaterial(finish({ name: 'paint', roughness: .38, clearcoat: 1, clearcoatRoughness: .03, envMapIntensity: .95 }));
  part('glass').material = new THREE.MeshStandardMaterial(finish({ name: 'glass', roughness: .04, metalness: .3, envMapIntensity: 1.3 }));
  part('trim').material = trim;
  part('tail').material = tail;
  model.traverse(node => { if (node.isMesh) node.castShadow = node.receiveShadow = true; });
  const rubber = trim.clone(); // Wheels do not dent.
  const wheels = ['left', 'right'].flatMap(side => ['rear', 'front'].map(end => {
    const wheel = part(`wheel_${side}_${end}`), steering = new THREE.Group();
    wheel.material = rubber;
    steering.position.copy(wheel.position);
    wheel.position.set(0, 0, 0);
    steering.add(wheel);
    car.add(steering);
    return { steering, wheel, front: end === 'front' };
  }));
  body.add(model);

  const frontPlate = label('MONASH 02', '#111', '#f4c400', .46, .11);
  frontPlate.rotation.y = Math.PI;
  frontPlate.position.set(0, .66, -3.235);
  const backPlate = label('MONASH 02', '#111', '#f4c400', .55, .105);
  backPlate.position.set(0, .545, .815);
  const name = label('TERRANO', '#c9ced2', '#55585b', .42, .085);
  name.position.set(-.04, 1.055, .985);
  body.add(frontPlate, backPlate, name);
  part('paint').material.vertexColors = trim.vertexColors = tail.vertexColors = true; // The scrapes of dents.js
  Object.assign(car, bodywork(['paint', 'glass', 'tail', 'trim'].map(part), [frontPlate, backPlate, name]));

  const up = new THREE.Vector3(), along = new THREE.Vector3(), across = new THREE.Vector3(), basis = new THREE.Matrix4();
  const lifts = [0, 0, 0, 0];
  let lastSpeed = 0;
  const squat = { angle: 0, rate: 0 }, roll = { angle: 0, rate: 0 };
  const settle = (spring, target, dt) => {
    spring.rate += ((target-spring.angle)*90 - spring.rate*8)*dt;
    spring.angle += spring.rate*dt;
    return spring.angle;
  };
  /** Put the model where the car state says, with all four wheels on the ground. */
  car.place = (state, heightAt, lift, dt) => {
    const s = Math.sin(state.yaw), c = Math.cos(state.yaw);
    const at = (x, z) => new THREE.Vector3(state.x + x*c + z*s, 0, state.z - x*s + z*c);
    const [bl, br, fl, fr] = [[-1, 0], [1, 0], [-1, -WHEELBASE], [1, -WHEELBASE]].map(([side, z], i) => {
      const p = at(side*TRACK/2, z);
      lifts[i] += (lift(p.x, p.z) - lifts[i]) * Math.min(1, dt*12);
      p.y = heightAt(p.x, p.z) + lifts[i];
      return p;
    });
    along.copy(bl).add(br).sub(fl).sub(fr).normalize();
    across.copy(br).add(fr).sub(bl).sub(fl).normalize();
    up.crossVectors(along, across).normalize();
    across.crossVectors(up, along);
    car.quaternion.setFromRotationMatrix(basis.makeBasis(across, up, along));
    car.position.copy(bl).add(br).multiplyScalar(.5);

    // The body rocks on soft springs when the car speeds up, brakes, turns or crashes.
    const gain = dt ? THREE.MathUtils.clamp((state.speed-lastSpeed)/dt, -14, 14) : 0;
    lastSpeed = state.speed;
    body.rotation.x = settle(squat, gain*.0035, dt);
    body.rotation.z = settle(roll, -state.speed*state.turn*.008, dt);
    for (const { steering, wheel, front } of wheels) {
      if (front) steering.rotation.y = state.steer;
      wheel.rotation.x = -state.spin;
    }
    tail.emissiveIntensity = state.braking ? 2.5 : .12;
  };
  return car;
}
