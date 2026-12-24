// Now and then a dry leaf sails down from the trees around whoever walks or drives.
import * as THREE from 'three';
import { crownMap } from './daylight.js';

const REACH = 22, FALL = 6.5; // The leaves fill a square of this side around the eye, and start this high above the ground.

export function fallingLeaves(touch) {
  const count = touch ? 110 : 360, geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex([0,1,2, 1,3,2, 2,3,4]);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,0,-1, -.42,.2,-.1, .42,.2,-.1, 0,0,.45, 0,.3,1], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0,1,0, 0,1,0, 0,1,0, 0,1,0, 0,1,0], 3));
  const chance = Float32Array.from({ length: count*4 }, () => Math.random());
  geometry.setAttribute('chance', new THREE.InstancedBufferAttribute(chance, 4));
  geometry.instanceCount = count;
  const time = { value: 0 }, eye = { value: new THREE.Vector3() }; // eye.y: the ground under it.
  const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { time, eye, crownMap });
    shader.vertexShader = `
      attribute vec4 chance;
      uniform float time;
      uniform vec3 eye;
      uniform sampler2D crownMap;
      varying vec3 tone;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
      float span = mix(7.,13.,chance.z), turn = time/span+chance.w*7., part = fract(turn), round_ = floor(turn);
      vec2 at = ${REACH}.*fract(chance.xy+vec2(.618,.414)*round_); // Another place every time.
      at += ${REACH}.*floor((eye.xz-at)/${REACH}.+.5);
      float shade = texture2D(crownMap,at/2600.+.5).b;
      float swing = time*mix(1.6,2.6,chance.x)+chance.y*6.3;
      vec3 middle = vec3(at.x+1.4*part+.45*sin(swing),eye.y+${FALL.toFixed(1)}*(1.-part)-.12*cos(2.*swing),at.y+.8*part+.3*cos(swing*.8));
      float wide = step(.3,shade)*mix(.03,.055,chance.w)*smoothstep(0.,.06,part)*(1.-smoothstep(.97,1.,part))*(1.-smoothstep(${REACH*.36},${REACH*.48},distance(at,eye.xz)));
      wide *= smoothstep(1.,2.,distance(middle,cameraPosition)); // Not right in front of the lens.
      float roll = .9*sin(swing), spin = swing*.7+chance.z*6.3;
      vec3 transformed = position*wide;
      transformed.xy = mat2(cos(roll),sin(roll),-sin(roll),cos(roll))*transformed.xy;
      transformed.xz = mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*transformed.xz;
      transformed += middle;
      tone = mix(vec3(.60,.40,.07),vec3(.42,.46,.07),step(.55,chance.x));`);
    shader.fragmentShader = 'varying vec3 tone;\n' + shader.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb = tone;');
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'falling_leaves';
  mesh.frustumCulled = false; // The shader places them.
  mesh.receiveShadow = true;
  mesh.update = (delta, camera, floor) => {
    time.value += delta;
    eye.value.set(camera.position.x, floor, camera.position.z);
  };
  return mesh;
}
