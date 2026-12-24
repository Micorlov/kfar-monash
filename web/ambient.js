import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { sunlight } from './daylight.js';

// Some tiny faces of the map have no direction, which gives a pixel that is not a number. The glow would spread it into a white square.
for (const [chunk, name] of [['normal_vertex', 'transformedNormal'], ['normal_fragment_begin', 'vNormal']])
  THREE.ShaderChunk[chunk] = THREE.ShaderChunk[chunk].replace(`normalize( ${name} )`, `normalize( ${name} + vec3( 0., 0., 1e-6 ) )`);

// Comes out of the tone mapping as the blue of the sky near the horizon. The plain colour turns grey there.
const HAZE = new THREE.Color(.25,.62,1.45);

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
    type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(1,1),
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter // The smaller copies spread the glow.
  });
  const size = new THREE.Vector2();
  const lens = new THREE.Vector3(), sun = new THREE.Vector3();
  const before = new THREE.Matrix4(), still = new THREE.Vector4(), lastView = new THREE.Matrix4();
  let last = 0;
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    depthWrite: false, depthTest: false,
    uniforms: {
      frame: { value: target.texture }, depth: { value: target.depthTexture },
      size: { value: size }, lens: { value: lens }, sun: { value: sun },
      before: { value: before }, still: { value: still }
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
      uniform vec3 lens, sun; // sun: its place on the screen, and how strongly its light streams into the lens.
      uniform mat4 before; // From where a point is seen now to where it was on the last picture.
      uniform vec4 still; // The driven car, which moves with the camera: its middle as the camera sees it, and how much of the way since the last picture is smeared.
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
      // Light spills from what is brighter than white: the sun, its glints and sunlit walls. The blue sky stays below that.
      vec3 glow() {
        vec3 sum = vec3(0.);
        for(int i=3;i<6;i++) {
          vec2 texel = exp2(float(i))/size;
          for(int k=0;k<4;k++) {
            vec2 side = vec2(k%2==0 ? -.5 : .5, k<2 ? -.5 : .5);
            vec3 light = min(textureLod(frame,st+side*texel,float(i)).rgb,vec3(9.));
            float level = dot(light,vec3(.2126,.7152,.0722)); // By brightness, or blue haze would glow.
            sum += light*max(0.,level-1.)/max(level,.001);
          }
        }
        return sum/12.;
      }
      // Light that streams past leaves and roofs: how much open sky lies between here and the sun.
      float shafts() {
        vec2 way = sun.xy-st;
        float spot = length(way*vec2(size.x/size.y,1.));
        float at = fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        float open = 0.;
        for(int i=0;i<20;i++) {
          vec2 uv = st+way*(float(i)+at)/20.;
          open += uv==clamp(uv,0.,1.) ? step(1.,texture2D(depth,uv).r) : .5;
        }
        return open/20.*exp(-spot*3.1)*sun.z;
      }
      // While driving, what rushes past is smeared as on film. The car itself stays sharp.
      vec3 rushing(float z) {
        vec3 here = textureLod(frame,st,0.).rgb;
        float free = still.w == 0. ? 0. : smoothstep(2.9,9.,distance(viewAt(st,z),still.xyz));
        if (free == 0.) return here;
        vec4 old = before*vec4(viewAt(st,z),1.);
        vec2 way = (st-(old.xy/old.w*.5+.5))*still.w*free;
        way *= min(1.,.022/max(length(way),1e-5));
        if (length(way*size) < 1.) return here;
        bool open = texture2D(depth,st).r == 1.;
        float at = fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5, count = 1.;
        for (int i=0;i<10;i++) {
          vec2 uv = st+way*((float(i)+.5+at)/10.-.5);
          float value = texture2D(depth,uv).r;
          if (uv != clamp(uv,0.,1.) || (value == 1.) != open || distance(viewAt(uv,distanceAt(uv)),still.xyz) < 2.9) continue;
          here += textureLod(frame,uv,0.).rgb;
          count += 1.;
        }
        return here/count;
      }
      // The last touch, as on film: warm light against cool shade, a little more contrast and colour, darker corners.
      vec3 grade(vec3 colour) {
        float level = dot(colour,vec3(.2126,.7152,.0722));
        colour = max(vec3(0.),mix(vec3(level),colour,1.10));
        colour *= mix(vec3(.985,1.,1.03),vec3(1.045,1.005,.93),smoothstep(.02,.45,level));
        colour = mix(colour,colour*colour*(3.-2.*min(colour,1.)),.13*smoothstep(.10,.5,level)); // The shade keeps its detail.
        vec2 corner = (st-.5)*vec2(1.,.8);
        return colour*(1.-.26*dot(corner,corner));
      }
      void main() {
        float z = distanceAt(st);
        gl_FragColor = vec4(rushing(z),1.);
        if (texture2D(depth,st).r < 1.) {
          gl_FragColor.rgb = gl_FragColor.rgb*visibility(z)+.42*glow();
          #include <tonemapping_fragment>
        } else gl_FragColor.rgb += .3*glow();
        if (sun.z > 0.) gl_FragColor.rgb += (1.-gl_FragColor.rgb)*vec3(1.,.86,.62)*.36*shafts();
        gl_FragColor.rgb = grade(gl_FragColor.rgb);
        #include <colorspace_fragment>
      }`
  }));
  /** car: the middle of the driven car, which stays sharp while the rest rushes past. */
  const draw = (scene, car) => {
    renderer.getDrawingBufferSize(size);
    target.setSize(size.x,size.y);
    // Where the sun stands on the screen. It fades out as the camera turns away.
    sun.copy(sunlight).transformDirection(camera.matrixWorldInverse);
    const ahead = THREE.MathUtils.smoothstep(-sun.z, .25, .7);
    sun.applyMatrix4(camera.projectionMatrix);
    sun.set(sun.x*.5+.5, sun.y*.5+.5, ahead);
    lens.set(camera.near,1-camera.near/camera.far,size.y*.5*camera.projectionMatrix.elements[5]);
    camera.updateMatrixWorld();
    before.multiplyMatrices(lastView, camera.matrixWorld);
    lastView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (car) still.set(car.x, car.y, car.z, 1).applyMatrix4(camera.matrixWorldInverse);
    const now = performance.now();
    still.w = car ? Math.min(.6, 8/(now-last)) : 0; // As with a shutter that is open for 1/125 s, at any frame rate.
    last = now;
    scene.fog?.color.copy(HAZE); // This haze still passes through the tone mapping.
    renderer.setRenderTarget(target);
    renderer.render(scene,camera);
    renderer.setRenderTarget(null);
    quad.render(renderer);
  };
  /** Starts making the shaders of the scene, for the picture that it is drawn into. */
  draw.prepare = scene => {
    renderer.setRenderTarget(target);
    renderer.compile(scene, camera);
    renderer.setRenderTarget(null);
  };
  return draw;
}
