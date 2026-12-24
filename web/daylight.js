import * as THREE from 'three';
import { edgesAt, roadEdges, roadSoil } from './edges.js';
import { UNFOLD, paintClouds } from './clouds.js';

// Afternoon sun in the west. The sky, reflections and shadows use the same direction.
export const sunlight = new THREE.Vector3(-1.46, 1.19, .56).normalize();
export const poolTime = { value: 0 };
const turf = { value: null }; // The grass picture of the ground.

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
  const clouds = paintClouds(renderer, sunlight, matchMedia('(pointer: coarse)').matches ? 1536 : 3072);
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
        sky = mix(sky,mix(vec3(.095,.11,.063),vec3(.43,.70,.93),aerial),smoothstep(.01,.22,-d.y));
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

/** Let glass or paint mirror what really stands around it: the crowns overhead slide across a car as it drives. */
export function mirrorStreet(material, kind = 'car') {
  const pane = kind === 'pane';
  material.customProgramCacheKey = () => 'mirror-' + kind;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { grain: { value: grain }, crownMap });
    shader.vertexShader = 'varying vec3 place;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nplace = (modelMatrix * vec4(position,1.)).xyz;');
    shader.fragmentShader = `varying vec3 place; uniform sampler2D grain, crownMap;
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
    mirrorStreet(material, 'pane');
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
          diffuseColor.a = mix(.16,.97,glance);
          outgoingLight = mix(outgoingLight,totalSpecular*1.45+vec3(.02,.15,.20)*(1.-glance),smoothstep(.05,.7,glance));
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
  if (/^building_(roof_|wall)/.test(name)) {
    const wall = name === 'building_wall';
    const tile = name.endsWith('tile');
    // Baked clay and corrugated sheet catch the light along their relief.
    if (!wall) {
      material.bumpMap = material.map;
      material.bumpScale = tile ? .045 : .024;
    }
    material.customProgramCacheKey = () => 'weather-' + wall + '-' + tile;
    material.onBeforeCompile = shader => {
      shader.uniforms.grain = { value: grain };
      shader.vertexShader = 'varying vec3 place;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nplace = (modelMatrix * vec4(position,1.)).xyz;');
      shader.fragmentShader = 'varying vec3 place; uniform sampler2D grain;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 uv = (place.xz + place.y*vec2(.71,-.91))/256.;
        float stain = texture2D(grain,uv*.18).r-.5;
        float dirt = texture2D(grain,uv*.73).r-.5;
        float small = texture2D(grain,uv*6.).r-.5;
        float streak = texture2D(grain, (place.xz*vec2(1.5,1.17)+place.y*.08)/256.).r-.5;
        diffuseColor.rgb *= .92 + .38*stain + .23*dirt + .135*small;
        ${wall ? `
          // The top of each bay sits in the shade of a slab or roof overhang.
          float row = fract(2.*vMapUv.y);
          diffuseColor.rgb *= 1.-.44*(1.-smoothstep(.006,.12,row));
          diffuseColor.rgb *= 1.+.21*streak*(.3+abs(2.*row-1.));
        ` : tile ? `
          diffuseColor.rgb *= vec3(.76,.88,.99) + vec3(.34,.19,.09)*stain;
        ` : `
          // Dirt beside the overlaps between runs of metal sheets.
          float seam = abs(fract(vMapUv.y*8.)-.5);
          float edge = min(vMapUv.y-.5,1.-vMapUv.y);
          float runoff = texture2D(grain,vec2(vMapUv.x*58.,vMapUv.y*3.)/256.).r;
          if (edge > 0.) diffuseColor.rgb *= .94+.22*(runoff-.5)-.24*(1.-smoothstep(.0,.06,edge));
          if (vMapUv.y < .5) diffuseColor.rgb *= 1.-.18*(1.-smoothstep(.015,.082,seam));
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
      shader.vertexShader = 'uniform float breeze; attribute vec3 card; attribute vec4 part; varying vec2 leafAt; varying vec3 twig; varying float edgeOn;\n' + shader.vertexShader.replace('#include <project_vertex>', `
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
        if (part.x+part.y > 0.) leafAt = .5+(vMapUv-.5)*part.xy;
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
      shader.fragmentShader = 'varying vec2 leafAt; varying vec3 twig; varying float edgeOn; uniform sampler2D grain;\n' + shader.fragmentShader.replace('#include <map_fragment>',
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
        diffuseColor.rgb *= vec3(.93,1.04,.80)*(1.+.42*bough+.36*shoot);
        diffuseColor.rgb = mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.28,1.13,.70),smoothstep(.0,.42,bough+.7*shoot));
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
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(.45,.53,.26) * .62;
        // Sun through the leaf, strongest when looking towards it.
        float into = pow(max(0., -dot(geometryViewDir, directionalLights[0].direction)), 5.);
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(.40,.47,.11) * directLight.color * (back*.75 + into*.7);
      `);
    };
    return;
  }
  if (name.endsWith('_bark')) {
    material.bumpMap = material.map;
    material.bumpScale = .027;
    material.color.setRGB(1.62,1.72,1.76);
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
    material.customProgramCacheKey = () => wood ? 'boards' : 'painted';
    material.onBeforeCompile = shader => {
      shader.uniforms.grain = { value: grain };
      shader.vertexShader = (wood ? 'attribute vec4 board; varying vec2 plank;\n' : '') + 'varying vec3 place;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nplace = (modelMatrix * vec4(position,1.)).xyz;' + (wood ? `
        // Metres along and across the board.
        vec3 along = normalize(mat3(modelMatrix)*board.xyz), face = normalize(mat3(modelMatrix)*normal);
        plank = vec2(dot(place,along), dot(place,cross(face,along)) + .37*dot(place,face));` : ''));
      shader.fragmentShader = (wood ? 'varying vec2 plank;\n' : '') + 'varying vec3 place; uniform sampler2D grain;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 uv = (place.xz + place.y*vec2(.71,-.91))/256.;
        float stain = texture2D(grain,uv*3.1).r-.5, speck = texture2D(grain,uv*27.).r-.5;
        float drip = texture2D(grain,vec2((place.x+place.z)*9.,place.y*.6)/256.).r-.5;
        diffuseColor.rgb *= 1.+.16*stain+.09*speck+.10*drip;` + (wood ? `
        float l = plank.x, w = plank.y;
        vec3 bare = diffuseColor.rgb;
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          // Garden things have one colour per part. The browns are wood, and one green is the plants in the hanging pots.
          vec3 dye = vColor.rgb;
          float timber = step(.31*dye.r,dye.g)*step(dye.g,.68*dye.r)*step(.25*dye.g,dye.b)*step(dye.b,.65*dye.g);
          float fur = step(distance(dye,vec3(.584,.255,.067)),.012); // The dog. The other one is the saddle of the bicycle.
          timber *= (1.-fur)*step(.012,distance(dye,vec3(.102,.043,.020)));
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
        diffuseColor.rgb = mix(bare,diffuseColor.rgb,timber);` : '')).replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor*.82+.3*stain,.3,1.);`);
    };
    return;
  }
  const grass = /^(ground|farmland|residential|meadow|garden_lawn|leisure_grass|forest|orchard)$/.test(name);
  const asphalt = /^(street_road|road_local|road_major|yard_drive)$/.test(name);
  const verge = name === 'street_soil' || name === 'verge';
  const lane = name === 'street_road';
  const lawn = name === 'leisure_lawn', carpet = name === 'leisure_turf';
  const localRoad = name === 'road_local', field = /^field_(?!crops)/.test(name);
  if (name === 'ground') turf.value = material.map;
  if ((asphalt || verge) && material.map && !material.normalMap) {
    material.bumpMap = material.map;
    material.bumpScale = verge ? .024 : .011;
  }
  // Overlay variations in moisture and wear in world space, independently of the repeating tiles.
  material.customProgramCacheKey = () => ['ground',grass,asphalt,water,lane,verge,lawn,carpet,localRoad,field && name].join('-');
  material.onBeforeCompile = shader => {
    shader.uniforms.grain = { value: grain };
    shader.uniforms.turf = turf;
    shader.uniforms.roadEdges = roadEdges;
    shader.uniforms.roadSoil = roadSoil;
    shader.uniforms.axle = { value: axle };
    shader.uniforms.sun = { value: sunlight };
    shader.vertexShader = 'varying vec2 eastSouth;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\neastSouth = (modelMatrix * vec4(position,1.)).xz;');
    shader.fragmentShader = 'varying vec2 eastSouth; uniform vec4 axle; uniform vec3 sun; uniform sampler2D grain, turf, roadSoil; float pebble = .5;\n' + edgesAt + shader.fragmentShader;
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
      ${lawn ? `
        // Irrigated village lawns keep a green centre. Foot traffic scuffs
        // the edges, with drier patches where trees shade the grass.
        float dry = smoothstep(.17,.64,land.g+.32*land.b+.18*mottle+.17*fine);
        // A second, turned and larger copy of the picture hides where its tiles meet.
        diffuseColor.rgb = .5*(diffuseColor.rgb+diffuse*texture2D(map,mat2(.8,.6,-.6,.8)*vMapUv*.37).rgb);
        diffuseColor.rgb *= vec3(.96,.86,.80)*(1.+.42*broad+.34*mottle+.27*fine+.34*grit);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.235,.18,.069)*(1.+.44*fine+.75*grit),dry*.64);
      ` : grass ? `
        // Dry patches cross the repeating surface tiles. Distort their edges with finer noise.
        vec2 q = p + vec2(mottle,fine)*.012;
        float wet = .53*texture2D(grain,q*.026).r + .28*texture2D(grain,q*.108).r
                  + .19*texture2D(grain,q*.227).r;
        float dry = smoothstep(.33,.66,wet+.105*mottle+.092*fine);
        float straw = texture2D(grain,q*1.75).r-.5;
        diffuseColor.rgb *= mix(vec3(.51,.79,.76),vec3(1.27,1.01,1.49),dry)
                            * (1.+.21*broad+.22*mottle+.26*fine+.42*grit+.21*straw);
        // Patches of exposed earth spread unevenly out from path edges.
        float bare = smoothstep(.19,.66,land.g+.22*mottle+.21*fine+.13*grit);
        vec3 earth = mix(vec3(.19,.135,.085),vec3(.39,.285,.164),dry)
                     * (1.+.31*mottle+.43*fine+.4*grit+nearby*(.45*chip-.4*tar));
        diffuseColor.rgb = mix(diffuseColor.rgb,earth,.8*bare);
        diffuseColor.rgb *= mix(vec3(1.),vec3(.81,.69,.63),land.b);
      ` : asphalt ? `
        diffuseColor.rgb *= .82+.17*broad+.14*mottle+.096*fine+.16*grit;
        diffuseColor.rgb *= vec3(.97,.99,1.04);
        // Aggregate exposed in older, coarser patches of asphalt.
        float worn = smoothstep(.12,.29,.48*mottle+.31*fine+.15*grit);
        diffuseColor.rgb *= 1.-.14*worn;
        diffuseColor.rgb *= 1.+nearby*(.55*chip-.42*tar);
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
          vec3 soil = texture2D(roadSoil,eastSouth/1.7).rgb*(.89+.25*broad+.31*mottle+.27*fine+.2*grit+nearby*(.45*chip-.38*tar));
          soil *= mix(vec3(1.),vec3(.83,.68,.51),land.b);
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
        diffuseColor.rgb *= .89+.25*broad+.31*mottle+.27*fine+.2*grit+nearby*(.45*chip-.38*tar);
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
        diffuseColor.rgb *= (1.+.19*broad+.16*mottle+.20*fine+.26*grit)*mix(vec3(1.),blades,.85*close);
      ` : `
        diffuseColor.rgb *= 1.+.19*broad+.13*mottle+.09*fine+.11*grit;
      `}
      ${verge || grass ? `
        vec4 side = edgesAt(eastSouth,0.);
        float wander = .55*(texture2D(grain,eastSouth*.043).r-.5)+.45*(texture2D(grain,eastSouth*.17).r-.5)+.10*grit;
        ${verge ? `
          // Dry grass grows in from the side, in tufts.
          vec3 tufts = texture2D(turf,eastSouth/3.).rgb*vec3(.92,.93,.98)*(1.+.22*mottle+.26*fine+.42*grit);
          float grown = smoothstep(-.03,.09,side.z-side.w-.30+.75*wander);
          diffuseColor.rgb = mix(diffuseColor.rgb,tufts,.9*grown);
        ` : `
          // Earth from beside the road lies between the blades.
          vec3 soil = texture2D(roadSoil,eastSouth/1.7).rgb*(.89+.25*broad+.31*mottle+.27*fine+.2*grit+nearby*(.45*chip-.38*tar));
          diffuseColor.rgb = mix(diffuseColor.rgb,soil*mix(vec3(1.),vec3(.83,.68,.51),land.b),.9*smoothstep(-.03,.09,side.w-.30+.75*wander));
        `}
        // Crumbs of asphalt break off into the earth.
        float broken = step(side.x,.99)*smoothstep(-.02,.05,side.x-.46+.62*wander+.16*nearby*(pebble-.5));
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.21,.20,.185)*(1.+.3*mottle+.4*grit+nearby*(.7*chip-.5*tar)),.75*broken);
      ` : ''}
    `).replace('#include <aomap_fragment>', `
      #include <aomap_fragment>
      // Under a crown much light still arrives from the side and through the leaves.
      reflectedLight.indirectDiffuse *= mix(.46,1.,ambientOcclusion)/max(ambientOcclusion,.01);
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
