// Red 2002 Nissan Terrano, the short three-door. Origin: on the ground under the rear axle, facing -Z.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const WHEELBASE = 2.45, TRACK = 1.455, WHEEL = .368;
const TOP_SPEED = 46, GRIP = 6;
const LIMIT = 1285;

// Points around the car at bumper height, closer together than one cell of the collision grid.
const OUTLINE = [];
for (let z = -3.1; z <= 1; z += .41) OUTLINE.push([-.8, z], [.8, z]);
for (const x of [-.43, 0, .43]) OUTLINE.push([x, -3.1], [x, 1]);

export function blockedPoints(car, solid) {
  const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
  return OUTLINE.filter(([x, z]) => solid(car.x + x*c + z*s, car.z - x*s + z*c)).length;
}

/** Advance the car. input: throttle and steer from -1 to 1 (left is +1), and handbrake. */
export function drive(car, input, dt, solid = () => false) {
  const { throttle, handbrake } = input;
  const braking = handbrake || throttle * car.speed < 0;
  if (braking) car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), 8*dt);
  else if (throttle > 0) car.speed += 3.2 * (1 - car.speed/TOP_SPEED) * dt;
  else if (throttle < 0) car.speed = Math.max(car.speed - 2.5*dt, -7);
  else car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), (.6 + Math.abs(car.speed)*.05)*dt);

  // At speed the wheels turn only as far as the tyres can hold.
  const lock = Math.min(.6, Math.atan(GRIP * WHEELBASE / Math.max(car.speed**2, .01)));
  car.steer += THREE.MathUtils.clamp(input.steer*lock - car.steer, -1.6*dt, 1.6*dt);

  const move = (yaw, aside = 0) => ({
    yaw,
    x: THREE.MathUtils.clamp(car.x - Math.sin(yaw)*car.speed*dt + Math.cos(yaw)*aside, -LIMIT, LIMIT),
    z: THREE.MathUtils.clamp(car.z - Math.cos(yaw)*car.speed*dt - Math.sin(yaw)*aside, -LIMIT, LIMIT),
  });
  // Beside a trunk or pole a turn would swing a corner into it, so try going straight and scraping past as well.
  // A car that already touches something may still move away from it.
  const touching = blockedPoints(car, solid);
  const next = [move(car.yaw + car.speed * Math.tan(car.steer) / WHEELBASE * dt), ...[0, .05, -.05, .12, -.12, .2, -.2].map(aside => move(car.yaw, aside))]
    .find(pose => blockedPoints(pose, solid) <= touching);
  if (next) {
    car.spin += car.speed / WHEEL * dt;
    Object.assign(car, next);
  } else car.speed *= -.2;
  car.braking = braking && Math.abs(car.speed) > .01;
}

const CELL = .5, HALF = 1300, SIZE = 2*HALF/CELL;

const inside = (x, z) => Math.abs(x) < HALF && Math.abs(z) < HALF;
const cell = (x, z) => Math.floor((z+HALF)/CELL)*SIZE + Math.floor((x+HALF)/CELL);

/** Visit points all over the low parts of the meshes with their height above the terrain. */
function scan(meshes, heightAt, visit) {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    const { position } = mesh.geometry.attributes, index = mesh.geometry.index;
    for (let i = 0; i < (index ?? position).count; i += 3) {
      [a, b, c].forEach((v, k) => v.fromBufferAttribute(position, index ? index.getX(i+k) : i+k).applyMatrix4(mesh.matrixWorld));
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
  const add = more => scan(more, heightAt, (i, height) => { if (height > .45 && height < 1.6) grid[i] = 1; });
  add(meshes);
  for (const [x, z] of trunks) if (inside(x, z)) grid[cell(x, z)] = 1;
  return Object.assign((x, z) => grid[cell(x, z)] === 1, { add });
}

/** Height of asphalt and paving above the terrain. Open ground is drawn 4 cm up. */
export function surfaceMap(meshes, heightAt) {
  const grid = new Uint8Array(SIZE*SIZE).fill(4);
  scan(meshes, heightAt, (i, height) => { if (height < .3) grid[i] = Math.max(grid[i], Math.round(height*100)); });
  return (x, z) => grid[cell(x, z)] / 100;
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
  const { scene: model } = await new GLTFLoader().loadAsync('assets/terrano.glb');
  const car = new THREE.Group(), body = new THREE.Group();
  car.add(body);
  const part = name => model.getObjectByName(name);
  const { map } = part('trim').material;
  map.anisotropy = 8;
  const finish = extra => ({ map, envMap, side: THREE.DoubleSide, shadowSide: THREE.BackSide, ...extra });
  const trim = new THREE.MeshStandardMaterial(finish({ roughness: .7, envMapIntensity: .35 }));
  const tail = new THREE.MeshStandardMaterial(finish({ roughness: .25, envMapIntensity: .35, emissiveMap: map, emissive: '#ffffff', emissiveIntensity: 0 }));
  part('paint').material = new THREE.MeshPhysicalMaterial(finish({ roughness: .45, clearcoat: 1, clearcoatRoughness: .06, envMapIntensity: .3 }));
  part('glass').material = new THREE.MeshStandardMaterial(finish({ roughness: .06, metalness: .3, envMapIntensity: .8 }));
  part('trim').material = trim;
  part('tail').material = tail;
  model.traverse(node => { if (node.isMesh) node.castShadow = node.receiveShadow = true; });
  const wheels = ['left', 'right'].flatMap(side => ['rear', 'front'].map(end => {
    const wheel = part(`wheel_${side}_${end}`), steering = new THREE.Group();
    wheel.material = trim;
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

  const up = new THREE.Vector3(), along = new THREE.Vector3(), across = new THREE.Vector3(), basis = new THREE.Matrix4();
  const lifts = [0, 0, 0, 0];
  let lastSpeed = 0, squat = 0;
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

    if (dt) squat += ((state.speed-lastSpeed)/dt*.004 - squat) * Math.min(1, dt*6);
    lastSpeed = state.speed;
    body.rotation.x = THREE.MathUtils.clamp(squat, -.035, .035);
    body.rotation.z = -(state.speed**2) * Math.tan(state.steer) / WHEELBASE * .006;
    for (const { steering, wheel, front } of wheels) {
      if (front) steering.rotation.y = state.steer;
      wheel.rotation.x = -state.spin;
    }
    tail.emissiveIntensity = state.braking ? 2.5 : .12;
  };
  return car;
}
