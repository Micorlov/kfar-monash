// Doves and hooded crows on the sidewalks. They peck and walk about, and fly on when somebody comes near.
import * as THREE from 'three';

const APART = 55; // Metres of sidewalk for each flock.
const SEEN = 90, DOVE = 1, CROW = 1.85; // How far off they are drawn. The size of each kind: the model is a dove, 26 cm long.
const COLOURS = {
  dove: { body: '#8d6f62', breast: '#a58377', head: '#9c7b76', wing: '#7b5c48', tip: '#565e6c', tail: '#5d4d45', leg: '#a8504a', beak: '#2b2624' },
  crow: { body: '#77736e', breast: '#7d7974', head: '#17171a', wing: '#1a1a1e', tip: '#121216', tail: '#151518', leg: '#1b1a1a', beak: '#121212' },
};

/** One bird, front at +Z and feet at 0. `spread` holds the open wing, `limb` how far out on a wing (its sign is the side) and how much of the head or, below 0, of the leg. */
function bird(colours) {
  const data = { position: [], normal: [], spread: [], limb: [], color: [] }, faces = [], c = new THREE.Color();
  const put = (p, n, colour, open = p, wing = 0, head = 0) => {
    data.position.push(...p); data.normal.push(...n); data.spread.push(...open); data.limb.push(wing, head);
    c.set(colour).toArray(data.color, data.color.length);
    return data.limb.length/2-1;
  };
  const grid = (rows, columns, at) => {
    const first = data.limb.length/2;
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= columns; j++) at(i/rows, j/columns);
    for (let i = 0; i < rows; i++) for (let j = 0; j < columns; j++) {
      const a = first+i*(columns+1)+j, b = a+columns+1;
      faces.push(a, b, a+1, a+1, b, b+1);
    }
  };
  const egg = ([x, y, z], [a, b, l], pitch, paint, head = 0) => grid(8, 10, (u, v) => {
    const s = Math.sin(Math.PI*u), n = [s*Math.cos(2*Math.PI*v), s*Math.sin(2*Math.PI*v), Math.cos(Math.PI*u)];
    const turn = ([px, py, pz]) => [px, py*Math.cos(pitch)+pz*Math.sin(pitch), pz*Math.cos(pitch)-py*Math.sin(pitch)];
    const p = turn([n[0]*a, n[1]*b, n[2]*l]), m = new THREE.Vector3(...turn([n[0]/a, n[1]/b, n[2]/l])).normalize();
    put([p[0]+x, p[1]+y, p[2]+z], m.toArray(), typeof paint === 'string' ? paint : paint(n), undefined, 0, head);
  });
  egg([0, .088, 0], [.036, .038, .088], .20, n => n[1] < -.1 || n[2] > .45 ? colours.breast : colours.body);
  egg([0, .118, .068], [.021, .034, .027], -.45, colours.head, .5);
  egg([0, .149, .080], [.0185, .0185, .0225], 0, colours.head, 1);
  egg([0, .146, .106], [.0036, .0042, .0125], -.12, colours.beak, 1);
  for (const side of [-1, 1]) {
    egg([side*.0155, .153, .087], [.0036, .0036, .0036], 0, '#080605', 1);
    grid(3, 5, (u, v) => put([side*.016+.0032*Math.cos(2*Math.PI*v), .062*(1-u), -.002+.0032*Math.sin(2*Math.PI*v)+.012*Math.max(0, u-.7)], [Math.cos(2*Math.PI*v), 0, Math.sin(2*Math.PI*v)], colours.leg, undefined, 0, -1));
    // Closed, the wing lies along the side with its tip over the tail. Open, it reaches out to the side.
    grid(9, 5, (u, v) => {
      const z = .058-.180*u, thick = Math.sqrt(Math.max(.05, 1-(z/.092)**2)), round = .95+(v-.5)*1.5*(1-u**2.6);
      const closed = [side*Math.sin(round)*(.036*thick+.0045), .089+.19*z+Math.cos(round)*(.038*thick+.0045), z];
      const open = [side*(.026+.185*u), .112, .048-.018*Math.sin(2.2*u)-.03*u*u-v*.080*(1-.68*u**3.5)];
      put(closed, new THREE.Vector3(side*Math.sin(round), Math.cos(round), -.1).normalize().toArray(), u > .62 || v > .75 ? colours.tip : colours.wing, open, side*Math.max(u, .001));
    });
  }
  grid(3, 4, (u, v) => put([(v-.5)*(.026+.018*u), .075-.026*u+.004*Math.cos(Math.PI*(v-.5)), -.066-.108*u], [0, 1, 0], u > .8 ? colours.tip : colours.tail,
    [(v-.5)*(.03+.075*u), .080-.004*u, -.062-.100*u-.012*u*Math.cos(Math.PI*(v-.5))], .0001));
  const geometry = new THREE.BufferGeometry();
  for (const [name, values] of Object.entries(data)) geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, name === 'limb' ? 2 : 3));
  geometry.setIndex(faces);
  return geometry;
}

function flying(material, key) {
  material.customProgramCacheKey = () => 'bird-'+key;
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 spread, pose; attribute vec2 limb; // pose: how open the wings are, their angle, the nod of the head.
      vec3 posed(vec3 p, inout vec3 n) {
        float lift = pose.y*(.55+.6*abs(limb.x)), side = sign(limb.x);
        if (abs(limb.x) > .0005) {
          vec3 w = spread;
          float reach = abs(w.x)-.026;
          w.x = side*(.026+reach*cos(lift)); w.y += reach*sin(lift);
          p = mix(p,w,pose.x);
          n = normalize(mix(n,vec3(-side*sin(lift),cos(lift),0.),pose.x));
        } else if (limb.x != 0.) p = mix(p,spread,pose.x);
        if (limb.y < 0.) p = mix(p,vec3(p.x,.062-.2*(.062-p.y),p.z-.9*(.062-p.y)),pose.x); // Legs drawn in
        float a = pose.z*max(0.,limb.y), s = sin(a), c = cos(a);
        vec2 from = p.yz-vec2(.100,.050);
        p.yz = vec2(c*from.x-s*from.y,s*from.x+c*from.y)+vec2(.100,.050);
        n.yz = vec2(c*n.y-s*n.z,s*n.y+c*n.z);
        return p;
      }`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 posed_ = posed(position,objectNormal);')
      .replace('#include <begin_vertex>', key === 'shade' ? 'vec3 turned_ = vec3(0.,1.,0.), transformed = posed(position,turned_);' : 'vec3 transformed = posed_;');
  };
  return material;
}

/** Where the flocks live and what each bird does. Loops are the walks of traffic.js: x, z and lift every half metre. */
export function flocks(loops, random = Math.random) {
  const birds = [];
  loops.forEach((loop, k) => {
    const long = loop.length/3, many = Math.round(long*.25/APART+random()*.6);
    for (let f = 0; f < many; f++) {
      const crow = random() < .3, middle = Math.floor(random()*long), count = crow ? 1+Math.floor(random()*2.5) : 3+Math.floor(random()*4);
      for (let i = 0; i < count; i++) birds.push({
        loop, kind: crow ? 'crow' : 'dove', size: (crow ? CROW : DOVE)*(.93+.14*random()), at: middle+(i-count/2)*1.9+random(), off: (random()-.5)*.6,
        yaw: random()*6.28, wait: random()*3, act: 'look', nod: 0, open: 0, flap: 0, x: 0, y: 0, z: 0, pitch: 0, roll: 0, phase: random()*6.28,
      });
    }
  });
  const place = (bird, at) => {
    const { loop } = bird, long = loop.length/3, i = ((at%long)+long)%long, a = Math.floor(i), b = (a+1)%long, t = i-a;
    const [x, z, lift, x1, z1, lift1] = [loop[a*3], loop[a*3+1], loop[a*3+2], loop[b*3], loop[b*3+1], loop[b*3+2]];
    const dx = x1-x, dz = z1-z, far = Math.hypot(dx, dz) || 1;
    return { x: x+dx*t-dz/far*bird.off, z: z+dz*t+dx/far*bird.off, lift: lift+(lift1-lift)*t, yaw: Math.atan2(dx, dz) };
  };
  for (const bird of birds) Object.assign(bird, place(bird, bird.at), { yaw: bird.yaw });
  return {
    birds,
    /** dangers: { x, z, reach }. ground(x, z) is the height of the terrain. */
    step(bird, dt, dangers, ground) {
      const scare = dangers.find(d => Math.hypot(d.x-bird.x, d.z-bird.z) < d.reach);
      if (bird.act === 'fly') {
        const { from, to } = bird, t = bird.t = Math.min(1, bird.t+dt/bird.last);
        const s = t*t*(3-2*t), side = Math.sin(Math.PI*t)*bird.bow, dx = to.x-from.x, dz = to.z-from.z, far = Math.hypot(dx, dz) || 1;
        const x = from.x+dx*s-dz/far*side, z = from.z+dz*s+dx/far*side, y = from.y+(to.y-from.y)*s+bird.high*Math.sin(Math.PI*t**.8);
        const vx = x-bird.x, vz = z-bird.z, vy = y-bird.y, pace = Math.hypot(vx, vz);
        if (pace > 1e-4) {
          const wish = Math.atan2(vx, vz), turn = Math.atan2(Math.sin(wish-bird.yaw), Math.cos(wish-bird.yaw)), part = 1-Math.exp(-9*dt);
          bird.yaw += turn*part;
          bird.roll += (THREE.MathUtils.clamp(-turn*1.4, -.7, .7)-bird.roll)*part;
          bird.pitch += (-Math.atan2(vy, pace)*.55-bird.pitch)*part;
        }
        Object.assign(bird, { x, y, z });
        bird.open += (Math.min(1, (1-t)*9)-bird.open)*(1-Math.exp(-22*dt));
        bird.phase += dt*(bird.kind === 'crow' ? 27 : 46);
        // Hard strokes on the way up, a glide in the middle and short braking strokes before the ground.
        const effort = Math.max(1-THREE.MathUtils.smoothstep(t, .35, .6), THREE.MathUtils.smoothstep(t, .8, .9));
        bird.flap = .12+effort*.85*Math.sin(bird.phase);
        bird.nod *= 1-Math.min(1, 8*dt);
        if (t === 1) Object.assign(bird, { act: 'look', wait: .5+random(), open: 0, pitch: 0, roll: 0, at: to.at });
        return true;
      }
      if (scare && (bird.late = (bird.late ?? random()*.35)-dt) <= 0) {
        delete bird.late;
        // Of a few places along the walk, the one farthest from whoever came.
        const spots = Array.from({ length: 6 }, () => bird.at+(random() < .5 ? -1 : 1)*(22+random()*46)).map(at => ({ ...place(bird, at), at }));
        const to = spots.sort((a, b) => Math.hypot(b.x-scare.x, b.z-scare.z)-Math.hypot(a.x-scare.x, a.z-scare.z))[0], far = Math.hypot(to.x-bird.x, to.z-bird.z);
        to.y = ground(to.x, to.z)+to.lift;
        return Object.assign(bird, { act: 'fly', t: 0, from: { x: bird.x, y: bird.y, z: bird.z }, to, last: 1.1+far/8, high: 2.2+far*.09+random(), bow: (random()-.5)*far*.25 });
      }
      bird.wait -= dt;
      if (bird.wait < 0) {
        const roll = random();
        bird.act = roll < .42 ? 'peck' : roll < .75 ? 'walk' : 'look';
        bird.wait = bird.act === 'peck' ? .9+random()*1.6 : .7+random()*2;
        bird.way = random() < .5 ? -1 : 1;
      }
      let nod = 0;
      if (bird.act === 'peck') nod = 1.25*Math.max(0, Math.sin(bird.wait*8.5))**.6;
      else if (bird.act === 'walk') {
        bird.at += bird.way*dt*.5*bird.size**.5;
        nod = .16*Math.sin(bird.wait*19);
        const { x, z, lift, yaw } = place(bird, bird.at), wish = yaw+(bird.way < 0 ? Math.PI : 0);
        bird.yaw += Math.atan2(Math.sin(wish-bird.yaw), Math.cos(wish-bird.yaw))*(1-Math.exp(-7*dt));
        Object.assign(bird, { x, z, lift });
      }
      bird.nod += (nod-bird.nod)*(1-Math.exp(-24*dt));
      bird.y = ground(bird.x, bird.z)+bird.lift;
      return bird.act !== 'look';
    },
  };
}

export function sidewalkBirds(loops, heightAt) {
  const life = flocks(loops), group = new THREE.Group(), kinds = {};
  for (const kind of ['dove', 'crow']) {
    const many = Math.max(1, life.birds.filter(bird => bird.kind === kind).length), geometry = bird(COLOURS[kind]);
    const pose = new THREE.InstancedBufferAttribute(new Float32Array(many*3), 3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('pose', pose);
    const mesh = new THREE.InstancedMesh(geometry, flying(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .72, side: THREE.DoubleSide, defines: { STANDARD: '', MOVING: '' } }), 'body'), many);
    mesh.customDepthMaterial = flying(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), 'shade');
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    kinds[kind] = { mesh, pose };
    group.add(mesh);
  }
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), euler = new THREE.Euler(0, 0, 0, 'YXZ'), size = new THREE.Vector3(), at = new THREE.Vector3();
  return {
    group,
    birds: life.birds,
    flown: [], // Those that took off in this frame.
    /** Returns whether a bird close by has moved, so that its shadow has to. */
    update(dt, camera, on, others) {
      group.visible = on;
      if (!on) return false;
      const eye = camera.position, low = eye.y-heightAt(eye.x, eye.z) < 5;
      const dangers = others.filter(({ x, z }) => Math.hypot(x-eye.x, z-eye.z) < SEEN);
      if (low) dangers.push({ x: eye.x, z: eye.z, reach: 4.2 });
      for (const { mesh } of Object.values(kinds)) mesh.count = 0;
      let moved = false;
      this.flown.length = 0;
      for (const one of life.birds) {
        const away = Math.hypot(one.x-eye.x, one.z-eye.z);
        if (away > SEEN) continue;
        const flying = one.act === 'fly';
        moved = life.step(one, dt, dangers, heightAt) && away < 25 || moved;
        if (!flying && one.act === 'fly') this.flown.push(one);
        const { mesh, pose } = kinds[one.kind], i = mesh.count++;
        mesh.setMatrixAt(i, matrix.compose(at.set(one.x, one.y, one.z), turn.setFromEuler(euler.set(one.pitch, one.yaw, one.roll)), size.setScalar(one.size)));
        pose.setXYZ(i, one.open, one.flap, one.nod);
      }
      for (const { mesh, pose } of Object.values(kinds)) mesh.instanceMatrix.needsUpdate = pose.needsUpdate = true;
      return moved;
    },
  };
}
