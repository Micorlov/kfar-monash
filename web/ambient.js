import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// The atlas covers the ground at 63 cm per texel. Screen-space occlusion
// supplies the smaller contact shadows around eaves, fence posts and wheels.
export function ambientDetail(renderer, camera, touch) {
  const gl = renderer.getContext();
  if (touch || !renderer.extensions.has('EXT_color_buffer_float')) return null;
  const supported = format => gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES);
  const depthSamples = supported(gl.DEPTH_COMPONENT24);
  const samples = supported(gl.RGBA16F).find(n => n >= 2 && n <= 4 && depthSamples.includes(n));
  if (!samples) return null;
  const target = new THREE.WebGLRenderTarget(1,1,{
    type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(1,1)
  });
  const size = new THREE.Vector2();
  const lens = new THREE.Vector3();
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    depthWrite: false, depthTest: false,
    uniforms: {
      frame: { value: target.texture }, depth: { value: target.depthTexture },
      size: { value: size }, lens: { value: lens }
    },
    vertexShader: `
      varying vec2 st;
      void main() {
        st = uv;
        gl_Position = vec4(position.xy,0.,1.);
      }`,
    fragmentShader: `
      varying vec2 st;
      uniform sampler2D frame, depth;
      uniform vec2 size;
      uniform vec3 lens;
      float distanceAt(vec2 uv) {
        float value = texture2D(depth,uv).r;
        return lens.x/(1.-value*lens.y);
      }
      vec3 viewAt(vec2 uv,float z) {
        return vec3((uv-.5)*size/lens.z,-1.)*z;
      }
      // Pick the neighbour on the same surface at a depth discontinuity.
      vec3 tangentAt(vec2 stepUV,vec3 centre) {
        vec3 a = viewAt(st+stepUV,distanceAt(st+stepUV))-centre;
        vec3 b = centre-viewAt(st-stepUV,distanceAt(st-stepUV));
        return abs(a.z)<abs(b.z) ? a : b;
      }
      float visibility(float z) {
        if(z>410.) return 1.;
        vec3 here = viewAt(st,z);
        vec3 normal = normalize(cross(tangentAt(vec2(1./size.x,0.),here),
                                      tangentAt(vec2(0.,1./size.y),here)));
        float radius = min(3.6,.64+z*.032);
        float pixels = clamp(lens.z*radius/z,4.,62.);
        float blocked = 0.;
        // Opposing samples in six axes keep the result stable as the camera moves.
        vec2 axis = vec2(.966,.259);
        for(int i=0;i<6;i++) {
          for(int j=0;j<3;j++) {
            float stepPx = 1.6+pixels*(j==0 ? .064 : j==1 ? .24 : .68);
            vec2 offset = round(axis*stepPx)/size;
            for(int side=-1;side<=1;side+=2) {
              vec2 uv = st+float(side)*offset;
              vec3 delta = viewAt(uv,distanceAt(uv))-here;
              float dist = length(delta);
              float angle = max(0.,dot(normal,delta)/max(dist,.001)-.09);
              blocked += angle*(1.-smoothstep(.0,radius,dist));
            }
          }
          axis = mat2(.866,.5,-.5,.866)*axis;
        }
        return 1.-min(.64,blocked*(2.3/36.))*(1.-smoothstep(175.,410.,z));
      }
      void main() {
        float z = distanceAt(st);
        gl_FragColor = vec4(texture2D(frame,st).rgb,1.);
        if (texture2D(depth,st).r < 1.) {
          gl_FragColor.rgb *= visibility(z);
          #include <tonemapping_fragment>
        }
        #include <colorspace_fragment>
      }`
  }));
  return scene => {
    renderer.getDrawingBufferSize(size);
    // Bound extra GPU memory on large retina displays.
    if (size.x*size.y > 3900000) {
      target.setSize(1,1);
      renderer.render(scene,camera);
      return;
    }
    target.setSize(size.x,size.y);
    lens.set(camera.near,1-camera.near/camera.far,size.y*.5*camera.projectionMatrix.elements[5]);
    renderer.setRenderTarget(target);
    renderer.render(scene,camera);
    renderer.setRenderTarget(null);
    quad.render(renderer);
  };
}
