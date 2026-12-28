// Streams the packaged map: small pieces and large pictures are in memory only around the camera.
// scripts/build_site.mjs writes the files and describes them in the scene's extras.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { bit } from './turns.js';

const AT_ONCE = 6;
const SHARP = 70; // Metres. Beyond this the small pictures have more detail than the screen can show.
const KEEP = 1.3; // Let go at this many times the loading distance, so that a step back loads nothing.
const RETRY = 5000; // Milliseconds.

/** Returns undefined for a map in one piece. */
export function streamTiles(map, heightAt, { prepare, add, remove }) {
  const { rings, always = [] } = map.userData;
  if (!rings) return;
  MeshoptDecoder.useWorkers?.(2);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const sources = new Map(), pictures = new Map();
  map.traverse(node => {
    if (!node.isMesh) return;
    sources.set(node.name, node.material);
    if (node.geometry.attributes._grow) growCards(node.material, rings.filter(ring => ring.sparse));
    for (const value of Object.values(node.material)) if (value?.isTexture && value.name.startsWith('stream_')) {
      if (!pictures.has(value.name)) pictures.set(value.name, { textures: new Set(), small: value.source.data, wanted: false });
      pictures.get(value.name).textures.add(value);
    }
  });

  const tiles = rings.flatMap(({ near, cell, cells }, ring) => Object.entries(cells).map(([key, { textures, tile }]) => {
    const [x, z] = key.split(',').map(n => n*cell), y = heightAt(x+cell/2, z+cell/2);
    const box = new THREE.Box3(new THREE.Vector3(x, y-4, z), new THREE.Vector3(x+cell, y+10, z+cell));
    return { url: tile && `assets/tiles/${ring}/${key}.glb`, near, box, textures, meshes: null, loading: false, retry: 0, distance: Infinity };
  }));

  async function show(tile, gltf) {
    const meshes = [];
    gltf.scene.traverse(node => { if (node.isMesh) meshes.push(node); });
    for (const mesh of meshes) {
      const ready = () => {
        mesh.material.dispose();
        mesh.material = sources.get(mesh.name);
        map.add(mesh);
        prepare(mesh);
      };
      if (waiting) ready();
      else await bit(ready);
    }
    tile.meshes = meshes;
    add(meshes);
  }
  function drop(tile) {
    map.remove(...tile.meshes);
    remove(tile.meshes);
    for (const mesh of tile.meshes) mesh.geometry.dispose();
    tile.meshes = null;
  }
  async function load(tile) {
    tile.loading = true;
    try {
      const gltf = await loader.loadAsync(tile.url);
      if (tile.distance < tile.near*KEEP) await show(tile, gltf);
    } catch (error) {
      console.warn('A part of the map could not be loaded, trying again soon:', error);
      tile.retry = performance.now()+RETRY;
    }
    tile.loading = false;
    moved = true;
  }

  function swap(picture, image) {
    for (const texture of picture.textures) texture.dispose(); // The size changes, so the GPU needs a new texture.
    for (const texture of picture.textures) {
      texture.source.data = image;
      texture.needsUpdate = true;
    }
  }
  async function sharpen(name, picture) {
    picture.loading = true;
    try {
      const response = await fetch(`assets/textures/${name}.webp`);
      if (!response.ok) throw new Error(response.status);
      const image = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      if (picture.wanted) swap(picture, picture.full = image);
      else image.close();
    } catch (error) {
      console.warn('A picture of the map could not be loaded, trying again soon:', error);
      picture.retry = performance.now()+RETRY;
    }
    picture.loading = false;
    moved = true;
  }

  const last = new THREE.Vector3(Infinity, 0, 0);
  let moved = true, checked = 0, waiting = false; // While the loading screen is up, large pieces go first.
  /** extra: names of pictures that something else near the camera needs, too. */
  function update(position, extra = []) {
    const now = performance.now();
    if (!moved && position.distanceTo(last) < 4 && now-checked < 1000) return;
    moved = false;
    checked = now;
    last.copy(position);
    const wanted = new Set([...always, ...extra]);
    for (const tile of tiles) {
      tile.distance = tile.box.distanceToPoint(position);
      if (tile.distance < SHARP) tile.textures.forEach(name => wanted.add(name));
      else if (tile.distance < SHARP*KEEP) tile.textures.forEach(name => pictures.get(name).full && wanted.add(name));
      if (tile.meshes && tile.distance > tile.near*KEEP) drop(tile);
    }
    let free = AT_ONCE-tiles.filter(tile => tile.loading).length;
    for (const tile of missing().filter(tile => !tile.loading && now > tile.retry).sort((a, b) => waiting && b.near-a.near || a.distance-b.distance).slice(0, Math.max(0, free))) load(tile);
    for (const [name, picture] of pictures) {
      picture.wanted = wanted.has(name);
      if (picture.wanted && !picture.full && !picture.loading && now > (picture.retry ?? 0)) sharpen(name, picture);
      if (!picture.wanted && picture.full) {
        swap(picture, picture.small);
        picture.full.close();
        picture.full = null;
      }
    }
  }
  const missing = () => tiles.filter(tile => tile.url && !tile.meshes && tile.distance < tile.near);

  /** Wait until the large pieces around a place are there, but not for long on a slow connection. From high up more is in view. */
  async function around(position) {
    const start = performance.now();
    waiting = true;
    do {
      update(position);
      await new Promise(resolve => setTimeout(resolve, 50));
    } while (performance.now()-start < 15000
      && missing().some(tile => tile.near === rings.at(-1).near && tile.distance < Math.max(300, position.y*1.3)));
    waiting = false;
  }
  return { update, around, tiles, pictures };
}

const GROWTH = .45;
/** Beyond each ring only some leaf cards are drawn. Grow them with distance, so that a hedge stays as dense.
    Neighbouring cards overlap, so they need less than the area of the cards left out. */
function growCards(material, rings) {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  let before = 1;
  const steps = rings.map(({ near, sparse }) => {
    const gain = sparse**GROWTH-before;
    before += gain;
    return `${gain.toFixed(3)}*smoothstep(${(near*.82).toFixed(1)},${near.toFixed(1)},far)`;
  });
  material.customProgramCacheKey = () => 'grow-' + key;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.vertexShader = 'attribute vec3 _grow;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float far = distance(cameraPosition, (modelMatrix*vec4(position,1.)).xyz);
      transformed += _grow*(${steps.join('+')});`);
  };
}
