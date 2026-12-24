// Two shadow maps for one sun: a sharp one around the eye, and a wide one that takes over where it ends.
// Phones keep the sharp one only.
import * as THREE from 'three';

// The wide light comes first in the scene, so it is number 0 and the sun itself number 1.
const one = i => `getShadow(directionalShadowMap[${i}], directionalLightShadows[${i}].shadowMapSize, directionalLightShadows[${i}].shadowIntensity,
  directionalLightShadows[${i}].shadowBias, directionalLightShadows[${i}].shadowRadius, vDirectionalShadowCoord[${i}])`;
const loop = /#if \( NUM_DIR_LIGHTS > 0 \) && defined\( RE_Direct \)[\s\S]*?#pragma unroll_loop_end\s*#endif/;
if (!loop.test(THREE.ShaderChunk.lights_fragment_begin)) throw new Error('three.js changed its light loop, see web/shadows.js');
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace(loop, code => `
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 1 && defined(RE_Direct)
  getDirectionalLightInfo(directionalLights[1], directLight);
  if (receiveShadow) {
    vec2 rim = abs(vDirectionalShadowCoord[1].xy-.5);
    float past = smoothstep(.43,.49,max(rim.x,rim.y));
    float sharp = 1., wide = 1.;
    if (past < 1.) sharp = ${one(1)};
    if (past > 0.) wide = ${one(0)};
    directLight.color *= mix(sharp,wide,past);
    #if defined(USE_BUMPMAP) || defined(USE_NORMALMAP)
      // Where the sun only skims a wall, its bumps would catch light that the shadow map cannot resolve.
      directLight.color *= smoothstep(0.,.1,dot(nonPerturbedNormal,directLight.direction));
    #endif
  }
  RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
#else
${code}
#endif`);

// Many faces of the map are drawn from both sides, and some have their normal on the inside. The shadow is looked up a little
// off the surface, which must be on the side of the sun, or such a face lies in its own shadow.
const offset = 'vec4 shadowWorldPosition;';
if (!THREE.ShaderChunk.shadowmap_vertex.includes(offset)) throw new Error('three.js changed its shadow lookup, see web/shadows.js');
THREE.ShaderChunk.shadowmap_vertex = THREE.ShaderChunk.shadowmap_vertex.replace(offset, `${offset}
  #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    if (dot(shadowWorldNormal, vec3(directionalShadowMatrix[0][0].z, directionalShadowMatrix[0][1].z, directionalShadowMatrix[0][2].z)) > 0.) shadowWorldNormal *= -1.;
  #endif`);

/** moving(): what drives and walks. Its shadow is only in the sharp map, which is redrawn often enough. */
export function sunShadows(scene, sun, direction, touch, moving) {
  const wide = touch ? null : new THREE.DirectionalLight('#000', 0);
  const aim = (light, focus, radius, texels, blur) => {
    const { shadow } = light;
    light.target.position.copy(focus).round();
    light.position.copy(light.target.position).addScaledVector(direction, radius*2);
    Object.assign(shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: .5, far: radius*4 });
    shadow.camera.updateProjectionMatrix();
    // Far enough off the surface for the whole width of the soft edge.
    shadow.normalBias = 2*radius/texels*(blur*.75+.5);
    shadow.radius = blur;
    shadow.needsUpdate = true;
  };
  const hidden = new Set();
  const cast = on => {
    if (on) hidden.forEach(node => { node.castShadow = true; });
    hidden.clear();
    if (!on) for (const thing of moving()) thing?.traverse(node => {
      if (!node.castShadow) return;
      node.castShadow = false;
      hidden.add(node);
    });
  };
  const size = touch ? 2048 : 4096;
  sun.castShadow = true;
  sun.shadow.mapSize.set(size, size);
  sun.shadow.bias = -.00012;
  sun.shadow.autoUpdate = false;
  if (wide) {
    wide.castShadow = true;
    wide.shadow.mapSize.set(2048, 2048);
    wide.shadow.bias = -.0002;
    wide.shadow.autoUpdate = false;
    for (const [light, on] of [[wide, false], [sun, true]]) {
      const update = light.shadow.updateMatrices;
      light.shadow.updateMatrices = function (...args) { cast(on); update.apply(this, args); };
    }
    scene.add(wide, wide.target);
  }
  scene.add(sun, sun.target);
  const last = new THREE.Vector3(Infinity, 0, 0);
  let reach = 0;
  return {
    /** Move the light to where the eye is. The wide map is drawn again only after a good step. */
    follow(focus, radius, far, blur) {
      aim(sun, focus, radius, size, blur);
      if (!wide || (reach === far && last.distanceTo(focus) < far*.16)) return;
      reach = far;
      last.copy(focus);
      aim(wide, focus, far, 2048, 1.4);
    },
    /** Something of the map came, went or fell. */
    refresh() {
      sun.shadow.needsUpdate = true;
      if (wide) wide.shadow.needsUpdate = true;
    },
  };
}
