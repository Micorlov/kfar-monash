// The dogs in the gardens, the street cats and the horses of the stables: they breathe, move their tails and look at whoever comes near.
// The models and places come from animals.py, the places of the cats from traffic.py.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { contactShade } from './contact.js';

// Neck from and to, and where the tail starts, as POSES, CATS and HORSES in animals.py. Then how far the head turns.
const POSES = {
  stand: [[0, .465, .215], [0, .6, .335], [0, .505, -.275], 1.15],
  sit: [[0, .435, .085], [0, .57, .15], [0, .08, -.235], 1.15],
  lie: [[0, .205, .185], [0, .325, .27], [0, .085, -.29], 1.15],
  cat_stand: [[0, .225, .125], [0, .275, .18], [0, .24, -.175], 1.2],
  cat_sit: [[0, .245, .045], [0, .3, .072], [0, .045, -.145], 1.3],
  cat_lie: [[0, .12, .11], [0, .16, .143], [0, .045, -.17], 1.2],
  horse: [[0, 1.24, .54], [0, 1.93, 1.06], [0, 1.36, -.86], .75],
  graze: [[0, 1.2, .56], [0, .66, 1.2], [0, 1.36, -.86], .3],
};
// Coat, dark hair and markings.
const DOGS = [['#a8713a', '#3a2415'], ['#c9a978', '#6b4a2a'], ['#7d4526', '#26150d'], ['#a8713a', '#1d1511'], ['#4a403a', '#231e1b']];
// Bars darker than the coat, and what is white on a cat with white.
const CATS = [['#8f7f68', '#4a3d2f'], ['#c27a38', '#8a4a1b', '#ead9c0'], ['#1f1c1b', '#121010', '#1f1c1b'], ['#8d8b88', '#5a5856'], ['#b08a5e', '#6a4a30', '#b08a5e'], ['#d9d2c6', '#2a2523', '#ece6dc'], ['#6f6353', '#3c3127', '#6f6353']];
const HORSES = {
  white: ['#cfc8ba', '#8f887c', '#cfc8ba'], bay: ['#6a3a1e', '#17110e', '#cdc4b4'], chestnut: ['#8d4d27', '#6b361a', '#d5ccbc'],
  cream: ['#c79d62', '#dccfb4', '#e2d8c4'], black: ['#2a2422', '#171312', '#2a2422'],
};
const FUR = 7, NOTICE = 9, FINE = 14; // Metres within which hair, a look at the visitor and the fine model show. A horse is seen from twice as far.
const LAYERS = 14;

const MOVE = `
  uniform vec4 gaze; // Turn and nod of the head, seconds, how glad it is.
  uniform vec3 neckFrom, neckTo, tailFrom, manner; // Its size, how far and how fast the tail goes.
  mat2 turned(float a) { float s = sin(a), c = cos(a); return mat2(c,-s,s,c); }
  void alive(inout vec3 p, inout vec3 n) {
    vec3 neck = neckTo-neckFrom;
    float head = smoothstep(.05,1.,dot(p-neckFrom,neck)/dot(neck,neck))*smoothstep(-.06,.1,p.z-neckFrom.z);
    float tail = color.a > .4 ? 2.-2.*color.a : 0.;
    p += n*.0035*manner.x*sin(gaze.z*2.3/manner.x)*(1.-head)*step(.4,color.a)*smoothstep(.3,.6,p.y/manner.x/.55);
    float wag = tail*(.12+manner.y*gaze.w)*sin(gaze.z*manner.z-tail*1.1);
    mat2 swing = turned(wag), turn = turned(gaze.x*head), nod = turned(gaze.y*head);
    p.xz = swing*(p.xz-tailFrom.xz)+tailFrom.xz; n.xz = swing*n.xz;
    vec3 pivot = mix(neckFrom,neckTo,.6);
    p.yz = nod*(p.yz-pivot.yz)+pivot.yz; n.yz = nod*n.yz;
    p.xz = turn*(p.xz-pivot.xz)+pivot.xz; n.xz = turn*n.xz;
  }`;

/** One animal's skin, hair or shadow. They share the uniforms that move it. */
function living(material, uniforms, kind) {
  material.customProgramCacheKey = () => 'animal-'+kind;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    const shade = kind === 'shade', hair = kind === 'hair';
    shader.vertexShader = (shade ? 'attribute vec4 color;\n' : 'varying vec3 rest, restFace; varying float tip;\n') + shader.vertexShader
      .replace('#include <common>', '#include <common>\n'+MOVE)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vec3 lively = position;
        alive(lively,objectNormal);`)
      .replace('#include <begin_vertex>', shade ? `vec3 transformed = position, face_ = normal;
        alive(transformed,face_);` : `vec3 transformed = lively;
        rest = position; restFace = normal; tip = 0.;` + (hair ? `
        tip = (float(gl_InstanceID)+1.)/${LAYERS}.;
        float grown = color.a > .4 ? color.b*.034*manner.x : 0.;
        transformed += (manner.x > 1.5 ? objectNormal*.3*tip+vec3(0.,-1.1,0.)*tip*tip : objectNormal*tip+vec3(0.,-.45,-.75)*tip*tip)*grown;` : ''));
    if (shade) return;
    shader.fragmentShader = `varying vec3 rest, restFace; varying float tip;
      uniform vec3 coat, darkCoat, marks, manner; uniform float hairy;
      float dice(vec2 p) { vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
      ` + shader.fragmentShader.replace('#include <color_fragment>', `
        bool haired = vColor.a > .4;
        vec3 side = abs(restFace);
        vec2 skin = side.x > max(side.y,side.z) ? rest.zy : side.y > side.z ? rest.xz : rest.xy;
        float tuft = dice(floor(skin/.011))*.5+dice(floor(skin/.031))*.5;
        if (manner.x > 1.5) { // A horse shines. Only its mane and tail are long, and hang in strands.
          float strand = dice(vec2(floor((rest.x+rest.z)/.012),1.))*.6+dice(vec2(floor((rest.x-rest.z)/.005),2.))*.4;
          // Slow changes of tone, and dust on the legs.
          vec3 spot = floor(rest/.09), into = smoothstep(0.,1.,fract(rest/.09));
          #define DAB(a,b,c) dice(spot.xy+vec2(a,b)+17.*(spot.z+c))
          float dabs = mix(mix(mix(DAB(0.,0.,0.),DAB(1.,0.,0.),into.x),mix(DAB(0.,1.,0.),DAB(1.,1.,0.),into.x),into.y),
            mix(mix(DAB(0.,0.,1.),DAB(1.,0.,1.),into.x),mix(DAB(0.,1.,1.),DAB(1.,1.,1.),into.x),into.y),into.z);
          tuft = vColor.b > .3 ? strand*3.-1. : dabs*.9-.2+.5*smoothstep(.9,1.5,rest.y);
        }
        vec3 fur = mix(mix(coat,darkCoat,vColor.g),marks,vColor.r);
        diffuseColor.rgb = haired ? fur*(.92+.16*tuft) : vColor.rgb;` + (hair ? `
        if (!haired || vColor.b < .06) discard;
        vec2 cell = manner.x > 1.5 ? vec2((side.x > side.z ? rest.z : rest.x)/.0042+.7*sin(rest.y*23.),rest.y/.11) : skin/.0021, at = floor(cell);
        float tall = .35+.65*dice(at);
        vec2 off = fract(cell)-.5-.3*(vec2(dice(at+7.),dice(at+19.))-.5);
        if (manner.x > 1.5) off.y *= .5;
        if (tip > tall || length(off) > .56*sqrt(1.-tip/tall)+.08) discard;
        diffuseColor.rgb *= (.86+.26*tip)*(.95+.10*dice(at+3.));` : `
        if (haired) diffuseColor.rgb *= 1.-.10*hairy;`))
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = haired ? manner.x > 1.5 && vColor.b < .3 ? .54 : .82 : max(vColor.r,vColor.g) < .2 ? .12 : .5;');
  };
  return material;
}

/** The map holds plain ones, where these will be. */
export function animals(terrain, heightAt) {
  const group = new THREE.Group(), all = [], near = new Map();

  function put(models, pose, [coat, darkCoat, marks = '#e6dcca'], [x, y, z, turn], size, i) {
    const horse = pose === 'horse' || pose === 'graze', cat = pose.startsWith('cat'), scale = horse ? 2.6 : cat ? .45 : 1, [from, to, tail, reach] = POSES[pose];
    const shapes = ['near', 'far'].map(level => models.getObjectByName(`${pose}_${level}`).geometry);
    const uniforms = { gaze: { value: new THREE.Vector4(0, 0, i*1.7, 0) }, hairy: { value: 0 }, manner: { value: new THREE.Vector3(scale, horse ? .55 : cat ? .3 : .62, horse ? 2.1 : cat ? 1.6 : 11) } };
    Object.entries({ neckFrom: from, neckTo: to, tailFrom: tail }).forEach(([name, at]) => { uniforms[name] = { value: new THREE.Vector3(...at) }; });
    Object.entries({ coat, darkCoat, marks }).forEach(([name, colour]) => { uniforms[name] = { value: new THREE.Color(colour) }; });
    const body = new THREE.Mesh(shapes[1], living(new THREE.MeshStandardMaterial({ vertexColors: true }), uniforms, 'skin'));
    body.customDepthMaterial = living(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), uniforms, 'shade');
    body.castShadow = body.receiveShadow = true;
    const hair = new THREE.InstancedMesh(shapes[0], living(new THREE.MeshStandardMaterial({ vertexColors: true }), uniforms, 'hair'), LAYERS);
    for (let k = 0; k < LAYERS; k++) hair.setMatrixAt(k, new THREE.Matrix4());
    hair.receiveShadow = true;
    hair.visible = false;
    const node = new THREE.Group();
    node.position.set(x, y, z);
    node.rotation.y = turn;
    node.scale.setScalar(size);
    // It stands along the slope, and its shade lies on it.
    const height = (across, along) => heightAt(x+across*Math.cos(turn)+along*Math.sin(turn), z-across*Math.sin(turn)+along*Math.cos(turn));
    const foot = .27*scale;
    if (horse) Object.assign(node.rotation, { order: 'YXZ', x: -Math.atan((height(0, foot)-height(0, -foot))/foot/2) });
    const across = horse ? Math.atan((height(foot, 0)-height(-foot, 0))/foot/2) : 0;
    for (const [width, length, along] of horse ? [[.62, .6, .45], [.62, .6, -.62]] : cat ? [[.24, pose === 'cat_stand' ? .5 : .4, 0]] : [pose === 'stand' ? [.42, .8, 0] : [.5, .85, 0]]) {
      const shade = contactShade(width, length);
      shade.position.set(0, horse ? .012 : cat ? .012 : -.015, along); // Below the paws, on the lawn.
      shade.rotation.z = across;
      node.add(shade);
    }
    node.add(body, hair);
    group.add(node);
    all.push({ x, z, y, turn, reach, scale, body, hair, shapes, horse, cat, node, tall: (horse ? 1.6 : cat ? .3 : .6)*size, gaze: uniforms.gaze.value, hairy: uniforms.hairy, seed: i*2.4 });
  }

  const ready = Promise.all([
    fetch('assets/animals.json').then(response => response.json()),
    fetch('assets/traffic.json').then(response => response.json()),
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('assets/animals.glb'),
    terrain,
  ]).then(([{ dogs, horses }, { cats = [] }, { scene: models }]) => {
    dogs.forEach((place, i) => {
      const [x, y, z, turn] = place;
      for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
        const key = `${Math.floor(x)+a},${Math.floor(z)+b}`;
        near.set(key, [...near.get(key) ?? [], [x, y, z, Math.cos(turn), Math.sin(turn)]]);
      }
      put(models, ['stand', 'sit', 'lie'][(i*7+3)%5%3], DOGS[i%DOGS.length], place, .9+.17*((i*37%11)/10), i);
    });
    for (let i = 0; i < cats.length; i += 5) put(models, ['cat_stand', 'cat_sit', 'cat_lie'][cats[i+4]], CATS[i/5*3%CATS.length], [cats[i], cats[i+1]-.008, cats[i+2], cats[i+3]], .95+.2*((i*37%11)/10), i);
    horses.forEach(([x, y, z, turn, size, colour, grazing], i) => put(models, grazing ? 'graze' : 'horse', HORSES[colour], [x, y, z, turn], size, i));
  });

  return {
    group, ready,
    /** Where the dogs are: [x, y, z]. */
    dogs: () => all.filter(one => !one.horse && !one.cat).map(({ x, y, z }) => [x, y, z]),
    cats: () => all.filter(one => one.cat).map(({ x, y, z }) => [x, y, z]),
    /** Take the plain ones out of a piece of the map. */
    clear(node) {
      if (node.name.startsWith('horse_')) node.visible = false;
      if (node.name !== 'furniture_yard_items') return;
      const { geometry } = node;
      const { position } = geometry.attributes, { index } = geometry, kept = [];
      const plain = i => near.get(`${Math.floor(position.getX(i))},${Math.floor(position.getZ(i))}`)?.some(([x, y, z, c, s]) => {
        const dx = position.getX(i)-x, dz = position.getZ(i)-z, up = position.getY(i)-y;
        return up > -.02 && up < .78 && Math.abs(c*dx-s*dz) < .14 && Math.abs(s*dx+c*dz) < .52;
      });
      for (let i = 0; i < index.count; i += 3) {
        const corners = [index.getX(i), index.getX(i+1), index.getX(i+2)];
        if (!corners.every(plain)) kept.push(...corners);
      }
      if (kept.length < index.count) geometry.setIndex(kept);
    },
    update(delta, camera, still) {
      for (const one of all) {
        const dx = camera.position.x-one.x, dy = camera.position.y-one.y-one.tall, dz = camera.position.z-one.z, away = Math.hypot(dx, dy, dz), far = one.horse ? 2 : one.cat ? .6 : 1;
        if (one.cat && (one.node.visible = away < 130) === false) continue;
        const shape = one.shapes[away < FINE*far ? 0 : 1];
        if (one.body.geometry !== shape) one.body.geometry = shape;
        one.hair.visible = away < FUR*far;
        one.hairy.value = one.hair.visible ? 1 : 0;
        if (still || away > 90*far) continue;
        const { gaze, reach } = one, seen = away < NOTICE*(one.horse ? 1.4 : 1), time = gaze.z += delta;
        const side = Math.atan2(dx, dz)-one.turn, turn = Math.atan2(Math.sin(side), Math.cos(side));
        // On its own it looks about, and rests its eyes on each thing for a while.
        const idle = .6*reach*Math.sin(Math.floor(time/3.7+one.seed)*2.6+one.seed);
        const follow = Math.min(1, delta*(seen ? 4.5 : 2)/far);
        gaze.x += ((seen && Math.abs(turn) < 2.2 ? THREE.MathUtils.clamp(turn, -reach, reach) : idle)-gaze.x)*follow;
        const nod = one.horse ? .05*Math.sin(time*.9+one.seed) : seen ? THREE.MathUtils.clamp(.7*Math.atan2(dy, Math.hypot(dx, dz)), -.2, .36) : 0;
        gaze.y += (nod-gaze.y)*follow;
        // A dog is glad to see someone. A horse swishes at the flies now and then.
        gaze.w += ((seen && !one.horse ? 1 : Math.max(0, Math.sin(time*.31+one.seed))*(one.horse ? 1 : .5))-gaze.w)*Math.min(1, delta*2);
      }
    },
  };
}
