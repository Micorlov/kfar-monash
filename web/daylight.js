import * as THREE from 'three';
import { edgesAt, roadEdges, roadSoil } from './edges.js';
import { UNFOLD, paintClouds } from './clouds.js';
import { aggregate } from './aggregate.js';
import { ROOM } from './rooms.js';

// Afternoon sun in the west. The sky, reflections and shadows use the same direction.
export const sunlight = new THREE.Vector3(-1.46, 1.19, .56).normalize();
export const poolTime = { value: 0 };
const turf = { value: null }; // The grass picture of the ground.
const watered = { value: null }, unwatered = { value: null }; // Those of the garden lawns and of the land around them.

// A small repeatable noise texture shared by the sky and the ground materials.
const pixels = new Uint8Array(256 * 256);
let seed = 1971;
for (let i = 0; i < pixels.length; i++) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  pixels[i] = seed >>> 24;
}
export const grain = new THREE.DataTexture(pixels, 256, 256, THREE.RedFormat);
grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
grain.magFilter = THREE.LinearFilter;
grain.minFilter = THREE.LinearMipmapLinearFilter;
grain.generateMipmaps = true;
grain.anisotropy = 8; // The grain of wood is long and thin.
grain.needsUpdate = true;

// Five samples leave a visible hatch in the soft edge of a shadow. Phones keep five.
if (!globalThis.matchMedia?.('(pointer: coarse)').matches) THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
  /shadow = \(\s*texture\( shadowMap, vec3\([^;]*vogelDiskSample\( 4, 5[^;]*;/, `
    shadow = 0.;
    for (int i = 0; i < 14; i++) shadow += texture(shadowMap, vec3(shadowCoord.xy + vogelDiskSample(i, 14, phi)*radius, shadowCoord.z));
    shadow /= 14.;`);

// World coordinates of the rear axle and the rotation back to car space.
// Off the map until the driver enters the car.
export const axle = new THREE.Vector4(5000, 5000, 1, 0);
export function placeCarShadow({ x, z, yaw }) {
  axle.set(x,z,Math.cos(yaw),Math.sin(yaw));
}

// Always a deep blue day with white fair-weather clouds, as the user asked. The clouds cast no shade on the ground.
export function daylightSky(renderer) {
  const clouds = paintClouds(renderer, sunlight, matchMedia('(pointer: coarse)').matches ? 1536 : 4096);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { aerial: { value: 0 }, clouds: { value: clouds }, sun: { value: sunlight }, grain: { value: grain }, time: poolTime },
    vertexShader: `varying vec3 ray;
      void main() {
        ray = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `varying vec3 ray;
      uniform sampler2D clouds, grain;
      uniform vec3 sun;
      uniform float aerial, time;
      ${UNFOLD}
      // The painted clouds, carried along by the wind.
      vec4 cloudAt(vec3 d, float drift) {
        vec2 over = d.xz/max(d.y,.03)+drift*vec2(.55,-.25); // In units of the height of the clouds.
        return texture2D(clouds,unfold(normalize(vec3(over.x,1.,over.y))));
      }
      void main() {
        vec3 d = normalize(ray);
        float h = max(0., d.y);
        float facing = max(0.,dot(d,sun));
        vec3 sky = mix(vec3(.43,.70,.93), vec3(.010,.185,.66), 1.-exp(-4.35*h));
        sky += vec3(.22,.19,.13)*pow(facing,8.);
        sky += vec3(1.,.85,.6)*(1.5*pow(facing,190.)+8.*smoothstep(.99991,.99997,facing));
        if (d.y > 0.) {
          // Each stretch of drift ends where the next has begun, so clouds melt away while others form.
          float turn = time/420., share = fract(turn), next = smoothstep(.86,1.,share);
          vec4 cloud = cloudAt(d,share-.5);
          cloud.rgb *= cloud.rgb;
          if (next > 0.) {
            vec4 other = cloudAt(d,share-1.5);
            // Patch by patch, or the whole sky would show double.
            vec2 over = d.xz/max(d.y,.03);
            float order = .7*texture2D(grain,over*.011).r+.3*texture2D(grain,over*.05).r;
            cloud = mix(cloud,vec4(other.rgb*other.rgb,other.a),smoothstep(order-.10,order+.10,next*1.2-.1));
          }
          sky = sky*cloud.a+cloud.rgb;
        }
        sky = mix(sky,mix(vec3(.095,.11,.063),vec3(.43,.70,.93),smoothstep(0.,.02,aerial)),smoothstep(.01,.22,-d.y));
        gl_FragColor = vec4(sky,1.);
        #include <colorspace_fragment>
      }`
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(8500, 40, 24), material);
  sky.renderOrder = 1;  // Let opaque terrain occlude the sky shader.
  return sky;
}

export function skyReflection(renderer, sky) {
  const surroundings = new THREE.Scene();
  const dome = sky.clone();
  dome.position.set(0,0,0);
  surroundings.add(dome);
  const generator = new THREE.PMREMGenerator(renderer);
  const result = generator.fromScene(surroundings, 0, 1, 10000);
  generator.dispose();
  return result.texture;
}

// The ground atlas knows where the tree crowns are.
export const crownMap = { value: null };

// What glass or paint at `place` mirrors along a ray: ground, trees and the given sky.
const MIRROR = `
      float crownAt(vec2 at) { return texture2D(crownMap,at/2600.+.5).b+.7*(texture2D(grain,at*.031).r-.5); }
      vec3 surroundings(vec3 ray, vec3 sky) {
        // Far away: ground, a treeline and the sky.
        float around = atan(ray.z,ray.x)+dot(place.xz,vec2(.011,.017));
        float line = texture2D(grain,vec2(around*.05,.3)).r*.11+texture2D(grain,vec2(around*.32,.7)).r*.07+texture2D(grain,vec2(around*1.4,ray.y*.7)).r*.05;
        vec3 leaves = vec3(.10,.145,.05)*(.2+1.5*texture2D(grain,vec2(around*.22,ray.y*.5)).r);
        vec3 seen = mix(leaves,sky,smoothstep(-.02,.02,ray.y-line));
        if (ray.y > .03) { // Close by: the crowns of the real trees, at two heights.
          vec2 low = place.xz+ray.xz/ray.y*3.4, high = place.xz+ray.xz/ray.y*7.;
          float cover = max(crownAt(low),crownAt(high));
          seen = mix(seen,vec3(.085,.13,.04)*(.25+1.6*texture2D(grain,low*.045).r),smoothstep(.34,.62,cover)*smoothstep(.03,.07,ray.y));
        }
        vec2 floor_ = place.xz+ray.xz/max(.04,-ray.y);
        vec3 ground = vec3(.19,.175,.145)*(.85+.3*texture2D(grain,floor_*.02).r)*(1.-.6*smoothstep(.2,.6,crownAt(floor_)));
        return mix(ground,seen,smoothstep(-.07,-.02,ray.y));
      }
`;

/** Let glass or paint mirror what really stands around it: the crowns overhead slide across a car as it drives. */
export function mirrorStreet(material, kind = 'car') {
  const pane = kind.startsWith('pane'), curtains = kind === 'pane-curtains';
  material.customProgramCacheKey = () => 'mirror-' + kind;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { grain: { value: grain }, crownMap });
    // The window that a pane belongs to, see rooms.js.
    const behind = pane ? 'varying vec3 wallFace, paneAt; varying vec2 paneSize_;\n' : '';
    shader.vertexShader = 'varying vec3 place;\n' + (pane ? 'attribute vec3 pane; attribute vec2 paneSize;\n' : '') + behind + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nplace = (modelMatrix * vec4(position,1.)).xyz;' + (pane ? 'wallFace = mat3(modelMatrix)*normal; paneAt = pane; paneSize_ = paneSize;' : ''));
    if (pane) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 room_ = vec3(0.);
      if (paneSize_.y > .25) {
        float clear_ = 1.;
        ${curtains ? `
          // Two quarters of the picture are bare glass, one of them between open curtains. The fans of the air conditioners show one spot of it.
          clear_ = step(vMapUv.x,.5)*max(step(vMapUv.y,.5),smoothstep(.139,.143,vMapUv.x)*smoothstep(.362,.358,vMapUv.x));
          vec2 spread = fwidth(vMapUv);
          clear_ *= step(1e-7,spread.x+spread.y);
        ` : ''}
        vec3 out_ = normalize(wallFace);
        if (abs(out_.y) < .5 && clear_ > 0.) room_ = clear_*roomBehind(place,normalize(place-cameraPosition),out_,paneAt,paneSize_);
        diffuseColor.rgb *= 1.-clear_;
      }`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += room_;');
    shader.fragmentShader = `varying vec3 place; uniform sampler2D grain, crownMap;
      ${behind}${pane ? '#define ROOM_BEHIND\n' + ROOM : ''}
      ${MIRROR}
      ` + shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      ${pane ? `
        vec3 pane = floor(place*.8+.01);
        normal = normalize(normal+mat3(viewMatrix)*(.022*sin(pane.zxy*vec3(12.9,78.2,37.7)+pane.yzx*4.1)+.004*sin(place.yzx*vec3(5.,3.,4.))));
      ` : ''}`).replace('#include <lights_fragment_maps>', `
      #include <lights_fragment_maps>
      vec3 mirrored = inverseTransformDirection(reflect(-geometryViewDir,geometryNormal),viewMatrix);
      radiance = ${pane ? 'mix(5.5,1.1,pow(1.-abs(dot(geometryNormal,geometryViewDir)),2.))*' : ''}surroundings(mirrored,radiance);
      #ifdef USE_CLEARCOAT
        clearcoatRadiance = surroundings(inverseTransformDirection(reflect(-geometryViewDir,geometryClearcoatNormal),viewMatrix),clearcoatRadiance);
      #endif`);
  };
}

/** Heights of the ground, for the foot of the walls. */
const groundHeights = { value: null }, groundGrid = { value: new THREE.Vector3(1, 1, 2) };
export function setGround({ heights, size, step_m, half_m }) {
  const texture = new THREE.DataTexture(new Float32Array(heights), size, size, THREE.RedFormat, THREE.FloatType);
  texture.needsUpdate = true;
  groundHeights.value = texture;
  groundGrid.value.set(half_m, step_m, size);
}
// Rain leaves faint streaks on a wall and splashes earth against its foot.
const WEATHER = `
  uniform sampler2D groundHeights;
  uniform vec3 groundGrid;
  float groundAt(vec2 p) { // As \`ground\` in viewer.js.
    vec2 at = clamp((p+groundGrid.x)/groundGrid.y,0.,groundGrid.z-1.001), f = fract(at);
    ivec2 i = ivec2(at);
    float b = texelFetch(groundHeights,i+ivec2(1,0),0).r, c = texelFetch(groundHeights,i+ivec2(0,1),0).r;
    if (f.x+f.y <= 1.) { float a = texelFetch(groundHeights,i,0).r; return a+(b-a)*f.x+(c-a)*f.y; }
    float d = texelFetch(groundHeights,i+1,0).r;
    return d+(c-d)*(1.-f.x)+(b-d)*(1.-f.y);
  }
  // Metres along a wall and up it, or east and south on its flat top. The normal of the triangle, because one that
  // changes across a stone would turn the whole map under it and draw the stains out into streaks.
  vec2 onWall(vec3 place) {
    vec3 flat_ = normalize(cross(dFdx(place),dFdy(place)));
    return abs(flat_.y) > .6 ? place.xz : vec2(dot(place.xz,normalize(vec2(-flat_.z,flat_.x))),place.y);
  }
  vec3 weathered(vec3 colour, vec3 place, vec3 face) {
    float upright = 1.-smoothstep(.3,.6,abs(face.y));
    vec2 at = onWall(place)/256.;
    float broad = texture2D(grain,at*.55).r-.5, patch_ = texture2D(grain,at*2.6).r-.5, fine = texture2D(grain,at*19.).r-.5;
    float drip = texture2D(grain,at*vec2(7.,.42)).r-.5;
    colour *= 1.+.15*broad+.10*patch_+.07*fine-.20*upright*max(0.,drip+.5*broad-.03); // Lived in, not neglected.
    float foot = place.y-groundAt(place.xz);
    float splash = upright*(1.-smoothstep(.02,.62,foot+.95*patch_+.35*fine));
    colour *= mix(vec3(1.),vec3(.76,.63,.48),.5*splash);
    return colour*(1.-.24*upright*(1.-smoothstep(.0,.09,foot)));
  }
`;

// GLTFLoader shares materials across the orchard templates and garden meshes.
const finished = new WeakSet();

export function finishMaterial(node, reflection) {
  const material = node.material;
  if (finished.has(material)) return;
  finished.add(material);
  finishSurface(node, reflection);
}

function finishSurface(node, reflection) {
  const { name, material } = node;
  if (name === 'ground') crownMap.value = material.aoMap;
  const water = /^(leisure_water(_clear)?|water_pond|water_stream)$/.test(name);
  if (/^building_stable_(green|blue|tile)$/.test(name)) {
    // Align weathering with the ridge of the stables. Fade the fine ridges
    // to their mean before they become narrower than one screen pixel.
    const tiled = name.endsWith('tile');
    material.roughness = tiled ? .91 : .64;
    material.customProgramCacheKey = () => 'stable-' + tiled;
    material.onBeforeCompile = shader => {
      shader.uniforms.grain = { value: grain };
      shader.vertexShader = 'varying vec2 sheet;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', `
          #include <begin_vertex>
          sheet = mat2(.985,.172,-.172,.985)*position.xz;`);
      shader.fragmentShader = 'varying vec2 sheet; uniform sampler2D grain;\n' + shader.fragmentShader.replace(
        '#include <color_fragment>', `
          #include <color_fragment>
          float fade = texture2D(grain,sheet*.0015).r;
          float stripe = texture2D(grain,sheet*vec2(.4,4.)/256.).r;
          float rib = sheet.y*${tiled ? '4.' : '6.'};
          float relief = cos(rib*6.283)*(1.-smoothstep(.16,.51,fwidth(rib)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.38,.36,.33),.07+.14*fade)
                             * (.65+.29*fade+.27*stripe+.135*relief);
        `);
    };
    return;
  }
  if (name === 'greenhouse_film') {
    material.envMap = reflection;
    material.envMapIntensity = .43;
    material.roughness = .35;
  }
  if (water || /^(building_(glass|metal|solar)|parked_(glass|paint))$/.test(name)) {
    const painted = /metal|paint/.test(name);
    material.envMap = reflection;
    material.envMapIntensity = water ? .59 : name.endsWith('glass') ? .85 : .38;
    material.metalness = water ? .02 : painted ? .27 : .4;
    material.roughness = water ? .15 : painted ? .39 : .18;
    if (name.startsWith('parked_')) mirrorStreet(material);
  }
  if (name === 'building_window' || name === 'building_glass') {
    // Panes mirror the sky above a skyline of trees. Each hangs a little out of true, so neighbours differ.
    material.envMap = reflection;
    material.envMapIntensity = 1;
    material.metalness = 0;
    material.roughness = .05;
    mirrorStreet(material, name === 'building_window' ? 'pane-curtains' : 'pane');
    return;
  }
  if (name === 'leisure_water_clear' || name === 'leisure_basin') {
    // The basin texture includes sunlight patterns. Shift them gently beneath the same
    // crossing ripples that break up the sky reflection, keeping the painted lanes fixed.
    if (water) {
      material.side = THREE.FrontSide;
      material.roughness = .05;
      material.envMapIntensity = 1.25;
    }
    material.customProgramCacheKey = () => 'pool-' + name;
    material.onBeforeCompile = shader => {
      shader.uniforms.poolTime = poolTime;
      shader.vertexShader = 'varying vec2 poolXZ;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\npoolXZ = position.xz;');
      shader.fragmentShader = 'varying vec2 poolXZ; uniform float poolTime;\n' + shader.fragmentShader;
      const ripples = `
        vec2 wave = sin(vec2(dot(poolXZ, vec2(3.2,5.6)), dot(poolXZ, vec2(-7.1,2.7)))
                        + poolTime * vec2(1.28,-1.65));
        wave += .48*sin(poolXZ.yx*12. + wave.yx + poolTime*1.9);
      `;
      if (water) {
        shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
          #include <normal_fragment_maps>
          ${ripples}
          wave += .3*sin(poolXZ*vec2(23.,-19.) - wave.yx*1.7 + poolTime*2.6);
          normal = normalize(normal + mat3(viewMatrix) * vec3(.040*wave.x,0.,.048*wave.y));
        `).replace('#include <opaque_fragment>', `
          // Looking down one sees the floor, looking across a mirror.
          float glance = pow(1.-abs(dot(normal,normalize(vViewPosition))),3.2);
          diffuseColor.a = mix(.34,.96,glance);
          outgoingLight = mix(vec3(.0,.17,.25),totalSpecular*1.25+vec3(.01,.13,.19)*(1.-glance),smoothstep(.05,.75,glance));
          #include <opaque_fragment>
        `);
      } else {
        shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
          ${ripples}
          diffuseColor *= texture2D(map, vMapUv + wave*.007);
        `);
      }
    };
    return;
  }
  if (/^building_roof_(sand|white|slate)$/.test(name)) { sheetRoof(material, name.endsWith('white')); return; }
  if (/^building_(roof_|wall)/.test(name)) {
    const wall = name === 'building_wall';
    const tile = !wall;
    material.customProgramCacheKey = () => 'weather-' + wall + '-' + tile;
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, { grain: { value: grain }, groundHeights, groundGrid });
      shader.vertexShader = 'varying vec3 place, wallFace;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nplace = (modelMatrix * vec4(position,1.)).xyz;\nwallFace = normalize(mat3(modelMatrix)*normal);');
      shader.fragmentShader = 'varying vec3 place, wallFace; uniform sampler2D grain;\n' + (wall ? WEATHER : '') + shader.fragmentShader;
      if (tile) shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        // The picture is a floor of narrow old tiles. Take only its broad colours, and lay machine-made tiles:
        // a roll and a pan 24 cm wide, in courses of 34 cm, each lying over the one below it.
        diffuseColor *= texture2D(map,vMapUv,5.);
        vec3 up_ = normalize(wallFace); if (up_.y < 0.) up_ = -up_;
        vec2 lay = vec2(vMapUv.x,-vMapUv.y)*3./vec2(.24,.34), blur_ = fwidth(lay), in_ = fract(lay);
        float sloping = step(.15,up_.y)*step(up_.y,.995);
        float crisp = sloping*(1.-smoothstep(.22,.6,max(blur_.x,blur_.y)));
        float roll = clamp(in_.x/.58,0.,1.), pan = clamp((in_.x-.58)/.42,0.,1.);
        float bulge = sin(3.14159*roll);
        vec2 lean = vec2(in_.x < .58 ? .72*cos(3.14159*roll) : -.25*cos(3.14159*pan),-.10);
        vec4 kiln = fract(sin(vec4(dot(floor(lay),vec2(12.99,78.23)),dot(floor(lay),vec2(39.35,11.14)),0.,0.))*43758.5);
        float lip = 1.-smoothstep(.0,.10+blur_.y,1.-in_.y); // Shade under the edge of the next course.
        vec3 fired = vec3(1.)+vec3(.34,.42,.46)*(kiln.x-.5)-.22*step(.93,kiln.y);
        diffuseColor.rgb *= mix(vec3(1.),fired*mix(.80,1.08,bulge)*(1.-.38*lip),crisp);`).replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec3 eaves = normalize(cross(vec3(0.,1.,0.),up_)+1e-5), rise_ = cross(up_,eaves);
        normal = normalize(normal-crisp*faceDirection*mat3(viewMatrix)*(eaves*lean.x+rise_*lean.y));`);
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        ${wall ? `
          diffuseColor.rgb = weathered(diffuseColor.rgb,place,wallFace)*.94;
          // The top of each bay sits in the shade of a slab or roof overhang.
          float row = fract(2.*vMapUv.y);
          diffuseColor.rgb *= 1.-.44*(1.-smoothstep(.006,.12,row));
        ` : `
          vec2 uv = (place.xz + place.y*vec2(.71,-.91))/256.;
          float stain = texture2D(grain,uv*.18).r-.5;
          float dirt = texture2D(grain,uv*.73).r-.5;
          float small = texture2D(grain,uv*6.).r-.5;
          diffuseColor.rgb *= .92 + .38*stain + .23*dirt + .135*small;
        `}
        ${wall ? '' : `
          diffuseColor.rgb *= vec3(.76,.88,.99) + vec3(.34,.19,.09)*stain;
        `}
      `);
    };
    return;
  }
  if (name.startsWith('tree_') && name.endsWith('_far')) {
    // Distant orchards use low-poly crowns. Give them the same irregular highlights
    // as the individual branches, stable in world space as the camera moves.
    material.onBeforeCompile = shader => {
      shader.uniforms.grain = { value: grain };
      shader.vertexShader = 'varying vec3 canopy;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', `
          #include <begin_vertex>
          canopy = (modelMatrix * instanceMatrix * vec4(position,1.)).xyz;`);
      shader.fragmentShader = 'varying vec3 canopy; uniform sampler2D grain;\n' + shader.fragmentShader.replace(
        '#include <color_fragment>', `
          #include <color_fragment>
          vec2 p = (canopy.xz + canopy.y*vec2(.65,.44))/256.;
          float clump = texture2D(grain,p*1.24).r-.5;
          float leaf = texture2D(grain,p*4.8).r-.5;
          diffuseColor.rgb *= vec3(.97,.91,1.05) * (1.+.94*clump+.71*leaf);`);
    };
    return;
  }
  if (name.endsWith('_leaves')) {
    material.alphaTest = .39;
    material.alphaToCoverage = true;
    material.roughness = .58; // Leaves are waxy and glint in the sun.
    // Backlit leaves transmit some daylight. Prevent cutout planes from reading as black cards.
    material.onBeforeCompile = shader => {
      // Branches sway slowly together and their sprays flutter, in gusts that cross the village.
      shader.uniforms.breeze = poolTime;
      shader.uniforms.grain = { value: grain };
      shader.vertexShader = 'uniform float breeze; attribute vec3 card; attribute vec4 part; varying vec2 leafAt; varying vec3 twig; varying float edgeOn, skyward;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        #include <project_vertex>
        // Fold each flat spray across its corners, so that from any side a part of it faces the eye.
        vec3 fold = normalMatrix*normal*(vMapUv.x > .5 == vMapUv.y > .5 ? .13 : -.13);
        // Near by, a card seen from the side leans towards the eye. Its picture would be drawn out into streaks.
        vec4 reach = vec4(card,0.), flat_ = vec4(normal,0.);
        #ifdef USE_INSTANCING
          reach = instanceMatrix*reach; flat_ = instanceMatrix*flat_;
        #endif
        vec3 arm = (modelViewMatrix*reach).xyz, face = normalize((modelViewMatrix*flat_).xyz);
        vec3 heart = mvPosition.xyz-arm, eye = normalize(-heart);
        float open = dot(face,eye), near_ = (1.-smoothstep(16.,40.,length(heart)))*(1.-smoothstep(1.8,3.,length(arm)));
        if (dot(card,card) == 0.) near_ = 0.;
        leafAt = vMapUv;
        skyward = 1.; // How much of the sky the leaves around it leave open.
        if (part.x+part.y > 0.) { leafAt = .5+(vMapUv-.5)*part.xy; skyward = part.z; }
        if (open < 0.) { face = -face; open = -open; }
        edgeOn = mix(1.,smoothstep(.02,.14,open),near_); // It leans the other way after that, unseen.
        float tilt = acos(min(open,1.)), lean = max(0.,tilt-.8)*.75*near_;
        vec3 axis = cross(face,eye);
        axis /= max(length(axis),1e-4);
        arm = arm*cos(lean)+cross(axis,arm)*sin(lean)+axis*dot(axis,arm)*(1.-cos(lean));
        fold = fold*cos(lean)+cross(axis,fold)*sin(lean);
        mvPosition.xyz = heart+arm+fold;
        vec4 spray = vec4(transformed,1.);
        #ifdef USE_INSTANCING
          spray = instanceMatrix*spray;
        #endif
        spray = modelMatrix*spray;
        twig = spray.xyz;
        float gust = .55+.45*sin(breeze*.7-dot(spray.xz,vec2(.045,.021)));
        vec3 sway = vec3(.052,.014,.028)*sin(breeze*1.5+dot(spray.xz,vec2(.31,.23)))
                  + vec3(.017,.024,.019)*sin(breeze*vec3(5.3,6.1,4.7)+spray.zxy*vec3(2.3,2.9,2.1));
        mvPosition.xyz += mat3(viewMatrix)*(sway*gust);
        gl_Position = projectionMatrix*mvPosition;
      `);
      shader.fragmentShader = 'varying vec2 leafAt; varying vec3 twig; varying float edgeOn, skyward; uniform sampler2D grain;\n' + shader.fragmentShader.replace('#include <map_fragment>',
        // One step sharper than the card's slant asks for.
        '#ifdef USE_MAP\n diffuseColor *= texture2D(map, leafAt, -.6);\n#endif').replace('#include <alphatest_fragment>', `
        // Thin the tips of the sprays to hide straight cut edges at eye level.
        vec2 border = min(vMapUv, 1.-vMapUv);
        diffuseColor.a *= smoothstep(.027,.105,min(border.x,border.y));
        // A card that shows only the middle of the picture would end in a straight cut. Leave out leaves along its border.
        vec2 shown = fwidth(leafAt)/max(fwidth(vMapUv),vec2(1e-6));
        if (min(shown.x,shown.y) < .97) {
          float missing = clamp(5.*(textureLod(grain,leafAt*1.3,2.).r-.5)+.5,0.,1.);
          diffuseColor.a *= smoothstep(0.,.02,min(border.x,border.y)-.26*missing);
        }
        // Small copies of the picture average the gaps away, so distant crowns would thin out.
        vec2 stretch = fwidth(leafAt*768.);
        diffuseColor.a *= 1.+.22*max(0.,log2(max(stretch.x,stretch.y)));
        // A spray seen from its edge would be a streak. Let it dissolve; its neighbours fill the gap.
        vec3 flatWay = normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
        diffuseColor.a *= edgeOn*smoothstep(.10,.50,abs(dot(flatWay,normalize(vViewPosition))));
        #include <alphatest_fragment>
        // Old and young leaves, in clumps and from branch to branch.
        float bough = texture2D(grain,(twig.xz+twig.y*vec2(.7,-.4))*.0042).r-.5;
        float shoot = texture2D(grain,(twig.xz*vec2(1.,.8)+twig.y*vec2(.5,.9))*.021).r-.5;
        diffuseColor.rgb *= vec3(.84,1.,.80)*(1.+.42*bough+.36*shoot);
        diffuseColor.rgb = mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.14,1.09,.78),smoothstep(.0,.42,bough+.7*shoot));
      `).replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        // Real leaves point everywhere. Lean the light of a flat card towards that of a round crown.
        normal = normalize(normal*.62 + mat3(viewMatrix)*vec3(0.,.42,0.) + .3*normalize(vViewPosition));
      `).replace('#include <lights_physical_fragment>', `
        #include <lights_physical_fragment>
        // A flat card seen from its side would shine like a sheet of glass and turn beige. Leaves point everywhere.
        material.specularF90 = .1;
        material.specularColor *= .6;
        material.specularColorBlended *= .6;
      `).replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        float back = max(0., -dot(normal, directionalLights[0].direction));
        float deep = smoothstep(.05,.62,skyward);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(.45,.53,.26) * .62;
        // The heart of a crown is dark; its outer leaves stand in the light of the sky.
        reflectedLight.indirectDiffuse *= mix(.30,1.18,deep);
        reflectedLight.directDiffuse *= mix(.62,1.08,deep);
        // Sun through the leaf, strongest when looking towards it.
        float into = pow(max(0., -dot(geometryViewDir, directionalLights[0].direction)), 5.);
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(.27,.42,.10) * directLight.color * (back*.95 + into*.9) * mix(.40,1.2,deep);
      `);
    };
    return;
  }
  if (name.endsWith('_bark')) {
    material.bumpMap = material.map;
    material.bumpScale = .027;
    material.color.setRGB(1.62,1.72,1.76);
    // The picture is soft from near by. Cracks run up the trunk between plates of bark, and its foot is damp and earthy.
    material.customProgramCacheKey = () => 'bark';
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, { grain: { value: grain }, groundHeights, groundGrid });
      shader.vertexShader = 'varying vec3 place;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        place = (modelMatrix * vec4(position,1.)).xyz;`);
      shader.fragmentShader = `varying vec3 place; uniform sampler2D grain;
        ${WEATHER}
        float plates(vec2 at) { // Height of the bark: ridges with cracks between them that part and meet again.
          at.x += .05*(texture2D(grain,at*vec2(.021,.05)).r-.5);
          float wide = abs(texture2D(grain,at*vec2(.052,.0105)).r-.5), thin = abs(texture2D(grain,at*vec2(.15,.035)+.3).r-.5);
          return smoothstep(.0,.085,wide)*.72+smoothstep(.0,.13,thin)*.28;
        }
      ` + shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec3 outward = normalize(cross(dFdx(place),dFdy(place)));
        // Round the trunk and up it, in metres. The way round is taken from the side that faces outwards most.
        float near_ = 1.-smoothstep(9.,30.,vViewPosition.z);
        vec2 round_ = vec2(abs(outward.x) > abs(outward.z) ? place.z : place.x,place.y)*2.6;
        float ridge = mix(.8,plates(round_),near_), tone_ = texture2D(grain,round_*vec2(.011,.004)).r-.5;
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb,vec3(.3,.55,.15))),diffuseColor.rgb,.62)*(1.+.5*tone_)*mix(.42,1.10,ridge);
        float foot = place.y-groundAt(place.xz);
        diffuseColor.rgb *= mix(vec3(.52,.47,.40),vec3(1.),smoothstep(-.02,.34,foot+.25*tone_));
        float moss = smoothstep(.10,.34,texture2D(grain,round_*.017+.6).r-.42)*(1.-smoothstep(.5,2.6,foot))*smoothstep(.2,-.5,outward.x);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.115,.13,.05)*(.6+.6*ridge),.26*moss);
      `).replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        if (near_ > 0.) normal = perturbNormalArb(-vViewPosition,normal,vec2(dFdx(ridge),dFdy(ridge))*.014*near_,faceDirection);
      `);
    };
    return;
  }
  if (name.endsWith('_petals')) {
    // Each petal is a folded square. Cut it round, darker towards its heart, and let the sun through.
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'varying vec2 leaf;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nleaf = uv;').replace('#include <project_vertex>', `
        #include <project_vertex>
        // The leaves lean towards the eye and would cover the flowers. Come forward on the line of sight.
        mvPosition.xyz *= 1.-min(.35,.12*length(mvPosition.xyz))/max(.1,length(mvPosition.xyz));
        gl_Position = projectionMatrix*mvPosition;`);
      shader.fragmentShader = 'varying vec2 leaf;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 from = abs(leaf-.5)*2.;
        float rim = pow(from.x,2.6)+pow(from.y,2.6);
        if (rim > 1.+.10*sin(leaf.x*19.)*sin(leaf.y*23.)) discard;
        float heart = smoothstep(.0,.55,.5*(leaf.x+leaf.y)), vein = smoothstep(.0,.05,abs(leaf.x-leaf.y));
        diffuseColor.rgb *= mix(.55,1.12,heart)*mix(.80,1.,vein);`).replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        reflectedLight.directDiffuse += diffuseColor.rgb*directLight.color*.16*max(0.,-dot(normal,directionalLights[0].direction));`);
    };
    return;
  }
  if (/^(building_(stucco|stone|concrete)|building|street_(yard_)?(fence|cement))$/.test(name)) {
    const rendered = name === 'street_yard_fence'; // Garden walls. Their picture is drawn out along the wall, so its plaster is made here.
    const poles = name === 'street_cement'; // The utility poles are wood. Their tint, more green than red, tells them from the concrete.
    material.customProgramCacheKey = () => poles ? 'poles' : rendered ? 'garden-wall' : 'plaster';
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, { grain: { value: grain }, groundHeights, groundGrid });
      shader.vertexShader = 'varying vec3 place, wallFace;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nplace = (modelMatrix * vec4(position,1.)).xyz;\nwallFace = normalize(mat3(modelMatrix)*normal);');
      shader.fragmentShader = 'varying vec3 place, wallFace; uniform sampler2D grain;' + WEATHER + shader.fragmentShader.replace('#include <color_fragment>',
        '#include <color_fragment>\n' + (poles ? `
        if (vColor.g > 1.02*vColor.r) {
          vec2 round_ = vec2(abs(atan(wallFace.z,wallFace.x))*.14,place.y);
          float tone = texture2D(grain,round_*vec2(.16,.006)).r, fibre = texture2D(grain,round_*vec2(1.1,.012)).r-.5, fine = texture2D(grain,round_*vec2(3.7,.05)).r-.5;
          float split_ = abs(texture2D(grain,round_*vec2(.42,.0045)+.4).r-.5);
          diffuseColor.rgb = mix(vec3(.25,.18,.12),vec3(.42,.37,.30),tone)*(.45+.6*vColor.r)*(1.+.8*fibre+.5*fine)*mix(.38,1.,smoothstep(.0,.05,split_));
        }
        ` : '') + (rendered ? `
        vec2 cell_ = abs(vMapUv-.625);
        float coarse = 0., tooth = 0.;
        if (max(cell_.x,cell_.y) < .125) {
          vec2 wall_ = onWall(place);
          coarse = 1.-smoothstep(6.,20.,vViewPosition.z);
          tooth = .6*texture2D(grain,wall_*.37).r+.4*texture2D(grain,wall_*mat2(.8,.6,-.6,.8)*.83).r;
          diffuseColor.rgb = vColor.rgb*textureLod(map,vec2(.625),6.).rgb*(1.+coarse*.34*(tooth-.5));
        }
        ` : '') + 'diffuseColor.rgb = weathered(diffuseColor.rgb,place,wallFace);');
      if (rendered) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        if (coarse > 0.) { // As perturbNormalArb of a bump map, which this surface does not have.
          vec3 across_ = dFdx(-vViewPosition), up_ = dFdy(-vViewPosition), a_ = cross(up_,normal), b_ = cross(normal,across_);
          float det_ = dot(across_,a_)*faceDirection;
          normal = normalize(abs(det_)*normal-sign(det_)*.0032*coarse*(dFdx(tooth)*a_+dFdy(tooth)*b_));
        }`);
    };
    return;
  }
  if (!material.aoMap) {
    // Plain painted surfaces: faint stains, dust and a slightly uneven sheen, so that they do not look like plastic.
    if (name === 'building_paving') {
      // The picture lies on the ground. On the upright side of a step or a terrace it would be drawn out into stripes.
      material.customProgramCacheKey = () => 'steps';
      material.onBeforeCompile = shader => {
        shader.uniforms.grain = { value: grain };
        shader.vertexShader = 'varying vec3 place;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>', '#include <begin_vertex>\nplace = (modelMatrix * vec4(position,1.)).xyz;');
        shader.fragmentShader = 'varying vec3 place; uniform sampler2D grain;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
          vec3 face = normalize(cross(dFdx(place),dFdy(place)));
          bool side = abs(face.y) < .5;
          vec4 stone = side ? texture2D(map,vMapUv,14.) : texture2D(map,vMapUv);
          vec2 at = (place.xz+(side ? place.y : 0.)*vec2(.71,-.91))/256.;
          diffuseColor *= stone;
          diffuseColor.rgb *= 1.+.24*(texture2D(grain,at*3.1).r-.5)+.20*(texture2D(grain,at*29.).r-.5);`);
      };
      return;
    }
    if (material.map || material.transparent || !/^(building|furniture|greenhouse|pylon|street_(yard_)?(trim|fixture|hardware|fence_gate))/.test(name)) return;
    const wood = !!node.geometry.attributes.board; // See boardGrain in bark.js.
    // Doors are one flat colour: give them planks. Garden things have one colour per part: slate blue is glass, dark brown on a wall slats.
    const door = name === 'building_door', dyed = !wood && !!node.geometry.attributes.color;
    if (door) material.color.set('#5b3c2c');
    material.customProgramCacheKey = () => wood ? 'boards' : door ? 'door' : dyed ? 'dyed' : 'painted';
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, { grain: { value: grain }, crownMap });
      shader.vertexShader = (wood ? 'attribute vec4 board; varying vec2 plank;\n' : '') + 'varying vec3 place; varying float broad_;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nplace = (modelMatrix * vec4(position,1.)).xyz; broad_ = step(.067,uv.x);' + (wood ? `
        // Metres along and across the board.
        vec3 along = normalize(mat3(modelMatrix)*board.xyz), face = normalize(mat3(modelMatrix)*normal);
        plank = vec2(dot(place,along), dot(place,cross(face,along)) + .37*dot(place,face));` : ''));
      shader.fragmentShader = (wood ? 'varying vec2 plank;\n' : '') + 'varying vec3 place; varying float broad_; uniform sampler2D grain;\n' + (dyed ? 'uniform sampler2D crownMap;\n' + MIRROR : '') + shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 uv = (place.xz + place.y*vec2(.71,-.91))/256.;
        float stain = texture2D(grain,uv*3.1).r-.5, speck = texture2D(grain,uv*27.).r-.5;
        float drip = texture2D(grain,vec2((place.x+place.z)*9.,place.y*.6)/256.).r-.5;
        diffuseColor.rgb *= 1.+.16*stain+.09*speck+.10*drip;` + (door || dyed ? `
        vec3 facing_ = normalize(cross(dFdx(place),dFdy(place)));
        float upright = 1.-smoothstep(.3,.5,abs(facing_.y)), glassy = 0.;
        vec2 at_ = vec2(dot(place.xz,normalize(vec2(-facing_.z,facing_.x)+1e-5)),place.y);
        float line_ = ${door ? 'at_.x/.135' : 'at_.y/.052'}, gap_ = fract(line_), blur_ = fwidth(line_), seen_ = upright*(1.-smoothstep(.2,.6,blur_));
        ` + (door ? `
        float grain_ = texture2D(grain,vec2(at_.y*.010,at_.x*.62+.31*floor(line_))).r-.5, fibre_ = texture2D(grain,vec2(at_.y*.05,at_.x*2.6)).r-.5;
        diffuseColor.rgb *= 1.+upright*(.9*grain_+.5*fibre_+.22*(fract(floor(line_)*.618)-.5));
        diffuseColor.rgb *= 1.-.65*seen_*(1.-smoothstep(.0,.07+blur_,min(gap_,1.-gap_)));` : `
        vec3 dye_ = vColor.rgb;
        glassy = upright*step(dye_.b,.075)*step(1.1*dye_.r,dye_.g)*step(.98*dye_.g,dye_.b)*step(dye_.b,1.5*dye_.g); // Shade is mixed into the colours, so only their ratio counts.
        float slats = seen_*step(dye_.r,.12)*step(abs(dye_.g/max(dye_.r,.001)-.38),.07)*step(abs(dye_.b-.21*dye_.r),.0045+.045*dye_.r);
        // A post is no wider than 20 cm, so broad_ is nought at both its edges: long fibres in place of slats.
        float post = step(broad_,.0005);
        float fibres = texture2D(grain,vec2((place.x+place.z)*1.9,place.y*.045)).r-.5+.6*(texture2D(grain,vec2((place.x-place.z)*.7,place.y*.012)).r-.5);
        diffuseColor.rgb *= mix(1.,mix(mix(.45,2.3,smoothstep(.0,.8,gap_)),1.9+2.6*fibres,post),slats);
        // Terracotta on a slope is rows of round tiles, and flat green is artificial turf.
        float slope = smoothstep(.35,.5,abs(facing_.y))*(1.-smoothstep(.93,.97,abs(facing_.y)));
        slope *= step(.2,dye_.r)*step(abs(dye_.g/max(dye_.r,.001)-.262),.03)*step(abs(dye_.b/max(dye_.r,.001)-.095),.03);
        // The normal of the surface itself: one worked out per pixel trembles, and far from the middle of the map that is metres.
        vec3 steady = inverseTransformDirection(normalize(vNormal),viewMatrix);
        vec2 tile = vec2(dot(place.xz,normalize(vec2(-steady.z,steady.x)+1e-5))/.125,at_.y/.085), tileBlur = fwidth(tile);
        float round_ = abs(sin(3.14159*tile.x)), step_ = fract(tile.y), lost = smoothstep(.3,.9,max(tileBlur.x,tileBlur.y));
        vec3 clay = vec3(1.05,1.12,1.2)*mix(.35+.85*round_,.85,lost)*mix(1.,mix(1.,.45,smoothstep(.75,1.,step_)),1.-lost)*(1.+.55*(fract(sin(dot(floor(tile),vec2(12.99,78.23)))*43758.5)-.5)*(1.-lost)+.5*stain+.4*speck);
        diffuseColor.rgb *= mix(vec3(1.),clay,slope);
        float turf_ = step(.96,abs(facing_.y))*step(abs(dye_.r/max(dye_.g,.001)-.34),.05)*step(abs(dye_.b/max(dye_.g,.001)-.155),.04)*step(.05,dye_.g);
        float pile = .6*texture2D(grain,place.xz*1.1).r+.4*texture2D(grain,place.zx*2.9).r;
        diffuseColor.rgb *= mix(vec3(1.),vec3(.95,.86,.8)*(.3+1.4*smoothstep(.25,.75,pile)),turf_);`) : '') + (wood ? `
        float l = plank.x, w = plank.y, groove = 1.;
        vec3 bare = diffuseColor.rgb;
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          // Garden things have one colour per part. The browns are wood, and one green is the plants in the hanging pots.
          vec3 dye = vColor.rgb;
          float timber = step(.31*dye.r,dye.g)*step(dye.g,.68*dye.r)*step(.25*dye.g,dye.b)*step(dye.b,.65*dye.g);
          float fur = step(distance(dye,vec3(.584,.255,.067)),.012); // The dog. The other one is the saddle of the bicycle.
          timber *= (1.-fur)*step(.012,distance(dye,vec3(.102,.043,.020)));
          // The kennel has level boards. Its front is cut round the door, and there the sides of the triangles say nothing.
          if (abs(dye.r-.549) < .062 && abs(dye.g-.149-.62*(dye.r-.494)) < .014 && abs(dye.b-.039-.34*(dye.r-.494)) < .012) {
            vec3 wall = normalize(cross(dFdx(place),dFdy(place)));
            l = dot(place.xz,vec2(-wall.z,wall.x)); w = place.y+3.7*floor(place.y/.105);
            float gap = fract(place.y/.105), blur = fwidth(place.y/.105);
            groove = 1.-.6*(1.-smoothstep(.0,.08+blur,min(gap,1.-gap)))*(1.-smoothstep(.15,.5,blur));
            diffuseColor.rgb = bare = vec3(.42,.20,.085)*(.9+.2*fract(floor(place.y/.105)*.618));
            timber = 1.;
          }
          bare *= 1.+fur*.7*(texture2D(grain,vec2(l*.16,w*.7)).r-.5);
          float plant = 1.-smoothstep(.012,.02,distance(dye,vec3(.067,.243,.059)));
          vec2 leaf = vec2(l,w)*.21;
          bare *= mix(vec3(1.),vec3(1.3,1.1,.7)*(.25+1.9*smoothstep(.25,.75,.6*texture2D(grain,leaf).r+.4*texture2D(grain,leaf*2.3).r)),plant);
        #else
          float timber = 1.;
        #endif
        w += .012*(texture2D(grain,vec2(l*.012,w*.05)).r-.5);
        float ring = texture2D(grain,vec2(l*.010,w*.62)).r-.5, fibre = texture2D(grain,vec2(l*.045,w*2.3)).r-.5;
        float tone = texture2D(grain,vec2(l*.002,w*.045)).r-.5;
        diffuseColor.rgb *= 1.+.75*ring+.45*fibre+.5*tone;
        // Sun and rain turn some of it grey.
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(1.08,1.,.9)*dot(diffuseColor.rgb,vec3(.3,.5,.2)),clamp(.28+.9*tone,.0,.6));
        diffuseColor.rgb = mix(bare,diffuseColor.rgb,timber)*groove;` : '')).replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor*${door ? '.55' : '.82'}+.3*stain,.3,1.);`);
      if (dyed) shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        if (glassy > 0.) {
          vec3 toEye = normalize(vViewPosition), tilt = .02*sin(floor(place*3.8+.01).zxy*vec3(12.9,78.2,37.7));
          vec3 ray = inverseTransformDirection(reflect(-toEye,normalize(normal+mat3(viewMatrix)*tilt)),viewMatrix);
          vec3 seenSky = mix(vec3(.62,.82,1.),vec3(.13,.34,.80),smoothstep(.0,.6,ray.y));
          totalEmissiveRadiance += glassy*surroundings(ray,seenSky)*(.24+.7*pow(1.-abs(dot(normal,toEye)),4.));
        }`);
    };
    return;
  }
  const grass = /^(ground|farmland|residential|meadow|garden_lawn|leisure_grass|forest|orchard)$/.test(name);
  const asphalt = /^(street_road|road_local|road_major|yard_drive)$/.test(name);
  const walk = /^(road_walk_\w+|street_(paving|footway))$/.test(name), pavers = name === 'road_walk_pavers';
  const poured = name === 'road_walk_concrete' || name === 'road_kerb';
  // Seven stones to a picture of 2.1 m would be 30 cm long each. Real ones measure 20.
  if (pavers) for (const picture of [material.map, material.normalMap]) picture?.repeat.setScalar(1.45);
  const verge = name === 'street_soil' || name === 'verge';
  const lane = name === 'street_road';
  const lawn = name === 'leisure_lawn', carpet = name === 'leisure_turf';
  const localRoad = name === 'road_local', field = /^field_(?!crops)/.test(name);
  if (name === 'ground') turf.value = material.map;
  if (name === 'garden_lawn') watered.value = material.map;
  if (name === 'residential') unwatered.value = material.map;
  const mown = lawn || name === 'garden_lawn', meets = mown || name === 'residential'; // These two grow into each other.
  if ((asphalt || verge) && material.map && !material.normalMap) {
    material.bumpMap = material.map;
    material.bumpScale = verge ? .024 : .011;
  }
  // Overlay variations in moisture and wear in world space, independently of the repeating tiles.
  material.customProgramCacheKey = () => ['ground',grass,asphalt,walk,pavers,poured,water,lane,verge,lawn,carpet,localRoad,mown,meets,field && name].join('-');
  material.onBeforeCompile = shader => {
    shader.uniforms.grain = { value: grain };
    shader.uniforms.turf = turf;
    if (meets) shader.uniforms.beyond = mown ? unwatered : watered;
    shader.uniforms.roadEdges = roadEdges;
    shader.uniforms.roadSoil = roadSoil;
    shader.uniforms.aggregate = aggregate;
    shader.uniforms.axle = { value: axle };
    shader.uniforms.sun = { value: sunlight };
    shader.vertexShader = 'varying vec2 eastSouth;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\neastSouth = (modelMatrix * vec4(position,1.)).xz;');
    shader.fragmentShader = (meets ? 'uniform sampler2D beyond;\n' : '') + 'varying vec2 eastSouth; uniform vec4 axle; uniform vec3 sun; uniform sampler2D grain, turf, roadSoil, aggregate; float pebble = .5; vec4 stone = vec4(.5); float stony = 0.;\n' + edgesAt + shader.fragmentShader;
    if (water) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec2 uvWave = eastSouth * vec2(3.,9.)/256.;
        vec2 slope = vec2(texture2D(grain,uvWave).r,texture2D(grain,uvWave.yx*1.7).r)-.5;
        normal = normalize(normal + mat3(viewMatrix) * vec3(.09*slope.x,0.,.16*slope.y));
      `);
      return;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 p = eastSouth/256.;
      float broad = texture2D(grain,p*.063).r-.5;
      float mottle = texture2D(grain,p*.46).r-.5;
      float fine = texture2D(grain,p*3.2).r-.5;
      float grit = texture2D(grain,p*29.).r-.5;
      vec3 land = texture2D(aoMap,vAoMapUv).rgb;
      // Stones in tar and soil, 5 to 15 mm wide. The mip levels fade them out with distance.
      pebble = texture2D(grain,eastSouth*mat2(.8,.6,-.6,.8)*.62).r*.6+texture2D(grain,eastSouth*.27).r*.4;
      float chip = smoothstep(.62,.86,pebble), tar = smoothstep(.45,.2,pebble);
      float nearby = 1.-smoothstep(5.,22.,vViewPosition.z);
      ${asphalt || verge || grass ? `stone = texture2D(aggregate,eastSouth/${asphalt ? '2.' : '4.6'});` : ''}
      ${meets ? `
        // Nobody waters along a straight line: dry grass runs into the lawn, and the lawn creeps out.
        float creep_ = .55*(texture2D(grain,eastSouth*.043).r-.5)+.45*(texture2D(grain,eastSouth*.17).r-.5)+.10*grit;
        float green_ = smoothstep(-.13,.13,lawnAt(eastSouth)-${lawn ? '.62' : '.36'}+1.3*creep_);
        diffuseColor.rgb = mix(diffuseColor.rgb,diffuse*texture2D(beyond,vMapUv).rgb,${mown ? '1.-green_' : 'green_'});
      ` : ''}
      ${lawn ? `
        // Irrigated village lawns keep a green centre. Foot traffic scuffs
        // the edges, with drier patches where trees shade the grass.
        float dry = smoothstep(.17,.64,land.g+.32*land.b+.18*mottle+.17*fine);
        // A second, turned and larger copy of the picture hides where its tiles meet.
        diffuseColor.rgb = .5*(diffuseColor.rgb+diffuse*mix(texture2D(beyond,mat2(.8,.6,-.6,.8)*vMapUv*.37).rgb,texture2D(map,mat2(.8,.6,-.6,.8)*vMapUv*.37).rgb,green_));
        diffuseColor.rgb *= vec3(.96,.86,.80)*(1.+.42*broad+.34*mottle+.27*fine+.34*grit);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.235,.18,.069)*(1.+.44*fine+.75*grit),dry*.64);
      ` : grass ? `
        // Dry patches cross the repeating surface tiles. Distort their edges with finer noise.
        vec2 q = p + vec2(mottle,fine)*.012;
        float wet = .53*texture2D(grain,q*.026).r + .28*texture2D(grain,q*.108).r
                  + .19*texture2D(grain,q*.227).r;
        float dry = smoothstep(.33,.66,wet+.105*mottle+.092*fine);
        float straw = texture2D(grain,q*1.75).r-.5;
        diffuseColor.rgb *= mix(vec3(.55,.76,.74),vec3(1.12,1.,1.42),dry)
                            * (1.+.21*broad+.22*mottle+.26*fine+.42*grit+.21*straw);
        // Patches of exposed earth spread unevenly out from path edges.
        float bare = smoothstep(.19,.66,land.g+.22*mottle+.21*fine+.13*grit);
        vec3 earth = mix(vec3(.185,.142,.098),vec3(.36,.285,.195),dry)
                     * (1.+.31*mottle+.43*fine+.4*grit+nearby*(.45*chip-.4*tar));
        diffuseColor.rgb = mix(diffuseColor.rgb,earth,.8*bare);
        diffuseColor.rgb *= mix(vec3(1.),vec3(.81,.69,.63),land.b);
      ` : asphalt ? `
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb,vec3(.3,.55,.15))),diffuseColor.rgb,.35)*vec3(.985,.995,1.);
        diffuseColor.rgb *= .80+.20*broad+.16*mottle+.11*fine+.05*grit;
        // Aggregate exposed in older, coarser patches of asphalt.
        float worn = smoothstep(.12,.29,.48*mottle+.31*fine+.15*grit);
        diffuseColor.rgb *= 1.-.14*worn;
        // Grey and sand-coloured stones in dark tar, worn flat by the wheels.
        stony = 1.;
        diffuseColor.rgb *= mix(vec3(.60),mix(vec3(.79,.81,.85),vec3(1.40,1.36,1.28),stone.b*stone.b),smoothstep(.04,.34,stone.a));
        // The middle is worn smooth and pale, the sides stay dark.
        vec4 side = edgesAt(eastSouth,0.);
        float crown = edgesAt(eastSouth,4.).x;
        diffuseColor.rgb *= .90+.14*smoothstep(.45,.95,crown+.10*mottle);
        // Old resurfaced stretches with a clear border.
        float patched = smoothstep(.115,.125,texture2D(grain,p*.21+.37).r-.5+.10*fine);
        diffuseColor.rgb *= 1.-.16*patched;
        // Dirt lies against the kerb, and earth creeps over an open edge.
        float wander = .55*(texture2D(grain,eastSouth*.043).r-.5)+.45*(texture2D(grain,eastSouth*.17).r-.5)+.10*grit;
        diffuseColor.rgb *= 1.-.34*smoothstep(.12,.50,side.y+.5*wander);
          float creep = smoothstep(.15,.35,side.x)*smoothstep(-.035,.075,side.z-.27+.62*wander+.10*nearby*(pebble-.5));
          vec3 soil = dusty(texture2D(roadSoil,eastSouth/1.7).rgb)*(.89+.25*broad+.31*mottle+.27*fine+.2*grit+nearby*(.45*chip-.38*tar));
          soil *= mix(vec3(1.),vec3(.83,.68,.51),land.b);
          stony = 1.-.7*creep;
          diffuseColor.rgb = mix(diffuseColor.rgb,soil,creep*(.55+.45*smoothstep(.25,.5,side.z)));
        ${localRoad ? `
          // Dust collects at pavement boundaries. The atlas follows the
          // actual road polygons, including the unkerbed parking apron.
          float nearHall = 1.-smoothstep(70.,120.,distance(eastSouth,vec2(-155.,316.)));
          float margin = nearHall*smoothstep(.18,.82,land.g+.16*mottle+.18*fine+.22*grit);
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.31,.222,.14)
                                  *(1.+.35*fine+.69*grit),margin*.65);
          float litter = smoothstep(.30,.52,.62*fine+.55*grit+.18*mottle);
          diffuseColor.rgb *= 1.-.53*litter*max(margin,nearHall*land.b);
        ` : ''}
        ${lane ? `
          // A dust line with a broken, gravelly margin along the unkerbed road.
          float edge = abs(vMapUv.x*8.) + .12*mottle + .18*fine + .05*grit + .5*nearby*(pebble-.5);
          float dust = smoothstep(2.19,2.7,edge);
          float track = abs(abs(vMapUv.x*8.+.25*broad)-.82);
          diffuseColor.rgb *= 1.-.11*(1.-smoothstep(.06,.52,track))*(.86+mottle);
          diffuseColor.rgb = mix(diffuseColor.rgb,soil,.9*dust);
        ` : ''}
      ` : verge ? `
        diffuseColor.rgb = dusty(diffuseColor.rgb)*(.89+.25*broad+.31*mottle+.27*fine+.2*grit+nearby*(.45*chip-.38*tar));
        diffuseColor.rgb *= mix(vec3(1.),vec3(.83,.68,.51),land.b);
      ` : carpet ? `
        // Artificial grass, faded and flattened where children run.
        float trodden = smoothstep(-.12,.3,broad+.7*mottle);
        diffuseColor.rgb = mix(diffuseColor.rgb*vec3(1.25,.92,1.1),vec3(.105,.18,.066),.35+.4*trodden)
                           * (1.+.24*fine+.55*grit);
      ` : field ? `
        // The pictures of the fields are made for the view from above. Near by, borrow the detail of the grass.
        float close = 1.-smoothstep(12.,70.,vViewPosition.z);
        vec3 blades = texture2D(turf,eastSouth/2.7).rgb/max(vec3(.02),texture2D(turf,eastSouth/2.7,14.).rgb);
        ${name === 'field_grove' ? `
          vec2 q = p + vec2(mottle,fine)*.012;
          float wet = .53*texture2D(grain,q*.026).r+.28*texture2D(grain,q*.108).r+.19*texture2D(grain,q*.227).r;
          float dry = smoothstep(.33,.66,wet+.105*mottle+.092*fine);
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.25,.185,.085),dry*.45*(1.-.5*land.b));
        ` : ''}
        diffuseColor.rgb = mix(dot(diffuseColor.rgb,vec3(.3,.55,.15))*vec3(1.05,1.,.86),diffuseColor.rgb,.62);
        diffuseColor.rgb *= (1.+.30*broad+.22*mottle+.20*fine+.26*grit)*mix(vec3(1.),blades,.85*close);
      ` : `
        diffuseColor.rgb *= 1.+.19*broad+.13*mottle+.09*fine+.11*grit;
      `}
      ${poured ? `
        // The picture shows a wall with the seams of its boards, which lay across a walk at any angle. Keep its colour only:
        // floated concrete has sand and pores in it, darker where water stood, and hairline cracks. The joints are in the map.
        diffuseColor.rgb *= textureLod(map,vMapUv,9.).rgb/max(vec3(.02),texture2D(map,vMapUv).rgb);
        stone = texture2D(aggregate,eastSouth/.9);
        float level_ = smoothstep(.5,.9,abs(dot(normalize(vNormal),mat3(viewMatrix)[1]))); // On the side of a kerb all this would run down in stripes.
        float damp_ = texture2D(grain,eastSouth*.0061).r+.4*texture2D(grain,eastSouth*.023).r;
        float pore = smoothstep(.70,.86,texture2D(grain,eastSouth*mat2(.8,.6,-.6,.8)*.37).r)*nearby;
        float vein = abs(texture2D(grain,eastSouth*.0035+.02*vec2(mottle,fine)).r-.5+.10*(texture2D(grain,eastSouth*.019).r-.5));
        float hairline = (1.-smoothstep(.0008,.0035,vein))*smoothstep(.52,.62,texture2D(grain,eastSouth*.0017).r)*nearby;
        diffuseColor.rgb *= (1.+level_*(.07*(stone.b-.5)*stone.a+.10*fine))*mix(1.05,.84,smoothstep(.62,.95,damp_))*(1.-level_*.22*pore)*(1.-level_*.45*hairline);
        diffuseColor.rgb = mix(diffuseColor.rgb,dot(diffuseColor.rgb,vec3(.3,.55,.15))*vec3(1.02,1.,.955),.45); // Grey, not sand.
      ` : ''}
      ${pavers ? `
        // No two stones came out of the kiln alike.
        vec2 row = floor((vMapUv-vec2(0.,.01))*vec2(7.,12.));
        row.x = floor(vMapUv.x*7.+.5*(1.-mod(row.y,2.)));
        float baked = fract(sin(dot(mod(row,vec2(211.,197.)),vec2(12.9898,78.233)))*43758.5453)-.5;
        diffuseColor.rgb *= 1.+(vec3(.22,.27,.30)*baked)*(1.-smoothstep(9.,30.,vViewPosition.z));
      ` : ''}
      ${walk ? `
        // Earth and dry grass drift over the side that has no kerb.
        vec4 side = edgesAt(eastSouth,0.);
        float drift = .55*(texture2D(grain,eastSouth*.043).r-.5)+.45*(texture2D(grain,eastSouth*.17).r-.5)+.12*grit;
        diffuseColor.rgb = mix(diffuseColor.rgb,dusty(texture2D(roadSoil,eastSouth/1.7).rgb)*(.95+.3*fine+.25*grit),.72*smoothstep(.30,.56,side.z+side.w+.62*drift));
        // The picture lies flat, and on the upright side of a pavement it would be drawn out into planks: there it is a concrete edging.
        float flank_ = 1.-smoothstep(.35,.7,abs(dot(normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition))),mat3(viewMatrix)[1])));
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.40,.375,.335)*(1.+.3*mottle+.25*fine),flank_);
      ` : ''}
      ${verge || grass ? `
        vec4 side = edgesAt(eastSouth,0.);
        float wander = .55*(texture2D(grain,eastSouth*.043).r-.5)+.45*(texture2D(grain,eastSouth*.17).r-.5)+.10*grit;
        ${verge ? `
          // Dry grass grows in from the side, in tufts.
          vec3 tufts = texture2D(turf,eastSouth/3.).rgb*vec3(.92,.93,.98)*(1.+.22*mottle+.26*fine+.42*grit);
          float overgrown = texture2D(grain,eastSouth*.0085).r-.44; // Whole stretches are green, others bare.
          float grown = smoothstep(-.03,.09,side.z-side.w-.30+.75*wander+1.5*max(0.,overgrown));
          diffuseColor.rgb = mix(diffuseColor.rgb,tufts,.9*grown);
        ` : `
          // Earth from beside the road lies between the blades, and along a sidewalk it is trodden bare.
          float lip = .8*smoothstep(.16,.46,side.y+.5*wander)*step(side.x,.25);
          vec3 soil = dusty(texture2D(roadSoil,eastSouth/1.7).rgb)*(.89+.25*broad+.31*mottle+.27*fine+.2*grit+nearby*(.45*chip-.38*tar));
          diffuseColor.rgb = mix(diffuseColor.rgb,soil*mix(vec3(1.),vec3(.83,.68,.51),land.b),max(lip,.9*smoothstep(-.03,.09,side.w-.30+.75*wander)));
        `}
        // Crumbs of asphalt break off into the earth.
        float broken = step(side.x,.99)*smoothstep(-.02,.05,side.x-.46+.62*wander+.16*nearby*(pebble-.5));
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.21,.20,.185)*(1.+.3*mottle+.4*grit+nearby*(.7*chip-.5*tar)),.75*broken);
      ` : ''}
      ${verge ? 'stony = .75;' : grass ? 'stony = .5*bare;' : ''}
      ${verge || grass ? 'diffuseColor.rgb *= mix(1.,mix(.80,.92+.42*stone.b,smoothstep(.1,.4,stone.a)),stony);' : ''}
    `).replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      ${asphalt ? 'roughnessFactor = mix(.96,.66,stony*smoothstep(.2,.8,stone.a));' : ''}
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      ${poured ? 'normal = normalize(nonPerturbedNormal+mat3(viewMatrix)*vec3(stone.r-.5,0.,stone.g-.5)*.28*nearby*level_);' : ''}
      ${asphalt || verge || grass ? 'normal = normalize(normal+mat3(viewMatrix)*vec3(stone.r-.5,0.,stone.g-.5)*('+(asphalt ? 1.2 : 1.7)+'*stony));' : ''}
    `).replace('#include <aomap_fragment>', `
      #include <aomap_fragment>
      // Under a crown much light still arrives from the side and through the leaves.
      reflectedLight.indirectDiffuse *= mix(.46,1.,ambientOcclusion)/max(ambientOcclusion,.01);
      ${grass || lawn ? 'reflectedLight.indirectDiffuse *= vec3(.98,1.03,.72); // As between the blades of grass.js.' : ''}
      #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
        // Beyond the dynamic shadow map, approximate soft distant shadows
        // from the canopy and footprint atlas at two receiver offsets.
        vec2 edgeUV = abs(vDirectionalShadowCoord[0].xy-.5);
        float farShade = smoothstep(.475,.51,max(edgeUV.x,edgeUV.y));
        reflectedLight.directDiffuse *= mix(1.,ambientOcclusion,mix(.22,.73,farShade)); // Near the camera real shadows do this.
        if(farShade>0.) {
          vec2 shift = sun.xz/(sun.y*2600.);
          float cover = .55*texture2D(aoMap,vAoMapUv+shift*2.).r
                      + .45*texture2D(aoMap,vAoMapUv+shift*4.4).r;
          reflectedLight.directDiffuse *= mix(1.,cover,.83*farShade);
        }
      #endif
      // Tight contact under the tyres, with softer shade beneath the chassis.
      vec2 offset = eastSouth-axle.xy;
      if (dot(offset,offset) < 18.) {
        vec2 car = abs(mat2(axle.z,axle.w,-axle.w,axle.z)*offset + vec2(0.,1.225));
        float tread = length((car-vec2(.73,1.225))*vec2(1.35,1.));
        float chassis = length(max(vec2(0.),car-vec2(.51,1.58)));
        float visibility = (.21+.79*smoothstep(0.,.84,chassis)) * (.23+.77*smoothstep(.07,.45,tread));
        reflectedLight.directDiffuse *= visibility;
        reflectedLight.indirectDiffuse *= visibility;
      }
    `);
  };
}

/** Roofs of corrugated sheet, and flat roofs with a painted sealing coat. The upper half of the picture meant sheet, the lower half a flat roof. */
function sheetRoof(material, steel) {
  material.bumpMap = null;
  material.metalness = steel ? .18 : 0;
  material.roughness = steel ? .52 : .84;
  material.customProgramCacheKey = () => 'sheet-roof-'+steel;
  material.onBeforeCompile = shader => {
    shader.uniforms.grain = { value: grain };
    shader.vertexShader = 'attribute float span; attribute vec2 fall; varying float metres; varying vec2 fall_; varying vec3 place, roofFace;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nmetres = span; fall_ = fall; place = (modelMatrix*vec4(position,1.)).xyz; roofFace = normalize(mat3(modelMatrix)*normal);');
    shader.fragmentShader = `
      varying float metres; varying vec2 fall_; varying vec3 place, roofFace; uniform sampler2D grain;
      float wave_, dip; // How far along the wave, and how much of the relief is wide enough to draw.
    ` + shader.fragmentShader.replace('#include <map_fragment>', `
      vec3 upward = normalize(roofFace);
      float broad = texture2D(grain,place.xz*.11/256.*3.).r-.5, small = texture2D(grain,place.xz*5./256.).r-.5, fine = texture2D(grain,place.xz*31./256.).r-.5;
      dip = 0.; wave_ = 0.;
      diffuseColor.rgb = .62*mix(vec3(dot(diffuseColor.rgb,vec3(.3,.6,.1))),diffuseColor.rgb,.78); // .62: the mean of the old picture.
      // The roofs of large sheds have the picture of a flat roof, although they slope: there the slope itself gives the way down.
      bool listed = vMapUv.y > .5 && abs(upward.y) < .99999, shed = !listed && abs(upward.y) > .5 && dot(fall_,fall_) > .9;
      if (listed || shed) {
        // Along the ridge, and down the slope, in metres. Sheets are 1.06 m wide and 2.5 m long.
        vec2 at = shed ? vec2(dot(place.xz,vec2(-fall_.y,fall_.x)),dot(place.xz,fall_)) : vec2(vMapUv.x*8.,(vMapUv.y-.51)*metres), wide = fwidth(at);
        wave_ = at.x/${steel ? '.265' : '.177'};
        dip = 1.-smoothstep(.22,.55,fwidth(wave_));
        vec2 sheet = at/vec2(1.062,2.5), cell = floor(sheet), in_ = fract(sheet)*vec2(1.062,2.5);
        vec3 lot = fract(sin(vec3(dot(cell,vec2(12.99,78.23)),dot(cell,vec2(39.35,11.14)),dot(cell,vec2(73.16,52.24))))*43758.5);
        float run = texture2D(grain,vec2(at.x*34.,at.y*1.1)/256.).r-.5; // Rain draws the dirt down the slope.
        vec3 tone = vec3(.93+.20*(lot.x-.5)+.30*run+.26*broad+.12*small+.08*fine);
        // An old sheet rusts, and one here and there was replaced.
        float rust = smoothstep(.10,.34,run+.55*broad+.35*(lot.y-.5)+.2*small)*${steel ? '.30' : '.55'};
        tone = mix(tone,tone*vec3(.86,.55,.36),rust);
        if (lot.z > .955) tone *= vec3(1.16,1.18,1.2);
        // Each sheet lies over the next one: a dark line with a little dirt above it.
        float lap = 1.-smoothstep(.012,.03+wide.y,in_.y), joint = 1.-smoothstep(.006,.014+wide.x,in_.x);
        tone *= 1.-.42*lap*(1.-smoothstep(.05,.5,wide.y))-.30*joint*(1.-smoothstep(.02,.2,wide.x));
        tone *= 1.-.16*(1.-smoothstep(.0,.35,in_.y));
        // Screws with washers on every third wave, along the beams.
        vec2 screw = (vec2(fract(wave_/3.)-.5/3.,fract(at.y/1.25)-.5))*vec2(3.*${steel ? '.265' : '.177'},1.25);
        float near_ = 1.-smoothstep(.004,.012,max(wide.x,wide.y));
        tone *= 1.-.55*near_*(1.-smoothstep(.009,.014,length(screw)))-.22*near_*(1.-smoothstep(.0,.10,length(screw*vec2(3.2,step(0.,-screw.y)*2.4+.8))));
        float trough = .5+.5*cos(6.2832*wave_);
        diffuseColor.rgb *= tone*mix(1.,mix(.80,1.08,trough),dip);
      } else {
        // A sealing coat, brushed on in white: worn thin, with rings where puddles dried.
        float puddle = texture2D(grain,place.xz*.42/256.*2.+.37).r-.5+.25*small;
        float ring = exp(-abs(puddle-.13)*60.);
        float worn = smoothstep(.16,.42,small+.5*broad+.5*fine);
        vec3 tone = vec3(1.02+.14*broad+.05*small+.10*fine)-vec3(.05,.055,.065)*ring;
        diffuseColor.rgb *= mix(tone,tone*vec3(.80,.79,.77),.4*worn);
      }
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      if (dip > 0.) {
        vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition), r1 = cross(py,normal), r2 = cross(normal,px);
        vec3 along = dFdx(wave_)*r1+dFdy(wave_)*r2;
        float area = dot(px,r1);
        along = normalize(along*sign(area)+1e-9);
        float t = fract(wave_);
        float lean = ${steel ? '1.1*(smoothstep(.55,.60,t)*(1.-smoothstep(.70,.75,t))-smoothstep(.85,.90,t)*(1.-smoothstep(.97,1.,t)))' : '-.95*sin(6.2832*t)'};
        normal = normalize(normal-dip*lean*along);
      }`);
  };
}

// Capture the canopy, pavement and sky once at window height by the parking strip.
// Keep the large orchard and building meshes out of the six cube renders.
export function streetReflection(renderer, map, sky, sun, ambient, position) {
  const street = new THREE.Scene();
  const light = sun.clone();
  light.castShadow = false;
  light.position.copy(sunlight);
  light.target.position.set(0, 0, 0);
  const dome = sky.clone();
  dome.position.copy(position);
  street.add(light, light.target, ambient.clone(), dome);
  map.traverse(node => {
    if (node.isMesh && /^street_(leaves|paving|soil|bark|road|cement|footway)$/.test(node.name)) {
      street.add(node.clone());
    }
  });
  const generator = new THREE.PMREMGenerator(renderer);
  const result = generator.fromScene(street, 0, .2, 10000, { position, size: 128 });
  generator.dispose();
  return result.texture;
}
