// Tyre smoke on asphalt and dust off it, thrown up by the wheels of the Terrano, and steam from its radiator after a crash.
import * as THREE from 'three';

const MAX = 320, LIFE = 1.9; // Puffs kept, and how long one lasts in seconds.
const STEAM = [.93, .95, .97], RUBBER = [.62, .63, .66], EARTH = [.50, .38, .25];

/** How many puffs a second one wheel throws up. */
export const puffing = (pace, slip, paved) => paved ? Math.max(0, slip-.3)*60 : pace > 2 ? Math.min(26, pace*1.3 + slip*30) : 0;

/** Puffs as one mesh. The graphics card moves them, so each costs one write when it is born. */
export function tyreSmoke() {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  const make = () => new THREE.InstancedBufferAttribute(new Float32Array(MAX*4).fill(-99), 4).setUsage(THREE.DynamicDrawUsage);
  const born = make(), drift = make(), tint = make();
  geometry.setAttribute('born', born).setAttribute('drift', drift).setAttribute('tint', tint);
  geometry.instanceCount = MAX;
  const time = { value: 0 };
  const material = new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false });
  material.onBeforeCompile = shader => {
    shader.uniforms.time = time;
    shader.vertexShader = `
      attribute vec4 born, drift, tint; // Place and time of birth; speed and a random number; colour and strength.
      uniform float time;
      varying vec4 puff;
      varying vec3 cloud;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
      float age = (time-born.w)/${LIFE.toFixed(1)}, alive = step(0.,age)*step(age,1.);
      float steam = step(drift.w,0.); // Marked by a random number below zero: thinner, and there is no ground under it.
      float wide = alive*mix(mix(.22,.09,steam),mix(1.5+.5*drift.w,.62-.2*drift.w,steam),sqrt(clamp(age,0.,1.)));
      float gone = (1.-exp(-2.6*age*${LIFE.toFixed(1)}))/2.6; // The air slows it down.
      vec3 middle = born.xyz+drift.xyz*gone+vec3(0.,wide*.42+age*.5,0.);
      vec3 right = vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]), up = vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
      vec3 transformed = middle+(right*position.x+up*position.y)*wide;
      cloud = vec3(position.xy,drift.w*40.+age*.8);
      puff = vec4(tint.rgb,tint.a*alive*(1.-age)*(1.-age)*smoothstep(0.,.06,age)*max(steam,smoothstep(.0,.22,transformed.y-born.y)));`);
    shader.fragmentShader = `
      varying vec4 puff;
      varying vec3 cloud;
      float lump(vec3 p) {
        return sin(p.x*3.1+p.z*2.+1.7*sin(p.y*2.3+p.z))*sin(p.y*3.7-p.z*1.3+1.4*sin(p.x*2.9-p.z*.7));
      }
      ` + shader.fragmentShader.replace('#include <color_fragment>', `
      float edge = length(cloud.xy)+.13*lump(cloud)+.07*lump(cloud*2.3+4.);
      diffuseColor = vec4(puff.rgb*(.86+.16*cloud.y+.10*lump(cloud*1.7)),puff.a*(1.-smoothstep(.25,.95,edge)));
      if (diffuseColor.a < .003) discard;`);
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'tyre_smoke';
  mesh.frustumCulled = false; // It moves in the shader.
  mesh.receiveShadow = true;
  const owed = [0, 0, 0, 0, 0]; // The last for the steam.
  let next = 0;

  /** Steam from under the bonnet, whose edge is at height y. much: 0 to 1. */
  mesh.steam = (car, y, much, delta) => {
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw), vx = car.side*c-car.speed*s, vz = -car.side*s-car.speed*c, off = () => Math.random()-.5;
    for (owed[4] += (6+26*much)*delta; owed[4] >= 1; owed[4]--, next = (next+1) % MAX) {
      const right = (off()+off())*.45, ahead = 2.95+off()*.2;
      born.setXYZW(next, car.x+right*c-ahead*s, y+off()*.1, car.z-right*s-ahead*c, time.value);
      drift.setXYZW(next, vx*.55+(off()+off())*.9, .5+Math.random()*1.5, vz*.55+(off()+off())*.9, -.01-Math.random());
      tint.setXYZW(next, ...STEAM, (.1+.22*much)*(.5+Math.random()));
      born.needsUpdate = drift.needsUpdate = tint.needsUpdate = true;
    }
  };
  mesh.tick = delta => { time.value += delta; };
  /** One wheel at { x, z } on ground at height y, for the last delta seconds. */
  mesh.raise = (wheel, at, y, car, slip, paved, delta) => {
    const pace = Math.hypot(car.speed, car.side);
    owed[wheel] = Math.min(4, owed[wheel] + puffing(pace, slip, paved)*delta);
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    const vx = car.side*c - car.speed*s, vz = -car.side*s - car.speed*c, near = (paved ? .10 : .16);
    for (; owed[wheel] >= 1; owed[wheel]--, next = (next+1) % MAX) {
      const back = Math.random()*delta, off = () => Math.random()-.5;
      born.setXYZW(next, at.x - vx*back + off()*.25, y, at.z - vz*back + off()*.25, time.value);
      drift.setXYZW(next, vx*near + off()*1.6, .5 + Math.random()*.9, vz*near + off()*1.6, Math.random());
      tint.setXYZW(next, ...(paved ? RUBBER : EARTH), Math.min(paved ? .5 : .42, paved ? .14 + slip*.4 : .1 + pace*.02));
      born.needsUpdate = drift.needsUpdate = tint.needsUpdate = true;
    }
  };
  return mesh;
}
