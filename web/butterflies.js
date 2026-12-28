// Butterflies over the lawns. The graphics card moves them: they beat their wings, glide a little and wander about their lawn.
import * as THREE from 'three';

const EACH = 4, SPAN = .045; // Butterflies to a lawn, and the length of a wing in metres.
const KINDS = [['#f3efe2', '#4b4740'], ['#f3efe2', '#4b4740'], ['#f1c53c', '#3a2c12'], ['#d9742c', '#1f1512'], ['#7fa3d8', '#3a3f4c']]; // Whites most often.

/** places: x, z and reach of each lawn, three numbers each. */
export function butterflies(places, heightAt) {
  // The right fore wing and hind wing, seen from above: out from the body, and along it. The last corner of each is at the body.
  const wings = [[[.25,.95], [.95,1.], [1.,.75], [.72,.12], [.1,.02], [0,.12]], [[.1,.02], [.7,.06], [.78,-.35], [.5,-.75], [.15,-.6], [0,-.1]]];
  const position = [], edge = [];
  for (const side of [1, -1]) for (const wing of wings) for (let i = 0; i < wing.length-2; i++) {
    for (const k of [wing.length-1, i, i+1]) {
      position.push(side*wing[k][0], 0, wing[k][1]);
      edge.push(k === wing.length-1 ? 0 : 1);
    }
  }
  for (const [x, z] of [[-.05,.35], [.05,.35], [0,-.5]]) position.push(x, .03, z), edge.push(2);
  const geometry = new THREE.InstancedBufferGeometry(), count = places.length/3*EACH;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(position.map((_, i) => i%3 === 1 ? 1 : 0), 3));
  geometry.setAttribute('edge', new THREE.Float32BufferAttribute(edge, 1));
  const home = new Float32Array(count*4), wing = new Float32Array(count*3), rim = new Float32Array(count*3), colour = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const [x, z, reach] = places.slice(Math.floor(i/EACH)*3), kind = KINDS[(i*7+Math.floor(i/EACH))%KINDS.length];
    home.set([x, heightAt(x, z), z, Math.max(1.6, reach)], i*4);
    colour.set(kind[0]).toArray(wing, i*3);
    colour.set(kind[1]).toArray(rim, i*3);
  }
  geometry.setAttribute('home', new THREE.InstancedBufferAttribute(home, 4));
  geometry.setAttribute('wing', new THREE.InstancedBufferAttribute(wing, 3));
  geometry.setAttribute('rim', new THREE.InstancedBufferAttribute(rim, 3));
  geometry.instanceCount = count;
  const time = { value: 0 }, material = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .8 });
  material.defines.MOVING = '';
  material.onBeforeCompile = shader => {
    shader.uniforms.time = time;
    shader.vertexShader = `attribute vec4 home; attribute vec3 wing, rim; attribute float edge; uniform float time; varying vec3 tone, dark; varying float out_;
      vec3 way(float t, float s) { // Round and about, up and down, never twice the same.
        return home.xyz+vec3(home.w*(.6*sin(t*.37+s*2.1)+.4*sin(t*.83+s*5.3)),.75+.35*sin(t*.61+s*3.7)+.10*sin(t*3.1+s),home.w*(.6*cos(t*.31+s*4.7)+.4*sin(t*.71+s*1.9)));
      }
      ` + shader.vertexShader.replace('#include <beginnormal_vertex>', `
      float seed = float(gl_InstanceID)*1.618, t = time+seed*7.;
      vec3 at = way(t,seed), ahead = normalize(way(t+.12,seed)-at+vec3(1e-4)), right = normalize(cross(ahead,vec3(0.,1.,0.))), above = cross(right,ahead);
      float glide = smoothstep(.55,.9,sin(t*.9+seed)), beat = mix(.35+.95*sin(t*46.),.35,glide), side_ = sign(position.x)*step(.06,abs(position.x));
      vec3 fold = right*cos(beat)*side_+above*sin(beat);
      vec3 objectNormal = normalize(above*cos(beat)-right*sin(beat)*side_);
      tone = wing; dark = rim; out_ = edge;
    `).replace('#include <begin_vertex>', `
      vec3 transformed = at+(fold*abs(position.x)+ahead*position.z+above*position.y)*${SPAN};`);
    shader.fragmentShader = 'varying vec3 tone, dark; varying float out_;\n' + shader.fragmentShader.replace('#include <color_fragment>',
      'diffuseColor.rgb = out_ > 1.2 ? vec3(.02) : mix(tone,dark,smoothstep(.80,.92,out_));');
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {
    mesh,
    update(dt, { position: { y } }, on) {
      time.value = (time.value+dt)%3600;
      mesh.visible = on && y < 40;
    },
  };
}
