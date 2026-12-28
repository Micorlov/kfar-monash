import { ambientDetail } from './ambient.js';
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OPEN_GROUND, buildTerrano, drive, solidMap, surfaceMap } from './car.js';
import { daylightSky, sunlight, skyReflection, streetReflection, placeCarShadow, finishMaterial, setGround, mirrorStreet, poolTime } from './daylight.js';
import { sunShadows } from './shadows.js';
import { boardGrain, leafCards, roundBark, roundPipes, sheetRows } from './bark.js';
import { paneRooms } from './rooms.js';
import { plantTrees } from './trees.js';
import { addSwifts } from './swifts.js';
import { animals } from './animals.js';
import { flags } from './flags.js';
import { belongings } from './belongings.js';
import { streamTiles } from './tiles.js';
import { atGate, cutBeam } from './gate.js';
import { carSounds } from './sound.js';
import { stride, villageSounds } from './village.js';
import { meets } from './walls.js';
import { turns } from './turns.js';
import { skidMarks } from './skids.js';
import { tyreSmoke } from './smoke.js';
import { fallingLeaves } from './leaves.js';
import { growGrass } from './grass.js';
import { TERRANO, startTraffic, touches } from './traffic.js';
import { sidewalkBirds } from './birds.js';
import { sprinklers } from './sprinklers.js';
import { butterflies } from './butterflies.js';
import { drawRoadEdges } from './edges.js';
import { crushStones } from './aggregate.js';
import { roundMap } from './minimap.js';
import { floodSimulator } from './flood.js';
import { cover, switchMode, track } from './stats.js';

const canvas = document.querySelector('#map');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
// A large retina window gets slightly fewer pixels, so that there is room for the effects in web/ambient.js.
const sharpness = () => Math.min(window.devicePixelRatio, 2, Math.sqrt(4000000/(innerWidth*innerHeight)));
renderer.setPixelRatio(sharpness());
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
  ['cafe', [-107, 364, -9.5, 3.2, -5.5]],
  ['shelter', [-164, 115, 15, 5, 3]],
  ['homes', [-60, 60, 0, 620, 420]], // Where the home front simulator (web/strike.js) opens.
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
  ['walk-garden', [-26.6,-25.7,.54]],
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

const ambient = new THREE.HemisphereLight('#cbdcf7', '#dcb98f', 1.3);
scene.add(ambient);
const sky = daylightSky(renderer);
scene.add(sky);
const reflection = skyReflection(renderer, sky);
let streetEnvironment;
const sun = new THREE.DirectionalLight('#ffe2b4', 3.25);
sun.position.copy(sunlight).multiplyScalar(1500);
const shadows = sunShadows(scene, sun, sunlight, matchMedia('(pointer: coarse)').matches, () => [traffic?.group, birds?.group, car]);

function updateSun() {
  if (walking) return shadows.follow(camera.position, 40, 210, 1.9);
  const radius = Math.max(52,camera.position.distanceTo(controls.target)*.94);
  shadows.follow(controls.target, radius, radius*1.7, 1.65);
}

let ground = () => 0, strike = null;
const heightAt = (x, z) => ground(x, z) + (strike?.dig(x, z) ?? 0);
const terrainReady = fetch('assets/terrain_height.json').then(response => response.json()).then(terrain => {
  setGround(terrain);
  ground = (x, z) => {
    const col = THREE.MathUtils.clamp((x + terrain.half_m) / terrain.step_m, 0, terrain.size - 1.001);
    const row = THREE.MathUtils.clamp((z + terrain.half_m) / terrain.step_m, 0, terrain.size - 1.001);
    const x0 = Math.floor(col), y0 = Math.floor(row), fx = col - x0, fy = row - y0;
    const at = (r, c) => terrain.heights[r * terrain.size + c];
    const a = at(y0,x0), b = at(y0,x0+1), c = at(y0+1,x0), d = at(y0+1,x0+1);
    return fx+fy<=1 ? a+(b-a)*fx+(c-a)*fy : d+(c-d)*(1-fx)+(b-d)*(1-fy);
  };
  return terrain;
}).catch(error => console.warn('Terrain heights could not be loaded:', error));

let buildings; // The same index, once the map is being set up.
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
  if (strike) {
    const [spot] = pick.intersectObjects([...mappedMeshes, ...groundMeshes],false);
    if (spot && strike.click(spot)) return;
  }
  const [hit] = pick.intersectObjects(mappedMeshes,false);
  if (!hit) {
    const [spot] = flood ? pick.intersectObjects(groundMeshes,false) : [], water = spot && flood.at(spot.point.x, spot.point.z);
    if (water) tell(e, `${Math.round(water.depth*100)} cm of water`, '', `Ground ${water.ground.toFixed(1)} m above sea level`);
    return;
  }
  const records = hit.object.userData.records ?? (await buildingIndex)[hit.object.name];
  const entry = records?.find(([end]) => hit.faceIndex < end);
  if (!entry) return;
  const [,source,id,height,method,year] = entry;
  track('building_info', { building: `${source} ${id}` });
  const measured = method === 'BLDG_HT' || method === 'mapped height';
  tell(e, height.toFixed(2) + ' m · ' + (measured ? 'Recorded height' : 'Estimated height'), strike?.describe(entry, hit.object) ?? '',
    [sourceNames[source] ?? source, year, id ? '#' + id : ''].filter(Boolean).join(' · '));
});
/** Show a few words beside a click. */
function tell(e, title, more, source) {
  info.querySelector('strong').textContent = title;
  info.querySelector('em').textContent = more;
  info.querySelector('span').textContent = source;
  info.hidden = false;
  info.style.left = Math.min(innerWidth-info.offsetWidth-12, e.clientX+10)+'px';
  const top = e.clientY - info.offsetHeight - 10;
  info.style.top = (top < 70 ? e.clientY + 12 : top)+'px';
}
controls.addEventListener('change',()=>{ info.hidden = true; });
const movementRay = new THREE.Ray();
const OBSTACLE = /^(building|greenhouse|parked_(paint|trim)|pylon_(steel|concrete)|water_bank|furniture_|street_(fixture|bark|cement|plaster|steel|yard_(bark|fence|plaster|fixture)))/;
const grass = growGrass(renderer, matchMedia('(pointer: coarse)').matches);
scene.add(grass.blades);
let traffic, birds, watering, wings; // Moving cars and people, the birds between them, the sprinklers and the butterflies, once they have arrived.
// The missile simulator has an address of its own (?game= is the old one), and the ordinary map never loads it.
const touch = matchMedia('(pointer: coarse)').matches;
if (/[?&](sim|game)=missile\b/.test(location.search)) {
  const [{ missileSimulator }, plan] = await Promise.all([import('./strike.js'), fetch('assets/shelters.json').then(r => r.json())]);
  strike = missileSimulator({ scene, camera, grass, plan, middle: () => controls.target, touch: matchMedia('(pointer: coarse)').matches, ground: (x, z) => ground(x, z),
    shade: shadows.refresh, muted: () => muted, calm: () => reducedMotion.matches, aerial: () => !walking,
    go: (place, ...view) => { (place === 'ruins' ? walks : views).set(place, view); visit(place); } });
  terrainReady.then(terrain => { if (terrain) strike.terrain(terrain); });
  const link = document.querySelector('#missile'); // Here the button leads back.
  link.href = '?';
  link.title = 'Back to the ordinary map';
  link.setAttribute('aria-label', link.title);
  link.setAttribute('aria-current', 'page');
}
let flood; // Rain on the village, once its surveyed ground is here.
if (!strike) Promise.all([fetch('assets/flood_ground.json').then(r => r.json()), terrainReady]).then(([terrain]) => {
  flood = floodSimulator({ scene, camera, terrain, ground, reflection, look(x, z) {
    if (x !== undefined) views.set('flood', [x, z, 0, 70, 60]);
    visit(x === undefined ? 'village' : 'flood');
  } });
  document.querySelector('#rain').hidden = false;
}).catch(error => console.warn('The flood simulator could not be loaded:', error));
const living = strike ? null : animals(terrainReady, heightAt); // The simulator keeps the plain ones.
const things = strike ? null : belongings(terrainReady, heightAt, reflection, touch);
const waving = strike ? null : flags();
if (living) scene.add(living.group, things.group, waving.group);
let tiles; // Loads the small pieces near the camera, when the map is packaged for the web (scripts/build_site.mjs).

/** Set up a mesh of the map, or of one of its tiles. */
function addToMap(node) {
  living?.clear(node);
  if (node.name.endsWith('_bark')) roundBark(node.geometry, !touch);
  if (/^(building_(metal|tower_steel)|street_(yard_)?(trim|fixture|steel|hardware)|street_cement)$/.test(node.name)) roundPipes(node.geometry);
  if (!touch && /^(building_wood|furniture_(wood|yard_items))$/.test(node.name)) boardGrain(node.geometry);
  things?.add(node);
  waving?.clear(node, heightAt);
  if (!touch && node.name.endsWith('_leaves')) leafCards(node.geometry);
  if (/^building_(window|glass)$/.test(node.name)) paneRooms(node);
  if (/^building_roof_(sand|white|slate)$/.test(node.name)) sheetRows(node.geometry);
  grass.add(node);
  node.receiveShadow = true;
  finishMaterial(node, reflection);
  strike?.add(node, node.userData.records ?? buildings[node.name]);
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
  await Promise.all([terrainReady, living?.ready, things?.ready]);
  buildings = await buildingIndex;
  scene.add(gltf.scene);
  gltf.scene.traverse(node => {
    if (!node.isMesh) return;
    addToMap(node);
    if (node.name === 'ground') {
      groundMeshes.push(node);
      // Keep the base terrain behind the fields and roads a few centimetres above it.
      Object.assign(node.material, {polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8});
    }
    if (node.material.map) node.material.map.anisotropy = touch ? 4 : 12;
    // Paint lies a few centimetres above the asphalt, too little for the depth buffer from afar.
    if (/^(road_paint|street_(yard_)?joint)/.test(node.name)) Object.assign(node.material, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  });
  crushStones(renderer, touch);
  drawRoadEdges(renderer, gltf.scene, touch);
  beam = cutBeam(gltf.scene.getObjectByName('street_yard_trim'), heightAt);
  scene.add(beam);
  plantTrees(scene, gltf.scene, await treePlaces);
  const probe = streetStart.clone().add(new THREE.Vector3(-3.5, 0, -10));
  probe.y = heightAt(probe.x, probe.z) + 1.35;
  streetEnvironment = streetReflection(renderer, gltf.scene, sky, sun, ambient, probe);
  for (const name of ["parked_paint", "parked_glass"]) {
    const material = gltf.scene.getObjectByName(name).material;
    material.envMap = reflection;
    material.roughness = name === "parked_glass" ? .06 : .16;
    material.envMapIntensity = name === "parked_glass" ? 1.5 : .85;
  }
  tiles = streamTiles(gltf.scene, heightAt, {
    prepare(mesh) {
      addToMap(mesh);
      if (OBSTACLE.test(mesh.name) && solid) things ? things.without(() => solid.ease([mesh])) : solid.ease([mesh]);
    },
    add: shadows.refresh,
    remove(meshes) {
      meshes.forEach(grass.remove);
      strike?.remove(meshes);
      things?.remove(meshes);
      for (const list of [mappedMeshes, solidBuildings]) list.splice(0, list.length, ...list.filter(mesh => !meshes.includes(mesh)));
      shadows.refresh();
    },
  });
  const opening = location.hash.slice(1) || (strike ? 'homes' : '');
  visit(opening, true);
  // Ask for every shader at once. Drawing asks for them one by one and waits for each, which made the first visit slow.
  // The place comes first, because the street has other lights than the air.
  if (renderDetail) renderDetail.prepare(scene);
  else renderer.compile(scene, camera);
  // The opening view is complete in the base. Other places may still lack large pieces.
  if (opening) await tiles?.around(camera.position);
  document.querySelector('#loading').classList.add('hidden');
  track('map_ready', { seconds: Math.round(performance.now()/1000) });
  strike?.ready();
  // The other view has another kind of fog, so it needs every shader anew. Ask for those now, or the first step into the street freezes.
  const { fog } = scene;
  scene.fog = walking ? new THREE.Fog('#add9f9') : new THREE.FogExp2('#add9f9');
  if (renderDetail) renderDetail.prepare(scene);
  else renderer.compile(scene, camera);
  scene.fog = fog;
  // The parked car and the traffic arrive once the map is on screen.
  await new Promise(resolve => setTimeout(resolve));
  if (!opening) {
    await parkCar();
    car.place(state, heightAt, lift, 0);
    placeCarShadow(state);
    sun.shadow.needsUpdate = true;
  }
  if (strike) return; // The missile simulator keeps its streets empty.
  const arriving = await startTraffic(gltf.scene, heightAt);
  scene.add(arriving.group);
  traffic = arriving;
  birds = sidewalkBirds(arriving.strolls, heightAt);
  watering = sprinklers(arriving.sprinklers, heightAt, sunlight);
  wings = butterflies(arriving.sprinklers, heightAt);
  scene.add(birds.group, watering.group, wings.mesh);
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
const corner = document.querySelector('#compass'), cornerMap = roundMap(corner);
const renderDetail = ambientDetail(renderer,camera,touch);
let dragging = false;
const keys = new Set();
let walking = false;
let placing = false; // The next click on the ground enters street view.
let glide = null; // Where the map buttons are turning or zooming the aerial camera to.
let flight = null;
let driving = false; // Driving is street view from behind the car, so walking is true as well.
let sounds = null;
let ears = null; // The sounds of the village, on foot and more faintly in the car.
const pace = new THREE.Vector3(), feet = stride(); // How fast one walks, and where in the step one is.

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
  hearVillage();
  pace.set(0, 0, 0);
  document.body.classList.toggle('walking', active);
  document.body.classList.toggle('driving', driving);
  speedometer.hidden = corner.hidden = !driving;
  controls.enabled = !active;
  camera.near = active ? .055 : .55;
  setLens();
  scene.fog = active ? new THREE.FogExp2('#add9f9', driving ? .0018 : .0022) : new THREE.Fog('#add9f9', 65, 1650);
  sun.intensity = active ? 5.3 : 4.65;
  ambient.intensity = active ? 2.02 : 1.5;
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

/** Browsers start sounds only once the visitor has clicked or typed, so this runs again at the next click. */
function hearVillage() {
  if (strike || !living) return; // The simulator has sounds of its own.
  if (!ears && walking && navigator.userActivation?.hasBeenActive !== false) {
    ears = villageSounds(living.dogs(), living.cats(), watering?.spots);
    ears.mute(muted);
  }
  ears?.on(walking);
}
for (const type of ['click', 'pointerup', 'keydown']) document.addEventListener(type, () => { if (walking && !ears) hearVillage(); });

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
const smoke = tyreSmoke();
let steaming = 0; // Seconds left.
const leaves = fallingLeaves(touch);
scene.add(leaves);
async function prepareCar() {
  car = await buildTerrano(streetEnvironment);
  car.traverse(({ material }) => {
    if (!/^(paint|glass)$/.test(material?.name)) return;
    material.envMap = reflection;
    mirrorStreet(material);
  });
  scene.add(car);
  const trees = await treePlaces;
  const trunks = Object.entries(trees).flatMap(([form, rows]) => form === 'bush' ? [] : rows.map(([x, , z]) => [x, z]));
  const obstacles = [], surfaces = [];
  scene.traverse(node => {
    if (!node.isMesh) return;
    if (/^(road_|street_(yard_)?(road|paving))/.test(node.name)) surfaces.push(node);
    if (OBSTACLE.test(node.name)) obstacles.push(node);
  });
  // Pieces that arrive from here on add themselves, see `prepare` above.
  lift = surfaceMap([], heightAt);
  solid = solidMap([], trunks, heightAt);
  things?.whole();
  const learn = () => Promise.all([lift.ease(surfaces), solid.ease(obstacles)]);
  await (things ? things.without(learn) : learn());
  skids = skidMarks(heightAt, lift);
  scene.add(skids, smoke);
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
  turns.budget = 300; // Someone is waiting.
  await parkCar().finally(() => { turns.budget = 7; });
  car.repair();
  steaming = 0;
  cornerMap.draw(renderer, scene);
  yaw = 0;
  pitch = -.045;
  chase = state.yaw;
  track('drive_start');
  setWalking(true, true);
}
/** Bins and other light things that the car runs into. */
function rollThings(delta) {
  if (!things || !solid) return;
  state.y = car.position.y;
  const knock = things.roll(delta, driving ? state : null, traffic?.cars.map(({ x, z, yaw, speed }) => ({ x, y: heightAt(x, z), z, yaw, speed })) ?? [], (x, z) => heightAt(x, z)+lift(x, z), solid);
  if (!knock) return;
  sounds?.clatter(knock);
  jolt = Math.max(jolt, reducedMotion.matches ? 0 : Math.min(.12, knock*.012));
}
const focus = new THREE.Vector3();
let chase = carStart.yaw; // Where the camera behind the car faces.
let clear = 6; // How far behind the car the camera has an open view.
let trailing = 0, jolt = 0; // The car's speed as the camera follows it, and how hard a knock still shakes it.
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
  drive(state, input, delta, (x, z) => solid(x, z) || traffic?.solid(x, z), paved ? 1 : OPEN_GROUND);
  for (const blow of state.blows) {
    car.dent(blow);
    if (blow.z < -2.4 && blow.force > 12) steaming = 45; // The radiator bursts, and is empty after so many seconds.
  }
  if (steaming > 0) smoke.steam(state, car.position.y+.88, Math.min(1, steaming/30), delta);
  steaming -= delta;
  smoke.tick(delta);
  skids.follow(state, input.handbrake, (wheel, at, slip, paved) => smoke.raise(wheel, at, heightAt(at.x, at.z) + lift(at.x, at.z), state, slip, paved, delta));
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
  cornerMap.turn(state.x, state.z, around, state.yaw);
  // Speed opens the lens, and the car pulls away from the camera when it accelerates.
  const calm = reducedMotion.matches, pace = Math.abs(state.speed);
  trailing += (state.speed - trailing) * (1 - Math.exp(-2.5*delta));
  jolt = Math.max(jolt*Math.exp(-7*delta), calm ? 0 : Math.min(.35, state.hit*.05));
  if (!calm) {
    setLens();
    camera.fov += 17*THREE.MathUtils.smoothstep(pace, 4, 42);
    camera.updateProjectionMatrix();
  }
  const distance = 6.2 + pace*(calm ? .06 : .02) + (calm ? 0 : THREE.MathUtils.clamp((state.speed-trailing)*.16, -1, 1.6));
  focus.set(state.x - 1.2*Math.sin(state.yaw), car.position.y + 1.25, state.z - 1.2*Math.cos(state.yaw));
  camera.position.set(Math.sin(around)*Math.cos(rise), Math.sin(rise), Math.cos(around)*Math.cos(rise));
  // A wall never comes between the camera and the car. The camera moves in at once and back out slowly.
  movementRay.set(focus, camera.position);
  const open = meets(solidBuildings, movementRay, distance+.4).reduce((least, { object, point }) =>
    /^(building|greenhouse|street_(cement|plaster|yard_(fence|plaster)))/.test(object.name) ? Math.min(least, point.distanceTo(focus)-.4) : least, distance);
  clear = Math.max(1.7, Math.min(open, clear + (distance-clear)*(1-Math.exp(-2.5*delta))));
  camera.position.multiplyScalar(clear).add(focus);
  camera.position.y = Math.max(camera.position.y, heightAt(camera.position.x, camera.position.z) + .6);
  camera.lookAt(focus);
  // Rough ground and knocks shake the camera a little.
  const shake = jolt + (calm || paved ? 0 : Math.min(.02, pace*.0012)), beat = clock.elapsedTime*31;
  camera.position.y += shake*Math.sin(beat);
  camera.rotateZ(shake*.12*Math.sin(beat*.73));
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
  ears?.mute(on);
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
  if (walking && event.code === 'KeyM' && !event.repeat) setMuted(!muted);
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
/** Draw fewer pixels on a phone or computer that cannot keep up. */
function easeLoad(delta) {
  frameTime += (delta-frameTime)*.04;
  const sharp = renderer.getPixelRatio();
  if (frameTime < (sharp > 1.3 ? 1/40 : 1/28) || sharp <= 1) return; // The finest pixels go first, a smooth picture matters more.
  renderer.setPixelRatio(Math.max(1, sharp-.25));
  frameTime = 1/60; // Give the new size time to show its effect.
}

/** Can one walk this many metres that way? */
function free(way, distance) {
  movementRay.set(camera.position, way);
  movementRay.origin.y -= .92;
  const ahead = distance + .45;
  return meets(solidBuildings, movementRay, distance + .65).every(hit => strike?.open(hit))
    && !traffic?.solid(camera.position.x + way.x*ahead, camera.position.z + way.z*ahead);
}

let trafficNear = false, shadeTime = 0;
/** Cars and people give way to the Terrano, and to whoever walks in street view. */
function moveTraffic(delta) {
  if (!traffic) return;
  const { x, z } = camera.position;
  const player = walking && !driving ? { x, z, yaw, ahead: .3, behind: .3, half: .3 } : car && { ...TERRANO, x: state.x, z: state.z, yaw: state.yaw, speed: driving ? state.speed : 0 };
  // Their shadows move with them, 60 times a second at most and 30 when they are not close. From high up they are a few pixels long, so four times is enough.
  const shaded = sun.shadow.camera.right, reach = touch ? Math.min(30, shaded) : shaded;
  const moved = traffic.update(delta, sun.target.position, player, !reducedMotion.matches, reach, solid, lift);
  const flutter = birds.update(delta, camera, !reducedMotion.matches, [
    ...traffic.cars.filter(one => one.speed > 0).map(({ x, z }) => ({ x, z, reach: 3.4 })), ...traffic.walkers.map(({ x, z }) => ({ x, z, reach: 1.5 })),
    ...driving ? [{ x: state.x, z: state.z, reach: 5 }] : []]);
  for (const one of birds.flown) ears?.fly(one);
  // The Terrano glances off before they quite touch.
  const blow = driving && state.blows?.reduce((most, one) => one.force > most.force ? one : most, { force: 1.5 });
  const crash = blow?.nx !== undefined && { half: TERRANO.half+.4, ahead: TERRANO.ahead+.5, behind: TERRANO.behind+.5, x: state.x, z: state.z, yaw: state.yaw };
  for (const one of traffic.cars) {
    if (crash && touches(one, crash)) {
      const s = Math.sin(state.yaw), c = Math.cos(state.yaw); // Both feel the same blow, each from its own side.
      traffic.strike(one, { x: state.x+blow.x*c+blow.z*s, z: state.z-blow.x*s+blow.z*c, nx: -blow.nx*c-blow.nz*s, nz: blow.nx*s-blow.nz*c, force: blow.force });
      if (!one.sore) one.honk = 2;
    }
    one.sore = Math.max(0, (one.sore ?? 0)-delta);
    if (!one.honk) continue;
    ears?.honk(one, one.honk > 1);
    one.sore = 2;
    one.honk = 0;
  }
  shadeTime += delta;
  watering.update(delta, camera, !reducedMotion.matches);
  wings.update(delta, camera, !reducedMotion.matches);
  if ((moved || flutter) && shadeTime > (shaded > 250 ? .25 : driving || traffic.near(camera.position, 16) ? .015 : .03)) {
    sun.shadow.needsUpdate = true;
    shadeTime = 0;
  }
  trafficNear = traffic.near(camera.position, 70);
}

function render() {
  requestAnimationFrame(render);
  const delta = Math.min(clock.getDelta(), 0.05);
  if (document.querySelector('#loading.hidden')) easeLoad(delta);
  if (!reducedMotion.matches) poolTime.value += delta;
  if (driving) {
    followCar(delta);
    updateSun();
  } else if (walking) {
    const forward = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
    const side = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    if (forward || side) info.hidden = true;
    const wish = new THREE.Vector3(side, 0, -forward).normalize().multiplyScalar(keys.has('ShiftLeft') || keys.has('ShiftRight') ? 8 : 3.5).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    pace.lerp(wish, 1-Math.exp(-11*delta)); // Nobody starts or stops at once.
    const speed = pace.length();
    if (speed > .05) {
      // Someone who walks into a wall at an angle slides along it.
      const ways = [pace, new THREE.Vector3(pace.x, 0, 0), new THREE.Vector3(0, 0, pace.z)];
      const way = ways.find(way => way.length() > .3*speed && free(way.clone().normalize(), way.length()*delta));
      if (way) {
        const distance = way.length()*delta;
        cover(distance);
        camera.position.x = THREE.MathUtils.clamp(camera.position.x + way.x*delta, -1290, 1290);
        camera.position.z = THREE.MathUtils.clamp(camera.position.z + way.z*delta, -1290, 1290);
        if (feet.walk(distance, speed)) ears?.step(!!lift && lift(camera.position.x, camera.position.z) > .04, speed > 5);
      } else pace.set(0, 0, 0);
    }
    // The eyes are lowest when a foot comes down.
    const bob = reducedMotion.matches ? 0 : -.016*Math.min(1, speed/3.5)*(speed > 5 ? 1.8 : 1)*Math.cos(2*Math.PI*feet.along);
    camera.position.y = heightAt(camera.position.x, camera.position.z) + 1.8 + bob;
    if (camera.position.distanceTo(sun.target.position) > 6) updateSun();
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
  const aloft = sky.material.uniforms.aerial.value = walking ? 0 : THREE.MathUtils.smoothstep(camera.position.y, 35, 620);
  if (!walking) {
    // From high up the shade is too small to read unless it is deeper.
    sun.intensity = 4.65 + .7*aloft;
    ambient.intensity = 1.5 - .52*aloft;
    // Air between the eye and the far side of the village. Extend visibility as we climb.
    scene.fog.near = 40 + 1.1 * camera.position.y;
    scene.fog.far = 1500 + 5.5 * camera.position.y;
  }
  strike?.update(delta);
  flood?.update(!walking);
  moveTraffic(delta);
  living?.update(delta, camera, reducedMotion.matches);
  rollThings(delta);
  things?.update(camera, reducedMotion.matches);
  if (ears && walking) {
    camera.getWorldDirection(focus);
    ears.update(delta, { ...camera.position, yaw: Math.atan2(-focus.x, -focus.z) }, poolTime.value, traffic?.cars ?? [], driving);
  }
  tiles?.update(camera.position, trafficNear ? traffic.pictures : []);
  grass.update(camera, walking);
  flySwifts(clock.elapsedTime, camera, !reducedMotion.matches);
  sky.position.copy(camera.position);
  leaves.visible = walking && !reducedMotion.matches;
  if (leaves.visible) leaves.update(delta, camera, heightAt(camera.position.x, camera.position.z));
  if (renderDetail) renderDetail(scene, driving ? car : null, !reducedMotion.matches);
  else renderer.render(scene, camera);
}
render();
function fitScreen() {
  setLens();
  renderer.setPixelRatio(Math.min(renderer.getPixelRatio(), sharpness()));
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', fitScreen);
// Safari on a sideways phone widens the page after loading without a resize event.
new ResizeObserver(fitScreen).observe(document.documentElement);
