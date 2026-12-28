// The home front simulator, only at ?sim=missile. "Shelters" shows how long every home walks to a public shelter and where another
// one helps most (web/shelters.js). "Missile impact" lands a missile anywhere and shows who survives (web/blast.js), and
// where the rescue starts (web/rescue.js).
// Nothing in the map is changed. The shaders hide, bend and stain what the blast wave has passed, so "Before" costs nothing.
import * as THREE from 'three';
import { CURVES, WARHEADS, pressure, survival } from './blast.js';
import { grain, sunlight } from './daylight.js';
import { CREW, ORDER, PUBLIC, access, streetNetwork, triage } from './rescue.js';
import { LATE, LEAVE, PACES, WARNINGS, assign, averageRisk, bestPlace, counts as countsIn, lateness, minutes, readPlans, refuge, walkNetwork } from './shelters.js';

export const COURT = { x: 47.75, z: 104.5 }; // Where it is aimed at first: the middle of the basketball court in leisure.py (COURTS), east and south.
const CRATER = { radius: 6, depth: 2.3, rim: 10.5 }; // Metres, for 500 kg: a typical size and not a calculation. It grows with the cube root of the charge, as the blast does.
const SOUND = 340; // Metres per second. shortcut: the wave starts faster than sound near the blast, which no one can see here.
const MOST = 4096; // Buildings with a colour of their own. The map has about 1,700.
const BURNS = 26, LAST = 80; // Seconds until a burning tree is black, and the latest second at which one may catch fire.
const FALL = 3.4; // Seconds in which the missile is seen coming down.

// Pressure in kPa and the damage it does, from 0 to 1. Close to NOAA's table: 5 kPa minor damage to houses,
// 7 kPa too damaged to live in, 35-50 kPa nearly complete destruction.
const STEPS = [[.5, 0], [1, .08], [2, .15], [7, .3], [17, .55], [35, .8], [70, 1]];
const pairs = STEPS.slice(1).map(([p, s], i) => [...STEPS[i], p, s]);
export const severity = kPa => pairs.reduce((sum, [p, s, q, r]) => sum + (r-s)*Math.min(1, Math.max(0, (kPa-p)/(q-p))), 0);

export const LEVELS = [
  { from: .8, name: 'Destroyed' },
  { from: .55, name: 'Walls and roof torn open' },
  { from: .3, name: 'Roof stripped, unsafe' },
  { from: .15, name: 'Windows blown out' },
  { from: .08, name: 'Some broken glass' },
];
export const levelOf = hit => LEVELS.find(({ from }) => hit >= from);

export const ODDS = [
  { from: .99, name: '99% or more', color: '#2c8c86' },
  { from: .95, name: '95 to 99%', color: '#f3e08a' },
  { from: .5, name: '50 to 95%', color: '#f0962e' },
  { from: .1, name: '10 to 50%', color: '#d2412a' },
  { from: -1, name: 'Under 10%', color: '#6d0a1b' },
];
const MAMAD = '#7fb2e5';
const oddsOf = chance => ODDS.find(({ from }) => chance >= from);
export const percent = chance => chance >= .995 ? 'over 99%' : chance < .005 ? 'under 1%' : `${Math.round(chance*100)}%`;
/** Would a safe room have helped here? */
export function verdict(without, inside) {
  if (inside-without < .01) return inside < .5 ? 'A safe room is not enough this close to the impact.' : 'Far enough: a safe room changes little here, but it still stops flying glass.';
  return `A safe room would save ${Math.round(inside*100)-Math.round(without*100)} more of every 100 people${inside < .9 ? ', but this is too close to be safe' : ''}.`;
}

/** How far the ground at this distance from the impact moves up or down. */
export function dig(away, scale = 1) {
  const { radius, depth, rim } = CRATER, metres = away/scale;
  if (metres < radius) return scale*(-depth + (depth+.55)*(metres/radius)**2);
  return metres < rim ? scale*.55*(1-(metres-radius)/(rim-radius))**2 : 0;
}

const glsl = n => n.toFixed(4);
const SHARED = `
  uniform float pit; // How much larger everything is than with 500 kg.
  uniform vec4 blast; // East, up and south of the impact, and how far the wave has come.
  uniform sampler2D strikeLand, strikeGrain;
  uniform vec4 landGrid; // Half the width, the step, the number of points, and the level the heights are relative to.
  varying vec3 struck;
  varying float vHit;
  float landAt(vec2 p) { return textureLod(strikeLand, ((p+landGrid.x)/landGrid.y+.5)/landGrid.z, 0.).r + landGrid.w; }
  float lump(vec3 p, float size) {
    vec3 q = p/size, i = floor(q), a = q-i;
    a = a*a*(3.-2.*a);
    vec2 at = i.xz+vec2(37.,17.)*i.y+a.xz+.5; // Each layer of the noise is another corner of the same picture.
    float n = mix(textureLod(strikeGrain,at/256.,0.).r, textureLod(strikeGrain,(at+vec2(37.,17.))/256.,0.).r, a.y);
    return clamp(.5+(n-.5)*1.25,0.,1.);
  }
  float severityAt(vec2 p) {
    float away = distance(p,blast.xz);
    if (away > blast.w) return 0.;
    float z = max(away/(${glsl(Math.cbrt(WARHEADS[0]))}*pit),.2), l = log(z);
    float kPa = exp(${CURVES.reduceRight((rest, { to, terms }) => {
      const curve = terms.reduceRight((sum, term) => sum ? `(${sum})*l+(${term.toFixed(5)})` : term.toFixed(5), '');
      return rest ? `z <= ${glsl(to)} ? ${curve} : ${rest}` : curve;
    }, '')});
    return ${pairs.map(([p, s, q, r]) => `${glsl(r-s)}*clamp((kPa-${glsl(p)})/${glsl(q-p)},0.,1.)`).join(' + ')};
  }`;

/** What part a mesh plays when the wave comes. */
export function kindOf(name) {
  if (/^horse_/.test(name)) return null;
  if (/^(building_(window|glass|blind|front_door|curtain)|greenhouse_(film|net))$/.test(name)) return 'glass';
  if (/^building_(roof_|solar)/.test(name)) return 'roof';
  if (/^(building|greenhouse)/.test(name)) return 'wall';
  if (/^(tree_|field_crops|water_reeds)|(leaves|petals|bark)$|^street_grass$/.test(name)) return 'plant';
  if (/^(parked_|furniture_|pylon_|leisure_net|landmark_|entrance_|youth_|kindergarten_|street_(name_signs|fixture|decor|steel|trim|cement|wire|yard_(steel|signs|fence|hardware|trim|decor|house|flags|fixture|wire|cement)))/.test(name)) return 'thing';
  return 'ground';
}
const isBuilding = kind => ['glass', 'roof', 'wall'].includes(kind);

const VERTEX = kind => `
  #include <begin_vertex>
  {
    mat4 toWorld = modelMatrix;
    #ifdef USE_INSTANCING
      toWorld = modelMatrix*instanceMatrix;
    #endif
    vec3 at = (toWorld*vec4(transformed,1.)).xyz;
    struck = at;
    vHit = ${isBuilding(kind) ? 'distance(at.xz,blast.xz) < blast.w ? hit : 0.' : 'severityAt(at.xz)'};
    ${kind === 'ground' ? '' : `
    if (vHit > .5) {
      float up = max(0.,at.y-landAt(at.xz));
      vec2 away = normalize(at.xz-blast.xz+.001);
      ${isBuilding(kind) ? `
        // Roofs sag and walls lean away. Points that touch move together, so no seams open.
        float force = smoothstep(.5,.85,vHit);
        at.y -= up*force*(.10+.35*lump(at,5.));
        at.xz += away*up*force*(.05+.22*lump(at.zyx,4.));
      ` : kind === 'plant' ? `
        #ifdef USE_INSTANCING
          // A tree close to the blast falls over, away from it.
          vec3 root = toWorld[3].xyz;
          float down = 1.45*smoothstep(.62,.9,severityAt(root.xz)+.12*(lump(root,1.7)-.5));
          vec2 fall = normalize(root.xz-blast.xz+.001);
          vec3 arm = at-root;
          float along = dot(arm.xz,fall);
          arm.xz += fall*(along*cos(down)+arm.y*sin(down)-along);
          arm.y = max(arm.y*cos(down)-along*sin(down), -.1);
          at = root+arm;
        #else
          at.xz += away*up*.6*smoothstep(.55,1.,vHit);
          at.y -= up*.45*smoothstep(.55,1.,vHit);
        #endif
      ` : `
        float bend = smoothstep(.6,1.,vHit);
        at.xz += away*up*min(up,4.)*.22*bend;
        at.y -= up*.4*bend;
      `}
      transformed = (inverse(toWorld)*vec4(at,1.)).xyz;
    }`}
  }`;

/** Leave out what the blast took away. */
const GONE = kind => `
  ${kind === 'plant' ? `
    // How far a burning tree is gone here, from 0 to 1: where it stands, and when it caught fire.
    vec2 heat = blast.w > 0. ? textureLod(scorch,(struck.xz-blast.xz)/(2.*scorchReach)+.5,0.).rg : vec2(0.);
    float charred = smoothstep(.05,.45,heat.r)*smoothstep(0.,${glsl(BURNS)},clock-heat.g*${glsl(LAST)});
    if (LEAFLESS > 0. && lump(struck,.45) < .75*charred) discard;
  ` : ''}
  float ragged = .58*lump(struck,2.9)+.29*lump(struck.zxy,.5)+.13*lump(struck,.15);
  float above = struck.y-landAt(struck.xz);
  ${kind === 'ground' ? `
    if (blast.w > 0. && distance(struck.xz,blast.xz) < ${glsl(CRATER.radius+1)}*pit) discard;
  ` : kind === 'plant' ? `
    if (vHit > .3 && lump(struck,.6) < LEAFLESS*smoothstep(.3,.85,vHit)) discard;
    if (distance(struck.xz,blast.xz) < ${glsl(CRATER.radius+1)}*pit && blast.w > 0.) discard;
  ` : kind === 'thing' ? `
    if (vHit > .6 && (above > mix(4.5,.1,smoothstep(.6,.98,vHit))+2.*(ragged-.5) || ragged < .55*smoothstep(.6,1.,vHit))) discard;
  ` : `
    if (vHit > .5) {
      float fallen = smoothstep(.55,.88,vHit);
      if (above > mix(6.6,.9,fallen)+(ragged-.5)*mix(6.,5.,fallen)) discard;
      if (above > .25 && ragged < .30+.10*smoothstep(.5,.6,vHit)+.08*fallen) discard;
    }
  `}`;

const STAIN = kind => `{
  float near = severityAt(struck.xz);
  float speck = lump(struck,.21), patchy = lump(struck,1.9);
  ${kind === 'glass' ? `
    // Most of a broken pane is a dark hole with a few shards left in the frame.
    if (vHit > .06 && lump(struck,1.7) < .2+(vHit-.06)*4.5) {
      float shard = smoothstep(.70,.74,lump(struck,.34));
      diffuseColor.rgb = mix(vec3(.012,.013,.015),diffuseColor.rgb*.8,shard);
      #ifdef ROOM_BEHIND
        room_ *= mix(.08,.8,shard); // The room of rooms.js, dark with dust.
      #endif
    }
  ` : kind === 'roof' ? `
    // Where tiles are gone the battens and the dark space under them show.
    float bare = smoothstep(.0,.04,(vHit-.17)*1.15-ragged*.62)*step(.17,vHit);
    vec3 batten = mix(vec3(.045,.034,.026),vec3(.30,.205,.12),step(.62,fract(above*3.4)));
    diffuseColor.rgb = mix(diffuseColor.rgb,batten*(.7+.6*speck),bare);
  ` : kind === 'wall' ? `
    float pocks = smoothstep(.30,.26,speck)*smoothstep(.3,.6,vHit);
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.30,.28,.25)*(.6+.6*patchy),pocks);
    // Bare blocks where the plaster came off.
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.36,.34,.31)*(.65+.5*speck),smoothstep(.42,.36,ragged)*smoothstep(.32,.5,vHit));
  ` : kind === 'plant' ? `
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.15,.12,.085),.75*smoothstep(.4,.8,near));
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.022,.019,.017)*(.6+speck),.95*charred);
  ` : kind === 'thing' ? `
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.05,.043,.038)*(.6+speck),.88*smoothstep(.6,.9,near+.2*(patchy-.5)));
  ` : ''}
  // Dust settles on everything around, and soot nearest to the crater.
  float film = smoothstep(.25,.85,near+.28*(patchy-.5))${kind === 'plant' ? '*(1.-.9*charred)' : ''};
  diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.40,.36,.31)*(.62+.6*speck),film*${kind === 'ground' ? '.78' : '.45'});
  float reach = distance(struck.xz,blast.xz);
  if (blast.w > 0. && reach < 60.*pit) {
    vec2 ray = (struck.xz-blast.xz)/max(reach,.1);
    float streak = textureLod(strikeGrain,ray*.055+.4,0.).r;
    float soot = 1.-smoothstep(7.,16.+24.*streak,reach/pit+5.*(patchy-.5));
    diffuseColor.rgb *= mix(1.,.20+.2*speck,soot);
  }
  ${isBuilding(kind) ? `
    if (vHit > .5 && !gl_FrontFacing) diffuseColor.rgb = vec3(.23,.21,.19)*(.45+.7*patchy); // The inside of a room.
    if (survey > .5) {
      diffuseColor.rgb = mix(diffuseColor.rgb,vPaint,.86);
      #ifdef ROOM_BEHIND
        room_ *= .14;
      #endif
    }
  ` : 'if (survey > .5) diffuseColor.rgb = mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.33))),.75);'}
}`;
/** Add the damage to a material, on top of what daylight.js has done to it. */
function damage(material, kind, uniforms, leafless) {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey(), depth = material.isMeshDepthMaterial;
  material.customProgramCacheKey = () => ['strike', kind, leafless, depth, key].join('-');
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    const share = SHARED + '\n' + (kind === 'plant' ? 'uniform sampler2D scorch;\nuniform float scorchReach, clock;\n' : '');
    const paint = isBuilding(kind) ? 'varying vec3 vPaint;\n' : ''; // The colour of the building in the view that is shown.
    shader.vertexShader = (paint && 'attribute float hit, number;\nuniform sampler2D paints;\n' + paint) + share
      + shader.vertexShader.replace('#include <begin_vertex>', VERTEX(kind) + (paint && '\nvPaint = texelFetch(paints,ivec2(int(number+.5),0),0).rgb;'));
    shader.fragmentShader = 'uniform float survey, gloom;\n' + paint + share + shader.fragmentShader
      .replace(/void main\(\)\s*{/, start => start + GONE(kind).replaceAll('LEAFLESS', leafless));
    // Smoke between the houses takes the light and hides what is far. The sky has a material of its own and stays blue.
    if (!depth) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', STAIN(kind) + '\n#include <normal_fragment_begin>')
      .replace('#include <fog_fragment>', `#include <fog_fragment>
        #ifdef USE_FOG
          gl_FragColor.rgb = mix(gl_FragColor.rgb*(1.-.5*gloom),vec3(.075,.058,.045),gloom*(1.-exp(-.013*vFogDepth)));
        #endif`);
  };
}

/** Bricks, slabs and tiles that fly off the houses and come to rest around them. */
function rubble(pieces, uniforms) {
  const shape = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2), at = shape.attributes.position, p = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) { // Knock the corners off. Points in the same place move alike.
    p.fromBufferAttribute(at, i);
    const bump = Math.sin(p.x*12.9+p.y*78.2+p.z*37.7);
    p.multiplyScalar(.86+.16*bump);
    at.setXYZ(i, p.x, p.y, p.z);
  }
  const geometry = shape.toNonIndexed();
  geometry.computeVertexNormals();
  geometry.setAttribute('from', new THREE.InstancedBufferAttribute(new Float32Array(pieces.flatMap(({ from }) => from.toArray())), 3));
  const material = new THREE.MeshStandardMaterial({ roughness: .96 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'attribute vec3 from; uniform float clock; uniform vec4 blast;\n' + shader.vertexShader.replace('#include <project_vertex>', `
      vec4 lies = instanceMatrix*vec4(transformed,1.);
      vec3 rest = instanceMatrix[3].xyz;
      float flight = .7+.8*fract(rest.x*7.3+rest.z*3.1);
      float part = clamp((clock-distance(from.xz,blast.xz)/${glsl(SOUND)})/flight,0.,1.);
      lies.xyz += (from-rest)*(1.-part)+vec3(0.,5.*flight*part*(1.-part),0.);
      lies.xyz = mix(from,lies.xyz,step(.0001,part)); // Not there before the wave.
      vec4 mvPosition = viewMatrix*lies;
      gl_Position = projectionMatrix*mvPosition;`);
  };
  const mesh = new THREE.InstancedMesh(geometry, material, pieces.length);
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), color = new THREE.Color();
  pieces.forEach(({ to, size, tilt, tint }, i) => {
    mesh.setMatrixAt(i, matrix.compose(to, turn.setFromEuler(new THREE.Euler(...tilt)), size));
    mesh.setColorAt(i, color.set(tint).multiplyScalar(.55+.5*Math.abs(Math.sin(i*4.7))));
  });
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

/** Soft balls of fire, dust and smoke: { at, speed, start, life, small, large, look, drag, again }. look: 0 dust, 1 the fireball, 1.2 flames that go on, 2 smoke. */
function puffs(list, uniforms) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
  const put = (name, size, values) => geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(values)), size));
  put('origin', 3, p => p.at);
  put('speed', 3, p => p.speed);
  put('life', 4, p => [p.start, p.life, p.small, p.large]);
  put('look', 4, p => [p.look, Math.random(), p.drag, p.again ? 1 : 0]);
  geometry.instanceCount = list.length;
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { ...uniforms, sun: { value: sunlight } },
    vertexShader: `
      attribute vec3 origin, speed;
      attribute vec4 life, look;
      uniform float clock;
      varying vec2 st;
      varying vec4 puff; // Look, number, age from 0 to 1, and age in seconds.
      void main() {
        float age = clock-life.x;
        if (look.w > .5 && age > 0.) age = mod(age,life.y);
        float a = age/life.y;
        st = position.xy;
        puff = vec4(look.xy,a,age);
        vec3 at = origin+speed*(1.-exp(-look.z*age))/look.z;
        at.xz += vec2(1.1,.35)*age*(look.x > 1.5 ? 1.6 : .8); // A light wind from the west.
        vec4 seen = viewMatrix*vec4(at,1.);
        bool tongue = look.x > 1.25 && look.x < 1.5; // Tall and narrow, and it stands on what burns.
        seen.xy += (tongue ? vec2(position.x*.62,position.y*1.5+1.1) : position.xy)*mix(life.z,life.w,pow(clamp(a,0.,1.),.45));
        gl_Position = age > 0. && a < 1. ? projectionMatrix*seen : vec4(2.,2.,2.,1.);
      }`,
    fragmentShader: `
      uniform sampler2D strikeGrain;
      uniform vec3 sun;
      varying vec2 st;
      varying vec4 puff;
      void main() {
        float r = length(st), n = 0., size = .5;
        vec2 q = st*7.+puff.y*200.+puff.w*vec2(.15,-.5);
        for (int i = 0; i < 4; i++) {
          vec2 a = fract(q);
          n += size*textureLod(strikeGrain,(floor(q)+a*a*(3.-2.*a)+.5)/256.,0.).r;
          q = mat2(1.6,1.2,-1.2,1.6)*q+3.7;
          size *= .5;
        }
        float body = smoothstep(1.,.35,r+(n-.47)*1.5);
        bool tongue = puff.x > 1.25 && puff.x < 1.5;
        if (tongue) {
          float up = st.y*.5+.5; // Round at the foot, a flickering point at the top.
          vec2 lick = vec2((st.x+(n-.47)*1.6*up)/mix(1.,.12,up*up),(st.y+.25)*(st.y < -.25 ? 1.33 : .8));
          r = length(lick)+(n-.47)*.7;
          body = smoothstep(1.,.45,r);
        }
        vec3 bulge = normalize(vec3(st+(n-.5)*.9,.75));
        float lit = .5+.5*dot(bulge,normalize(mat3(viewMatrix)*sun));
        vec3 color = mix(vec3(.21,.19,.175),vec3(.66,.60,.52),lit)*(.72+.55*n);
        float alpha = body*smoothstep(0.,.05,puff.z)*pow(1.-puff.z,1.3)*.8;
        if (puff.x > 1.5) {
          color = mix(vec3(.018),vec3(.15,.145,.14),lit)*(.6+.8*n);
          alpha *= .8;
        } else if (puff.x > .5) {
          float heat = clamp((1.-puff.z)*1.25-r*.35+(n-.5)*.9,0.,1.);
          color = mix(vec3(.05,.035,.03),mix(vec3(2.4,.42,.05),vec3(9.,5.2,1.9),heat*heat),smoothstep(.12,.55,heat));
          alpha = body*smoothstep(1.,.7,puff.z);
          if (puff.x > 1.1) { // Many flames lie over each other: less light in each, or the fire turns white.
            color *= vec3(.34,.27,.2);
            alpha *= .75;
          }
          if (tongue) color *= vec3(1.15,.8,.6);
        }
        gl_FragColor = vec4(color,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  mesh.frustumCulled = false;
  return mesh;
}

function missile() {
  const group = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: '#3b3d3c', roughness: .6 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(.5, .5, 7, 16), steel);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(.5, 3, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 2.4, .8) })); // Glowing hot from the air.
  nose.rotation.x = body.rotation.x = Math.PI;
  body.position.y = 6.5;
  nose.position.y = 1.5;
  const trail = new THREE.Mesh(new THREE.CylinderGeometry(3, .4, 170, 16, 1, true).translate(0, 92, 0), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'varying float back; void main() { back = uv.y; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying float back; void main() { gl_FragColor = vec4(vec3(3.2,1.5,.6)*pow(max(0.,1.-back),2.5),1.); }',
  }));
  group.add(body, nose, trail);
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.3, .07), steel);
    fin.position.y = 9.2;
    fin.rotation.y = i*Math.PI/4;
    group.add(fin);
  }
  group.visible = false;
  return group;
}

const LEAD = FALL+2.6; // Seconds of the dive before the bang. Longer than the fall, because far away the bang is heard later.

/** The missile that dives at its target: a whistle that drops in pitch as it comes, over the roar of the engine and the air.
    It does not go up and down, so nobody can take it for a siren. */
export function dive(rate) {
  let phase = 0, drift = 0, low = 0, slow = 0, breath = 0;
  return Float32Array.from({ length: Math.round(rate*(LEAD+.5)) }, (_, i) => { // Half a second to spare, cut off by the bang.
    const left = Math.max(0, LEAD-i/rate), near = 1/(1+left), noise = Math.random()*2-1;
    const pitch = 700+2300*left/(left+.9), step = 2*Math.PI*pitch/rate;
    drift += (noise-drift)*.0015;
    phase += step*(1+.5*drift);
    slow += step*breath; // Noise that sings at the pitch of the whistle.
    breath += step*(noise-slow-.12*breath);
    low += (noise-low)*(.015+.2*near);
    const whistle = Math.sin(phase)+.3*Math.sin(2.01*phase)+.22*Math.sin(1.48*phase);
    return Math.tanh(near*(.6*whistle*(1+6*drift)+.16*breath+(1.2+2.6*near)*low))*.9;
  });
}

/** The bang and the rumble after it, then falling glass. Computed here, like the sounds in sound.js. */
function boom(rate) {
  let low = 0, lower = 0;
  return Float32Array.from({ length: rate*6 }, (_, i) => {
    const t = i/rate, noise = Math.random()*2-1;
    low += (noise-low)*(.02+.3*Math.exp(-t*9));
    lower += (low-lower)*.05;
    const glass = t > .5 && Math.random() < .0016*Math.exp(-(t-.5)*1.3) ? noise : 0;
    return Math.tanh(3.2*low*Math.exp(-t*2.6) + 9*lower*Math.exp(-t*.75) + 1.1*Math.sin(2*Math.PI*(34+30*Math.exp(-t*6))*t)*Math.exp(-t*2.2) + glass)*.9;
  });
}

/** Which gas cylinders go up, and when: two at each of the nearest damaged homes, for about a minute, never so close together that the light flickers. */
export function gasPlan(homes, most = 12) {
  let start = 1.5;
  return homes.filter(({ home, hit }) => home && hit >= .32).sort((a, b) => a.away-b.away).slice(0, most)
    .map((house, i) => ({ house, turn: i*.618%1 })).sort((a, b) => a.turn-b.turn)
    .flatMap(({ house, turn }, i) => {
      start += 2.4+3.4*(i*.382%1);
      return [{ house, start, second: 0 }, { house, start: start+.65+.9*turn, second: 1 }];
    });
}

/** Which trees catch fire, and when: the fire spreads from the places that burn, a metre a second. A real one is slower. */
export function treeFires(trees, fires, most) {
  const caught = trees.flatMap(tree => {
    const start = Math.min(...fires.map(({ x, z, start, reach }) => {
      const gap = Math.hypot(tree.x-x, tree.z-z);
      return gap < reach ? start+gap : Infinity;
    }));
    return start < LAST ? [{ tree, start }] : [];
  }).sort((a, b) => a.start-b.start);
  // Spread over all of them, so that they do not all burn in one place.
  return caught.length <= most ? caught : Array.from({ length: most }, (_, i) => caught[Math.floor(i*caught.length/most)]);
}
const HISS = 1.4; // Seconds that a cylinder burns like a torch before it bursts.

/** A gas cylinder: the hiss, a hard crack at HISS seconds, and the ringing steel. */
function burst(rate) {
  let low = 0, last = 0;
  return Float32Array.from({ length: rate*4 }, (_, i) => {
    const t = i/rate-HISS, noise = Math.random()*2-1, sharp = noise-last;
    last = noise;
    if (t < 0) return .16*sharp*(1+t/HISS)**.6;
    low += (noise-low)*(.04+.5*Math.exp(-t*22));
    const steel = [417, 1130, 1873, 2710].reduce((sum, pitch, n) => sum+Math.sin(2*Math.PI*pitch*t)*Math.exp(-t*(3+2.2*n)), 0);
    return Math.tanh(4.5*low*Math.exp(-t*4.5) + 1.5*Math.sin(2*Math.PI*(46+70*Math.exp(-t*14))*t)*Math.exp(-t*4) + .13*steel)*.9;
  });
}

/** Fire that crackles without end: a low roar with snaps in it. */
function crackle(rate) {
  let low = 0, snap = 0;
  return Float32Array.from({ length: rate*5 }, (_, i) => {
    const noise = Math.random()*2-1;
    low += (noise-low)*.03;
    if (Math.random() < 14/rate) snap = .25+.75*Math.random()**3;
    snap *= .996;
    return 1.6*low*(.8+.2*Math.sin(i/rate*2*Math.PI*.4)) + noise*snap*snap*.7;
  });
}

/** What is heard after the bang: ringing ears, muffled hearing that slowly comes back, fire, a low drone and car alarms.
    No air raid siren: someone nearby could take it for a real one. */
function aftermath(context, near) {
  const now = context.currentTime, out = new GainNode(context), running = [];
  const ears = new BiquadFilterNode(context, { type: 'lowpass', frequency: 260 });
  ears.frequency.setValueAtTime(260, now+2);
  ears.frequency.exponentialRampToValueAtTime(9000, now+11);
  ears.connect(out).connect(new DynamicsCompressorNode(context)).connect(context.destination);
  const begin = (source, at, loud, rise, to = ears) => {
    const gain = new GainNode(context, { gain: 0 });
    gain.gain.setValueAtTime(0, now+at);
    gain.gain.linearRampToValueAtTime(loud, now+at+rise);
    source.connect(gain).connect(to);
    source.start(now+at);
    running.push(source);
    return gain.gain;
  };
  for (const [frequency, loud] of [[3900, .035], [4370, .02]]) {
    begin(new OscillatorNode(context, { frequency }), .3, loud*near, .25, out).setTargetAtTime(0, now+2.5, 3);
  }
  for (const frequency of [38, 40.7, 57]) begin(new OscillatorNode(context, { type: 'sawtooth', frequency }), 1.5, .07, 5, ears);
  const flames = crackle(context.sampleRate), buffer = context.createBuffer(1, flames.length, context.sampleRate);
  buffer.copyToChannel(flames, 0);
  begin(new AudioBufferSourceNode(context, { buffer, loop: true }), 1, .5, 4);
  // Two car alarms that go on and on somewhere behind the smoke.
  for (const [at, high, low, pace, loud] of [[2.2, 1180, 860, .42, .04], [4.1, 1530, 1530, .27, .024]]) {
    const horn = new OscillatorNode(context, { type: 'square', frequency: high }), gate = new GainNode(context, { gain: 1 });
    for (let i = 0; i < 90; i++) {
      horn.frequency.setValueAtTime(i%2 ? low : high, now+at+i*pace);
      if (high === low) gate.gain.setValueAtTime(i%2, now+at+i*pace);
    }
    horn.connect(gate);
    const gain = new GainNode(context, { gain: loud*(.4+.6*near) });
    gate.connect(gain).connect(ears);
    horn.start(now+at);
    horn.stop(now+at+90*pace);
    running.push(horn);
  }
  return { ears, volume: out.gain, stop() { running.forEach(source => source.stop()); out.disconnect(); } };
}

/** Ash that sinks and embers that climb around the camera, wherever it goes. */
function ashes(count, { clock }) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: count*3 }, Math.random), 3));
  geometry.setAttribute('kind', new THREE.Float32BufferAttribute(Array.from({ length: count }, (_, i) => i%5 ? 0 : 1), 1));
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { clock, tall: { value: 1000 } },
    vertexShader: `
      attribute float kind;
      uniform float clock, tall;
      varying vec2 what; // Ember or ash, and how clearly it shows.
      void main() {
        vec3 room = vec3(44.,24.,44.), at = position*room;
        float own = fract(position.x*91.7+position.z*37.3);
        at += clock*vec3(1.6,kind > .5 ? 1.5+1.5*own : -.7-.9*own,.6)+.6*sin(clock*(.7+own)+own*40.);
        vec3 off = mod(at-cameraPosition,room)-.5*room;
        vec4 seen = viewMatrix*vec4(cameraPosition+off,1.);
        gl_Position = projectionMatrix*seen;
        gl_PointSize = clamp((kind > .5 ? .035 : .05+.05*own)*tall/max(.6,-seen.z),1.5,11.);
        what = vec2(kind,smoothstep(1.5,7.,clock)*smoothstep(22.,14.,length(off))*(kind > .5 ? .5+.5*sin(clock*(5.+9.*own)+own*60.) : 1.));
      }`,
    fragmentShader: `
      varying vec2 what;
      void main() {
        float r = length(gl_PointCoord-.5)*2.;
        gl_FragColor = vec4(what.x > .5 ? vec3(3.,.85,.12) : vec3(.13,.125,.12),smoothstep(1.,.4,r)*what.y*.85);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  points.frustumCulled = false;
  return points;
}

/** Where the gas is dangerous, drawn on the ground: red where a cylinder may still burst, and a white line that keeps everyone else out. */
function dangerZone(places, ground) {
  const xs = places.map(({ x }) => x), zs = places.map(({ z }) => z), edge = PUBLIC+8, cells = 60;
  const x0 = Math.min(...xs)-edge, z0 = Math.min(...zs)-edge, wide = Math.max(...xs)+edge-x0, deep = Math.max(...zs)+edge-z0;
  const geometry = new THREE.PlaneGeometry(1, 1, cells, cells), { position } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = x0+(position.getX(i)+.5)*wide, z = z0+(.5-position.getY(i))*deep;
    position.setXYZ(i, x, ground(x, z)+.5, z);
  }
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    transparent: true, depthTest: false, side: THREE.DoubleSide, uniforms: { places: { value: places.map(({ x, z }) => new THREE.Vector3(x, z, 1)) } },
    vertexShader: 'varying vec2 at; void main() { at = position.xz; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.); }',
    fragmentShader: `
      uniform vec3 places[${places.length}]; // East, south, and whether its gas can still burst.
      varying vec2 at;
      void main() {
        float live = 1e4, any = 1e4;
        for (int i = 0; i < ${places.length}; i++) {
          float d = distance(at,places[i].xy);
          any = min(any,d);
          if (places[i].z > .5) live = min(live,d);
        }
        float thin = max(.8,1.5*fwidth(any)), line = smoothstep(thin,0.,abs(any-${glsl(PUBLIC)})), red = smoothstep(thin,0.,abs(live-${glsl(CREW)}));
        vec4 color = vec4(.86,.03,.03,live < ${glsl(CREW)} ? .2 : 0.);
        color = mix(color,vec4(1.),line*.9);
        gl_FragColor = mix(color,vec4(.95,.02,.02,1.),red);
        #include <colorspace_fragment>
      }`,
  }));
  mesh.renderOrder = 8;
  mesh.frustumCulled = false;
  return mesh;
}

const STYLE = `
  #strike { right:calc(18px + env(safe-area-inset-right)); top:calc(16px + env(safe-area-inset-top)); width:min(310px,calc(100vw - 36px)); max-height:calc(100dvh - 32px); overflow:auto; padding:14px 16px; z-index:2; font-size:14px; line-height:1.4; }
  #loading:not(.hidden) ~ #strike { display:none; }
  #strike summary { font-size:16px; font-weight:680; cursor:pointer; }
  #strike p { margin:8px 0; }
  #strike small {  font-size:12px; color:#486257; }
  #strike button { min-height:44px; background:#deebe4; }
  #strike button:hover { background:#c8e4d7; }
  #strike button[aria-pressed=true] { background:#234938; color:#fff; }
  #strike .launch { width:100%; background:#a8201a; color:#fff; font-size:16px; }
  #strike .launch:hover { background:#8c1712; }
  #strike .launch:disabled { background:#8d8f8b; cursor:default; }
  #strike table { width:100%; border-collapse:collapse; margin:4px 0; }
  #strike th { padding:4px 0 4px 8px; font-size:12px; text-align:right; vertical-align:bottom; }
  #strike th:first-child { padding-left:0; text-align:left; }
  #strike td { padding:4px 0; }
  #strike td:not(:first-child) { text-align:right; font-weight:680; font-variant-numeric:tabular-nums; }
  #strike i { display:inline-block; width:12px; height:12px; margin-right:8px; border-radius:3px; border:1px solid #0003; }
  #strike .note { display:block; margin-top:8px; }
  #strike .tabs { margin:10px 0 8px; }
  #strike .acts.three { grid-template-columns:repeat(3,1fr); }
  #strike h3 { margin:12px 0 4px; font-size:13px; }
  #strike label { display:flex; gap:8px; align-items:center; min-height:32px; cursor:pointer; }
  #strike input { width:18px; height:18px; flex:none; accent-color:#234938; }
  #strike .place { display:flex; align-items:center; justify-content:space-between; gap:6px; }
  #strike .place button { min-height:32px; padding:4px 9px; font-size:12px; }
  #strike .chosen { margin:8px 0; padding:8px 10px; border-radius:10px; background:#eef5f1; }
  #strike .acts { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
  #building-info em { white-space:pre-line; }
  #odds { position:fixed; inset:0; overflow:hidden; pointer-events:none; }
  #strike .rescue { width:100%; margin-top:6px; background:#1d4ed8; color:#fff; }
  #strike .rescue:hover { background:#1a43b8; }
  #odds .rank { min-width:24px; padding:2px 6px; border:2px solid #fff; background:var(--tone); color:#fff; font-size:14px; text-align:center; }
  #odds .rank.next { color:#231200; }
  #odds .gather { padding:5px 10px; background:#1d4ed8; color:#fff; border-color:#fff; font-size:14px; }
  #odds .gate { padding:4px 9px; background:#fff; color:#1d4ed8; border-color:#1d4ed8; }
  #odds .shelter { background:#1d4ed8; color:#fff; border-color:#fff; }
  #odds .shelter.planned { background:#7e22ce; border-style:dashed; }
  #odds .shelter.unsure { background:#5b6473; border-style:dashed; }
  #odds span { position:absolute; left:0; top:0; padding:2px 7px; border:2px solid; border-radius:8px; background:#fffffff0; color:#16251f; font-size:12px; font-weight:680; white-space:nowrap; font-variant-numeric:tabular-nums; }
  #dread, #dust { position:fixed; inset:0; opacity:0; pointer-events:none; }
  #dread { background:radial-gradient(ellipse at 50% 42%,transparent 38%,rgba(16,8,3,.5) 78%,rgba(8,3,1,.86)); transition:opacity 1.5s; }
  #dust { background:#1d140d; }
  #flash { position:fixed; inset:0; background:#fff6e2; opacity:0; pointer-events:none; z-index:1; }
  /* The map controls stay clear of the panel. */
  @media(min-width:751px) { .menu { right:calc(340px + env(safe-area-inset-right)); } }
  @media(max-width:750px) and (max-height:760px) { .menu { grid-template-columns:44px 44px; } }
  @media(max-width:750px) { #strike { top:calc(70px + env(safe-area-inset-top)); right:calc(10px + env(safe-area-inset-right)); width:min(270px,calc(100vw - 80px)); max-height:42dvh; font-size:13px; } }`;

/**
 * plan: what shelters.py wrote. middle(): the point the camera looks at.
 * ground: height of the untouched terrain. shade(): the shadows changed. muted(): whether sound is off.
 * aerial(): whether the map is seen from the air. go(place, ...view): move to 'impact' in the air, or 'ruins' on foot.
 */
export function missileSimulator({ scene, camera, ground, shade, muted, calm, aerial, touch, grass, go, middle, plan }) {
  const target = { ...COURT };
  const uniforms = {
    blast: { value: new THREE.Vector4(target.x, 0, target.z, 0) }, survey: { value: 0 }, clock: { value: -FALL }, pit: { value: 1 }, gloom: { value: 0 },
    scorch: { value: new THREE.DataTexture(new Uint8Array(2*256*256), 256, 256, THREE.RGFormat) }, scorchReach: { value: 1 },
    strikeLand: { value: null }, landGrid: { value: new THREE.Vector4(1300, 20, 131, 0) }, strikeGrain: { value: grain },
    paints: { value: new THREE.DataTexture(new Float32Array(4*MOST).fill(.6), MOST, 1, THREE.RGBAFormat, THREE.FloatType) },
  };
  const { blast, survey, clock, pit, gloom, scorch, scorchReach } = uniforms;
  scorch.value.minFilter = scorch.value.magFilter = THREE.LinearFilter;
  const smooth = THREE.MathUtils.smoothstep;
  const meshes = [], barks = [], houses = new Map(), depths = new Map();
  let stage = 'ready', shown = true, debris = null, effects = null, hole = null, scar = null, context = null, shadowsDone = false;
  let ash = null, after = null, whistle = null, bursts = [], quiet = false; // after: the sounds that go on. whistle: the sound of the dive. bursts: gas cylinders that explode, { house, start, at, speed, lands, rest }.
  let bottles = null, mission = null, zone = null; // mission: the rescue plan, worked out when it is first asked for. zone: the danger of gas on the map.

  // A part without an id goes by its number in the whole map: scripts/build_site.mjs adds it when it cuts the map into tiles.
  const keyOf = ([end, source, id, height, , , number = end], mesh) => id ? source+id : `${mesh.name}${height}/${number}`;
  function corners(mesh, records, visit) {
    const index = mesh.geometry.index;
    let i = 0;
    for (const record of records) {
      const house = houses.get(keyOf(record, mesh));
      for (; i < record[0]*3; i++) visit(index ? index.getX(i) : i, house, i);
    }
  }
  const p = new THREE.Vector3();
  function measure({ mesh, records }) {
    // Measured by its plaster, or else its walls and roof: they are never left out, so every device measures the same house.
    const rank = mesh.name === 'building_stucco' ? 3 : /^building_(wall|roof)/.test(mesh.name) ? 2 : 1;
    for (const record of records) {
      const key = keyOf(record, mesh);
      if (!houses.has(key)) houses.set(key, { key, number: houses.size, box: new THREE.Box3(), rank: 0, home: false, hit: null });
      const house = houses.get(key);
      // Only the houses of village_homes.py are plastered.
      if (rank === 3) house.home = true;
      if (house.hit !== null || rank <= house.rank) continue;
      house.box.makeEmpty();
      house.rank = rank;
    }
    mesh.updateWorldMatrix(true, false);
    const { position } = mesh.geometry.attributes;
    const number = new Float32Array(position.count);
    corners(mesh, records, (v, house) => {
      number[v] = house.number;
      if (house.hit === null && house.rank === rank) house.box.expandByPoint(p.fromBufferAttribute(position, v).applyMatrix4(mesh.matrixWorld));
    });
    mesh.geometry.setAttribute('number', new THREE.BufferAttribute(number, 1));
    for (const house of houses.values()) house.box.getCenter(house.centre ??= new THREE.Vector3());
  }
  function judge() {
    for (const house of houses.values()) {
      if (house.hit !== null) continue;
      house.away = Math.hypot(house.centre.x-target.x, house.centre.z-target.z);
      // No two houses are equally strong, or stand equally free.
      const luck = .5+.5*Math.sin(house.centre.x*.37+house.centre.z*.61); // Smooth: the packaged map is rounded by some millimetres.
      house.hit = severity(pressure(house.away, kg())*(.85+.3*luck));
    }
  }
  function mark({ mesh, records }) {
    const hit = new Float32Array(mesh.geometry.attributes.position.count);
    corners(mesh, records, (v, house) => { hit[v] = house.hit; });
    mesh.geometry.setAttribute('hit', new THREE.BufferAttribute(hit, 1));
  }

  /** Take pieces from the walls and roofs of the damaged houses and find them a place on the ground. */
  function breakUp() {
    const pieces = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const random = (low, high) => low+(high-low)*Math.random();
    const share = touch ? .35 : 1;
    for (const { mesh, records } of meshes) {
      const roof = mesh.name.startsWith('building_roof_');
      if (!roof && !/^building_(wall|stucco|stone)$/.test(mesh.name)) continue;
      const { position } = mesh.geometry.attributes, tri = [a, b, c];
      const tint = /roof_(tile|rosetile)/.test(mesh.name) ? '#a4553a' : /roof_/.test(mesh.name) ? '#8f8a82' : '#b9b0a2';
      corners(mesh, records, (v, house, i) => {
        if (house.hit < .32) return;
        tri[i%3].fromBufferAttribute(position, v).applyMatrix4(mesh.matrixWorld);
        if (i%3 !== 2) return;
        const area = p.subVectors(b, a).cross(c.clone().sub(a)).length()/2;
        const ruin = house.hit >= .55;
        const wanted = area*share*(ruin ? 1.9+3.2*(house.hit-.55) : roof ? .28 : .03);
        for (let n = Math.floor(wanted+Math.random()); n > 0; n--) {
          let u = Math.random(), w = Math.random();
          if (u+w > 1) [u, w] = [1-u, 1-w];
          const from = a.clone().multiplyScalar(1-u-w).addScaledVector(b, u).addScaledVector(c, w);
          const slab = ruin && Math.random() < .07;
          const size = slab ? new THREE.Vector3(random(.9, 2.3), random(.12, .2), random(.6, 1.5))
            : roof ? new THREE.Vector3(random(.15, .42), random(.03, .08), random(.15, .35))
            : new THREE.Vector3(1, random(.5, .9), random(.6, 1.1)).multiplyScalar(.09+.42*Math.random()**2.5);
          const to = from.clone();
          if (ruin) {
            const thrown = 5*Math.random()**2.6*house.hit;
            to.x += (from.x-target.x)/Math.max(1, house.away)*thrown + random(-1.2, 1.2);
            to.z += (from.z-target.z)/Math.max(1, house.away)*thrown + random(-1.2, 1.2);
          } else { // Tiles slide down and land outside the walls.
            const out = 1.08+.45*Math.random();
            to.x = house.centre.x+(from.x-house.centre.x)*out;
            to.z = house.centre.z+(from.z-house.centre.z)*out;
          }
          const inside = house.box.containsPoint(p.set(to.x, house.centre.y, to.z));
          const heap = ruin ? (inside ? 1.25 : .35)*Math.random()**1.6*smooth(house.hit, .5, .85) : 0;
          to.y = ground(to.x, to.z)+.05+size.y*.4+heap;
          const lean = slab ? .55 : 1.2;
          pieces.push({ from, to, size, tint, tilt: [random(-lean, lean)*(ruin ? 1 : .2), random(0, 6.28), random(-lean, lean)*(ruin ? 1 : .2)] });
        }
      });
    }
    // Clods and broken asphalt thrown out of the crater.
    for (let n = 0; n < 2200*share; n++) {
      const angle = random(0, 6.283), far = pit.value*(CRATER.radius*.9+34*Math.random()**2.8);
      const x = target.x+Math.cos(angle)*far, z = target.z+Math.sin(angle)*far, size = pit.value*(.08+.62*Math.random()**3);
      pieces.push({ from: new THREE.Vector3(target.x, blast.value.y, target.z), to: new THREE.Vector3(x, ground(x, z)+dig(far, pit.value)+size*.2, z),
        size: new THREE.Vector3(size, size*.7, size), tint: n%3 ? '#5f5040' : '#68676a', tilt: [random(0, 3), random(0, 6), random(0, 3)] });
    }
    // Keep a random part when there is more than a phone or laptop draws easily.
    const most = touch ? 5000 : 26000;
    return pieces.length <= most ? pieces : pieces.sort(() => Math.random()-.5).slice(0, most);
  }
  /** Where a thrown thing is after so many seconds. */
  const fly = (into, from, speed, t) => into.copy(from).addScaledVector(speed, t).setY(from.y+speed.y*t-4.9*t*t);

  function cylinders() {
    const shape = new THREE.LatheGeometry([[0, 0], [.18, .02], [.18, 1.02], [.1, 1.16], [.1, 1.3], [0, 1.3]].map(([x, y]) => new THREE.Vector2(x, y)), 14);
    const mesh = new THREE.InstancedMesh(shape, new THREE.MeshStandardMaterial({ color: '#a9aeb0', roughness: .45, metalness: .5 }), bursts.length);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }
  const lying = new THREE.Object3D();
  /** Put every cylinder where it is now: at its wall, turning in the air, or on the ground. */
  function throwCylinders() {
    bursts.forEach(({ start, at, speed, lands, rest }, i) => {
      const t = clock.value-start;
      if (t < 0) lying.position.copy(at);
      else if (t < lands) fly(lying.position, at, speed, t);
      else lying.position.copy(rest);
      lying.rotation.set(t < 0 ? 0 : t < lands ? t*(7+i%4) : Math.PI/2, 0, t < 0 ? 0 : i*1.7);
      lying.updateMatrix();
      bottles.setMatrixAt(i, lying.matrix);
    });
    bottles.instanceMatrix.needsUpdate = true;
  }

  /** The trees around the impact: { x, z, tall, limbs }, with points on the branches. In the village they are one mesh, so the trunks are found by the bark that touches the ground. */
  function forest(reach) {
    const trees = [], tops = new Map(), wood = new Map(), taken = new Map(), low = [], cell = 2, name = (i, k) => i+','+k;
    const near = (x, z, visit) => { for (let i = -1; i < 2; i++) for (let k = -1; k < 2; k++) visit(name(Math.round(x/cell)+i, Math.round(z/cell)+k)); };
    const plantAt = (x, z, tall, limbs = []) => {
      let free = tall > 2.2;
      near(x, z, key => { free &&= !taken.has(key); });
      if (!free) return;
      taken.set(name(Math.round(x/cell), Math.round(z/cell)), true);
      trees.push({ x, z, tall, limbs });
    };
    const inside = () => Math.hypot(p.x-target.x, p.z-target.z) < reach;
    const ball = new THREE.Sphere();
    for (const mesh of barks) {
      const { geometry, matrixWorld } = mesh, { position } = geometry.attributes;
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      ball.copy(geometry.boundingSphere).applyMatrix4(matrixWorld);
      if (Math.hypot(ball.center.x-target.x, ball.center.z-target.z) > ball.radius+reach) continue;
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i).applyMatrix4(matrixWorld);
        if (!inside()) continue;
        const key = name(Math.round(p.x/cell), Math.round(p.z/cell));
        if (!(tops.get(key) > p.y)) tops.set(key, p.y);
        if (p.y < ground(p.x, p.z)+.3) low.push([p.x, p.z]);
        else if (i%3 === 0) wood.has(key) ? wood.get(key).push(p.clone()) : wood.set(key, [p.clone()]);
      }
    }
    for (const [x, z] of low) {
      if (taken.has(name(Math.round(x/cell), Math.round(z/cell)))) continue;
      let top = -Infinity;
      const limbs = [];
      near(x, z, key => { top = Math.max(top, tops.get(key) ?? -Infinity); limbs.push(...wood.get(key) ?? []); });
      plantAt(x, z, top-ground(x, z), limbs);
    }
    scene.traverse(node => { // The orchards.
      if (!node.isInstancedMesh || !node.parent?.parent?.isLOD || !depths.has(node.material)) return;
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      const { array } = node.instanceMatrix, { x, z } = node.parent.parent.position;
      for (let i = 0; i < node.count; i++) {
        p.set(x+array[i*16+12], 0, z+array[i*16+14]);
        if (inside()) plantAt(p.x, p.z, array[i*16+5]*node.geometry.boundingBox.max.y);
      }
    });
    return trees.filter(({ x, z }) => Math.hypot(x-target.x, z-target.z) > (CRATER.radius+2)*pit.value);
  }

  function clouds() {
    bursts = [];
    const list = [], y = blast.value.y, random = (low, high) => low+(high-low)*Math.random(), count = n => Math.round(n*(touch ? .4 : 1));
    const add = (look, at, speed, start, life, small, large, drag, again) => list.push({ look, at, speed, start, life, small, large, drag, again });
    for (let i = 0; i < count(130); i++) { // The skirt of dust along the ground.
      const angle = random(0, 6.283), pace = random(18, 75);
      add(0, [target.x, y+random(0, 2), target.z], [Math.cos(angle)*pace, random(1, 9), Math.sin(angle)*pace], random(0, .25), random(5, 11), 2, random(7, 15), 1.5);
    }
    for (let i = 0; i < count(110); i++) { // The column.
      const angle = random(0, 6.283), pace = random(0, 9);
      add(i%4 ? 0 : 2, [target.x, y+random(0, 4), target.z], [Math.cos(angle)*pace, random(12, 62), Math.sin(angle)*pace], random(.05, .7), random(8, 17), 3, random(9, 19), .85);
    }
    for (let i = 0; i < count(46); i++) { // Black smoke that keeps rising out of the crater and leans over the village.
      const angle = random(0, 6.283), out = random(0, 4)*pit.value;
      add(2, [target.x+Math.cos(angle)*out, y+1, target.z+Math.sin(angle)*out], [random(-.6, .6), random(4.2, 6.4)*pit.value, random(-.6, .6)], 2+i*24/count(46), 24, 3*pit.value, random(13, 21)*pit.value, .05, true);
    }
    for (let i = 0; i < count(60); i++) { // The fireball, drawn last to lie on top.
      const angle = random(0, 6.283), pace = random(4, 34);
      add(1, [target.x, y+2, target.z], [Math.cos(angle)*pace, random(3, 40), Math.sin(angle)*pace], random(0, .12), random(.5, 1.5), 3, random(6, 12), 2.6);
    }
    const ruins = [...houses.values()].filter(house => house.hit >= .5).sort((h, k) => h.away-k.away);
    for (const house of ruins.slice(0, 40)) for (let i = 0; i < count(5); i++) {
      const at = [0, 1, 2].map(n => random(house.box.min.getComponent(n), house.box.max.getComponent(n)));
      add(0, at, [random(-4, 4), random(1, 7), random(-4, 4)], house.away/SOUND+random(0, .3), random(5, 10), 2, random(6, 11), 1);
    }
    // Fires that go on burning: in the ruins, on some damaged roofs, and on the ground around the crater. Where they start is an illustration.
    const burn = ([x, y, z], size, start) => {
      for (let i = 0; i < count(12); i++) add(2, [x+random(-size, size), y+size, z+random(-size, size)], [random(-.5, .5), random(2.6, 4.2), random(-.5, .5)], start+1.5+i*1.35, 16.5, .8*size, random(4, 6.5)*size, .06, true);
      for (let i = 0; i < count(20); i++) add(1.3, [x+random(-1.3, 1.3)*size, y-.3, z+random(-1.3, 1.3)*size], [0, random(.3, 1.2)*size, 0], start+random(0, 1.3), random(.6, 1.3), random(.45, .7)*size, random(.7, 1.3)*size, .5, true);
    };
    const most = touch ? 6 : 20, wide = ({ box }) => Math.min(2.5, Math.max(1.1, Math.sqrt((box.max.x-box.min.x)*(box.max.z-box.min.z))/8));
    ruins.slice(0, most).forEach((house, i) => burn([house.centre.x, house.box.min.y+.8, house.centre.z], wide(house), 1+i*.7));
    [...houses.values()].filter(house => house.home && house.hit >= .32 && house.hit < .5).sort((h, k) => h.away-k.away).filter((_, i) => i%3 === 0).slice(0, most/3)
      .forEach((house, i) => burn([house.centre.x, house.box.max.y+.6, house.centre.z], .8*wide(house), 4+i*2));
    for (let i = 0; i < most/2; i++) {
      const angle = i*2.4+.6, far = (CRATER.rim+2+i*3.2)*pit.value, x = target.x+Math.cos(angle)*far, z = target.z+Math.sin(angle)*far;
      burn([x, ground(x, z)+.2, z], random(.4, .75), 1+i*.3);
    }
    for (const [i, house] of ruins.slice(0, touch ? 5 : 16).entries()) for (let k = 0; k < 3; k++) { // Smoke that creeps along the ground from the ruins.
      const { x, z } = house.centre;
      add(2, [x+random(-4, 4), ground(x, z)+random(.5, 1.5), z+random(-4, 4)], [random(-1, 1), random(.12, .3), random(-1, 1)], 3+i*.4+k*5, 15, 1.5, random(4, 6.5), .1, true);
    }
    // Gas cylinders at the walls of the damaged homes: a jet of flame, the burst, and the cylinder that flies off burning. Where they stand is an illustration.
    for (const { house, start, second } of gasPlan([...houses.values()])) {
      const { box, centre } = house, east = target.x-centre.x, south = target.z-centre.z, wide = Math.abs(east)*(box.max.z-box.min.z) > Math.abs(south)*(box.max.x-box.min.x);
      const at = new THREE.Vector3( // Against the wall that faces the impact.
        wide ? (east > 0 ? box.max.x+.35 : box.min.x-.35) : centre.x+second*.5, 0, wide ? centre.z+second*.5 : south > 0 ? box.max.z+.35 : box.min.z-.35);
      at.y = ground(at.x, at.z);
      const angle = random(0, 6.283), pace = second ? random(9, 17) : random(2, 7);
      const speed = new THREE.Vector3(Math.cos(angle)*pace, second ? random(5, 9) : random(15, 23), Math.sin(angle)*pace), rest = new THREE.Vector3();
      let lands = .1;
      while (fly(rest, at, speed, lands).y > ground(rest.x, rest.z)) lands += .05;
      rest.y = ground(rest.x, rest.z)+.19;
      bursts.push({ house, start, at, speed, lands, rest });
      const from = [at.x, at.y+1.2, at.z];
      for (let k = 0; k < count(14); k++) add(1.2, from, [random(-.6, .6), random(7, 11), random(-.6, .6)], start-HISS*(1-k/count(14)), .4, .16, .75, 2);
      // The fireball of 12 to 48 kg of gas is 13 to 21 m wide. It rolls up, turns black and leaves a column of smoke.
      const size = second ? .8 : 1.1, spray = (n, look, wide, low, high, late, short, long, small, large, drag) => {
        for (let k = 0; k < count(n); k++) {
          const angle = random(0, 6.283), pace = wide*Math.sqrt(Math.random())*size;
          add(look, from, [Math.cos(angle)*pace, random(low, high)*size, Math.sin(angle)*pace], start+random(0, late), random(short, long), small*size, random(.6, 1)*large*size, drag);
        }
      };
      spray(16, 2, 9, 5, 15, .9, 8, 15, 2, 9, .75);
      spray(14, 2, 24, 2, 16, .3, 3, 7, 2, 7, 2.4);
      spray(26, 1.2, 26, 1, 24, .12, .7, 1.7, 2.2, 6.5, 2.6);
      spray(18, 1.2, 9, 12, 25, .35, 1.4, 2.6, 2, 6, 1.1);
      spray(7, 1, 20, 2, 22, .05, .35, .7, 1.6, 4, 2.6);
      for (let t = 0; t < Math.min(lands, 4); t += touch ? .12 : .045) add(1.2, fly(p, at, speed, t).toArray(), [0, .6, 0], start+t, random(.4, .9), .7, random(.7, 1.5), 1);
      for (let t = .1; t < Math.min(lands, 4); t += touch ? .3 : .15) add(2, fly(p, at, speed, t).toArray(), [0, .9, 0], start+t+.25, random(2, 4), .5, random(1.2, 2.4), 1);
    }
    // Trees that catch fire from the blast, from the burning homes and from the gas. Where the trees stand is real, which ones burn is an illustration.
    const reach = scorchReach.value = 110*pit.value, { data, width } = scorch.value.image;
    data.fill(0);
    const fires = [{ x: target.x, z: target.z, start: -30*pit.value, reach: 45*pit.value }, ...ruins.slice(0, most).map(({ centre }, i) => ({ x: centre.x, z: centre.z, start: 1+i*.7, reach: 15 })),
      ...bursts.map(({ at, start }) => ({ x: at.x, z: at.z, start, reach: 17 }))];
    const bend = (x, up, z) => { // As VERTEX bends it.
      const away = Math.hypot(x-target.x, z-target.z), lean = smooth(severity(pressure(away, kg())), .55, 1), push = up*.6*lean/away;
      return [x+(x-target.x)*push, ground(x, z)+up*(1-.45*lean), z+(z-target.z)*push];
    };
    for (const { tree: { x, z, tall, limbs }, start: at } of treeFires(forest(reach), fires, touch ? 12 : 34)) {
      const start = Math.max(at, random(.6, 3)), wide = THREE.MathUtils.clamp(tall*.42, 1.1, 3.6), size = wide/2.2;
      const fallen = up => { // An orchard tree close to the blast lies on the ground, as VERTEX lays it.
        const away = Math.hypot(x-target.x, z-target.z), down = 1.45*smooth(severity(pressure(away, kg())), .62, .9), out = up*Math.sin(down)/away;
        return [x+(x-target.x)*out, ground(x, z)+up*Math.cos(down), z+(z-target.z)*out];
      };
      const limb = low => { // A place on a branch, or in the crown of an orchard tree.
        for (let i = 0; limbs.length && i < 8; i++) {
          const at = limbs[Math.floor(Math.random()*limbs.length)], up = at.y-ground(at.x, at.z);
          if (up > low*tall || i === 7) return bend(at.x, up, at.z);
        }
        const turn = random(0, 6.283), out = .7*wide*Math.sqrt(Math.random());
        const [a, b, c] = fallen(random(Math.max(low, .35), .95)*tall);
        return [a+Math.cos(turn)*out, b, c+Math.sin(turn)*out];
      };
      for (let i = 0; i < count(9); i++) add(2, limb(.6), [random(-.5, .5), random(2.2, 3.8), random(-.5, .5)], start+1+i*1.6, 14.5, .9*size, random(3.2, 5)*size, .06, true);
      for (let i = 0; i < count(46); i++) add(1.3, limb(i%4 ? .35 : .08), [random(-.15, .15), random(.2, .9)*size, random(-.15, .15)], start+random(0, 4), random(.55, 1.2), random(.35, .6)*size, random(.6, 1.05)*size, .5, true);
      for (let i = 0; i < count(8); i++) add(1, limb(.5), [random(-1.5, 1.5), random(3, 7), random(-1.5, 1.5)], start+random(0, 3), random(1.4, 2.8), .05, .02, .4, true); // Sparks.
      const step = 2*reach/width, column = v => Math.round((v+reach)/step-.5), cells = Math.ceil(1.7*wide/step), [a, , c] = limbs.length ? bend(x, tall*.8, z) : fallen(tall*.8);
      for (let i = -cells; i <= cells; i++) for (let k = -cells; k <= cells; k++) {
        const east = column((x+a)/2-target.x)+i, south = column((z+c)/2-target.z)+k, here = 2*(south*width+east), hot = 255*(1-Math.hypot(i, k)*step/(1.7*wide));
        if (east < 0 || south < 0 || east >= width || south >= width || hot <= data[here]) continue;
        data[here] = hot;
        data[here+1] = 255*start/LAST;
      }
    }
    scorch.value.needsUpdate = true;
    return puffs(list, { clock: uniforms.clock, strikeGrain: uniforms.strikeGrain });
  }

  function crater() {
    const rings = 26, turns = 72, at = [], tone = [], index = [], color = new THREE.Color(), earth = new THREE.Color('#4d3d2e'), dust = new THREE.Color('#645a4e');
    for (let r = 0; r <= rings; r++) for (let i = 0; i <= turns; i++) {
      const angle = i/turns*6.28319, wave = 1+.05*Math.sin(angle*5)+.035*Math.sin(angle*11+2);
      const far = CRATER.rim*pit.value*r/rings, x = target.x+Math.cos(angle)*far*wave, z = target.z+Math.sin(angle)*far*wave;
      const bump = Math.sin(x*5.3+z*2.1)*Math.sin(z*4.7-x*1.3);
      at.push(x, ground(x, z)+dig(far, pit.value)+bump*.09*Math.min(1, (rings-r)/6)+(r === rings ? -.05 : .07), z);
      // Black and wet at the bottom, fresh brown earth on the wall and the rim, dust at the edge.
      const out = far/pit.value;
      color.set('#17110c').lerp(earth, smooth(out, 1.2, CRATER.radius*.85)).lerp(dust, .7*smooth(out, CRATER.radius*1.25, CRATER.rim)).multiplyScalar(.85+.3*bump);
      tone.push(color.r, color.g, color.b, 1-smooth(out+bump*.5, CRATER.radius*1.35, CRATER.rim*.98)); // It fades into the ground around it.
      if (r < rings && i < turns) {
        const n = r*(turns+1)+i;
        index.push(n, n+1, n+turns+1, n+1, n+turns+2, n+turns+1);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(tone, 4));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, roughness: 1, side: THREE.DoubleSide }));
    mesh.receiveShadow = true;
    return mesh;
  }
  /** A disc over the scorched court that only the grass sees, so that none grows there. */
  function bareGround() {
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(26*pit.value, 40).rotateX(-Math.PI/2));
    mesh.name = 'leisure_scar';
    mesh.position.set(target.x, blast.value.y+3, target.z);
    return mesh;
  }

  const rocket = missile();
  const course = new THREE.Vector3(.5, .68, -.55).normalize(); // It comes down from the north-east.
  rocket.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), course);
  const wave = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24, 0, Math.PI*2, 0, Math.PI/2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { fade: { value: 0 } },
    vertexShader: 'varying vec3 out_, eye; void main() { vec4 at = modelMatrix*vec4(position,1.); out_ = normal; eye = normalize(cameraPosition-at.xyz); gl_Position = projectionMatrix*viewMatrix*at; }',
    fragmentShader: 'varying vec3 out_, eye; uniform float fade; void main() { gl_FragColor = vec4(1.,1.,1.,fade*pow(1.-abs(dot(normalize(out_),normalize(eye))),3.)); }',
  }));
  wave.visible = false;
  // The target on the ground, drawn over the trees and as large from afar as from nearby.
  const cross = new THREE.Group(), red = new THREE.MeshBasicMaterial({ color: '#e0141b', depthTest: false, transparent: true, side: THREE.DoubleSide, toneMapped: false, fog: false });
  cross.add(new THREE.Mesh(new THREE.RingGeometry(6, 7, 48), red), new THREE.Mesh(new THREE.CircleGeometry(1.3, 24), red));
  for (const [w, h, x, y] of [[4, 1, 7, 0], [4, 1, -7, 0], [1, 4, 0, 7], [1, 4, 0, -7]]) cross.add(new THREE.Mesh(new THREE.PlaneGeometry(w, h).translate(x, y, 0), red));
  cross.rotation.x = -Math.PI/2;
  cross.children.forEach(part => { part.renderOrder = 10; });
  scene.add(rocket, wave, cross);

  document.head.append(Object.assign(document.createElement('style'), { textContent: STYLE }));
  const flash = Object.assign(document.createElement('div'), { id: 'flash' });
  const panel = Object.assign(document.createElement('details'), { id: 'strike', className: 'panel', open: true });
  panel.innerHTML = `<summary>Home front simulator</summary>
    <div class="acts tabs"><button data-act="tab" data-value="shelters">Shelters</button><button data-act="tab" data-value="impact">Missile impact</button></div><p class="sum" aria-live="polite"></p><div class="page"></div>`;
  const dread = Object.assign(document.createElement('div'), { id: 'dread' }), dust = Object.assign(document.createElement('div'), { id: 'dust' });
  document.querySelector('#map').after(dread, dust); // Under the buttons and labels.
  document.body.append(flash, panel);
  const text = panel.querySelector('.page'), sum = panel.querySelector('.sum');
  panel.addEventListener('click', event => {
    const button = event.target.closest('button, input');
    if (button) acts[button.dataset.act](button.dataset.value);
  });
  let tab = 'shelters', view = '', adding = false, chosen = null; // view: what the colours show on the impact page.
  const homes = () => [...houses.values()].filter(house => house.home);
  const above = () => go('impact', target.x, target.z, 75*pit.value, 105*pit.value, 135*pit.value);

  // What the user knows about the village stays in this browser: homes with a mamad, shelters that count, planned shelters.
  let saved = null;
  try { saved = localStorage.getItem('home-front'); } catch { /* No storage. */ }
  const plans = readPlans(saved);
  const net = walkNetwork(plan), warning = () => WARNINGS[plans.warning].seconds, speed = () => PACES[plans.pace].speed;
  const counts = shelter => countsIn(shelter, plans);
  const missing = () => plan.homes-homes().length; // Homes that have not arrived yet. Until then every number would be of a part of the village.
  const places = () => [...plan.shelters, ...plans.added.map(([x, z], i) => ({ id: 'plan'+i, name: `Planned ${i+1}`, x, z, planned: i, confirmed: true }))];
  const kg = () => WARHEADS[plans.warhead];
  let shelters = [], risk = null, stale = false; // stale: homes arrived since the last count.
  const route = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: '#1d4ed8', depthTest: false, transparent: true, opacity: .85, toneMapped: false, fog: false }));
  route.renderOrder = 9;
  route.visible = false;
  scene.add(route);
  const onward = new THREE.Mesh(new THREE.BufferGeometry(), route.material.clone()); // From the gathering point to the first home.
  onward.material.color.set('#ff7a1a');
  onward.renderOrder = 9;
  onward.visible = false;
  scene.add(onward);
  const streets = streetNetwork(plan);
  const lay = (mesh, way, thick = .9) => {
    mesh.geometry.dispose();
    const line = way.map(([x, z]) => new THREE.Vector3(x, ground(x, z)+1, z));
    mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line, false, 'catmullrom', .1), line.length*3, thick, 6);
  };

  function forgetRescue() {
    mission = null;
    if (!zone) return;
    scene.remove(zone);
    zone.geometry.dispose();
    zone.material.dispose();
    zone = null;
  }

  /** Work out again who reaches what, after any change. */
  function replan() {
    try { localStorage.setItem('home-front', JSON.stringify(plans)); } catch { /* Private window: it is forgotten on reload. */ }
    pit.value = Math.cbrt(kg()/WARHEADS[0]);
    shelters = places().map(shelter => ({ ...shelter, door: net.nearest(shelter.x, shelter.z) }));
    const all = homes();
    for (const house of all) {
      house.at = { x: house.centre.x, z: house.centre.z };
      house.door ??= net.nearest(house.centre.x, house.centre.z);
      house.mamad = plans.mamad.includes(house.key);
    }
    assign(net, all, shelters.filter(counts), speed());
    risk = averageRisk(all, warning(), kg());
    stale = false;
    forgetRescue();
    show();
  }

  const pressed = (act, value, name, on, more = '') => `<button data-act="${act}" data-value="${value}" aria-pressed="${on}"${more}>${name}</button>`;
  const swatch = color => `<i style="background:${color}"></i>`;
  const paint = kind => { view = view === kind ? '' : kind; if (view) { shown = true; apply(); } show(); };
  const acts = {
    tab(value) {
      tab = value;
      chosen = null;
      adding = false;
      if (tab === 'shelters') go('homes', -60, 60, 0, 620, 420);
      else above();
      show();
    },
    launch,
    view: paint,
    rescue() { // The whole operation in one picture: the way in, the gathering point and the homes.
      view = 'rescue';
      shown = true;
      apply();
      show();
      const { road } = mission, [x, z] = road ? streets.net.points[road.gate.node] : [target.x, target.z], long = Math.max(260, Math.hypot(x-target.x, z-target.z));
      go('impact', (x+target.x)/2+(touch ? 0 : .17*long), (z+target.z)/2-(touch ? .5*long : 0), 0, // Clear of the panel.
        long*(touch ? 1.7 : .95), long*(touch ? .9 : .6));
    },
    gather() { panel.open = !touch; go('impact', mission.road.gather.x, mission.road.gather.z, 30, 90, 90); },
    site(place) { const { x, z } = mission.sites[place-1]; panel.open = !touch; go('impact', x, z, 25, 45, 45); },
    before() { shown = !shown; apply(); show(); },
    walk() { shown = true; view = ''; apply(); show(); panel.open = !touch; walk(); }, // On a phone the panel would cover the ruins.
    sound() { quiet = !quiet; show(); },
    air() { panel.open = !touch; above(); },
    aim() { aim(middle()); },
    warhead(value) { plans.warhead = Number(value); replan(); },
    crater() { panel.open = !touch; go('impact', target.x, target.z, 13*pit.value, 17*pit.value, 21*pit.value); },
    council() { plans.counted = {}; replan(); },
    official() { for (const shelter of plan.shelters) plans.counted[shelter.id] = shelter.confirmed || shelter.official; replan(); },
    again() {
      stage = 'ready';
      clock.value = -FALL;
      forgetRescue();
      bursts = [];
      view = '';
      shown = true;
      apply();
      after?.stop();
      after = null;
      whistle?.source.stop();
      whistle = null;
      dust.getAnimations().forEach(run => run.cancel());
      for (const mesh of [debris, effects, hole, bottles, ash].filter(Boolean)) {
        scene.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
        mesh.dispose?.();
      }
      debris = effects = hole = bottles = ash = null;
      show();
      if (!aerial()) above();
    },
    pace(value) { plans.pace = Number(value); replan(); },
    warning(value) { plans.warning = Number(value); replan(); },
    count(id) { plans.counted[id] = !counts(shelters.find(shelter => shelter.id === id)); replan(); },
    find(id) { const { x, z } = shelters.find(shelter => shelter.id === id); go('impact', x, z, 40, 90, 90); },
    remove(i) { plans.added.splice(Number(i), 1); replan(); },
    add() { adding = !adding; show(); },
    here() { // The way without a mouse.
      const { x, z } = middle();
      adding = false;
      plans.added.push([Math.round(x), Math.round(z)]);
      replan();
    },
    next() { // From the home that arrives last to the one that arrives first.
      const order = homes().sort((a, b) => b.seconds-a.seconds || a.number-b.number);
      chosen = order[(order.indexOf(chosen)+1)%order.length];
      show();
      go('impact', chosen.at.x, chosen.at.z, 40, 90, 90);
    },
    suggest() {
      const best = bestPlace(net, homes().filter(house => !house.mamad && house.seconds > warning()), (warning()-LEAVE)*speed());
      if (!best) return;
      plans.added.push([best.x, best.z]);
      replan();
      go('impact', best.x, best.z, 60, 190, 190);
    },
    mamad() {
      plans.mamad = chosen.mamad ? plans.mamad.filter(key => key !== chosen.key) : [...plans.mamad, chosen.key];
      replan();
    },
  };

  /** The chances in one home: with nothing, as planned now, and with a mamad. */
  function odds(house) {
    const chance = ({ room, x, z }) => survival(pressure(Math.hypot(x-target.x, z-target.z), kg()), room), at = { x: house.centre.x, z: house.centre.z };
    return { without: chance({ room: 'home', ...at }), plan: chance(house.home ? refuge(house, warning()) : { room: 'home', ...at }), inside: chance({ room: 'mamad', ...at }) };
  }
  function fate(house) {
    const { without, plan: protectedBy, inside } = odds(house), safe = house.home && refuge(house, warning());
    return `${levelOf(house.hit)?.name ?? 'No visible damage'} · ${Math.round(house.away)} m from the impact
${view === 'rescue' && mission && house.home ? `      ${ORDER.find(({ id }) => id === house.order).name}${house.place ? `: number ${house.place}, ${outOf100(house.saved)} of every 100 people alive and unable to get out` : ''}\n` : ''}      Chance to survive: ${percent(without)}
      In a mamad: ${percent(inside)}${safe && safe.room === 'mamad' && !house.mamad ? `\n      In ${house.shelter.planned === undefined ? 'the public shelter they reach' : 'the planned shelter, which does not exist yet'}: ${percent(protectedBy)}` : ''}
      ${house.mamad ? 'This home has a mamad.' : verdict(without, inside)}`;
  }
  const walkOf = house => house.mamad ? 'Has a mamad' : house.shelter
    ? `${house.shelter.name}${house.shelter.planned === undefined ? '' : ' (does not exist yet)'}: ${Math.round(house.metres)} m, ${minutes(house.seconds)} from the siren` : 'No shelter is counted';

  const waiting = () => [`Loading the map: <b>${homes().length}</b> of ${plan.homes} homes are here. The numbers come when all of them are.`, ''];
  const planned = () => plans.added.length ? `<b>${plans.added.length} planned ${plans.added.length === 1 ? 'shelter that does' : 'shelters that do'} not exist yet</b>` : '';
  function shelterPage() {
    if (missing()) return waiting();
    const all = homes(), open = all.filter(house => !house.mamad), late = level => open.filter(house => lateness(house.seconds, warning()) === level).length;
    const counted = shelters.filter(counts), unsure = shelters.filter(shelter => !shelter.confirmed && !counts(shelter)).length;
    const per = n => n.toFixed(1);
    return [`<b>${late(LATE[0])}</b> of ${open.length} homes${open.length < all.length ? ' without a mamad' : ''} reach a public shelter in time${planned() && `, counting ${planned()}`}.`, `<div class="acts">${pressed('council', '', 'Confirmed only', plan.shelters.every(shelter => counts(shelter) === shelter.confirmed))}${pressed('official', '', 'Government map too', plan.shelters.every(shelter => counts(shelter) === (shelter.confirmed || shelter.official)))}</div>
      ${unsure ? `<small class="note">${unsure} more places are marked “?”: known positions, but not known whether they open to the public. Tick what you have checked.</small>` : ''}
      <h3>Warning before impact</h3><div class="acts three">${WARNINGS.map(({ name }, i) => pressed('warning', i, name, i === plans.warning)).join('')}</div>
      <h3>Pace on foot</h3><div class="acts three">${PACES.map(({ name }, i) => pressed('pace', i, name, i === plans.pace)).join('')}</div>
      <table>${LATE.map(level => `<tr><td>${swatch(level.color)}${level.name}</td><td>${late(level)}</td></tr>`).join('')}
        <tr><td>${swatch(MAMAD)}Has a mamad</td><td>${all.length-open.length}</td></tr></table>
      ${chosen ? `<div class="chosen"><b>Chosen home</b><br>${walkOf(chosen)}<label><input type="checkbox" data-act="mamad" ${chosen.mamad ? 'checked' : ''}>This home has a mamad</label></div>`
        : '<small class="note">Click a home to see its way to the shelter, or to mark that it has a mamad.</small>'}
      <div class="acts"><button data-act="next" style="grid-column:1/-1">${chosen ? 'Next home' : 'Go through the homes, last to arrive first'}</button></div>
      <h3>Shelters (${counted.length} counted)</h3>
      ${shelters.map(shelter => `<div class="place">${shelter.planned === undefined
        ? `<label title="${shelter.source}"><input type="checkbox" data-act="count" data-value="${shelter.id}" ${counts(shelter) ? 'checked' : ''}>${shelter.name}${shelter.confirmed ? '' : ' (to confirm)'}</label>`
        : `<span>${shelter.name}</span>`}
        <span>${shelter.planned === undefined ? '' : `<button data-act="remove" data-value="${shelter.planned}" aria-label="Remove ${shelter.name}">Remove</button> `}<button data-act="find" data-value="${shelter.id}" aria-label="Show ${shelter.name}">Show</button></span></div>`).join('')}
      <div class="acts">${pressed('suggest', '', 'Suggest best place', false, late(LATE[0]) === open.length ? ' disabled' : '')}${pressed('add', '', adding ? 'Click the map…' : 'Add on the map', adding)}
        ${adding ? '<button data-act="here" style="grid-column:1/-1">Add at the middle of the view</button>' : ''}</div>
      ${risk ? `<h3>One ${kg().toLocaleString('en')} kg missile somewhere among the homes</h3>
      <table><tr><td>No protection</td><td>${per(risk.none)}</td></tr><tr><td>This plan</td><td>${per(risk.plan)}</td></tr><tr><td>A mamad in every home</td><td>${per(risk.all)}</td></tr></table>
      <small class="note">Average deaths among 1,000 residents at home, over ${risk.impacts} impact points.</small>` : ''}
      <small class="note">Times start at the siren and include ${LEAVE} s to leave the home. People who are too late stay at home. ${plans.added.length ? 'A suggested place is a point on the road that the most homes reach in time: look for land beside it. ' : ''}The way follows streets and paths. How many people fit in a shelter is not known here. Check the warning time of your area with the Home Front Command, and follow its instructions in a real emergency.</small>`];
  }
  function impactPage() {
    if (stage === 'falling') return [clock.value < 0 ? 'Incoming…' : '<b>Impact.</b>', ''];
    if (missing()) return waiting();
    if (stage === 'ready') return ['<b>Click the map</b> to choose where the missile lands. The red target shows the spot.', `<button class="launch" data-act="launch" ${uniforms.strikeLand.value && meshes.length ? '' : 'disabled'}>Launch</button>
      <div class="acts" style="margin-top:6px"><button data-act="aim" style="grid-column:1/-1">Target the middle of the view</button></div>
      <h3>Warhead</h3><div class="acts three">${WARHEADS.map((mass, i) => pressed('warhead', i, `${mass.toLocaleString('en')} kg`, i === plans.warhead)).join('')}</div>
      <small class="note">One ballistic missile that explodes on the ground, counted as so many kilograms of TNT.</small>`];
    if (view === 'rescue' && mission) return rescuePage();
    const all = homes().map(odds), helped = homes().filter(house => !house.mamad).map(odds).filter(({ without, inside }) => inside-without >= .01 && inside >= .5).length, close = all.filter(({ inside }) => inside < .5).length;
    return [`<b>${helped}</b> ${helped === 1 ? 'home' : 'homes'} where a mamad would save lives.${close ? `<br><b>${close}</b> too close: even a mamad is not enough.` : ''}${planned() && `<br>“Plan” counts ${planned()}.`}`, `<table><thead><tr><th scope="col">Chance to survive</th><th scope="col">None</th><th scope="col">Plan</th><th scope="col">Mamad</th></tr></thead><tbody>${ODDS.map(level => `<tr>
        <td>${swatch(level.color)}${level.name}</td>${['without', 'plan', 'inside'].map(room => `<td>${all.filter(chances => oddsOf(chances[room]) === level).length}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <button class="rescue" data-act="rescue">Rescue: where to start</button>
      <h3>Chance to survive, on the map</h3><div class="acts three">${pressed('view', 'without', 'None', view === 'without')}${pressed('view', 'plan', 'Plan', view === 'plan')}${pressed('view', 'inside', 'Mamad', view === 'inside')}</div>
      <div class="acts three" style="margin-top:6px">${pressed('before', '', 'Before', !shown)}<button data-act="walk">Walk</button><button data-act="crater">Crater</button>
        <button data-act="air">From the air</button>${pressed('sound', '', 'Sound', !quiet)}<button data-act="again">New impact</button></div>
      <p>${kg().toLocaleString('en')} kg: a crater about ${Math.round(2*CRATER.radius*pit.value)} m wide and ${(CRATER.depth*pit.value).toFixed(1)} m deep.</p>
      <small class="note">Numbers are homes. None: no protection. Plan: the shelters and mamads of the other page. Mamad: one in every home. Labels read “none → ${view === 'plan' ? 'plan' : 'mamad'}”. Click a building for its details. An estimate from published blast tables, not a prediction: fragments, fire and injuries are not counted. The size of the crater is typical, and where fires start, which trees burn and where gas cylinders explode is an illustration. So is the whistle: a real ballistic missile is faster than sound, so it hits before it is heard. Never wait for a whistle before you take shelter.</small>`];
  }

  /** Whether a gas cylinder at this home can still burst. */
  const alight = house => bursts.some(({ house: at, start }) => at === house && clock.value < start);
  const waitingGas = () => new Set(bursts.filter(({ start }) => clock.value < start).map(({ house }) => house));
  /** The rescue plan for this impact: { sites, total, road, clear }. */
  function planRescue() {
    const all = homes();
    for (const house of all) {
      const at = refuge(house, warning());
      Object.assign(house, { x: house.centre.x, z: house.centre.z, alive: odds(house).plan, inside: at.x === house.at.x && at.z === house.at.z });
    }
    const { sites, total } = triage(all), gas = [...new Set(bursts.map(({ house }) => house))], rim = CRATER.rim*pit.value+6;
    const fallen = [...houses.values()].filter(({ hit }) => hit >= .8);
    const closed = (x, z) => Math.hypot(x-target.x, z-target.z) < rim || fallen.some(({ box }) => x > box.min.x-3 && x < box.max.x+3 && z > box.min.z-3 && z < box.max.z+3); // Rubble lies up to there.
    const road = access(streets, { impact: target, gas, sites, closed });
    const near = [target, ...gas], clear = all.filter(({ x, z, hit }) => hit < .55 && near.some(at => Math.hypot(at.x-x, at.z-z) < PUBLIC)).length;
    return { sites, total, gas, road, clear };
  }
  /** The ways and the danger area of the rescue plan. */
  function showRescue(on) {
    const road = on ? mission.road : null;
    onward.visible = Boolean(road?.on);
    if (road) {
      route.visible = road.way.length > 1;
      route.material.color.set('#1d4ed8');
      if (route.visible) lay(route, road.way, 1.3);
      if (road.on) lay(onward, road.on, 1.3);
    }
    if (on && !zone && mission.gas.length) scene.add(zone = dangerZone(mission.gas, ground));
    if (!zone) return;
    zone.visible = on;
    zone.material.uniforms.places.value.forEach((place, i) => { place.z = alight(mission.gas[i]) ? 1 : 0; });
  }
  const outOf100 = share => share < .005 ? 'under 1' : Math.round(share*100);
  function rescuePage() {
    const { sites, total, road, clear, gas } = mission, count = id => homes().filter(house => house.order === id).length, burning = waitingGas().size;
    const wait = burning ? `<b>Wait outside the red area.</b> Gas can still explode at ${burning} ${burning === 1 ? 'home' : 'homes'}.` : gas.length ? '<b>Go in now.</b> The cylinders of this simulation have burst.' : '<b>Go in now.</b>';
    return [sites.length ? `${wait}<br>Start at the <b>${count('first')}</b> red ${count('first') === 1 ? 'home' : 'homes'}: half of the people who can still be saved are there.` : 'No home has fallen in. Knock at the damaged ones and check.', `
      <table>${ORDER.map(({ id, name, color }) => `<tr><td>${swatch(color)}${name}</td><td>${count(id)}</td></tr>`).join('')}</table>
      ${road ? `<h3>Way in</h3><p>Come in by the <b>${road.gate.name.toLowerCase()}</b> from road 5711 and gather at the blue sign after ${Math.round(road.metres/10)*10} m. It is out of the smoke and at least ${PUBLIC} m from the impact and the gas.${road.on ? ` The orange line leads to home 1${road.last > 25 ? `; the last ${Math.round(road.last/5)*5} m are on foot, because the street is blocked or ends` : ''}.` : ''}${road.other ? '' : ' Do not use the other entrance: it is blocked or in danger.'}</p>
      <div class="acts"><button data-act="gather">Gathering point</button><button data-act="site" data-value="1" ${sites.length ? '' : 'disabled'}>Home 1</button></div>`
        : '<h3>Way in</h3><p><b>No street from outside is open.</b> Come on foot or across the fields.</p>'}
      ${sites.length ? `<h3>Order of search</h3><small>Alive and unable to get out, of every 100 people inside</small>
      ${sites.slice(0, 10).map(house => `<div class="place"><span><b>${house.place}</b> · ${Math.round(house.away)} m from the impact${house.mamad ? ' · mamad' : ''}${alight(house) ? ' · gas' : ''}</span><span>${outOf100(house.saved)} <button data-act="site" data-value="${house.place}" aria-label="Show home ${house.place}">Show</button></span></div>`).join('')}
      <p>With four people in every home, about ${Math.max(1, Math.round(total*4))} are alive under the ruins of ${sites.length} homes.</p>` : ''}
      <h3>Gas</h3><p>Red: crews wait ${CREW} m away until the gas has burst or its valve is closed. White line: clear everyone else out to ${PUBLIC} m, ${clear} more homes.</p>
      <div class="acts" style="margin-top:6px"><button data-act="view" data-value="rescue">Back to the results</button><button data-act="rescue">Whole plan</button></div>
      <small class="note">A simulation for planning, not an order: in a real event the commander on the spot decides, by who is known to be missing. Nobody knows here how many people are at home or where gas stands: treat every damaged home as if it had gas. Only homes are ranked. Check the kindergartens, public buildings and shelters too. Search order as in the UN guide for rescue teams: most people alive first. Shares of trapped people come from earthquakes (Coburn, Spence and Pomonis, 1992). The wind is from the west.</small>`];
  }

  /** Write the panel, colour the buildings and prepare the labels for what is shown now. */
  function show() {
    const active = document.activeElement?.closest?.('#strike [data-act]')?.dataset;
    for (const button of panel.querySelectorAll('.tabs button')) button.setAttribute('aria-pressed', button.dataset.value === tab);
    if (view === 'rescue' && tab === 'impact' && stage === 'after' && !missing()) mission ??= planRescue();
    const [result, page] = tab === 'shelters' ? shelterPage() : impactPage();
    if (sum.innerHTML !== result) sum.innerHTML = result;
    text.innerHTML = page;
    if (active) { // The button that was pressed is a new one now. After "Remove" its place holds another shelter's, so the focus moves on.
      const again = active.act !== 'remove' && [...text.querySelectorAll('[data-act]:enabled')].find(({ dataset }) => dataset.act === active.act && dataset.value === active.value);
      (again || panel.contains(document.activeElement) || text.querySelector('[data-act=add]') || panel.querySelector('.tabs button'))?.focus?.({ preventScroll: true });
    }
    const reach = tab === 'shelters', ready = homes().length > 0 && !missing();
    const saving = !reach && stage === 'after' && shown && view === 'rescue', after = !reach && stage === 'after' && shown && view && !saving;
    survey.value = ready && (reach || after || saving) ? 1 : 0;
    marks = [];
    if (survey.value) {
      const { data } = uniforms.paints.value.image, color = new THREE.Color();
      for (const house of houses.values()) {
        const chances = after && odds(house);
        const tone = saving ? (house.home ? ORDER.find(({ id }) => id === house.order).color : '#c9ccc8') : after ? oddsOf(chances[view]).color : !house.home ? '#c9ccc8' : house.mamad ? MAMAD : lateness(house.seconds, warning()).color;
        color.set(tone).toArray(data, house.number*4);
        if (!house.home || (saving && !house.place)) continue;
        if (saving) {
          marks.push({ key: house.key, words: `${house.place}${house.place <= 10 && alight(house) ? ' · gas' : ''}`, kind: `rank ${house.order}`, tone, rank: house.place, far: house.place <= 10, at: new THREE.Vector3(house.centre.x, house.box.max.y+4, house.centre.z) });
          continue;
        }
        const words = after ? (chances.without >= .985 ? percent(chances.without) : `${percent(chances.without)} → ${percent(chances[view === 'plan' ? 'plan' : 'inside'])}`).replaceAll('over ', '>').replaceAll('under ', '<')
          : house.mamad ? 'mamad' : minutes(house.seconds);
        marks.push({ key: house.key, words, tone, rank: after ? chances.without : house === chosen ? -1 : 2, far: after ? chances.without < .985 : house === chosen, at: new THREE.Vector3(house.centre.x, house.box.max.y+4, house.centre.z) });
      }
      uniforms.paints.value.needsUpdate = true;
    }
    if (saving && mission.road) {
      const { gate, gather, other } = mission.road, stand = ({ x, z }) => new THREE.Vector3(x, ground(x, z)+7, z), place = ({ node }) => { const [x, z] = streets.net.points[node]; return { x, z }; };
      marks.push({ key: 'gather', words: 'Gather here', kind: 'gather', rank: 0, far: true, at: stand(gather) }, { key: 'gate', words: `Way in: ${gate.name}`, kind: 'gate', rank: 0, far: true, at: stand(place(gate)) });
      if (other) marks.push({ key: 'other', words: `Second way in: ${other.name}`, kind: 'gate', rank: 0, far: true, at: stand(place(other)) });
    }
    if (reach) for (const shelter of shelters) marks.push({ key: shelter.id, words: `${shelter.name}${counts(shelter) ? '' : ' ?'}`, kind: `shelter${shelter.planned === undefined ? '' : ' planned'}${counts(shelter) ? '' : ' unsure'}`, rank: 0, far: true, at: new THREE.Vector3(shelter.x, ground(shelter.x, shelter.z)+7, shelter.z) });
    marks.sort((a, b) => a.rank-b.rank);
    for (const [key, label] of labelled) if (!marks.some(mark => mark.key === key)) {
      label.remove();
      labelled.delete(key);
    }
    const way = reach && chosen && !chosen.mamad && chosen.shelter ? [[chosen.centre.x, chosen.centre.z], ...chosen.way(), [chosen.shelter.x, chosen.shelter.z]] : null;
    route.visible = Boolean(way);
    if (way) route.material.color.set(chosen.shelter.planned === undefined ? '#1d4ed8' : '#7e22ce');
    if (way) lay(route, way);
    showRescue(saving);
  }

  const layer = Object.assign(document.createElement('div'), { id: 'odds', ariaHidden: 'true' });
  document.querySelector('#map').after(layer); // Under the panels.
  const labelled = new Map();
  let marks = [];
  /** Keep the labels over their buildings. Where two would overlap, the more important one stays; the other shows from nearer. */
  function label() {
    const placed = [];
    for (const { key, words, tone, kind = '', far, at } of marks) {
      if (!labelled.has(key)) layer.append(labelled.set(key, document.createElement('span')).get(key));
      const element = labelled.get(key), { style } = element, away = at.distanceTo(camera.position), seen = p.copy(at).project(camera);
      const x = (seen.x+1)/2*innerWidth, y = (1-seen.y)/2*innerHeight, half = words.length*3.6+10;
      const hidden = seen.z >= 1 || Math.abs(seen.x) > 1.05 || Math.abs(seen.y) > 1.05 || (!far && away > (tab === 'shelters' ? 520 : 170))
        || placed.some(([a, b, other]) => Math.abs(a-x) < half+other && Math.abs(b-y) < 24);
      style.display = hidden ? 'none' : '';
      if (hidden) continue;
      placed.push([x, y, half]);
      if (element.textContent !== words) element.textContent = words;
      if (element.className !== kind) element.className = kind;
      style.borderColor = kind.startsWith('rank') ? '' : tone ?? '';
      style.setProperty('--tone', tone ?? '');
      style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`;
    }
  }

  /** Stand at the edge of the crater, on the side from where most ruins are in view behind it, and outside every building. */
  function walk() {
    const ruins = [...houses.values()].filter(house => house.hit >= .5), far = CRATER.rim*pit.value+6;
    const taken = (east, south) => [...houses.values()].some(({ box }) => east > box.min.x-1.2 && east < box.max.x+1.2 && south > box.min.z-1.2 && south < box.max.z+1.2);
    const spots = Array.from({ length: 36 }, (_, i) => {
      const yaw = i*Math.PI/18, x = target.x+Math.sin(yaw)*far, z = target.z+Math.cos(yaw)*far;
      const seen = ruins.reduce((sum, { centre }) => {
        const east = centre.x-x, south = centre.z-z, away = Math.hypot(east, south);
        return sum+(-(east*Math.sin(yaw)+south*Math.cos(yaw)) > .85*away && away > far ? 1/(away+20) : 0);
      }, 0);
      return { x, z, yaw, worth: seen-(taken(x, z) ? 10 : 0) };
    });
    const { x, z, yaw } = spots.sort((a, b) => b.worth-a.worth)[0];
    go('ruins', x, z, yaw);
  }
  function aim({ x, z }) {
    Object.assign(target, { x, z });
    blast.value.set(x, ground(x, z), z, 0);
    cross.position.set(x, blast.value.y+.5, z);
  }

  function launch() {
    if (stage !== 'ready') return;
    view = '';
    context ??= new AudioContext(); // During the click, or the browser keeps it silent.
    context.resume();
    tape(boom);
    tape(burst);
    tape(dive);
    for (const house of houses.values()) house.hit = null;
    judge();
    meshes.forEach(mark);
    debris = rubble(breakUp(), { clock, blast });
    effects = clouds();
    hole = crater();
    bottles = cylinders();
    ash = calm() ? null : ashes(touch ? 260 : 900, { clock });
    scene.add(debris, effects, hole, bottles, ...(ash ? [ash] : []));
    stage = 'falling';
    panel.open = !touch; // On a phone the panel would cover the blast.
    clock.value = -FALL;
    shadowsDone = false;
    apply();
    show();
  }

  /** Show the village before or after the blast. */
  function apply() {
    const hit = shown && clock.value > 0;
    blast.value.w = hit ? clock.value*SOUND : 0;
    for (const mesh of [debris, effects, hole, bottles, ash]) if (mesh) mesh.visible = hit;
    if (hit && !scar) grass.add(scar = bareGround());
    if (!hit && scar) {
      grass.remove(scar);
      scar = null;
    }
    shade();
  }

  const eye = new THREE.Object3D();
  /** From the air, look up at the missile and follow it down. The map controls turn the camera back by themselves. */
  function follow() {
    const part = smooth(clock.value, -FALL, .9-FALL)*(1-smooth(clock.value, 0, .5));
    if (!part || calm() || !aerial()) return;
    eye.position.copy(rocket.position); // An object faces the other way than a camera, so look back from the missile.
    eye.up.copy(camera.up);
    eye.lookAt(camera.position);
    camera.quaternion.slerp(eye.quaternion, part);
  }

  document.addEventListener('visibilitychange', () => { if (context) document.hidden ? context.suspend() : context.resume(); });
  const heard = () => !muted() && !quiet;
  const tapes = new Map(); // Each sound is computed once: it takes long enough to be seen as a pause.
  function tape(make) {
    if (!tapes.has(make)) {
      const wave = make(context.sampleRate), buffer = context.createBuffer(1, wave.length, context.sampleRate);
      buffer.copyToChannel(wave, 0);
      tapes.set(make, buffer);
    }
    return tapes.get(make);
  }
  /** A sound from a place, some seconds late because sound is slower than light. */
  function bang(make, at, loud, to = context.destination, playbackRate = 1) {
    if (!heard()) return;
    const source = new AudioBufferSourceNode(context, { buffer: tape(make), playbackRate }), away = camera.position.distanceTo(at);
    source.connect(new GainNode(context, { gain: loud*THREE.MathUtils.clamp(1.1-away/900, .25, 1) })).connect(to);
    source.start(context.currentTime+away/SOUND);
  }

  /** The dive. Its speed is corrected all the time, so that it ends at the bang when the camera moves or the pictures come slowly. */
  function whistling() {
    const now = context.currentTime, away = camera.position.distanceTo(blast.value), left = away/SOUND-clock.value;
    if (left < .02) return;
    if (!whistle) {
      const source = new AudioBufferSourceNode(context, { buffer: tape(dive) }), volume = new GainNode(context, { gain: 0 });
      whistle = { source, volume: volume.gain, now, place: Math.max(0, LEAD-left) };
      source.connect(volume).connect(context.destination);
      source.start(now, whistle.place);
    }
    const { playbackRate } = whistle.source;
    whistle.place += (now-whistle.now)*playbackRate.value;
    whistle.now = now;
    playbackRate.setTargetAtTime(THREE.MathUtils.clamp((LEAD-whistle.place)/left, .5, 2), now, .06); // A slide: a jump in pitch would be heard.
    whistle.volume.setTargetAtTime(heard() && tab === 'impact' ? .8*THREE.MathUtils.clamp(1.1-away/900, .25, 1) : 0, now, .03);
  }

  return {
    /** The terrain is known: { heights, size, half_m, step_m }. */
    terrain({ heights, size, half_m, step_m }) {
      const level = ground(COURT.x, COURT.z);
      const values = Uint16Array.from(heights, h => THREE.DataUtils.toHalfFloat(h-level));
      const land = uniforms.strikeLand.value = new THREE.DataTexture(values, size, size, THREE.RedFormat, THREE.HalfFloatType);
      land.minFilter = land.magFilter = THREE.LinearFilter;
      land.needsUpdate = true;
      uniforms.landGrid.value.set(half_m, step_m, size, level);
      aim(target);
      show();
    },
    /** A mesh of the map, or of one of its tiles, with the buildings in it. */
    add(mesh, records) {
      const kind = kindOf(mesh.name), { material } = mesh;
      if (!kind) return;
      if (!depths.has(material)) {
        const leafless = /leaves|petals|far$|crops|reeds|grass/.test(mesh.name) ? '1.05' : '0.';
        damage(material, kind, uniforms, leafless);
        if (isBuilding(kind)) material.side = THREE.DoubleSide; // The inside shows through the holes.
        const depth = new THREE.MeshDepthMaterial({ map: material.alphaTest ? material.map : null, alphaTest: material.alphaTest });
        damage(depth, kind, uniforms, leafless);
        depths.set(material, depth);
        material.needsUpdate = true;
      }
      mesh.customDepthMaterial = depths.get(material);
      if (/bark$/.test(mesh.name)) barks.push(mesh);
      if (!isBuilding(kind) || !records) return;
      const entry = { mesh, records };
      meshes.push(entry);
      measure(entry);
      stale ||= mesh.name === 'building_stucco'; // More homes: the far ones arrive after the map is on screen.
      if (stage !== 'ready') { // A tile that came after the blast.
        judge();
        mark(entry);
      }
    },
    remove(gone) {
      meshes.splice(0, meshes.length, ...meshes.filter(({ mesh }) => !gone.includes(mesh)));
      barks.splice(0, barks.length, ...barks.filter(mesh => !gone.includes(mesh)));
    },
    /** Everything is in the scene, the planted trees too. */
    ready() {
      scene.traverse(node => { if (node.isInstancedMesh && depths.has(node.material)) node.customDepthMaterial = depths.get(node.material); });
    },
    dig: (x, z) => blast.value.w > 0 ? dig(Math.hypot(x-target.x, z-target.z), pit.value) : 0,
    /** Whether a walker can step through this hit of a ray: the wall is no longer there. */
    open({ object, face, point }) {
      if (!blast.value.w) return false;
      const { hit } = object.geometry.attributes;
      return (hit ? hit.getX(face.a) : severity(pressure(Math.hypot(point.x-target.x, point.z-target.z), kg()))) >= (hit ? .6 : .75);
    },
    describe(record, mesh) {
      const house = houses.get(keyOf(record, mesh));
      return house && (tab === 'impact' ? blast.value.w && fate(house) : house.home && walkOf(house)) || '';
    },
    /** A click on the map. Returns whether it was used up here. */
    click({ object, faceIndex, point }) {
      if (tab === 'impact') {
        if (stage !== 'ready' || !aerial()) return false;
        aim(point);
        return true;
      }
      if (adding) {
        adding = false;
        plans.added.push([Math.round(point.x), Math.round(point.z)]);
        replan();
        return true;
      }
      const records = meshes.find(({ mesh }) => mesh === object)?.records;
      const house = records && houses.get(keyOf(records.find(([end]) => faceIndex < end), object));
      chosen = house?.home ? house : null;
      show();
      return false;
    },
    update(delta) {
      if (stale) replan();
      cross.visible = tab === 'impact' && clock.value < 0;
      cross.scale.setScalar(Math.max(1, camera.position.distanceTo(cross.position)/170));
      label();
      if (stage === 'ready') return;
      const before = clock.value;
      clock.value += delta;
      rocket.visible = clock.value < 0;
      rocket.position.set(target.x, blast.value.y, target.z).addScaledVector(course, Math.max(0, -clock.value)*230);
      follow();
      whistling();
      if (clock.value < 0) return;
      if (before < 0) {
        const away = camera.position.distanceTo(rocket.position);
        bang(boom, rocket.position, 1);
        whistle?.source.stop(context.currentTime+away/SOUND);
        after = aftermath(context, THREE.MathUtils.clamp(1.3-away/500, .15, 1));
        after.volume.value = 0;
        if (!calm()) {
          flash.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1300, easing: 'ease-out' });
          dust.animate([{ opacity: 0 }, { opacity: .62, offset: .08 }, { opacity: 0 }], { duration: 7000, delay: 1000*away/SOUND+500, easing: 'ease-out' }); // The dust comes with the wave and takes the daylight.
        }
        apply();
        show();
      }
      if (shown) blast.value.w = clock.value*SOUND;
      const reach = clock.value*SOUND, away = camera.position.distanceTo(rocket.position);
      wave.visible = shown && reach < 420;
      wave.position.copy(rocket.position);
      wave.scale.setScalar(Math.max(.1, reach));
      wave.material.uniforms.fade.value = .5*(1-reach/420);
      if (!shadowsDone) shade();
      shadowsDone = clock.value > 3 && !(before < 40 && clock.value >= 40); // Once more when the burning trees have lost their leaves.
      // The picture shakes when the wave reaches the camera. A shifted view leaves the camera itself where it is.
      const jolt = (since, strong, fade) => since < 0 || since > 5 ? 0 : strong*Math.exp(-since*fade);
      const since = clock.value-away/SOUND;
      let force = jolt(since, 40, 1.5)*Math.min(1, 160/away);
      if (shown) throwCylinders();
      for (const { start, at } of bursts) {
        const far = camera.position.distanceTo(at), passed = moment => before < moment && clock.value >= moment && shown && tab === 'impact';
        if (passed(start-HISS)) bang(burst, at, .85, after?.ears);
        if (passed(start) && !calm() && far < 160) flash.animate([{ opacity: .3*(1-far/160) }, { opacity: 0 }], { duration: 260, easing: 'ease-out' });
        if (before < start && clock.value >= start && view === 'rescue') show(); // One danger less.
        force += jolt(clock.value-start-far/SOUND, 15, 2.6)*Math.min(1, 70/far);
      }
      if (calm() || !shown || force < .3) force = 0;
      const real = shown && tab === 'impact';
      const dark = real && !view ? (aerial() ? .3 : .85)*smooth(clock.value, .2, 4) : 0;
      gloom.value += (dark-gloom.value)*Math.min(1, delta*3);
      dread.style.opacity = real && !view ? 1 : 0; // The colours of the survey must stay readable.
      if (ash) {
        ash.visible = real && !view;
        ash.material.uniforms.tall.value = innerHeight*devicePixelRatio;
      }
      after?.volume.setTargetAtTime(real && heard() ? 1 : 0, context.currentTime, .15);
      if (force) camera.setViewOffset(innerWidth, innerHeight, force*Math.sin(since*61), force*Math.sin(since*47+1), innerWidth, innerHeight);
      else if (camera.view?.enabled) camera.clearViewOffset();
      if (stage === 'falling' && clock.value > 9) {
        if (aerial()) panel.open = true;
        stage = 'after'; // The ruins keep their real colours until one of the buttons is pressed.
        show();
      }
    },
  };
}
