// Blades of grass around the camera at street level, inside Kfar Monash only.
// A small picture of the ground from above tells each tuft what it stands on and how high,
// so nothing grows through roads, paths, beds or houses.
import * as THREE from 'three';
import { axle, grain, poolTime } from './daylight.js';

// The same outline as VILLAGE in village_homes.py: east, north.
export const VILLAGE = [
  [-764,-401], [-592,-425], [-455,-454], [-441,-342], [-365,-366], [-376,-318], [-371,-278], [-345,-280], [-346,-316],
  [-310,-317], [-305,-267], [-366,-260], [-365,-235], [-452,-230], [-436,-7], [-407,-7], [-401,70], [-430,72], [-412,136],
  [-389,165], [-371,148], [-261,259], [-268,290], [-235,299], [73,363], [103,185], [199,209], [205,234], [260,218],
  [254,189], [265,142], [279,148], [292,95], [443,86], [440,15], [321,24], [315,-47], [361,-51], [362,-75], [293,-71],
  [284,-123], [303,-127], [298,-159], [217,-146], [210,-176], [272,-222], [296,-230], [301,-200], [416,-225], [430,-183],
  [496,-203], [451,-351], [431,-392], [408,-422], [383,-404], [372,-422], [356,-436], [370,-457], [312,-488], [296,-465],
  [221,-483], [172,-474], [149,-519], [194,-529], [182,-580], [-251,-501], [-546,-454], [-765,-411]];

const SPAN = 96, STEP = 8; // Metres across the picture, and how far the camera moves before a new one.
const REACH = SPAN/2 - STEP;
const SURFACE = /^(ground|residential|meadow|farmland|garden_|leisure_(?!net)|yard_|verge|field_(?!crops)|road_|street_(road|soil|footway|paving|yard_(road|fence))|building|greenhouse_|water_(?!reeds)|parked_paint)/;

/** What grows on a surface: 0 nothing, 1 mown lawn, 2 wild grass, 3 a few tufts on bare earth. */
export function growth(name) {
  if (/^(garden_lawn|leisure_(lawn|grass))$/.test(name)) return 1;
  if (/^(ground|residential|meadow|farmland|field_(weeds|grove))$/.test(name)) return 2;
  return /^(verge|street_soil)$/.test(name) ? 3 : 0;
}

/** Five bent blades and one flower on a stem. `blade` holds the way across, the height along it (above 1: petals), and its number. */
function tuft() {
  const position = [], blade = [], index = [];
  for (let i = 0; i < 6; i++) {
    const first = blade.length/3;
    const rows = i < 5 ? [[-1,0],[1,0],[-.72,.5],[.72,.5],[0,1]] : [[-.3,0],[.3,0],[-1,2],[1,2],[0,1]];
    for (const [side, up] of rows) { position.push(0,0,0); blade.push(side,up,i); }
    index.push(...(i < 5 ? [0,1,2, 1,3,2, 2,3,4] : [0,1,4, 2,3,4]).map(n => first+n));
  }
  return { position, blade, index };
}

/** One square of tufts that repeats, so that each stays in its place while the camera walks through. */
function field(count, size, near, far, uniforms) {
  const { position, blade, index } = tuft();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(index);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(position.map((_, i) => Number(i%3 === 1)), 3));
  geometry.setAttribute('blade', new THREE.Float32BufferAttribute(blade, 3));
  const spots = new Float32Array(count*4);
  let seed = size;
  for (let i = 0; i < spots.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    spots[i] = seed / 2**32;
  }
  geometry.setAttribute('spot', new THREE.InstancedBufferAttribute(spots, 4));
  geometry.instanceCount = count;
  const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, { patch_: { value: new THREE.Vector3(size, near, far) } });
    shader.vertexShader = `
      attribute vec3 blade;
      attribute vec4 spot;
      uniform sampler2D cover, grain;
      uniform vec3 centre, eye, patch_;
      uniform vec4 axle;
      uniform float time;
      varying vec3 tone, petal;
      varying float rise;
      varying vec2 bloom;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
      vec2 at = spot.xy*patch_.x;
      at += patch_.x*floor((eye.xz-at)/patch_.x+.5);
      vec2 uvCover = (at-centre.xy)/centre.z;
      vec4 land = texture2D(cover, vec2(.5+uvCover.x,.5-uvCover.y));
      float away = distance(at,eye.xz);
      float kind = land.b > .5 && max(abs(uvCover.x),abs(uvCover.y)) < .5 ? floor(land.g+.5) : 0.;
      float lawn = float(kind==1.), wild = float(kind==2.), earth = float(kind==3.);
      // The same dry patches as the ground in daylight.js.
      vec2 p = at/256.;
      float mottle = texture2D(grain,p*.46).r-.5, fine = texture2D(grain,p*3.2).r-.5;
      vec2 q = p+vec2(mottle,fine)*.012;
      float wet = .53*texture2D(grain,q*.026).r+.28*texture2D(grain,q*.108).r+.19*texture2D(grain,q*.227).r;
      float dry = smoothstep(.33,.66,wet+.105*mottle+.092*fine);
      // Tufts gather in clumps.
      float clump = texture2D(grain,p*7.1).r;
      float share = lawn + wild*mix(1.,.62,dry)*smoothstep(.18,.5,clump+.25*spot.w) + earth*.8*smoothstep(.5,.68,clump);
      float tall = lawn*mix(.05,.10,spot.w) + (wild+earth)*mix(.10,.36,spot.w*spot.w)*(.55+.75*clump);
      tall *= step(spot.z,share) * smoothstep(patch_.z,patch_.z*.72,away) * smoothstep(patch_.y*.6,patch_.y+.01,away);
      // The car presses the grass down.
      vec2 off = at-axle.xy;
      vec2 car = abs(mat2(axle.z,axle.w,-axle.w,axle.z)*off+vec2(0.,1.225));
      tall *= mix(.12,1.,smoothstep(0.,.35,max(car.x-.85,car.y-2.1)));
      float n = blade.z, flower = float(n==5.);
      float chance = fract(spot.w*57.3+spot.z*13.1);
      float patchy = smoothstep(.56,.70,texture2D(grain,p*1.9).r);
      tall *= mix(.55+.45*fract(spot.x*91.7+n*.37), .8*step(chance,(.55*wild*(1.-.6*dry)+.10*lawn)*patchy), flower);
      float turn = 6.283*fract(spot.y*63.1+n*.2134);
      vec2 way = vec2(cos(turn),sin(turn));
      // Never much thinner than a pixel, or distant blades would flicker.
      float wide = mix(mix(.0036,.0075,spot.x)*(1.+.5*wild)+away*.00075, blade.y>1. ? .034+away*.0012 : .004, flower);
      float along = min(blade.y,1.);
      float lean = (.3+.62*fract(turn*3.7))*along*along*(1.-.6*flower);
      float gust = texture2D(grain,(at*2.2-time*vec2(3.4,1.3))/256.).r;
      vec2 wind = vec2(.9,.35)*(gust*.62+.1*sin(time*5.+spot.x*40.+at.x))*along*along;
      vec3 transformed = vec3(at.x,land.r-.012,at.y);
      transformed.xz += way*(.012+.07*fract(turn*5.3))*(lawn+1.);
      transformed.xz += vec2(-way.y,way.x)*blade.x*wide*step(.001,tall);
      transformed.xz += (way*lean+wind)*tall;
      transformed.y += along*tall*(1.-.3*length(way*lean+wind)) + max(0.,blade.y-1.)*(.05+away*.0012)*step(.001,tall);
      rise = blade.y;
      bloom = vec2(blade.x,blade.y-1.6)*1.5;
      vec3 fresh = mix(vec3(.105,.205,.034),vec3(.185,.305,.066),spot.w);
      vec3 straw = mix(vec3(.36,.29,.135),vec3(.54,.45,.235),spot.w);
      tone = mix(fresh,straw,lawn*.12*spot.z+(wild+earth)*clamp(dry*1.15+.35*(chance-.5),0.,1.));
      petal = mix(vec3(.95,.72,.03),vec3(.9,.88,.8),step(.7,texture2D(grain,p*.9).r));
      `);
    shader.fragmentShader = 'varying vec3 tone, petal; varying float rise; varying vec2 bloom;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        if (rise > 1.02) { // Five petals around a yellow heart.
          float out_ = length(bloom);
          if (out_ > .42+.24*abs(cos(2.5*atan(bloom.y,bloom.x)))) discard;
          diffuseColor.rgb = out_ < .17 ? vec3(.72,.36,.02) : petal*(.62+.6*out_);
        } else diffuseColor.rgb = tone*mix(.42,1.18,rise);`)
      // The sun shines through the blades between it and the eye.
      .replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        float into = pow(max(0.,-dot(geometryViewDir,directionalLights[0].direction)),3.);
        reflectedLight.indirectDiffuse *= vec3(.98,1.04,.66); // The light of the sky reaches a blade by way of its green neighbours.
        reflectedLight.directDiffuse += diffuseColor.rgb*vec3(.36,.52,.15)*directLight.color*into*.75;`)
      // Lit like the ground it stands on, from both sides.
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
  material.customProgramCacheKey = () => 'grass';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}

/** Dry leaves that have dropped under the trees, on grass, soil and paving alike. */
function litter(count, size, uniforms) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex([0,1,2, 1,3,2, 2,3,4]);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,0,-1, -.42,.22,-.1, .42,.16,-.1, 0,.1,.45, 0,.34,1], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0,1,0, 0,1,0, 0,1,0, 0,1,0, 0,1,0], 3));
  const spots = new Float32Array(count*4);
  let seed = 77;
  for (let i = 0; i < spots.length; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    spots[i] = seed / 2**32;
  }
  geometry.setAttribute('spot', new THREE.InstancedBufferAttribute(spots, 4));
  geometry.instanceCount = count;
  const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = `
      attribute vec4 spot;
      uniform sampler2D cover, grain, canopy;
      uniform vec3 centre, eye;
      varying vec3 tone;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
      vec2 at = spot.xy*${size.toFixed(1)};
      at += ${size.toFixed(1)}*floor((eye.xz-at)/${size.toFixed(1)}+.5);
      vec2 uvCover = (at-centre.xy)/centre.z;
      vec4 land = texture2D(cover, vec2(.5+uvCover.x,.5-uvCover.y));
      bool here = land.b > .5 && land.g > .1 && max(abs(uvCover.x),abs(uvCover.y)) < .5;
      // They gather in drifts, thickest under the crowns.
      float shade = texture2D(canopy,at/2600.+.5).b, drift = texture2D(grain,at*.011).r;
      float away = distance(at,eye.xz);
      float share = smoothstep(.12,.75,shade)*(.14+.86*smoothstep(.44,.62,drift+.12*(texture2D(grain,at*.07).r-.5)))*(1.-smoothstep(${(size*.36).toFixed(1)},${(size*.49).toFixed(1)},away));
      float turn = spot.w*47.1, wide = here && spot.z < share ? mix(.02,.042,fract(spot.w*7.3))+away*.0008 : 0.;
      vec3 transformed = position*wide;
      transformed.y += position.x*wide*(fract(spot.w*13.7)-.5);
      transformed.xz = mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*transformed.xz+at;
      transformed.y += land.r+(land.g > .6 && land.g < 2.5 ? .045 : .006);
      tone = mix(mix(vec3(.23,.115,.04),vec3(.44,.27,.085),fract(spot.w*5.1)),vec3(.24,.25,.06),step(.8,fract(spot.w*23.9)));
      `);
    shader.fragmentShader = 'varying vec3 tone;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', 'diffuseColor.rgb = tone;')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
  material.customProgramCacheKey = () => 'litter';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}

const LITTERED = /^(road_|yard_|leisure_(path|court|deck|pavers|flagstone|earth|dirt)|garden_bed|street_(road|footway|paving|yard_road))/;

export function growGrass(renderer, touch) {
  const above = new THREE.Scene(), copies = new Map();
  const target = new THREE.WebGLRenderTarget(touch ? 512 : 1024, touch ? 512 : 1024, {
    type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const lens = new THREE.OrthographicCamera(-SPAN/2, SPAN/2, SPAN/2, -SPAN/2, 1, 400);
  lens.up.set(0, 0, -1);
  // The last one is for decks and paving that share a mesh with the fences: only what lies flat counts.
  const paints = [0,1,2,3,0,.25].map((kind, i) => // A quarter: paving, where only fallen leaves lie.
    new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { kind: { value: kind } },
    vertexShader: 'varying float height; varying vec3 up; void main() { up = normal; vec4 p = modelMatrix*vec4(position,1.); height = p.y; gl_Position = projectionMatrix*viewMatrix*p; }',
    fragmentShader: `varying float height; varying vec3 up; uniform float kind; void main() { ${i === 4 ? 'if (abs(up.y) < .8) discard;' : ''} gl_FragColor = vec4(height,kind,0.,1.); }`,
  }));
  const inside = new THREE.Mesh(
    new THREE.ShapeGeometry(new THREE.Shape(VILLAGE.map(([x, y]) => new THREE.Vector2(x, y)))).rotateX(-Math.PI/2),
    new THREE.ShaderMaterial({ side: THREE.DoubleSide, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'void main() { gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'void main() { gl_FragColor = vec4(0.,0.,1.,1.); }' }));
  above.add(inside);

  const uniforms = { cover: { value: target.texture }, grain: { value: grain }, axle: { value: axle }, time: poolTime,
    centre: { value: new THREE.Vector3(Infinity, Infinity, SPAN) }, eye: { value: new THREE.Vector3() }, canopy: { value: null } };
  const centre = uniforms.centre.value;
  const blades = new THREE.Group();
  blades.add(field(touch ? 6000 : 42000, 26, 0, 13, uniforms), field(touch ? 9000 : 46000, 2*REACH, 9, REACH, uniforms), litter(touch ? 4000 : 26000, 44, uniforms));
  blades.visible = false;
  let stale = true;

  return {
    blades,
    /** Tell the grass about a piece of the map that was loaded, or let go of. */
    add(node) {
      if (!SURFACE.test(node.name)) return;
      if (node.name === 'ground') uniforms.canopy.value = node.material.aoMap;
      node.updateWorldMatrix(true, false);
      const copy = new THREE.Mesh(node.geometry, paints[node.name === 'street_yard_fence' ? 4 : LITTERED.test(node.name) ? 5 : growth(node.name)]);
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(node.matrixWorld);
      above.add(copy);
      copies.set(node, copy);
      stale = true;
    },
    remove(node) {
      copies.get(node)?.removeFromParent();
      copies.delete(node);
    },
    update(camera, visible) {
      blades.visible = visible;
      if (!visible) return;
      uniforms.eye.value.copy(camera.position);
      const { x, z } = camera.position;
      if (!stale && Math.max(Math.abs(x-centre.x), Math.abs(z-centre.y)) < STEP) return;
      stale = false;
      centre.set(Math.round(x), Math.round(z), SPAN);
      lens.position.set(centre.x, 200, centre.y);
      lens.lookAt(centre.x, 0, centre.y);
      renderer.setRenderTarget(target);
      renderer.render(above, lens);
      renderer.setRenderTarget(null);
    },
  };
}
