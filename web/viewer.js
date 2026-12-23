import { ambientDetail } from './ambient.js';
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OPEN_GROUND, buildTerrano, drive, solidMap, surfaceMap } from './car.js';
import { daylightSky, sunlight, skyReflection, streetReflection, placeCarShadow, finishMaterial, poolTime } from './daylight.js';
import { plantTrees } from './trees.js';
import { addSwifts } from './swifts.js';
import { streamTiles } from './tiles.js';
import { atGate, cutBeam } from './gate.js';
import { carSounds } from './sound.js';
import { skidMarks } from './skids.js';
import { cover, switchMode, track } from './stats.js';

const canvas = document.querySelector('#map');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.17;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.enabled = true;
const streetStart = new THREE.Vector3(-86.495, 0, 378.532);
const streetHeading = THREE.MathUtils.degToRad(-10);
const places = document.querySelector('#places');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
// Ground target (east, south), followed by the camera offset in metres.
const views = new Map([
  ['start', [-155.1, 316.1, 24.3, 52.7, 42.9]], // Where the site opens: Beit HaAm, with the parked Terrano.
  ['village', [0, 80, 0, 940, 265]],
  ['tractor', [-83, 349, 40, 53, 80]],
  ['tower', [-166, 270, -24, 34, 30]],
  ['pool', [112, 215, -9, 21, 33]],
  ['hall', [2, 152, 6, 15, -34]],
  ['garden', [-29, -30, 10, 3.4, 14]],
  ['store', [3, 115, -12, 7, 12]],
  ['cafe', [-107, 364, -15, 5, -5]],
  ['shelter', [-164, 115, 15, 5, 3]],
]);
// The comparison gallery links to these ground-level views. Aim at a point
// on the façade so that slopes in the terrain are included in the pitch.
const frontages = new Map([
  ['walk-traktor-72', [-73.075, 351.992, -70.655, 352.578, 1.18]],
  ['walk-traktor-72-gate', [-72.107, 345.487, -69.113, 346.212, 1.26]],
  ['walk-traktor-72-pots', [-70.608, 339.214, -67.595, 339.943, 0.81]],
  ['walk-traktor-72-flags', [-66.876, 322.317, -63.527, 323.144, 1.02]],
  ['walk-traktor-72-drive', [-65.528, 312.715, -59.626, 313.835, 1.1]],
  ['walk-haprahim-37', [170.546, 122.299, 174.033, 123.751, 1.25]],
  ['walk-doghouse', [-144.04, 165.484, -140.943, 165.628, .55]],
  ['walk-play-yard', [169.612, 457.33, 170.519, 461.329, 1.04]],
  ['walk-garden-tools', [225.983, -119.22, 227.103, -116.653, .55]],
  ['walk-hammock', [-86.14, 12.019, -88.872, 11.403, .55]],
  ['walk-beit-haam', [-160.1, 349.8, -158, 308, .65]],
  ['walk-barn-frame', [-171, 349.5, -178, 338.5, 1.7]],
  ['walk-parking-steps', [-157.7, 341, -148, 336.5, 1.2]],
  ['walk-cowshed', [-172.2, 357.4, -177, 343, 1.5]],
  ['walk-hall-lawn', [-81, 319.5, -119, 298, 1.1]],
  ['walk-stone-path', [-50.5, 203.6, -57.34, 201.55, 1.07]],
  ['walk-reed-porch', [-252.7, 230.7, -256, 225.5, 1.9]],
  ['walk-east-pergola', [-226, 239.2, -233, 235, 2.1]],
  ['walk-blue-gate', [-38.4, -302.1, -36.8, -305, 1.12]],
  ['walk-garden-gate', [-405.55, 22.4, -407, 23, 1.1]],
  ['walk-concrete-walk', [129.8, 160.7, 134, 161.3, 0.39]],
  ['walk-gable-windows', [-246.6, 246, -246.3, 240, 2.39]],
  ['walk-covered-door', [-229, 347.77, -230, 352.6, 1.53]],
  ['walk-office-steps', [-136.2, 370.8, -134.3, 364.1, 2.15]],
]);
const walks = new Map([
  ['walk', [streetStart.x,streetStart.z,streetHeading]],
  ['walk-cafe', [-113.1,362.8,-1.81]],
  ['walk-store', [-2.8,120.45,-1.02]],
  ['walk-garden', [-25,-23,.54]],
  ['walk-pool', [105,231,-.41,-.18]],
  ['walk-shelter', [-156,116,1.5]],
]);
for (const link of places.querySelectorAll('.walk-link')) {
  link.append(document.querySelector('#walker').content.cloneNode(true));
}

const scene = new THREE.Scene();
const flySwifts = addSwifts(scene);
scene.background = new THREE.Color('#add9f9');
scene.fog = new THREE.Fog('#add9f9', 2400, 6500);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 1, 10000);
camera.position.set(900, 1450, 1800);
const controls = new MapControls(camera, canvas);
controls.zoomToCursor = true;
controls.keyPanSpeed = 40;
controls.listenToKeyEvents(window);
controls.target.set(0, 0, 0);
controls.minDistance = 15;
controls.maxDistance = 4200;
controls.maxPolarAngle = Math.PI / 2.08;
controls.enableDamping = true;
controls.dampingFactor = .08;
controls.update();

const ambient = new THREE.HemisphereLight('#c3dbff', '#d1b797', 1.3);
scene.add(ambient);
const sky = daylightSky();
scene.add(sky);
const reflection = skyReflection(renderer, sky);
let streetEnvironment;
const sun = new THREE.DirectionalLight('#ffebc9', 3.25);
sun.position.copy(sunlight).multiplyScalar(1500);
sun.castShadow = true;
Object.assign(sun.shadow.camera, {left:-38, right:38, top:38, bottom:-38, near:.5, far:160});
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.mapSize.set(2048,2048);
sun.shadow.bias = -.00012;
sun.shadow.normalBias = .026;
sun.shadow.autoUpdate = false;
scene.add(sun, sun.target);

function updateSun() {
  const focus = walking ? camera.position : controls.target;
  const radius = walking ? 49 : Math.max(52,camera.position.distanceTo(focus)*.94);
  sun.target.position.copy(focus).round();
  sun.position.copy(sun.target.position).addScaledVector(sunlight,radius*2);
  Object.assign(sun.shadow.camera,{left:-radius,right:radius,top:radius,bottom:-radius,far:radius*4});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = Math.min(radius*.00055,.42);
  sun.shadow.radius = walking ? 2.1 : 1.65;
  sun.shadow.needsUpdate = true;
}

let heightAt = () => 0;
const terrainReady = fetch('assets/terrain_height.json').then(response => response.json()).then(terrain => {
  heightAt = (x, z) => {
    const col = THREE.MathUtils.clamp((x + terrain.half_m) / terrain.step_m, 0, terrain.size - 1.001);
    const row = THREE.MathUtils.clamp((z + terrain.half_m) / terrain.step_m, 0, terrain.size - 1.001);
    const x0 = Math.floor(col), y0 = Math.floor(row), fx = col - x0, fy = row - y0;
    const at = (r, c) => terrain.heights[r * terrain.size + c];
    const a = at(y0,x0), b = at(y0,x0+1), c = at(y0+1,x0), d = at(y0+1,x0+1);
    return fx+fy<=1 ? a+(b-a)*fx+(c-a)*fy : d+(c-d)*(1-fx)+(b-d)*(1-fy);
  };
}).catch(error => console.warn('Terrain heights could not be loaded:', error));

const buildingIndex = fetch('assets/building_index.json').then(r => r.json());
const sourceNames = { survey: 'Emek Hefer BANTAL', OSM: 'OpenStreetMap', added: 'Mapped by eye' };
const treePlaces = fetch('assets/trees.json').then(r => r.json());
const solidBuildings = [];
const mappedMeshes = [];
const groundMeshes = [];
const info = document.querySelector('#building-info');
const pointer = new THREE.Vector2();
const pick = new THREE.Raycaster();
let press, lastTap;
canvas.addEventListener('pointerdown', e => {
  press = new THREE.Vector2(e.clientX,e.clientY);
  info.hidden = true;
});
canvas.addEventListener('pointerup', async e => {
  pointer.set(e.clientX,e.clientY);
  if (!press || e.button !== 0 || press.distanceTo(pointer)>(touch ? 10 : 4)) return;
  if (e.pointerType === 'touch' && e.isPrimary) {
    // iOS sends no dblclick event here.
    if (lastTap && e.timeStamp-lastTap.timeStamp < 400 && Math.hypot(e.clientX-lastTap.clientX, e.clientY-lastTap.clientY) < 30) {
      lastTap = null;
      walkFrom(e);
      return;
    }
    lastTap = e;
  }
  if (placing) {
    walkFrom(e);
    return;
  }
  pointer.set(2*e.clientX/innerWidth-1, 1-2*e.clientY/innerHeight);
  pick.setFromCamera(pointer,camera);
  const [hit] = pick.intersectObjects(mappedMeshes,false);
  if (!hit) return;
  const records = hit.object.userData.records ?? (await buildingIndex)[hit.object.name];
  const entry = records?.find(([end]) => hit.faceIndex < end);
  if (!entry) return;
  const [,source,id,height,method,year] = entry;
  track('building_info', { building: `${source} ${id}` });
  const measured = method === 'BLDG_HT' || method === 'mapped height';
  info.querySelector('strong').textContent = height.toFixed(2) + ' m · ' + (measured ? 'Recorded height' : 'Estimated height');
  info.querySelector('span').textContent = [sourceNames[source] ?? source, year, id ? '#' + id : ''].filter(Boolean).join(' · ');
  info.hidden = false;
  info.style.left = Math.min(innerWidth-info.offsetWidth-12, e.clientX+10)+'px';
  const top = e.clientY - info.offsetHeight - 10;
  info.style.top = (top < 70 ? e.clientY + 12 : top)+'px';
});
controls.addEventListener('change',()=>{ info.hidden = true; });
const movementRay = new THREE.Raycaster();
const OBSTACLE = /^(building|greenhouse|parked_(paint|trim)|pylon_(steel|concrete)|water_bank|furniture_|street_(fixture|bark|cement|plaster|steel|yard_(bark|fence|plaster|fixture)))/;
let tiles; // Loads the small pieces near the camera, when the map is packaged for the web (scripts/build_site.mjs).

/** Set up a mesh of the map, or of one of its tiles. */
function addToMap(node) {
  node.receiveShadow = true;
  finishMaterial(node, reflection);
  if (/^(building|greenhouse)/.test(node.name)) mappedMeshes.push(node);
  if (!node.geometry.attributes.normal) {
    node.geometry.computeVertexNormals();
    // Preserve flat shading on the walls while supplying normals for shadow projection.
    node.material.flatShading = true;
  }
  node.castShadow = !node.material.transparent && /^(building|greenhouse|parked_|street_petals|pylon_|water_reeds|furniture_|horse_|tree_|field_crops|street_(yard_|fixture|decor|cement|bark|trim|plaster|steel|leaves|wire|decals))/.test(node.name);
  if (/^(building|greenhouse|parked_(paint|trim)|pylon_(steel|concrete)|water_bank|street_(fixture|yard_(bark|fence|fixture)|cement|bark|plaster|steel))/.test(node.name)) solidBuildings.push(node);
}
new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load('assets/kfar_monash.glb', async gltf => {
  await terrainReady;
  scene.add(gltf.scene);
  gltf.scene.traverse(node => {
    if (!node.isMesh) return;
    addToMap(node);
    if (node.name === 'ground') {
      groundMeshes.push(node);
      // Keep the base terrain behind the fields and roads a few centimetres above it.
      Object.assign(node.material, {polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8});
    }
    if (node.material.map) node.material.map.anisotropy = 4;
    // Paint lies a few centimetres above the asphalt, too little for the depth buffer from afar.
    if (/^(road_paint|street_(yard_)?joint)/.test(node.name)) Object.assign(node.material, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  });
  beam = cutBeam(gltf.scene.getObjectByName('street_yard_trim'), heightAt);
  scene.add(beam);
  plantTrees(scene, gltf.scene, await treePlaces);
  const probe = streetStart.clone().add(new THREE.Vector3(-3.5, 0, -10));
  probe.y = heightAt(probe.x, probe.z) + 1.35;
  streetEnvironment = streetReflection(renderer, gltf.scene, sky, sun, ambient, probe);
  for (const name of ["parked_paint", "parked_glass"]) {
    const material = gltf.scene.getObjectByName(name).material;
    material.envMap = streetEnvironment;
    material.roughness = name === "parked_glass" ? .095 : .25;
    material.envMapIntensity = name === "parked_glass" ? 1.25 : .48;
  }
  tiles = streamTiles(gltf.scene, heightAt, {
    add(meshes) {
      meshes.forEach(addToMap);
      solid?.add(meshes.filter(mesh => OBSTACLE.test(mesh.name)));
      sun.shadow.needsUpdate = true;
    },
    remove(meshes) {
      for (const list of [mappedMeshes, solidBuildings]) list.splice(0, list.length, ...list.filter(mesh => !meshes.includes(mesh)));
      sun.shadow.needsUpdate = true;
    },
  });
  visit(location.hash.slice(1), true);
  // The opening view is complete in the base. Other places may still lack large pieces.
  if (location.hash) await tiles?.around(camera.position);
  document.querySelector('#loading').classList.add('hidden');
  track('map_ready', { seconds: Math.round(performance.now()/1000) });
  if (location.hash) return;
  // The parked car arrives once the map is on screen.
  await new Promise(resolve => setTimeout(resolve));
  await parkCar();
  car.place(state, heightAt, lift, 0);
  placeCarShadow(state);
  sun.shadow.needsUpdate = true;
}, event => {
  if (!event.lengthComputable || !event.total) return;
  // The server may compress the file on the way, and then event.total is the smaller, compressed size.
  const pct = Math.floor(event.loaded / (Number(document.querySelector('#loading').dataset.bytes) || event.total) * 100);
  document.querySelector('#loading').textContent = pct < 100 ? 'Loading Kfar Monash… ' + pct + '%' : 'Preparing the village…';
}, error => {
  document.querySelector('#loading').textContent = 'Could not load the 3D map. Check your connection and reload.';
  console.error(error);
  track('map_failed');
});

const speedometer = document.querySelector('#speed');
const touch = matchMedia('(pointer: coarse)').matches;
const renderDetail = ambientDetail(renderer,camera,touch);
let dragging = false;
const keys = new Set();
let walking = false;
let placing = false; // The next click on the ground enters street view.
let glide = null; // Where the map buttons are turning or zooming the aerial camera to.
let flight = null;
let driving = false; // Driving is street view from behind the car, so walking is true as well.
let sounds = null;

let yaw = 0;
let pitch = 0;
const clock = new THREE.Clock();

function setLens() {
  camera.aspect = innerWidth / innerHeight;
  // An upright phone shows only a narrow strip of the road, so it gets a wider lens.
  camera.fov = driving ? camera.aspect < 1 ? 74 : 60 : walking ? 75 : 55;
  camera.updateProjectionMatrix();
}

function setWalking(active, inCar = false) {
  switchMode(inCar ? 'drive' : active ? 'walk' : 'map');
  places.open = false;
  flight = null;
  walking = active;
  setPlacing(false);
  glide = null;
  driving = inCar;
  sounds?.on(driving);
  document.body.classList.toggle('walking', active);
  document.body.classList.toggle('driving', driving);
  speedometer.hidden = !driving;
  controls.enabled = !active;
  camera.near = active ? .055 : .55;
  setLens();
  scene.fog = active ? new THREE.FogExp2('#add9f9', driving ? .0018 : .0022) : new THREE.Fog('#add9f9', 65, 1650);
  sun.intensity = active ? 5.05 : 4.65;
  ambient.intensity = active ? 1.82 : 1.33;
  renderer.toneMappingExposure = active ? 1.08 : 1.03;
  info.hidden = true;
  keys.clear();
  if (!active) {
    controls.target.copy(camera.position);
    controls.target.y -= 1.8;
    camera.position.add(new THREE.Vector3(14, 29, 25));
  }
  updateSun();
}

/** The menu place nearest to a spot, to tell where visitors choose to walk. */
const nearest = (x, z) => [...views].map(([name, [px, pz]]) => [Math.hypot(x-px, z-pz), name]).sort(([a], [b]) => a-b)[0][1];

function enterStreet(x, z, heading, incline = -.045) {
  camera.position.set(x, 0, z);
  camera.position.y = heightAt(camera.position.x,camera.position.z) + 1.8;
  yaw = heading;
  pitch = incline;
  camera.rotation.order = 'YXZ';
  camera.rotation.set(pitch, yaw, 0);
  setWalking(true);
}
function setPlacing(active) {
  places.open = false;
  placing = active;
  document.body.classList.toggle('placing', active);
  document.querySelector('#street').setAttribute('aria-pressed', active);
  document.querySelector('#hint').hidden = !active;
}
document.querySelector('#street').addEventListener('click', event => {
  // A keyboard cannot point at the map, so it starts on Netiv HaTraktor.
  if (event.detail === 0) {
    track('street_view', { place: nearest(streetStart.x, streetStart.z) });
    enterStreet(streetStart.x, streetStart.z, streetHeading);
  } else setPlacing(!placing);
});
function visit(key, immediate = false) {
  if (frontages.has(key) || walks.has(key) || views.has(key)) track('place_visit', { place: key });
  if (frontages.has(key)) {
    const [x,z,tx,tz,h] = frontages.get(key);
    const rise = heightAt(tx,tz) + h - heightAt(x,z) - 1.8;
    enterStreet(x,z,Math.atan2(x-tx,z-tz),Math.atan2(rise,Math.hypot(x-tx,z-tz)));
    return;
  }
  if (walks.has(key)) {
    enterStreet(...walks.get(key));
    return;
  }
  // #at=east,south,heading° stands at any point, to match a street photo.
  if (key.startsWith('at=')) {
    const [x,z,h] = key.slice(3).split(',').map(Number);
    if ([x,z,h].every(Number.isFinite)) return enterStreet(x,z,THREE.MathUtils.degToRad(-h));
  }
  if (walking || immediate) setWalking(false);
  setPlacing(false);
  info.hidden = true;
  glide = null;
  // Flush any pan or rotation left over from the last drag.
  controls.enableDamping = false;
  controls.update();
  controls.enableDamping = true;
  const [x,z,dx,h,dz] = views.get(key) ?? views.get('start');
  const target = new THREE.Vector3(x,heightAt(x,z),z);
  const offset = new THREE.Vector3(dx,h,dz);
  if (key !== 'tractor') offset.multiplyScalar(Math.max(1, Math.min(2, .94/camera.aspect)));
  const distance = target.distanceTo(controls.target);
  flight = {from: controls.target.clone(), offset: camera.position.clone().sub(controls.target),
            to: target, end: offset, lift: Math.min(170,distance*.28), elapsed: 0};
  if (immediate || reducedMotion.matches) {
    fly(1);
    controls.update();
    updateSun();
  }
}
function fly(delta) {
  const f = flight;
  f.elapsed += delta;
  const t = THREE.MathUtils.smoothstep(f.elapsed,0,1);
  controls.target.lerpVectors(f.from, f.to, t);
  camera.position.lerpVectors(f.offset, f.end, t).add(controls.target);
  camera.position.y += 4*t*(1-t)*f.lift;
  if (t === 1) flight = null;
}
places.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  history.replaceState(null, '', link.hash);
  visit(link.hash.slice(1));
  if (!walking) places.querySelector('summary').focus({preventScroll:true});
});
window.addEventListener('hashchange', () => {
  if (document.querySelector('#loading.hidden')) visit(location.hash.slice(1));
});
document.addEventListener('pointerdown', event => {
  if (!places.contains(event.target)) places.open = false;
});
document.querySelector('.menu').addEventListener('click', event => {
  flight = null;
  const button = event.target.closest('button');
  if (button) track('map_control', { control: button.id });
});
places.addEventListener('toggle', () => { if (places.open) track('menu_open'); });
const orbit = new THREE.Spherical(), offset = new THREE.Vector3();
const aerial = () => orbit.setFromVector3(offset.subVectors(camera.position, controls.target));
const TOP = .001; // Not zero: straight above the target the heading would be lost.
const needle = document.querySelector('#north svg'), tilt = document.querySelector('#tilt');
document.querySelector('#north').addEventListener('click', () => { glide = { ...glide, theta: 0 }; });
tilt.addEventListener('click', () => { glide = { ...glide, phi: aerial().phi < .2 ? 1 : TOP }; });
for (const [id, factor] of [['#zoom-in', .5], ['#zoom-out', 2]]) document.querySelector(id).addEventListener('click', () => {
  const radius = (glide?.radius ?? aerial().radius) * factor;
  glide = { ...glide, radius: THREE.MathUtils.clamp(radius, controls.minDistance, controls.maxDistance) };
});
function glideCamera(delta) {
  aerial();
  const step = 1 - Math.exp(-9*delta);
  let left = 0;
  for (const [key, goal] of Object.entries(glide)) {
    const scale = key === 'radius' ? goal : 1;
    orbit[key] += (goal - orbit[key]) * step;
    left = Math.max(left, Math.abs(goal - orbit[key]) / scale);
  }
  camera.position.setFromSpherical(orbit).add(controls.target);
  if (left < .002) glide = null;
}
function showHeading() {
  aerial();
  needle.style.transform = `rotate(${orbit.theta}rad)`;
  const label = orbit.phi < .2 ? '3D' : '2D';
  if (tilt.textContent === label) return;
  tilt.textContent = label;
  tilt.title = label === '3D' ? 'Tilt the map' : 'Look straight down';
  tilt.setAttribute('aria-label', tilt.title);
}
document.querySelector('#drive').addEventListener('click', enterCar);
document.querySelector('#back').addEventListener('click', () => setWalking(false));
// The car starts in the disabled bay at Beit HaAm nearest the south gate, facing the water tower, and stays where it was left.
const [gateX, gateZ] = atGate(0, 0);
const carStart = { x: -155.5, z: 347.4, yaw: -.12, speed: 0, side: 0, turn: 0, steer: 0, spin: 0, braking: false };
const state = { ...carStart };
let car = null, carReady = null;
let beam, waited = 0; // Seconds since the car first came near the gate.
let solid, lift, skids;
async function prepareCar() {
  car = await buildTerrano(streetEnvironment);
  scene.add(car);
  const trees = await treePlaces;
  const trunks = Object.entries(trees).flatMap(([form, rows]) => form === 'bush' ? [] : rows.map(([x, , z]) => [x, z]));
  const obstacles = [], surfaces = [];
  scene.traverse(node => {
    if (!node.isMesh) return;
    if (/^(road_|street_(yard_)?(road|paving))/.test(node.name)) surfaces.push(node);
    if (OBSTACLE.test(node.name)) obstacles.push(node);
  });
  lift = surfaceMap(surfaces, heightAt);
  solid = solidMap(obstacles, trunks, heightAt);
  skids = skidMarks(heightAt, lift);
  scene.add(skids);
}
const parkCar = () => carReady ??= prepareCar().catch(error => {
  carReady = null; // The next click tries again.
  throw error;
});
async function enterCar() {
  document.querySelector('#drive').classList.remove('invite');
  if (!sounds) {
    sounds = carSounds(); // Before any await, while the browser still counts this as a click.
    sounds.mute(muted);
  }
  await parkCar();
  yaw = 0;
  pitch = -.045;
  chase = state.yaw;
  track('drive_start');
  setWalking(true, true);
}
const focus = new THREE.Vector3();
let chase = carStart.yaw; // Where the camera behind the car faces.
function followCar(delta) {
  const held = (...codes) => Number(codes.some(code => keys.has(code)));
  // The beam does not stop the car, so it starts early enough for a fast one.
  if (reducedMotion.matches) waited = Infinity;
  else if (waited || Math.hypot(state.x-gateX, state.z-gateZ) < Math.max(80, Math.abs(state.speed)*6)) waited += delta;
  beam.slide(waited);
  const input = {
    throttle: held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown'),
    steer: held('KeyA', 'ArrowLeft') - held('KeyD', 'ArrowRight'),
    handbrake: keys.has('Space'),
    horn: keys.has('KeyH'),
  };
  const paved = lift(state.x, state.z) > .04;
  drive(state, input, delta, solid, paved ? 1 : OPEN_GROUND);
  skids.follow(state, input.handbrake);
  cover(Math.hypot(state.speed, state.side)*delta);
  sounds.update(state, input, paved, delta);
  car.place(state, heightAt, lift, delta);
  placeCarShadow(state);
  if (Math.abs(state.speed) > 1) info.hidden = true;
  speedometer.querySelector('strong').textContent = Math.round(Math.hypot(state.speed, state.side)*3.6);
  // The view swings back behind the car once it is moving.
  if (!look) yaw = THREE.MathUtils.lerp(Math.atan2(Math.sin(yaw), Math.cos(yaw)), 0, Math.min(1, Math.abs(state.speed)*.25*delta));
  // It trails the turn and looks where the car is going, so a drift shows the car from the side.
  const heading = state.yaw + (state.speed > 3 ? Math.atan2(-state.side, state.speed)*.6 : 0);
  chase += Math.atan2(Math.sin(heading-chase), Math.cos(heading-chase)) * (1 - Math.exp(-6*delta));
  const around = chase + yaw, rise = THREE.MathUtils.clamp(.2-pitch, .06, 1.3);
  const distance = 6.2 + Math.abs(state.speed)*.06;
  focus.set(state.x - 1.2*Math.sin(state.yaw), car.position.y + 1.25, state.z - 1.2*Math.cos(state.yaw));
  camera.position.set(Math.sin(around)*Math.cos(rise), Math.sin(rise), Math.cos(around)*Math.cos(rise)).multiplyScalar(distance).add(focus);
  camera.position.y = Math.max(camera.position.y, heightAt(camera.position.x, camera.position.z) + .6);
  camera.lookAt(focus);
}
function walkFrom(event) {
  if (walking) return;
  pointer.set(2*event.clientX/innerWidth-1, 1-2*event.clientY/innerHeight);
  pick.setFromCamera(pointer,camera);
  const [hit] = pick.intersectObjects([...mappedMeshes, ...groundMeshes],false);
  if (!hit || !groundMeshes.includes(hit.object)) return;
  track('street_view', { place: nearest(hit.point.x, hit.point.z) });
  enterStreet(hit.point.x, hit.point.z, controls.getAzimuthalAngle());
}
canvas.addEventListener('dblclick', walkFrom);
let look = null;
canvas.addEventListener('pointerdown', event => {
  if (walking && !look) look = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
document.addEventListener('pointermove', event => {
  if (!walking || event.pointerId !== look?.id) return;
  yaw += (event.clientX - look.x) * 0.0025;
  pitch = THREE.MathUtils.clamp(pitch + (event.clientY - look.y) * 0.0025, -1.4, 1.4);
  look.x = event.clientX;
  look.y = event.clientY;
  camera.rotation.set(pitch, yaw, 0);
});
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, event => {
  if (event.pointerId === look?.id) look = null;
});
const muteButton = document.querySelector('#mute');
let muted = false;
try { muted = localStorage.getItem('muted') === 'true'; } catch { /* The browser blocks storage, so the choice lasts until the page closes. */ }
function setMuted(on) {
  muted = on;
  sounds?.mute(on);
  muteButton.setAttribute('aria-pressed', on);
  try { localStorage.setItem('muted', on); } catch { /* See above. */ }
}
muteButton.setAttribute('aria-pressed', muted);
muteButton.addEventListener('click', () => setMuted(!muted));
for (const button of document.querySelectorAll('.tools [data-key]')) {
  button.addEventListener('pointerdown', () => keys.add(button.dataset.key));
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(type, () => keys.delete(button.dataset.key));
}
document.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (places.open) places.querySelector('summary').focus();
    places.open = false;
    flight = null;
    info.hidden = true;
    setPlacing(false);
  }
  if (walking && event.code === 'Escape') {
    setWalking(false);
    return;
  }
  // The car reads its obstacles from the finished scene, so wait for the map to load.
  if (!walking && event.code === 'KeyD' && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && document.querySelector('#loading.hidden')) {
    enterCar();
    return;
  }
  if (driving && event.code === 'KeyR') {
    Object.assign(state, carStart);
    chase = state.yaw;
    waited = 0;
  }
  if (driving && event.code === 'KeyM' && !event.repeat) setMuted(!muted);
  if (walking && ['Space', 'KeyH', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
    keys.add(event.code);
    event.preventDefault();
  }
});
window.addEventListener('blur', () => keys.clear());
document.addEventListener('keyup', event => keys.delete(event.code));
let moved = false;
controls.addEventListener('start', () => {
  dragging = true; glide = null; flight = null;
  if (!moved) track('map_moved'); // Once: it separates visitors who used the map from those who only saw it.
  moved = true;
});
controls.addEventListener('end', () => { dragging = false; });

let frameTime = 1/60;
/** Draw fewer pixels on a phone that cannot keep up. */
function easeLoad(delta) {
  frameTime += (delta-frameTime)*.04;
  if (frameTime < 1/28 || renderer.getPixelRatio() <= 1) return;
  renderer.setPixelRatio(Math.max(1, renderer.getPixelRatio()-.25));
  frameTime = 1/60; // Give the new size time to show its effect.
}

function render() {
  requestAnimationFrame(render);
  const delta = Math.min(clock.getDelta(), 0.05);
  if (touch && document.querySelector('#loading.hidden')) easeLoad(delta);
  if (!reducedMotion.matches) poolTime.value += delta;
  if (driving) {
    followCar(delta);
    updateSun();
  } else if (walking) {
    const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
    const side = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    if (forward || side) {
      info.hidden = true;
      const move = new THREE.Vector3(side, 0, -forward).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight')) ? 8 : 3.5;
      const distance = speed * delta;
      movementRay.set(camera.position, move);
      movementRay.ray.origin.y -= .92;
      movementRay.far = distance + 0.65;
      if (movementRay.intersectObjects(solidBuildings, false).length === 0) {
        cover(distance);
        camera.position.x = THREE.MathUtils.clamp(camera.position.x + move.x * distance, -1290, 1290);
        camera.position.z = THREE.MathUtils.clamp(camera.position.z + move.z * distance, -1290, 1290);
      }
    }
    camera.position.y = heightAt(camera.position.x, camera.position.z) + 1.8;
    if (camera.position.distanceTo(sun.target.position) > 10) updateSun();
  }
  if (!walking) {
    if (flight) fly(delta);
    else if (!dragging) {
      // Keep the pivot on the ground and inside the map, so zooming and rotating stay predictable.
      const { x, y, z } = controls.target;
      const shift = new THREE.Vector3(THREE.MathUtils.clamp(x, -1300, 1300) - x, heightAt(x, z) - y, THREE.MathUtils.clamp(z, -1300, 1300) - z);
      if (shift.length() > .5) {
        shift.multiplyScalar(.1);
        controls.target.add(shift);
        camera.position.add(shift);
      }
    }
    if (glide) glideCamera(delta);
    controls.update();
    showHeading();
    camera.position.y = Math.max(camera.position.y, heightAt(camera.position.x,camera.position.z) + 2);
    const radius = Math.max(52,camera.position.distanceTo(controls.target)*.94);
    if (controls.target.distanceTo(sun.target.position)>radius*.3 || Math.abs(sun.shadow.camera.right-radius)>radius*.3) updateSun();
  }
  // Keep an atmospheric horizon when looking across the village and a quiet backdrop
  // outside the mapped square when looking down from above.
  sky.material.uniforms.aerial.value = walking ? 0 : THREE.MathUtils.smoothstep(camera.position.y, 35, 620);
  if (!walking) {
    // Air between the eye and the far side of the village. Extend visibility as we climb.
    scene.fog.near = 10 + .52 * camera.position.y;
    scene.fog.far = 735 + 4.4 * camera.position.y;
  }
  tiles?.update(camera.position);
  flySwifts(clock.elapsedTime, camera, !reducedMotion.matches);
  sky.position.copy(camera.position);
  if (renderDetail) renderDetail(scene);
  else renderer.render(scene, camera);
}
render();
function fitScreen() {
  setLens();
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', fitScreen);
// Safari on a sideways phone widens the page after loading without a resize event.
new ResizeObserver(fitScreen).observe(document.documentElement);
