// Flood simulator: rain on the bare ground as surveyed (flood_ground.py), with no drains and no soil that soaks it up, and where the water gathers in the village.
import * as THREE from 'three';
import { VILLAGE } from './grass.js';
import { poolTime } from './daylight.js';

const G = 9.81, ROUGH = .05; // Manning's friction for gardens, lawns and streets together.
const SEEN = .05; // Metres. Less than this is a film of rain on the ground, not a flood.

/** Water on the terrain grid during so many millimetres of rain in so many hours: the local inertial equations of
    Bates, Horritt and Fewtrell (2010). Water that reaches the edge of the map leaves it. */
export function rainfall({ heights, size, step_m: dx }, mm, hours) {
  // shortcut: water runs as if at most this deep, which allows longer time steps. Raise it to time a wave in a deep channel.
  const DEEP = hours > 6 ? .1 : 1; // In slow rain the shallow limit changes no depth in the village by more than 5 cm.
  const n = size*size, east = new Float64Array(n), south = new Float64Array(n), share = new Float64Array(n);
  const depth = new Float64Array(n), duration = hours*3600, rate = mm/1000/duration, dt = .7*dx/Math.sqrt(G*DEEP);
  /** Square metres a second from one point to the next. */
  const flow = (q, a, b) => {
    const high = heights[a]+depth[a], low = heights[b]+depth[b];
    const deep = Math.min(DEEP, Math.max(high, low)-Math.max(heights[a], heights[b]));
    if (deep < 1e-5) return 0;
    const push = q+G*deep*dt*(high-low)/dx;
    return q ? push/(1+G*dt*ROUGH*ROUGH*Math.abs(q)/(deep*deep*Math.cbrt(deep))) : push;
  };
  const water = {
    depth, duration, time: 0, until: duration, gone: 0, // gone: cubic metres that left the grid.
    get done() { return water.time >= water.until; },
    step() {
      const fallen = rate*Math.max(0, Math.min(dt, duration-water.time));
      for (let i = 0; i < n; i++) depth[i] += fallen;
      for (let r = 0, i = 0; r < size; r++) for (let c = 0; c < size; c++, i++) {
        if (c < size-1) east[i] = flow(east[i], i, i+1);
        if (r < size-1) south[i] = flow(south[i], i, i+size);
      }
      // No point can give more water than it has.
      for (let i = 0; i < n; i++) { // The last column and row have no flow of their own, so a row may look back into the one before.
        const e = east[i], s = south[i], w = i ? east[i-1] : 0, u = i >= size ? south[i-size] : 0;
        const out = ((e > 0 ? e : 0)+(s > 0 ? s : 0)-(w < 0 ? w : 0)-(u < 0 ? u : 0))*dt;
        share[i] = out > depth[i]*dx ? depth[i]*dx/out : 1;
      }
      const move = (flows, a, b) => {
        flows[a] *= share[flows[a] > 0 ? a : b];
        const moved = flows[a]*dt/dx;
        depth[a] -= moved;
        depth[b] += moved;
      };
      for (let r = 0, i = 0; r < size; r++) for (let c = 0; c < size; c++, i++) {
        if (c < size-1) move(east, i, i+1);
        if (r < size-1) move(south, i, i+size);
      }
      for (let i = 0; i < size; i++) for (const k of [i, n-1-i, i*size, i*size+size-1]) {
        water.gone += depth[k]*dx*dx;
        depth[k] = 0;
      }
      for (let i = 0; i < n; i++) if (depth[i] < 0) depth[i] = 0; // Rounding.
      water.time += dt;
    },
  };
  return water;
}

/** Depth for drawing. Beside a pool a dry point gets the pool's level, below its own ground, so that the shore between
    the two lies where the ground rises out of the water. */
export function shores({ heights, size }, depth, into) {
  for (let i = 0; i < depth.length; i++) {
    into[i] = depth[i];
    if (depth[i] >= SEEN) continue;
    let level = -Infinity;
    const c = i%size;
    for (const k of [c && i-1, c < size-1 && i+1, i-size, i+size, c < size-1 && i-size+1, c && i+size-1]) // Along the edges of the triangles.
      if (k > 0 && depth[k] >= SEEN) level = Math.max(level, heights[k]+depth[k]);
    if (level > -Infinity) into[i] = Math.min(depth[i], level-heights[i]);
  }
  return into;
}

/** Is this point (east, south) inside the village? */
export function inVillage(x, z) {
  let inside = false;
  VILLAGE.forEach(([ax, ay], i) => {
    const [bx, by] = VILLAGE.at(i-1);
    if (ay > -z !== by > -z && x < (bx-ax)*(-z-ay)/(by-ay)+ax) inside = !inside;
  });
  return inside;
}

/** The deepest places of the village, at least 70 m apart, as [x, z, depth]. */
export function deepest(terrain, depth, count = 8) {
  const found = [];
  for (const i of [...depth.keys()].filter(i => depth[i] >= .15).sort((a, b) => depth[b]-depth[a])) {
    const x = i%terrain.size*terrain.step_m-terrain.half_m, z = Math.floor(i/terrain.size)*terrain.step_m-terrain.half_m;
    if (inVillage(x, z) && found.every(([px, pz]) => Math.hypot(x-px, z-pz) > 70)) found.push([x, z, depth[i]]);
    if (found.length === count) break;
  }
  return found;
}

const LIFT = .24; // Roads and paving are drawn up to this far above the terrain, and the water has to cover them.
const PLAY = 9; // Seconds that the rain takes on the screen, or longer on a slow device.
const DRAIN = 3*3600; // Seconds that the water runs on after the rain, each time the button is pressed.
const BUSY = .4; // Share of the time between two pictures for the calculation, so that a slow device gets there too.

/** The outline of the village as a picture, to keep the water inside it. */
function villageMask(half) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 1024 }), pen = canvas.getContext('2d');
  pen.fillStyle = '#fff';
  pen.beginPath();
  for (const [x, y] of VILLAGE) pen.lineTo((x+half)/half*512, (half-y)/half*512);
  pen.fill();
  return Object.assign(new THREE.CanvasTexture(canvas), { flipY: false });
}

/** The surface of the water. It lies as deep on the ground that the map shows as it does on the surveyed one. */
function waterMesh({ heights, size, step_m, half_m }, ground, reflection) {
  const geometry = new THREE.PlaneGeometry(2*half_m, 2*half_m, size-1, size-1).rotateX(-Math.PI/2);
  const { position } = geometry.attributes, depth = new THREE.BufferAttribute(new Float32Array(size*size), 1).setUsage(THREE.DynamicDrawUsage);
  const shown = Float32Array.from({ length: size*size }, (_, i) => ground(position.getX(i), position.getZ(i)));
  position.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('depth', depth);
  const material = new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: .12, envMap: reflection, envMapIntensity: .5, side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { village: { value: villageMask(half_m) }, poolTime });
    shader.vertexShader = 'attribute float depth; varying float deep; varying vec2 at;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\ndeep = depth; at = position.xz;');
    shader.fragmentShader = 'varying float deep; varying vec2 at; uniform sampler2D village; uniform float poolTime;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `
        #include <color_fragment>
        float shown = smoothstep(${SEEN},${SEEN+.03},deep)*texture2D(village,at/${(2*half_m).toFixed(1)}+.5).r;
        if (shown < .01) discard;
        // The steps of the legend in index.html, with soft edges.
        diffuseColor.rgb = mix(mix(vec3(.27,.68,.90),vec3(.05,.33,.80),smoothstep(.13,.17,deep)),vec3(.015,.07,.42),smoothstep(.46,.54,deep));
        diffuseColor.a = shown*mix(.62,.88,smoothstep(.05,.6,deep));`).replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec2 wave = sin(vec2(dot(at,vec2(1.9,2.6)),dot(at,vec2(-3.1,1.4)))+poolTime*vec2(1.3,-1.6));
        normal = normalize(normal+mat3(viewMatrix)*vec3(.03*wave.x,0.,.03*wave.y));`);
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'flood';
  mesh.frustumCulled = false; // Its heights change all the time.
  mesh.visible = false;
  return Object.assign(mesh, {
    show(water) {
      shores({ heights, size }, water, depth.array);
      for (let i = 0; i < size*size; i++) position.setY(i, shown[i]+depth.array[i]+LIFT);
      position.needsUpdate = depth.needsUpdate = true;
    },
  });
}

/** The panel, the water and the labels on the deepest places. terrain: the surveyed heights. ground(x, z): the height that the map shows. look(x, z): move the camera there, or over the whole village. */
export function floodSimulator({ scene, camera, terrain, ground, reflection, look }) {
  const panel = document.querySelector('#flood'), button = document.querySelector('#rain'), status = panel.querySelector('output'), marks = document.querySelector('#depths');
  const mesh = waterMesh(terrain, ground, reflection), at = new THREE.Vector3();
  scene.add(mesh);
  const { mm, hours, close, drain } = panel.elements;
  let water = null, running = false, from = 0, last = 0, spots = [];

  function unmark() {
    spots = [];
    marks.replaceChildren();
    status.textContent = '';
    drain.hidden = true;
    document.querySelector('#building-info').hidden = true; // The depth that was clicked is changing.
  }
  function clear() {
    water = null;
    running = mesh.visible = false;
    unmark();
  }
  function run() {
    running = true;
    from = water.time;
    last = performance.now();
  }
  function open(on) {
    panel.hidden = !on;
    button.setAttribute('aria-pressed', on);
    if (!on) clear();
  }
  button.addEventListener('click', () => open(panel.hidden));
  close.addEventListener('click', () => { open(false); button.focus(); });
  drain.addEventListener('click', () => {
    unmark();
    water.until += DRAIN;
    run();
  });
  panel.addEventListener('keydown', event => {
    if (event.code !== 'Escape') return event.stopPropagation(); // Arrows change the number, they do not move the map as well.
    open(false);
    button.focus();
  });
  panel.addEventListener('submit', event => {
    event.preventDefault();
    if (!mesh.visible) look(); // Another amount of rain keeps the view.
    clear();
    water = rainfall(terrain, mm.valueAsNumber, Number(hours.value));
    run();
  });

  function finish() {
    const { size, step_m, half_m } = terrain, later = Math.round((water.until-water.duration)/3600), when = later ? `${later} hours after the rain` : 'When the rain ends';
    const wet = [...water.depth.keys()].filter(i => water.depth[i] >= .15 && inVillage(i%size*step_m-half_m, Math.floor(i/size)*step_m-half_m));
    spots = deepest(terrain, water.depth).map(([x, z, deep]) => {
      const mark = Object.assign(document.createElement('button'), { textContent: Math.round(deep*100)+' cm', title: 'Look closer' });
      mark.addEventListener('click', () => look(x, z));
      marks.append(mark);
      return { x, y: ground(x, z)+deep, z, mark };
    });
    status.textContent = spots.length ? `${when}, ${(wet.length*step_m**2/1000).toFixed(1)} dunam of the village are under more than 15 cm of water. The numbers mark the deepest places.`
      : `${when}, nowhere in the village is under more than 15 cm of water.`;
    running = false;
    drain.hidden = !spots.length;
  }

  return {
    /** The water at a place, for a click on the map: null when it is not raining. */
    at(x, z) {
      if (!mesh.visible || !inVillage(x, z)) return null;
      const i = Math.round((z+terrain.half_m)/terrain.step_m)*terrain.size+Math.round((x+terrain.half_m)/terrain.step_m);
      return { depth: water.depth[i], ground: terrain.heights[i] };
    },
    update(aerial) {
      if (running) {
        // Its own clock: the viewer counts a slow frame as a short one.
        const now = performance.now(), delta = Math.min(1, (now-last)/1000), end = now+BUSY*1000*delta, goal = water.time+delta*(water.until-from)/PLAY;
        do water.step(); while (!water.done && water.time < goal && performance.now() < end);
        last = now;
        mesh.show(water.depth);
        mesh.visible = true;
        const clock = seconds => `${Math.floor(seconds/3600)}:${String(Math.floor(seconds/60)%60).padStart(2, '0')}`;
        status.textContent = water.time < water.duration ? `Raining… ${clock(water.time)} of ${clock(water.duration)} hours` : `Draining… ${clock(water.time-water.duration)} hours after the rain`;
        if (water.done) finish();
      }
      marks.hidden = !aerial;
      if (aerial) for (const { x, y, z, mark } of spots) {
        at.set(x, y, z).project(camera);
        mark.hidden = at.z > 1;
        mark.style.transform = `translate(${(at.x+1)/2*innerWidth}px,${(1-at.y)/2*innerHeight}px) translate(-50%,-100%)`;
      }
    },
  };
}
