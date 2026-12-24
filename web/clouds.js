import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// The upper half of the sky unfolded onto a square, so that clouds can be drawn once and looked up in every frame.
export const UNFOLD = `
  vec2 unfold(vec3 d) {
    vec2 p = d.xz/(abs(d.x)+abs(d.y)+abs(d.z));
    return vec2(p.x+p.y,p.x-p.y)*.5+.5;
  }`;

/** A block of round puffs that repeats in all directions: three sizes, 4, 8 and 16 to a side. */
function puffBlock(renderer, quad) {
  const side = 96, block = new THREE.WebGL3DRenderTarget(side, side, side, { depthBuffer: false });
  Object.assign(block.texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, minFilter: THREE.LinearFilter });
  quad.material = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, uniforms: { depth: { value: 0 } },
    vertexShader: 'varying vec2 st; void main() { st = uv; gl_Position = vec4(position.xy,0.,1.); }',
    fragmentShader: `
      varying vec2 st;
      uniform float depth;
      vec3 random(vec3 p) {
        p = fract(p*vec3(.1031,.1030,.0973));
        p += dot(p,p.yxz+33.33);
        return fract((p.xxy+p.yxx)*p.zyx);
      }
      float puffs(vec3 p, float many) {
        p *= many;
        vec3 cell = floor(p);
        float near = 9.;
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
          vec3 at = cell+vec3(x,y,z), away = at+random(mod(at,many)+many)-p;
          near = min(near,dot(away,away));
        }
        return 1.-min(1.,near);
      }
      void main() { vec3 p = vec3(st,depth); gl_FragColor = vec4(puffs(p,4.),puffs(p,8.),puffs(p,16.),1.); }`,
  });
  for (let i = 0; i < side; i++) {
    quad.material.uniforms.depth.value = (i+.5)/side;
    renderer.setRenderTarget(block, i);
    quad.render(renderer);
  }
  quad.material.dispose();
  return block;
}

/** Fair-weather cumulus: flat grey-blue bases and white, billowing tops, lit by the same sun as the village.
    RGB holds the square root of the light that the cloud sends here, alpha how much of the blue behind it shows. */
export function paintClouds(renderer, sun, size) {
  const target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
  const quad = new FullScreenQuad(), block = puffBlock(renderer, quad);
  quad.material = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { sun: { value: sun }, block: { value: block.texture } },
    vertexShader: 'varying vec2 st; void main() { st = uv; gl_Position = vec4(position.xy,0.,1.); }',
    fragmentShader: `
      varying vec2 st;
      uniform vec3 sun;
      uniform highp sampler3D block;
      const float LOW = 1150., TALL = 760.; // Metres.
      vec3 random(vec3 p) {
        p = fract(p*vec3(.1031,.1030,.0973));
        p += dot(p,p.yxz+33.33);
        return fract((p.xxy+p.yxx)*p.zyx)*2.-1.;
      }
      float noise(vec3 p) {
        vec3 i = floor(p), f = fract(p), u = f*f*f*(f*(f*6.-15.)+10.);
        #define CORNER(x,y,z) dot(random(i+vec3(x,y,z)),f-vec3(x,y,z))
        return mix(mix(mix(CORNER(0,0,0),CORNER(1,0,0),u.x),mix(CORNER(0,1,0),CORNER(1,1,0),u.x),u.y),
                   mix(mix(CORNER(0,0,1),CORNER(1,0,1),u.x),mix(CORNER(0,1,1),CORNER(1,1,1),u.x),u.y),u.z);
      }
      // Round heads of different sizes, one in some of the cells of a grid. Each is a dome, so nothing ends in a horn.
      float heads(vec2 p, float seed, float sparse) {
        vec2 cell = floor(p);
        float top = 0.;
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
          vec2 at = cell+vec2(x,y);
          vec3 r = random(vec3(at,seed))*.5+.5;
          if (r.z < sparse) continue;
          float wide = mix(.40,.72,(r.z-sparse)/(1.-sparse));
          vec2 off = (p-at-.5-(r.xy-.5)*.6)/wide;
          top = max(top,(1.-dot(off,off))*mix(.6,1.,wide));
        }
        return top;
      }
      // How high a cloud towers over each spot, 0 where the sky is clear.
      float cover(vec2 p) {
        vec2 q = p/1150.;
        float group = noise(vec3(q*.55,4.7)); // Heads stand together, with open blue between the groups.
        if (group < -.20) return 0.;
        q += .20*vec2(noise(vec3(q*1.6,1.3)),noise(vec3(q*1.6,8.6)))+.11*vec2(noise(vec3(q*3.7,2.3)),noise(vec3(q*3.7,6.1)));
        float top = heads(q,3.,.74);
        if (group > 0.) top = max(top,.72*heads(q*1.9+.4,7.,.62)*smoothstep(.0,.16,group));
        return clamp(top*smoothstep(-.20,.04,group),0.,1.);
      }
      float density(vec3 p, float tower, bool fine) {
        float h = (p.y-LOW)/TALL;
        if (h < 0. || h > 1. || tower <= 0.) return 0.;
        float shape = tower*1.3-h-.10;
        if (shape < -.75) return 0.;
        float puff = dot(texture(block,p/1700.).rgb,vec3(.40,.32,.18));
        if (fine) puff += .20*(dot(texture(block,p/390.+.37).rgb,vec3(.42,.33,.25))-.6);
        float body = shape*.8+(puff-.63)*1.75;
        // Dense in the middle, thin where it dissolves. The base is flat.
        return smoothstep(0.,.17,body)*smoothstep(0.,.05,h)*smoothstep(.05,.09,tower+(puff-.6)*.35);
      }
      void main() {
        vec2 t = st*2.-1., p = vec2(t.x+t.y,t.x-t.y)*.5;
        vec3 d = normalize(vec3(p.x,1.-abs(p.x)-abs(p.y),p.y));
        gl_FragColor = vec4(0.,0.,0.,1.);
        if (d.y < .035) return;
        float near = LOW/d.y, far = (LOW+TALL)/d.y, stride = (far-near)/80.;
        float along = near+stride*fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))));
        float facing = dot(d,sun), clear = 1.;
        // Light scatters forward, which gives the edges near the sun their silver lining.
        float phase = .74+.55*pow(max(0.,facing),6.)+1.5*pow(max(0.,facing),40.);
        vec3 light = vec3(0.);
        for (int i = 0; i < 80 && clear > .015; i++, along += stride) {
          vec3 at = d*along;
          float tower = cover(at.xz);
          if (tower <= 0.) continue;
          float thick = density(at,tower,true);
          if (thick <= .002) continue;
          float shade = 0.;
          for (int k = 1; k <= 5; k++) {
            vec3 up = at+sun*float(k*k)*16.;
            shade += density(up,k < 3 ? tower : cover(up.xz),false)*float(2*k-1)*16.;
          }
          float h = (at.y-LOW)/TALL;
          float direct = .60*exp(-shade*.0105)+.40*exp(-shade*.0021); // The second term stands for light that bounced inside.
          vec3 colour = vec3(1.,.97,.92)*.88*direct*phase + mix(vec3(.54,.64,.79),vec3(.62,.73,.88),h)*.86;
          float through = exp(-thick*min(stride,90.)*.021);
          light += clear*(1.-through)*colour;
          clear *= through;
        }
        // Far clouds sink into the blue of the horizon.
        float distance_ = smoothstep(.035,.17,d.y);
        gl_FragColor = vec4(sqrt(min(light,1.)*distance_),mix(1.,clear,distance_));
      }`
  });
  // In small squares, so that no single piece of work keeps a phone's graphics chip busy for long.
  const step = size/8;
  target.scissorTest = true;
  for (let i = 0; i < 64; i++) {
    target.scissor.set(i%8*step, Math.floor(i/8)*step, step, step);
    renderer.setRenderTarget(target);
    quad.render(renderer);
  }
  quad.material.dispose();
  // The steps through a cloud start at staggered distances, in a pattern that evens out over every three by three points.
  const smooth = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
  quad.material = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { map: { value: target.texture } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy,0.,1.); }',
    fragmentShader: `
      uniform sampler2D map;
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy), last = textureSize(map,0)-1;
        gl_FragColor = vec4(0.);
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) gl_FragColor += texelFetch(map,clamp(at+ivec2(x,y),ivec2(0),last),0)/9.;
      }`
  });
  renderer.setRenderTarget(smooth);
  quad.render(renderer);
  renderer.setRenderTarget(null);
  quad.material.dispose();
  quad.dispose();
  target.dispose();
  block.dispose();
  return smooth.texture;
}
