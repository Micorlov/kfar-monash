// Sprinklers on the lawns: two jets that turn, and drops that fly in an arc and fall. The graphics card moves the drops.
import * as THREE from 'three';

const DROPS = 420, NEAR = 45, MOST = 5; // Drops for each sprinkler, metres within which one runs, and how many run at once.

/** places: x, z and reach in metres, three numbers for each sprinkler. */
export function sprinklers(places, heightAt, sunward) {
  const spots = [];
  for (let i = 0; i < places.length; i += 3) spots.push({ x: places[i], z: places[i+1], reach: places[i+2] });
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex([0,1,2, 1,3,2]);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1,0,0, 1,0,0, -1,1,0, 1,1,0], 3));
  geometry.setAttribute('chance', new THREE.InstancedBufferAttribute(Float32Array.from({ length: DROPS*MOST*4 }, () => Math.random()), 4));
  geometry.instanceCount = 0;
  const heads = { value: Array.from({ length: MOST }, () => new THREE.Vector4()) }, time = { value: 0 };
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, color: '#eef6ff' });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { heads, time, sunward: { value: sunward } });
    shader.vertexShader = `attribute vec4 chance; uniform vec4 heads[${MOST}]; uniform float time; uniform vec3 sunward; varying float bright; varying vec2 across;
      ` + shader.vertexShader.replace('#include <project_vertex>', `
      vec4 head = heads[gl_InstanceID/${DROPS}];
      // Most drops fly to the rim, the rest fall short in a finer rain. Range is v*v/g at 45 degrees.
      float far = head.w*mix(.35,1.,sqrt(chance.x)), rise = mix(.62,.80,chance.y), v = sqrt(9.81*far/sin(2.*rise)), life = 2.*v*sin(rise)/9.81;
      float age = fract(time/life+chance.z), born = time-age*life, jet = floor(chance.w*2.)*3.1416;
      float turn = born*1.15+jet+(chance.y-.5)*.10+head.x;
      vec3 way = vec3(cos(turn)*cos(rise),sin(rise),sin(turn)*cos(rise))*v;
      float t = age*life-.028*position.y;
      vec3 drop = head.xyz+vec3(0.,.12,0.)+way*max(t,0.)-vec3(0.,4.905*max(t,0.)*max(t,0.),0.);
      vec4 mvPosition = viewMatrix*vec4(drop,1.);
      vec3 going = mat3(viewMatrix)*(way-vec3(0.,9.81*t,0.));
      vec2 side = normalize(vec2(-going.y,going.x)+1e-5);
      // Never thinner than a pixel or so: a finer drop gets fainter instead.
      float wide = mix(.0025,.005,chance.x), seen = max(wide,-mvPosition.z*.0007);
      mvPosition.xy += side*position.x*seen;
      bright = wide/seen*(.55+1.5*pow(max(0.,dot(normalize(drop-cameraPosition),sunward)),4.))*step(.0,t);
      across = vec2(position.x,position.y);
      gl_Position = projectionMatrix*mvPosition;`).replace('#include <fog_vertex>', '');
    shader.vertexShader = shader.vertexShader.replace('#include <worldpos_vertex>', '');
    shader.fragmentShader = 'varying float bright; varying vec2 across;\n' + shader.fragmentShader.replace('#include <color_fragment>',
      'diffuseColor.a = min(.85,bright)*(1.-across.x*across.x)*(1.-.6*across.y);').replace('#include <fog_fragment>', '');
  };
  const water = new THREE.Mesh(geometry, material);
  water.frustumCulled = false;
  const group = new THREE.Group(), pipe = new THREE.CylinderGeometry(.014, .018, .13, 10).translate(0, .065, 0);
  const posts = new THREE.InstancedMesh(pipe, new THREE.MeshStandardMaterial({ color: '#1d1f1e', roughness: .6 }), spots.length);
  spots.forEach((spot, i) => posts.setMatrixAt(i, new THREE.Matrix4().setPosition(spot.x, spot.y = heightAt(spot.x, spot.z), spot.z)));
  posts.castShadow = true;
  group.add(water, posts);
  return {
    group, spots,
    update(dt, { position: { x, y, z } }, on) {
      time.value = (time.value+dt)%3600;
      const running = on && y < 60 ? spots.map(spot => ({ spot, away: Math.hypot(spot.x-x, spot.z-z) })).filter(({ away }) => away < NEAR).sort((a, b) => a.away-b.away).slice(0, MOST) : [];
      running.forEach(({ spot }, i) => heads.value[i].set(spot.x, spot.y, spot.z, spot.reach));
      water.visible = running.length > 0;
      geometry.instanceCount = running.length*DROPS;
    },
  };
}
