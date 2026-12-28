// Bins, bicycles and other light things in the way of the car are thrown over and roll to rest, where they stay.
import * as THREE from 'three';

/** What gives way, and its weight in kilograms. The names are those of belongings.py. */
export const LIGHT = { bin: 16, play_bin: 14, bicycle: 14, 'e-scooter': 14, wheelbarrow: 15, 'compost-bin': 14, 'watering-can': 2, bistro_chair: 5,
  'barbecue-wood': 24, 'barbecue-metal': 24, 'barbecue-white': 24, 'garden-hose-reel': 8 };
const CAR = { half: .83, front: 3.12, back: 1.02, tall: 1.75, middle: 1.225, weight: 1700 }; // Metres from the rear axle, as in car.js.
const STEP = 1/120, WEIGHT = 9.8, SPRING = .28, RUB = .6, AIR = .35; // AIR: kilograms a metre, for half a square metre broadside.
const { clamp } = THREE.MathUtils;
const at = new THREE.Vector3(), speed = new THREE.Vector3(), push = new THREE.Vector3(), twist = new THREE.Vector3(), turn = new THREE.Quaternion();

/** A thing that still stands where it was: { x, y, z, turn } and its size in metres. */
export function body({ x, y, z, turn: yaw }, [w, h, d], weight) {
  const upright = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  return {
    weight, size: [w, h, d], reach: .42*Math.max(w, d), asleep: true, still: 0,
    place: new THREE.Vector3(x, y+h/2, z), pose: upright, moving: new THREE.Vector3(), rolling: new THREE.Vector3(),
    round: (w*w+h*h+d*d)/12, // How hard it is to turn, for a weight of 1: the same about every axis.
    corners: [-.5, .5].flatMap(i => [-.5, .5].flatMap(j => [-.5, .5].map(k => new THREE.Vector3(i*w, j*h, k*d)))),
  };
}

function blow(thing, arm, impulse) { // For a weight of 1
  thing.moving.add(impulse);
  thing.rolling.add(twist.crossVectors(arm, impulse).divideScalar(thing.round));
}

/** Throw a thing out of the way of a car. Returns the speed in m/s with which they met, or 0. */
export function ram(thing, car, solid = () => false) {
  const { place } = thing, s = Math.sin(car.yaw), c = Math.cos(car.yaw), dx = place.x-car.x, dz = place.z-car.z;
  const right = dx*c-dz*s, ahead = -dx*s-dz*c;
  if (place.y-car.y > CAR.tall+.3) return 0; // It flies over the roof.
  const u = clamp(right, -CAR.half, CAR.half), v = clamp(ahead, -CAR.back, CAR.front);
  let nu = right-u, nv = ahead-v, gap = Math.hypot(nu, nv), deep = thing.reach-gap;
  if (deep <= 0) return 0;
  if (gap < 1e-4) { // Its middle is inside. The shortest way out leads through the nearest side.
    const [out, side] = [[CAR.half-right, [1, 0]], [CAR.half+right, [-1, 0]], [CAR.front-ahead, [0, 1]], [CAR.back+ahead, [0, -1]]].sort((a, b) => a[0]-b[0])[0];
    [nu, nv] = side;
    gap = 1;
    deep = thing.reach+out;
  }
  const nx = (nu*c-nv*s)/gap, nz = (-nu*s-nv*c)/gap;
  // The speed of the bodywork where they touch.
  const rx = u*c-(v-CAR.middle)*s, rz = -u*s-(v-CAR.middle)*c;
  const vx = -s*car.speed+c*car.side+car.turn*rz, vz = -c*car.speed-s*car.side-car.turn*rx;
  if (solid(place.x, place.z) || !solid(place.x+nx*deep, place.z+nz*deep)) { // Not through a wall behind it.
    place.x += nx*deep;
    place.z += nz*deep;
  }
  const meet = (vx-thing.moving.x)*nx+(vz-thing.moving.z)*nz;
  if (meet <= 0) return 0;
  // The bumper strikes low, so the thing goes up and its feet go first.
  const low = Math.min(.5, thing.size[1]*.42)-thing.size[1]/2;
  push.set(nx*meet*1.25, Math.min(4.6, meet*.26), nz*meet*1.25);
  push.x += (vx-nx*meet)*.15;
  push.z += (vz-nz*meet)*.15;
  const aside = clamp(right/CAR.half, -1, 1)*meet*.22; // A corner of the bumper throws it to that side.
  push.x += aside*c;
  push.z -= aside*s;
  blow(thing, at.set(-nx*thing.reach, low, -nz*thing.reach), push);
  thing.rolling.y += car.turn+nu/gap*meet*.35;
  thing.rolling.clampLength(0, 14);
  thing.asleep = false;
  thing.still = 0;
  // A bin weighs little beside a car, but it can be felt.
  const cost = 1-Math.min(.12, thing.weight/CAR.weight*2.5*Math.min(1, meet/4));
  car.speed *= cost;
  car.side *= cost;
  return meet;
}

/** Let a thing fall, tumble and slide on the ground for a while. solid keeps it on this side of walls. */
export function tumble(thing, dt, groundAt, solid = () => false) {
  const { place, pose, moving, rolling, round } = thing;
  for (let left = Math.min(dt, .1); left > 1e-6 && !thing.asleep; left -= STEP) {
    moving.multiplyScalar(1/(1+AIR/thing.weight*moving.length()*STEP)).y -= WEIGHT*STEP;
    // It may already stand against a wall, and may leave it.
    if (!solid(place.x, place.z) && solid(place.x+moving.x*STEP, place.z+moving.z*STEP)) {
      const across = solid(place.x+moving.x*STEP, place.z), along = solid(place.x, place.z+moving.z*STEP);
      if (across || !along) moving.x *= -.3;
      if (along || !across) moving.z *= -.3;
    }
    place.addScaledVector(moving, STEP);
    const pace = rolling.length();
    if (pace > 1e-5) pose.premultiply(turn.setFromAxisAngle(at.copy(rolling).divideScalar(pace), pace*STEP)).normalize();
    let sunk = 0, touching = 0;
    for (const corner of thing.corners) {
      const arm = at.copy(corner).applyQuaternion(pose);
      const deep = groundAt(place.x+arm.x, place.z+arm.z)-place.y-arm.y;
      if (deep <= 0) continue;
      sunk = Math.max(sunk, deep);
      touching++;
      speed.crossVectors(rolling, arm).add(moving);
      if (speed.y >= 0) continue;
      const lift = -speed.y*(speed.y < -.9 ? 1+SPRING : 1)/(1+(arm.x*arm.x+arm.z*arm.z)/round);
      const slide = Math.hypot(speed.x, speed.z), hold = slide > 1e-5 ? Math.min(RUB*lift, slide/(1+arm.lengthSq()/round))/slide : 0;
      blow(thing, arm, push.set(-speed.x*hold, lift, -speed.z*hold));
    }
    place.y += sunk*.35;
    if (touching) rolling.multiplyScalar(1-1.6*STEP);
    thing.still = touching && moving.lengthSq() < .03 && rolling.lengthSq() < .12 ? thing.still+STEP : 0;
    if (thing.still > .35) {
      thing.asleep = true;
      moving.set(0, 0, 0);
      rolling.set(0, 0, 0);
    }
  }
}

/** One thing that flies into another takes it along. */
export function bump(thing, other) {
  const dx = other.place.x-thing.place.x, dz = other.place.z-thing.place.z, gap = Math.hypot(dx, dz) || 1e-3, deep = thing.reach+other.reach-gap;
  if (deep <= 0 || Math.abs(other.place.y-thing.place.y) > (thing.size[1]+other.size[1])/2) return false;
  const meet = ((thing.moving.x-other.moving.x)*dx+(thing.moving.z-other.moving.z)*dz)/gap;
  if (meet < .4) return false;
  const share = thing.weight/(thing.weight+other.weight), give = meet*1.2;
  blow(other, at.set(-dx/gap*other.reach, .1, -dz/gap*other.reach), push.set(dx/gap*give*share, .12*give, dz/gap*give*share));
  blow(thing, at.set(dx/gap*thing.reach, .1, dz/gap*thing.reach), push.set(-dx/gap*give*(1-share), 0, -dz/gap*give*(1-share)));
  other.asleep = false;
  other.still = 0;
  return true;
}
