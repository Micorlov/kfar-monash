// The two flags of Israel on poles (walk.py) wave in the breeze that moves the trees. Their stiff cloth is taken out of the map.
import * as THREE from 'three';
import { poolTime } from './daylight.js';

const LONG = 1.5, HIGH = 1.1; // Metres.
const POLES = [[-116.863, 340.07, -.287, .958], [-22, 183.8, -.6, -.8]]; // x and z of the pole, and which way the cloth hangs.

function cloth() {
  const material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .85 });
  material.defines.MOVING = '';
  material.onBeforeCompile = shader => {
    shader.uniforms.breeze = poolTime;
    shader.vertexShader = `uniform float breeze; varying vec2 on;
      vec3 blown(vec2 at) { // at: metres from the pole, and down from the top.
        float t = breeze*4.2+modelMatrix[3].x, loose = at.x*(1.15-.35*at.x);
        float gust = .75+.25*sin(breeze*.7-dot(modelMatrix[3].xz,vec2(.045,.021)));
        float wave = .13*sin(at.x*5.2-t+at.y*1.1)+.05*sin(at.x*9.7-t*1.7-at.y*2.3);
        return vec3(at.x*.97,-at.y-.24*at.x*at.x*(1.15-gust)-.05*at.x*sin(t*.5),wave*loose*gust);
      }
      ` + shader.vertexShader.replace('#include <beginnormal_vertex>', `
      on = vec2(position.x,-position.y);
      vec3 here = blown(on);
      vec3 objectNormal = normalize(cross(blown(on+vec2(.02,0.))-here,here-blown(on+vec2(0.,.02))));`)
      .replace('#include <begin_vertex>', 'vec3 transformed = here;');
    shader.fragmentShader = `varying vec2 on;
      float triangle(vec2 p) { return max(abs(p.x)*.866025+p.y*.5,-p.y); } // Its value is the same along the three sides of a triangle around the middle.
      ` + shader.fragmentShader.replace('#include <color_fragment>', `
      vec2 p = on-vec2(${(LONG/2).toFixed(2)},${(HIGH/2).toFixed(2)}), soft = vec2(fwidth(on.y),fwidth(on.x)+fwidth(on.y));
      float band = 1.-smoothstep(.086-soft.x,.086+soft.x,abs(abs(p.y)-.361));
      vec2 star = vec2(triangle(p),triangle(-p));
      star = 1.-smoothstep(.018-soft.y*.5,.018+soft.y*.5,abs(star-.105));
      diffuseColor.rgb = mix(vec3(.86,.87,.86),vec3(.006,.055,.36),max(band,max(star.x,star.y)));`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb*.10; // Thin cloth: some of the sun comes through.');
  };
  return material;
}

export function flags() {
  const group = new THREE.Group(), geometry = new THREE.PlaneGeometry(LONG, HIGH, 40, 20).translate(LONG/2, -HIGH/2, 0), material = cloth();
  const all = POLES.map(([x, z, dx, dz]) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.y = Math.atan2(-dz, dx);
    mesh.position.set(x, 0, z);
    Object.assign(mesh, { visible: false, castShadow: true, receiveShadow: true });
    group.add(mesh);
    return { mesh, x, z, dx, dz };
  });
  return {
    group,
    /** Take the stiff cloth out of a piece of the map, and hang the waving one at its height. */
    clear({ name, geometry: { index, attributes: { position } } }, ground) {
      if (name !== 'street_yard_trim') return;
      for (const { mesh, x, z, dx, dz } of all) {
        const foot = ground(x, z)+2, hangs = v => {
          const east = position.getX(v)-x, south = position.getZ(v)-z, along = east*dx+south*dz;
          return along > .03 && along < 1.66 && Math.abs(east*dz-south*dx) < .07 && position.getY(v) > foot;
        };
        for (let i = 0; i < index.count; i += 3) {
          const corners = [0, 1, 2].map(k => index.getX(i+k));
          if (!corners.every(hangs)) continue;
          for (const v of corners) if (position.getY(v) > mesh.position.y) { mesh.position.y = position.getY(v); mesh.visible = true; }
          for (let k = 0; k < 3; k++) index.setX(i+k, corners[0]);
        }
      }
    },
  };
}
