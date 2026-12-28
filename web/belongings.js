// Bicycles, vegetable beds, sofas, sheds, washing and the other things in the gardens. Near the visitor detailed models stand in for
// the plain ones of the map, which stay for the distance. The models and places come from belongings.py.
// What hangs on the walls of the homes, from fittings.py, has no plain ones and is drawn as far as one can make it out.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { grain } from './daylight.js';
import { LIGHT, body, bump, ram, tumble } from './loose.js';

const CELL = 4, CLOTHS = ['#e3d5b9', '#49718d', '#b2583b'].map(colour => new THREE.Color(colour)); // As FABRICS in gardens.py.
const isPlain = ({ name }) => /^(furniture_|street_yard_(trim|fence|wire|decor|fixture)$)/.test(name);
const cell = (x, z) => Math.floor(x/CELL)*65536+Math.floor(z/CELL);
const time = { value: 0 }, middle = new THREE.Vector3();

/** What a part is made of is in the alpha of its colour, numbered as in belongings.py. */
function matter(material) {
  material.onBeforeCompile = shader => {
    shader.uniforms.grain = { value: grain };
    shader.uniforms.time = time;
    // Cushions, washing and rocks have the colour of their place, everything else its own.
    shader.vertexShader = 'varying vec2 sheet; varying vec3 place, side; varying float above, own; uniform float time;\n' + shader.vertexShader
      .replace('#include <color_vertex>', 'vColor = color;\n#ifdef USE_INSTANCING_COLOR\nif (color.a > .43) vColor.rgb = color.rgb*instanceColor;\n#endif')
      .replace('#include <begin_vertex>', `
      #include <begin_vertex>
      sheet = uv;
      above = position.y;
      place = position;
      side = abs(normal);
      own = fract(dot(instanceMatrix[3].xz,vec2(.137,.219)));
      if (color.a > .58 && color.a < .62) { // Washing in the wind
        float free = max(0.,1.-position.y), turn = time*1.5+own*40.+instanceMatrix[3].x*.4;
        transformed.z += free*(.09*sin(turn)+.05*sin(turn*1.9+position.x*4.-free*3.)+.07);
        transformed.y += free*free*.02*sin(turn*2.);
      }`);
    shader.fragmentShader = 'varying vec2 sheet; varying vec3 place, side; varying float above, own; uniform sampler2D grain;\n#define DOT(p) (texture2D(grain,p).r-.5)\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        int made = int(vColor.a*20.+.5);
        vec3 tone = vColor.rgb;
        vec2 at = sheet+own*7.;
        float broad = DOT(at*.9), fine = DOT(at*9.), wear = 0.;
        if (made == 1) { // Wood, greyed by the sun
          float line = DOT(at*vec2(.17,4.))+.8*DOT(at*vec2(.5,13.));
          tone *= 1.+1.5*line+.3*broad;
          tone = mix(tone,vec3(dot(tone,vec3(.34,.5,.16)))*vec3(1.06,1.,.92),.22+.3*own+.5*broad);
        } else if (made == 7) { // The sawn end of a log
          float r = length(sheet), turn = atan(sheet.y,sheet.x);
          tone *= (.93+.10*sin((r+.004*DOT(vec2(turn*.2,own)))*620.))*(1.-.35*smoothstep(.012,.0,abs(sin(turn*1.5+own*9.))*r+.001*r));
          tone = mix(tone,vec3(.05,.032,.02),smoothstep(.049,.054,r));
        } else if (made == 8) { // Bark
          float ridge = 1.1*DOT(at*vec2(.16,1.1))+.8*DOT(at*vec2(.5,3.4))+.35*DOT(at*vec2(1.6,11.));
          tone *= (1.+1.1*ridge+.5*DOT(at*.24))*vec3(1.07,1.,.86);
          tone = mix(tone,vec3(.10,.115,.05),smoothstep(.10,.34,DOT(at*.33+.4))*.35); // Moss and dust of the shade
        } else if (made == 3) tone *= 1.+1.1*broad+1.3*fine+.9*DOT(at*31.);
        else if (made == 4) { // Leaves have a pale rib
          tone *= 1.+.5*smoothstep(.10,.0,abs(sheet.y-.5))*step(sheet.x,1.);
          tone = mix(tone,vec3(dot(tone,vec3(.3,.6,.1))),.18)*(.86+.3*sheet.x);
        } else if (made == 9) { // Cloth that has been in the sun and the rain
          tone = mix(tone,vec3(dot(tone,vec3(.3,.55,.15)))*1.1,clamp(.08+.35*broad+.12*own,0.,1.));
          tone *= 1.+.22*fine+.12*DOT(at*3.)+.10*sin(sheet.x*1400.)*sin(sheet.y*1400.)*smoothstep(.003,.0,fwidth(sheet.x));
        } else if (made == 10) { // Painted boards, peeling a little
          float line = DOT(at*vec2(.17,4.))+.8*DOT(at*vec2(.5,13.));
          tone *= 1.+.35*line+.22*broad;
          tone = mix(tone,vec3(.20,.16,.12),smoothstep(.10,.40,broad+.35*line)*.45);
        } else if (made == 11) { // Limestone
          vec3 from = side/(side.x+side.y+side.z), p = place+own*7.;
          #define ROCK(s) (from.x*DOT(p.zy*s)+from.y*DOT(p.xz*s)+from.z*DOT(p.xy*s))
          float large = ROCK(.33), small = ROCK(1.7), pits = ROCK(6.);
          tone *= 1.35+1.3*large+1.2*small+.9*pits;
          tone = mix(tone,vec3(.21,.20,.17),smoothstep(.02,.22,large+.6*small)*.55*from.y); // Lichen
          tone = mix(tone,vec3(.36,.24,.13),smoothstep(.30,.0,place.y+.5*large)*.45);
        } else if (made == 12) tone *= 1.+.12*fine+.08*sin(sheet.x*1400.)*sin(sheet.y*1400.)*smoothstep(.003,.0,fwidth(sheet.x));
        else if (made == 13) tone *= .97+.22*broad+.12*fine;
        else if (made == 6) tone *= 1.+.35*fine+.10*sin(sheet.x*900.)*sin(sheet.y*900.)*smoothstep(.004,.0,fwidth(sheet.x));
        else tone *= 1.+.16*broad+.10*fine;
        if (made != 4 && made != 3 && made < 11) { // Splashed earth on the feet
          wear = smoothstep(.09,.0,above)*smoothstep(-.25,.25,broad+fine);
          tone = mix(tone,vec3(.17,.125,.08),.5*wear);
        }
        diffuseColor.rgb = tone;`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = made == 0 ? .42 : made == 2 ? .34 : made == 4 ? .6 : made == 5 ? .72 : made == 13 ? .5 : .92;
        roughnessFactor = min(1.,roughnessFactor+.4*wear+.25*fine);`)
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = made == 2 ? .82*(1.-wear) : 0.;')
      // The sky only shines in smooth things. The lamps of the scene already light everything, as they do the plain ones.
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\niblIrradiance = vec3(0.);')
      // A leaf is lit from above on both sides, and lets some light through.
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nif (made == 4 && !gl_FrontFacing) normal = -normal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif (made == 4) totalEmissiveRadiance += tone*.10;');
  };
  return material;
}

export function belongings(terrain, heightAt, reflection, touch) {
  const NEAR = touch ? 18 : 32; // Metres. From farther away the plain ones look the same.
  const group = new THREE.Group(), kinds = new Map(), all = [], light = [], cells = new Map();
  const seen = new THREE.Vector3(Infinity), changed = new Set();

  const load = name => [fetch(`assets/${name}.json`).then(response => response.json()), new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`assets/${name}.glb`)];
  const ready = Promise.all([...load('belongings'), ...load('fittings'), terrain]).then(([{ sizes, places }, { scene: models }, { reach: far, places: hung }, { scene: more }]) => {
    models.add(more);
    const solid = matter(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, envMap: reflection, envMapIntensity: .8 }));
    const clear = new THREE.MeshStandardMaterial({ color: '#cfe6df', transparent: true, opacity: .26, roughness: .12, side: THREE.DoubleSide, depthWrite: false });
    for (const [name, list] of Object.entries({ ...places, ...hung })) {
      const kind = { shown: new Set(), meshes: [] };
      kinds.set(name, kind);
      for (const [part, material] of [[name, solid], [`${name}_clear`, clear]]) {
        const model = models.getObjectByName(part);
        if (!model) continue;
        const mesh = new THREE.InstancedMesh(model.geometry, material, list.length);
        Object.assign(mesh, { name: part, count: 0, receiveShadow: true, castShadow: material === solid });
        kind.meshes.push(mesh);
        group.add(mesh);
      }
      const [w, h, d, from, known] = sizes[name] ?? [1, 1, 1], seenFrom = far[name] && far[name]*(touch ? .6 : 1);
      for (const [x, y, z, turn, colour, floor, size = 1] of list) {
        const [wide, high, deep] = size.length ? size : [size, size, size], level = floor === 1;
        const c = Math.cos(turn), s = Math.sin(turn), cloth = CLOTHS[colour] ?? (colour && new THREE.Color(colour));
        const item = { x, y, z, c, s, w: w*wide/2+.03, h: h*high+.15, d: d*deep/2+.03, from, known, kind, cloth, parts: new Set(), near: false, seenFrom };
        const height = (across, along) => heightAt(x+c*across+s*along, z-s*across+c*along);
        // Upright on a slope, with each foot on the ground. On a terrace the floor is level (1).
        const a = level ? 0 : (height(w/2, 0)-height(-w/2, 0))/w, b = level ? 0 : (height(0, d/2)-height(0, -d/2))/d;
        item.matrix = new THREE.Matrix4().set(c, 0, s, x, a, 1, b, floor ? y : heightAt(x, z)+.037, -s, 0, c, z, 0, 0, 0, 1).scale(new THREE.Vector3(wide, high, deep));
        all.push(item);
        if (seenFrom) continue;
        if (LIGHT[name]) {
          Object.assign(item, { name, turn, size: [w*wide, h*high, d*deep], scale: new THREE.Vector3(wide, high, deep) });
          light.push(item);
        }
        const reach = Math.hypot(item.w, item.d);
        for (let i = Math.floor((x-reach)/CELL); i <= (x+reach)/CELL; i++) for (let j = Math.floor((z-reach)/CELL); j <= (z+reach)/CELL; j++) {
          const key = i*65536+j;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(item);
        }
      }
    }
  });

  /** Whose triangle this is. The street has other things above and below, so there the height counts too, and some
   *  are known by their colours (red to green and green to blue) or by how high they lie over the ground.
   *  Of two that could have it, the smaller and nearer: the cup and not the table. */
  function owner(name, x, y, z, tint) {
    let best, least = Infinity;
    for (const item of cells.get(cell(x, z)) ?? []) {
      const { c, s, w, h, d, from, known } = item, u = Math.abs(c*(x-item.x)-s*(z-item.z))/w, v = Math.abs(s*(x-item.x)+c*(z-item.z))/d;
      if (u > 1 || v > 1) continue;
      const size = known ? 0 : w*d*(.2+Math.max(u, v));
      if (size >= least) continue;
      if (from ? !from.includes(name) || y < item.y-(known ? 3 : .3) || y > item.y+h : !name.startsWith('furniture_')) continue;
      if (known?.some ? !known.some(([red, blue]) => Math.abs(tint[0]/red-1) < .05 && Math.abs(tint[1]/blue-1) < .05) : known && Math.abs(y-heightAt(x, z)-known) > .015) continue;
      best = item;
      least = size;
    }
    return best;
  }
  /** Draw the plain triangles of an item, or not. */
  function plain({ geometry, start, indices }, visible) {
    const { index } = geometry;
    if (visible) index.array.set(indices, start);
    else index.array.fill(0, start, start+indices.length);
    index.addUpdateRange(start, indices.length);
    index.needsUpdate = true;
  }
  function show(item, near) {
    item.near = near;
    item.kind.shown[near ? 'add' : 'delete'](item);
    changed.add(item.kind);
    for (const part of item.parts) plain(part, !near && !item.loose);
  }

  /** The body of a light thing, made when something first comes near it. */
  const solidity = item => item.body ??= body({ x: item.x, y: item.matrix.elements[13], z: item.z, turn: item.turn }, item.size, LIGHT[item.name]);

  return {
    group, ready,
    /** Do something while nothing light is in the map, so that the car does not take it for a wall. */
    without(job) {
      for (const item of light) for (const part of item.parts) plain(part, false);
      const done = job();
      for (const item of light) if (!item.near && !item.loose) for (const part of item.parts) plain(part, true);
      return done;
    },
    /** Move what the car hits, and what still rolls. Returns the hardest knock in m/s. car is null for someone on foot.
     *  The traffic only pushes aside what already lies about. */
    roll(dt, car, traffic, groundAt, solid) {
      let hardest = 0;
      for (const item of light) {
        if (car && item.near && Math.abs((item.body?.place.x ?? item.x)-car.x) < 6 && Math.abs((item.body?.place.z ?? item.z)-car.z) < 6) {
          const knock = ram(solidity(item), car, solid);
          if (knock) item.loose = true;
          hardest = Math.max(hardest, knock);
        }
        if (!item.loose) continue;
        for (const other of traffic) if (Math.abs(item.x-other.x) < 6 && Math.abs(item.z-other.z) < 6) ram(item.body, { ...other, side: 0, turn: 0 }, solid);
        if (item.body.asleep) continue;
        const { place, pose, reach } = item.body;
        tumble(item.body, dt, groundAt, solid);
        for (const other of light) {
          if (other === item || !other.near || Math.hypot((other.body?.place.x ?? other.x)-place.x, (other.body?.place.z ?? other.z)-place.z) > reach+1) continue;
          if (bump(item.body, solidity(other))) other.loose = true;
        }
        item.x = place.x;
        item.z = place.z;
        item.y = place.y-item.size[1]/2;
        item.matrix.compose(middle.set(0, -item.size[1]/2, 0).applyQuaternion(pose).add(place), pose, item.scale);
        changed.add(item.kind);
      }
      return hardest;
    },
    /** Learn which triangles of a piece of the map belong to which item. */
    add(node) {
      if (!isPlain(node)) return;
      const { geometry } = node, { index, attributes: { position, color } } = geometry, sorted = new Map();
      for (let i = 0; i < index.count; i += 3) {
        const corners = [0, 1, 2].map(k => index.getX(i+k));
        const [x, y, z] = ['getX', 'getY', 'getZ'].map(get => corners.reduce((sum, v) => sum+position[get](v)/3, 0));
        const tint = color && [color.getX(corners[0])/color.getY(corners[0]), color.getY(corners[0])/color.getZ(corners[0])]; // Red to green, green to blue
        const item = owner(node.name, x, y, z, tint);
        if (!sorted.has(item)) sorted.set(item, []);
        sorted.get(item).push(...corners);
      }
      const joined = new Uint32Array(index.count);
      let start = 0;
      for (const [item, indices] of sorted) {
        joined.set(indices, start);
        item?.parts.add({ geometry, start, indices });
        start += indices.length;
      }
      geometry.setIndex(new THREE.BufferAttribute(joined, 1));
      seen.x = Infinity;
    },
    remove(meshes) {
      const gone = new Set(meshes.filter(isPlain).map(mesh => mesh.geometry));
      if (gone.size) for (const item of all) for (const part of item.parts) if (gone.has(part.geometry)) item.parts.delete(part);
    },
    /** The plain ones again, all of them, until the next frame. The car learns from them where it cannot drive. */
    whole() {
      for (const item of all) if (item.near) show(item, false);
      seen.x = Infinity;
    },
    update({ position }, still) {
      if (!still) time.value = performance.now()/1000;
      const moved = seen.distanceToSquared(position) >= .6;
      if (moved) seen.copy(position);
      if (moved) for (const item of all) {
        const away = Math.hypot(position.x-item.x, position.y-item.y, position.z-item.z);
        // A little later out than in, so that nobody sees one change to and fro.
        const near = item.loose || (item.seenFrom || item.parts.size > 0) && away < (item.seenFrom ?? NEAR)*(item.near ? 1.1 : 1);
        if (near !== item.near) show(item, near);
        else if (near && item.parts.size !== item.hidden) for (const part of item.parts) plain(part, false);
        item.hidden = near ? item.parts.size : 0;
      }
      for (const { shown, meshes } of changed) for (const mesh of meshes) {
        let i = 0;
        for (const item of shown) {
          if (item.cloth) mesh.setColorAt(i, item.cloth);
          mesh.setMatrixAt(i++, item.matrix);
        }
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        Object.assign(mesh, { count: i, visible: i > 0, boundingSphere: null });
        mesh.instanceMatrix.needsUpdate = true;
      }
      changed.clear();
    },
  };
}
