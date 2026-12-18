import * as THREE from 'three';

// Afternoon sun in the west. The sky, reflections and shadows use the same direction.
export const sunlight = new THREE.Vector3(-1.46, 1.19, .56).normalize();
export const poolTime = { value: 0 };

// A small repeatable noise texture shared by the sky and the ground materials.
const pixels = new Uint8Array(256 * 256);
let seed = 1971;
for (let i = 0; i < pixels.length; i++) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  pixels[i] = seed >>> 24;
}
const grain = new THREE.DataTexture(pixels, 256, 256, THREE.RedFormat);
grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
grain.magFilter = THREE.LinearFilter;
grain.minFilter = THREE.LinearMipmapLinearFilter;
grain.generateMipmaps = true;
grain.needsUpdate = true;

// World coordinates of the rear axle and the rotation back to car space.
// Off the map until the driver enters the car.
const axle = new THREE.Vector4(5000, 5000, 1, 0);
export function placeCarShadow({ x, z, yaw }) {
  axle.set(x,z,Math.cos(yaw),Math.sin(yaw));
}

// Always a deep blue day with white fair-weather clouds, as the user asked. The clouds cast no shade on the ground.
export function daylightSky() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { aerial: { value: 0 }, grain: { value: grain }, sun: { value: sunlight } },
    vertexShader: `varying vec3 ray;
      void main() {
        ray = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `varying vec3 ray;
      uniform sampler2D grain;
      uniform vec3 sun;
      uniform float aerial;
      float noiseAt(vec2 p) {
        vec2 a = fract(p);
        return texture2D(grain, (floor(p) + a*a*(3.-2.*a) + .5)/256.).r;
      }
      float cloudAt(vec2 p) {
        float billow = 0., size = .5;
        for (int i = 0; i < 6; i++) {
          billow += size*noiseAt(p);
          p = mat2(1.62,1.18,-1.18,1.62)*p + 7.3;
          size *= .5;
        }
        return billow;
      }
      void main() {
        vec3 d = normalize(ray);
        float h = max(0., d.y);
        float facing = max(0.,dot(d,sun));
        vec3 sky = mix(vec3(.43,.70,.93), vec3(.010,.185,.66), 1.-exp(-4.35*h));
        sky += vec3(.22,.19,.13)*pow(facing,8.);
        // Project onto a cloud layer so the perspective follows the horizon.
        vec2 p = d.xz/(h+.16)*1.15;
        float cloud = cloudAt(p);
        float cover = smoothstep(.53,.64,cloud)*smoothstep(.02,.14,h);
        // Thinner toward the sun means a lit edge; thicker means a soft blue-grey fold.
        float lit = smoothstep(-.10,.07,cloud-cloudAt(p+.16*normalize(sun.xz)));
        sky = mix(sky,mix(vec3(.66,.76,.88),vec3(1.),lit),cover*.96);
        sky += vec3(1.,.85,.6)*(1.5*pow(facing,190.)+8.*smoothstep(.99991,.99997,facing));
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
  if (name === 'building_window') {  // The picture already holds a reflection, so the sky adds only a sheen.
    material.envMap = reflection;
    material.envMapIntensity = .4;
  }
  if (water || /^(building_(glass|metal|solar)|parked_(glass|paint))$/.test(name)) {
    const painted = /metal|paint/.test(name);
    material.envMap = reflection;
    material.envMapIntensity = water ? .59 : name.endsWith('glass') ? .85 : .38;
    material.metalness = water ? .02 : painted ? .27 : .4;
    material.roughness = water ? .15 : painted ? .39 : .18;
  }
  if (name === 'leisure_water_clear' || name === 'leisure_basin') {
    // The basin texture includes sunlight patterns. Shift them gently beneath the same
    // crossing ripples that break up the sky reflection, keeping the painted lanes fixed.
    if (water) {
      material.side = THREE.FrontSide;
      material.opacity = .32;
      material.roughness = .105;
      material.envMapIntensity = .88;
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
          normal = normalize(normal + mat3(viewMatrix) * vec3(.052*wave.x,0.,.064*wave.y));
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
    // Backlit leaves transmit some daylight. Prevent cutout planes from reading as black cards.
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>', `
        // Thin the tips of the sprays to hide straight cut edges at eye level.
        vec2 border = min(vMapUv, 1.-vMapUv);
        diffuseColor.a *= smoothstep(.027,.105,min(border.x,border.y));
        #include <alphatest_fragment>
      `).replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        float back = max(0., -dot(normal, directionalLights[0].direction));
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(.45,.51,.32) * (.28+back*back);
      `);
    };
    return;
  }
  if (name.endsWith('_bark')) {
    material.bumpMap = material.map;
    material.bumpScale = .027;
    material.color.setRGB(1.22,1.33,1.4);
    return;
  }
  if (!material.aoMap) return;
  const grass = /^(ground|farmland|residential|meadow|garden_lawn|leisure_grass|forest|orchard)$/.test(name);
  const asphalt = /^(street_road|road_local|road_major|yard_drive)$/.test(name);
  const verge = name === 'street_soil' || name === 'verge';
  const lane = name === 'street_road';
  const lawn = name === 'leisure_lawn';
  const localRoad = name === 'road_local';
  if ((asphalt || verge) && material.map && !material.normalMap) {
    material.bumpMap = material.map;
    material.bumpScale = verge ? .024 : .011;
  }
  // Overlay variations in moisture and wear in world space, independently of the repeating tiles.
  material.customProgramCacheKey = () => ['ground',grass,asphalt,water,lane,verge,lawn,localRoad].join('-');
  material.onBeforeCompile = shader => {
    shader.uniforms.grain = { value: grain };
    shader.uniforms.axle = { value: axle };
    shader.uniforms.sun = { value: sunlight };
    shader.vertexShader = 'varying vec2 eastSouth;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\neastSouth = (modelMatrix * vec4(position,1.)).xz;');
    shader.fragmentShader = 'varying vec2 eastSouth; uniform vec4 axle; uniform vec3 sun; uniform sampler2D grain;\n' + shader.fragmentShader;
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
      ${lawn ? `
        // Irrigated village lawns keep a green centre. Foot traffic scuffs
        // the edges, with drier patches where trees shade the grass.
        float dry = smoothstep(.17,.64,land.g+.32*land.b+.18*mottle+.17*fine);
        diffuseColor.rgb *= vec3(.86,1.08,.91)*(1.+.22*broad+.19*mottle+.27*fine+.34*grit);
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
                     * (1.+.31*mottle+.43*fine+.61*grit);
        diffuseColor.rgb = mix(diffuseColor.rgb,earth,.8*bare);
        diffuseColor.rgb *= mix(vec3(1.),vec3(.81,.69,.63),land.b);
      ` : asphalt ? `
        diffuseColor.rgb *= .82+.17*broad+.14*mottle+.096*fine+.16*grit;
        diffuseColor.rgb *= vec3(.97,.99,1.04);
        // Aggregate exposed in older, coarser patches of asphalt.
        float worn = smoothstep(.12,.29,.48*mottle+.31*fine+.15*grit);
        diffuseColor.rgb *= 1.-.14*worn;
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
          float edge = abs(vMapUv.x*8.) + .12*mottle + .18*fine + .084*grit;
          float dust = smoothstep(2.19,2.7,edge);
          float track = abs(abs(vMapUv.x*8.+.25*broad)-.82);
          diffuseColor.rgb *= 1.-.11*(1.-smoothstep(.06,.52,track))*(.86+mottle);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.38,.278,.185)
                                  *(1.+.52*fine+1.3*grit),dust);
        ` : ''}
      ` : verge ? `
        diffuseColor.rgb *= .89+.25*broad+.31*mottle+.27*fine+.29*grit;
        diffuseColor.rgb *= mix(vec3(1.),vec3(.83,.68,.51),land.b);
      ` : `
        diffuseColor.rgb *= 1.+.19*broad+.13*mottle+.09*fine+.11*grit;
      `}
    `).replace('#include <aomap_fragment>', `
      #include <aomap_fragment>
      reflectedLight.directDiffuse *= mix(1.,ambientOcclusion,.73);
      reflectedLight.indirectDiffuse *= mix(.71,1.,ambientOcclusion);
      #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
        // Beyond the dynamic shadow map, approximate soft distant shadows
        // from the canopy and footprint atlas at two receiver offsets.
        vec2 edgeUV = abs(vDirectionalShadowCoord[0].xy-.5);
        float farShade = smoothstep(.475,.51,max(edgeUV.x,edgeUV.y));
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
