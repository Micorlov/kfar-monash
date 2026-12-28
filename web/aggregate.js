// The stones that asphalt and earth are made of, 5 to 20 mm wide. Drawn once at the start on two metres that repeat.
// Red and green lean the surface, blue is the shade of the stone, alpha how far it stands out of the tar.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export const aggregate = { value: null };

export function crushStones(renderer, touch) {
  const size = touch ? 512 : 1024;
  const target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
  target.texture.anisotropy = touch ? 2 : 8;
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 st; void main() { st = uv; gl_Position = vec4(position.xy,0.,1.); }',
    fragmentShader: `
      varying vec2 st;
      vec3 random(vec2 p) {
        vec3 q = fract(p.xyx*vec3(.1031,.1030,.0973));
        q += dot(q,q.yxz+33.33);
        return fract((q.xxy+q.yxx)*q.zyx);
      }
      // Broken stones, each with a flat, slightly tilted top. x: height, y: shade.
      vec2 stones(vec2 uv, float many, float share) {
        vec2 p = uv*many, cell = floor(p);
        float first = 9., second = 9.; vec3 kind = vec3(0.); vec2 off = vec2(0.);
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
          vec2 at = cell+vec2(x,y);
          vec3 r = random(mod(at,many)+many);
          vec2 d = at+.15+.7*r.xy-p;
          float away = max(dot(abs(d),vec2(.75)),length(d)); // Between round and square.
          if (away < first) { second = first; first = away; kind = r; off = d; } else second = min(second,away);
        }
        float rim = smoothstep(.03,.26,second-first)*step(kind.z,share);
        return vec2(rim*(.62+.38*fract(kind.z*57.)+.35*dot(off,kind.xy-.5)),fract(kind.x*31.+kind.z*17.));
      }
      vec2 layer(vec2 uv) { // The larger stones lie on top of the small ones.
        uv = fract(uv);
        vec2 small = stones(uv,270.,.92)*vec2(.5,1.), large = stones(uv,128.,.60);
        return large.x > small.x ? large : small;
      }
      void main() {
        float e = 1./${size.toFixed(1)};
        vec2 here = layer(st);
        float x = layer(st+vec2(e,0.)).x-layer(st-vec2(e,0.)).x, y = layer(st+vec2(0.,e)).x-layer(st-vec2(0.,e)).x;
        gl_FragColor = vec4(.5-.42*x,.5-.42*y,here.y,here.x);
      }`,
  }));
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  quad.render(renderer);
  renderer.setRenderTarget(before);
  quad.material.dispose();
  quad.dispose();
  aggregate.value = target.texture;
}
