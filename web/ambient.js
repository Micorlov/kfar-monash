import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { sunlight } from './daylight.js';

// Some tiny faces of the map have no direction, which gives a pixel that is not a number. The glow would spread it into a white square.
for (const [chunk, name] of [['normal_vertex', 'transformedNormal'], ['normal_fragment_begin', 'vNormal']])
  THREE.ShaderChunk[chunk] = THREE.ShaderChunk[chunk].replace(`normalize( ${name} )`, `normalize( ${name} + vec3( 0., 0., 1e-6 ) )`);

// Things that move by themselves (`moving` in traffic.js) leave a mark for `settle` below.
THREE.ShaderChunk.opaque_fragment += `
#if defined(MOVING) && defined(OPAQUE)
  gl_FragColor.a = 2.;
#endif
`;

// Comes out of the tone mapping as the blue of the sky near the horizon. The plain colour turns grey there.
const HAZE = new THREE.Color(.24,.63,1.51);

// Whether a point, as the camera sees it, belongs to the driven car. Its model stands on the ground with the rear axle at zero.
const INSIDE = `
  uniform mat4 cabin; // From the camera to the car.
  bool inside(vec3 seen) {
    vec3 at = (cabin*vec4(seen,1.)).xyz;
    return abs(at.x) < 1.12 && at.y > .06 && abs(at.z+1.225) < 2.4;
  }`;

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
  // The finished picture, and what is left of the ones before it (see `settle` below).
  const layer = () => new THREE.WebGLRenderTarget(1,1,{ type: THREE.HalfFloatType, depthBuffer: false });
  const graded = layer(), kept = [layer(), layer()];
  const size = new THREE.Vector2();
  const lens = new THREE.Vector3(), sun = new THREE.Vector3();
  const before = new THREE.Matrix4(), still = new THREE.Vector4(), lastView = new THREE.Matrix4();
  const cabin = new THREE.Matrix4(), ride = new THREE.Matrix4(), lastCar = new THREE.Matrix4();
  const exposure = { value: 1 }, turn = { value: 0 }, fresh = { value: 1 };
  let last = 0;
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    depthWrite: false, depthTest: false, toneMapped: false,
    uniforms: {
      toneMappingExposure: exposure, turn,
      frame: { value: target.texture }, depth: { value: target.depthTexture },
      size: { value: size }, lens: { value: lens }, sun: { value: sun },
      before: { value: before }, still: { value: still }, cabin: { value: cabin }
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
      ${INSIDE}
      uniform float turn; // The number of the picture. The scattered samples stand elsewhere in each, and settle averages them.
      ${THREE.ShaderChunk.tonemapping_pars_fragment}
      float scatter() { return fract(52.9829189*fract(dot(gl_FragCoord.xy+5.588238*mod(turn,32.),vec2(.06711056,.00583715)))); }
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
      // How open a place is to the sky (a), and the light that sunlit things close by throw onto it (rgb).
      vec4 surroundings(float z) {
        if(z>410.) return vec4(0.,0.,0.,1.);
        vec3 here = viewAt(st,z);
        vec3 normal = normalize(cross(tangentAt(vec2(1./size.x,0.),here),
                                      tangentAt(vec2(0.,1./size.y),here)));
        float radius = min(4.2,.9+z*.036);
        float pixels = clamp(lens.z*radius/z,4.,110.);
        float blocked = 0., at = scatter(), way = 3.14159*fract(at*7.13+.5);
        vec3 light = vec3(0.);
        vec2 axis = vec2(cos(way),sin(way));
        for(int i=0;i<3;i++) {
          for(int j=0;j<3;j++) {
            float part = (float(j)+at)/3., stepPx = 1.5+pixels*part*part;
            vec2 offset = round(axis*stepPx)/size;
            for(int side=-1;side<=1;side+=2) {
              vec2 uv = st+float(side)*offset;
              vec3 delta = viewAt(uv,distanceAt(uv))-here;
              float dist = length(delta);
              float angle = max(0.,dot(normal,delta)/max(dist,.001)-.09)*(1.-smoothstep(.0,radius,dist));
              blocked += angle;
              light += angle*min(textureLod(frame,uv,clamp(log2(stepPx)-1.,0.,4.)).rgb,vec3(3.));
            }
          }
          axis = mat2(.5,.866,-.866,.5)*axis;
        }
        float close = 1.-smoothstep(175.,410.,z);
        return vec4(light*(close/18.),1.-min(.68,blocked*(2.3/18.))*close);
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
        float at = scatter();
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
        float free = still.w == 0. || inside(viewAt(st,z)) ? 0. : smoothstep(1.5,9.,distance(viewAt(st,z),still.xyz));
        if (free == 0.) return here;
        vec4 old = before*vec4(viewAt(st,z),1.);
        vec2 way = (st-(old.xy/old.w*.5+.5))*still.w*free;
        way *= min(1.,.022/max(length(way),1e-5));
        if (length(way*size) < 1.) return here;
        bool open = texture2D(depth,st).r == 1.;
        float at = scatter()-.5, count = 1.;
        for (int i=0;i<10;i++) {
          vec2 uv = st+way*((float(i)+.5+at)/10.-.5);
          float value = texture2D(depth,uv).r;
          if (uv != clamp(uv,0.,1.) || (value == 1.) != open || inside(viewAt(uv,distanceAt(uv)))) continue;
          here += textureLod(frame,uv,0.).rgb;
          count += 1.;
        }
        return here/count;
      }
      // The last touch, as on film: warm light against cool shade, a little more contrast and colour, darker corners.
      vec3 grade(vec3 colour) {
        float level = dot(colour,vec3(.2126,.7152,.0722));
        colour = max(vec3(0.),mix(vec3(level),colour,1.13));
        // Leaves and grass are olive rather than emerald: no film records as pure a green as a screen can show.
        float leaf = max(0.,colour.g-max(colour.r,colour.b))/max(colour.g,.001);
        float sap = max(0.,min(colour.r,colour.g)-colour.b)/max(colour.g,.001)*smoothstep(1.06,.92,colour.r/max(colour.g,.001));
        colour = mix(colour,level*vec3(.99,1.07,.48),min(.42,.40*leaf+.20*sap)*(.55+.45*smoothstep(.0,.10,level)));
        colour *= mix(vec3(.985,1.,1.03),vec3(1.045,1.005,.93),smoothstep(.02,.45,level));
        colour = mix(colour,colour*colour*(3.-2.*min(colour,1.)),.17*smoothstep(.08,.5,level))*1.03; // The shade keeps its detail.
        vec2 corner = (st-.5)*vec2(1.,.8);
        return colour*(1.-.26*dot(corner,corner));
      }
      void main() {
        float z = distanceAt(st);
        gl_FragColor = vec4(rushing(z),1.);
        if (texture2D(depth,st).r < 1.) {
          vec4 around = surroundings(z);
          vec3 own = gl_FragColor.rgb/(dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722))+.12); // About the colour of the surface itself.
          gl_FragColor.rgb = gl_FragColor.rgb*around.a+.9*own*around.rgb+.42*glow();
          // The first curve is crisp, the second lets bright colours fade as film does.
          gl_FragColor.rgb = mix(ACESFilmicToneMapping(gl_FragColor.rgb),AgXToneMapping(gl_FragColor.rgb*1.6),.12);
        } else gl_FragColor.rgb += .3*glow();
        if (sun.z > 0.) gl_FragColor.rgb += (1.-gl_FragColor.rgb)*vec3(1.,.86,.62)*.36*shafts();
        gl_FragColor.rgb = grade(gl_FragColor.rgb);
        gl_FragColor.a = texture2D(frame,st).a;
        gl_FragColor.rgb = sqrt(max(vec3(0.),gl_FragColor.rgb)); // Even steps for the eye, so that settle weighs dark and bright alike.
      }`
  }));
  // Each picture is taken from a place a fraction of a pixel aside. Laid over the ones before it, moved to where things are now,
  // that gives leaves, wires and blades of grass clean edges, and evens out the scattered samples above.
  const settle = new FullScreenQuad(new THREE.ShaderMaterial({
    depthWrite: false, depthTest: false, toneMapped: false,
    uniforms: { now: { value: graded.texture }, past: { value: null }, depth: { value: target.depthTexture }, size: { value: size }, lens: { value: lens },
      before: { value: before }, cabin: { value: cabin }, ride: { value: ride }, fresh },
    vertexShader: 'varying vec2 st; void main() { st = uv; gl_Position = vec4(position.xy,0.,1.); }',
    fragmentShader: `
      varying vec2 st;
      uniform sampler2D now, past, depth;
      uniform vec2 size;
      uniform vec3 lens;
      uniform mat4 before, ride; // Where a point was on the last picture: of the village, and of the driven car.
      uniform float fresh;
      ${INSIDE}
      vec3 split(vec3 c) { return vec3(dot(c,vec3(.25,.5,.25)),.5*(c.r-c.b),dot(c,vec3(-.25,.5,-.25))); } // Brightness and two colours.
      vec3 join(vec3 c) { return vec3(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z); }
      // Smooth lookup that does not soften the picture each time it is moved.
      vec3 pastAt(vec2 uv) {
        vec2 at = uv*size, mid = floor(at-.5)+.5, f = at-mid;
        vec2 w0 = f*(-.5+f*(1.-.5*f)), w1 = 1.+f*f*(-2.5+1.5*f), w2 = f*(.5+f*(2.-1.5*f)), w3 = f*f*(-.5+.5*f);
        vec2 w12 = w1+w2, a = (mid-1.)/size, b = (mid+w2/w12)/size, c = (mid+2.)/size;
        vec4 sum = vec4(texture2D(past,vec2(b.x,a.y)).rgb,1.)*w12.x*w0.y+vec4(texture2D(past,vec2(a.x,b.y)).rgb,1.)*w0.x*w12.y
          +vec4(texture2D(past,b).rgb,1.)*w12.x*w12.y+vec4(texture2D(past,vec2(c.x,b.y)).rgb,1.)*w3.x*w12.y+vec4(texture2D(past,vec2(b.x,c.y)).rgb,1.)*w12.x*w3.y;
        return max(vec3(0.),sum.rgb/sum.a);
      }
      void main() {
        ivec2 here = ivec2(gl_FragCoord.xy), end = ivec2(size)-1;
        vec3 mean = vec3(0.), square = vec3(0.), colour = vec3(0.);
        float nearest = 1., mark = 1.; ivec2 edge = here;
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
          ivec2 at = clamp(here+ivec2(x,y),ivec2(0),end);
          vec4 seen_ = texelFetch(now,at,0);
          vec3 c = split(seen_.rgb);
          mark = max(mark,seen_.a);
          mean += c; square += c*c;
          if (x == 0 && y == 0) colour = c;
          float d = texelFetch(depth,at,0).r;
          if (d < nearest) { nearest = d; edge = at; } // An edge moves with what is in front.
        }
        mean /= 9.;
        vec3 spread = sqrt(max(vec3(0.),square/9.-mean*mean));
        vec2 at = (vec2(edge)+.5)/size;
        float z = lens.x/(1.-nearest*lens.y);
        vec3 seen = vec3((at-.5)*size/lens.z,-1.)*z;
        vec4 old = (inside(seen) ? ride : before)*vec4(seen,1.);
        vec2 way = old.xy/old.w*.5+.5-at;
        vec2 from = st+way;
        // Close by, leaves in the wind move by whole pixels, which nobody told this shader. There the last few pictures must do.
        float moved = length(way*size), weight = max(mix(.07,.16,min(1.,moved*.12)),mix(.30,.07,smoothstep(3.,26.,z)));
        weight = max(weight,.5*step(1.05,mark)); // Cars and people move in ways of their own.
        if (from != clamp(from,0.,1.) || old.w <= 0.) weight = 1.;
        vec3 before_ = split(pastAt(from)), reach = spread*mix(1.9,1.1,min(1.,moved*.5))+.002;
        before_ = clamp(before_,mean-reach,mean+reach); // What was not there a moment ago must not linger.
        gl_FragColor = vec4(join(mix(before_,colour,max(weight,fresh))),1.);
      }`
  }));
  // Onto the screen, a touch sharper, with noise finer than one step of brightness against bands in the sky.
  const show = new FullScreenQuad(new THREE.ShaderMaterial({
    depthWrite: false, depthTest: false, toneMapped: false,
    uniforms: { frame: { value: null }, turn },
    vertexShader: 'void main() { gl_Position = vec4(position.xy,0.,1.); }',
    fragmentShader: `
      uniform sampler2D frame;
      uniform float turn;
      vec3 at(int x, int y) { return texelFetch(frame,clamp(ivec2(gl_FragCoord.xy)+ivec2(x,y),ivec2(0),textureSize(frame,0)-1),0).rgb; }
      void main() {
        vec3 c = at(0,0), n = at(0,1), s = at(0,-1), e = at(1,0), w = at(-1,0);
        vec3 low = min(c,min(min(n,s),min(e,w))), high = max(c,max(max(n,s),max(e,w)));
        vec3 room = sqrt(clamp(min(low,1.-high)/max(high,vec3(1e-3)),0.,1.))*-.12; // Less where it would overshoot.
        c = clamp((c+(n+s+e+w)*room)/(1.+4.*room),0.,1.);
        gl_FragColor = vec4(c*c,1.);
        #include <colorspace_fragment>
        gl_FragColor.rgb += (fract(52.9829189*fract(dot(gl_FragCoord.xy+5.588238*mod(turn,32.),vec2(.06711056,.00583715))))-.5)/255.;
      }`
  }));
  // Low-discrepancy places inside a pixel.
  const halton = (i, base) => { let f = 1, r = 0; for (; i; i = Math.floor(i/base)) { f /= base; r += f*(i%base); } return r-.5; };
  /** car: the driven car. It stays sharp while the rest rushes past, if it may (rush). */
  const draw = (scene, car, rush) => {
    renderer.getDrawingBufferSize(size);
    if (target.width !== size.x || target.height !== size.y) fresh.value = 1;
    for (const layer of [target, graded, ...kept]) layer.setSize(size.x,size.y);
    // Where the sun stands on the screen. It fades out as the camera turns away.
    sun.copy(sunlight).transformDirection(camera.matrixWorldInverse);
    const ahead = THREE.MathUtils.smoothstep(-sun.z, .25, .7);
    sun.applyMatrix4(camera.projectionMatrix);
    sun.set(sun.x*.5+.5, sun.y*.5+.5, ahead);
    lens.set(camera.near,1-camera.near/camera.far,size.y*.5*camera.projectionMatrix.elements[5]);
    camera.updateMatrixWorld();
    before.multiplyMatrices(lastView, camera.matrixWorld);
    if (car) {
      car.updateMatrixWorld();
      cabin.copy(car.matrixWorld).invert().multiply(camera.matrixWorld);
      ride.multiplyMatrices(lastView, lastCar).multiply(cabin);
      lastCar.copy(car.matrixWorld);
    } else cabin.makeTranslation(0, -1e6, 0);
    lastView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (car) still.set(0, 1.25, -1.2, 1).applyMatrix4(car.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    const now = performance.now();
    still.w = car && rush ? Math.min(.6, 8/(now-last)) : 0; // As with a shutter that is open for 1/125 s, at any frame rate.
    last = now;
    scene.fog?.color.copy(HAZE); // This haze still passes through the tone mapping.
    exposure.value = renderer.toneMappingExposure;
    turn.value++;
    const { elements } = camera.projectionMatrix, aside = [elements[8], elements[9]], step = turn.value%16+1;
    elements[8] += 2*halton(step,2)/size.x;
    elements[9] += 2*halton(step,3)/size.y;
    renderer.setRenderTarget(target);
    renderer.render(scene,camera);
    [elements[8], elements[9]] = aside;
    renderer.setRenderTarget(graded);
    quad.render(renderer);
    kept.reverse();
    settle.material.uniforms.past.value = kept[1].texture;
    show.material.uniforms.frame.value = kept[0].texture;
    renderer.setRenderTarget(kept[0]);
    settle.render(renderer);
    renderer.setRenderTarget(null);
    show.render(renderer);
    fresh.value = 0;
  };
  /** Starts making the shaders of the scene, for the picture that it is drawn into. */
  draw.prepare = scene => {
    renderer.setRenderTarget(target);
    renderer.compile(scene, camera);
    renderer.setRenderTarget(null);
  };
  return draw;
}
