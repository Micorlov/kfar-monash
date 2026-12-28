// Where asphalt ends in the village, for the ground shader: red is asphalt, green is kerbs and sidewalks, blue is the bare earth
// beside the road, alpha is watered lawn, and what is left is grass. Drawn once from above and softened over about a metre, so its value tells the distance to the edge.
import * as THREE from 'three';

const WEST = -455, NORTH = -335, SIDE = 930; // Metres. All streets inside Kfar Monash.
const ASPHALT = /^(road_(local|major)|street_(yard_)?road)$/, PAVED = /^(road_(walk_\w+|kerb|island)|street_(paving|footway))$/;
const EARTH = /^(verge|street_soil)$/, LAWN = /^(garden|leisure)_lawn$/;

export const roadEdges = { value: new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1) };
export const roadSoil = { value: null }; // The picture of the bare earth beside the road.
roadEdges.value.needsUpdate = true;

/** GLSL: edges at a place in metres. x: asphalt, y: kerbs, z: bare earth and grass, w: bare earth. */
export const edgesAt = `
  uniform sampler2D roadEdges;
  vec4 edgesAt(vec2 place, float level) {
    vec2 at = (place-vec2(${WEST.toFixed(1)},${NORTH.toFixed(1)}))/${SIDE.toFixed(1)};
    if (at != clamp(at,.002,.998)) return vec4(1.,0.,0.,0.);
    vec3 edge = textureLod(roadEdges,vec2(at.x,1.-at.y),level).rgb;
    return vec4(edge.xy,max(0.,1.-edge.x-edge.y),edge.z);
  }
  // From 0 on dry grass to 1 on a watered lawn, with half in between on the line where they meet.
  float lawnAt(vec2 place) {
    vec2 at = (place-vec2(${WEST.toFixed(1)},${NORTH.toFixed(1)}))/${SIDE.toFixed(1)};
    return at == clamp(at,.002,.998) ? textureLod(roadEdges,vec2(at.x,1.-at.y),0.).a : 0.;
  }
  // Trodden earth is paler and less orange than the picture of it.
  vec3 dusty(vec3 soil) { return mix(soil,dot(soil,vec3(.3,.55,.15))*vec3(1.13,1.,.80),.52); }
`;

export function drawRoadEdges(renderer, map, touch) {
  const size = touch ? 2048 : 4096, scene = new THREE.Scene();
  const kinds = [[ASPHALT, [1, 0, 0]], [PAVED, [0, 1, 0]], [EARTH, [0, 0, 1]], [LAWN, [0, 0, 0]]].map(([names, colour]) => [names,
    new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(...colour), side: THREE.DoubleSide, transparent: true, blending: THREE.NoBlending, opacity: names === LAWN ? 1 : 0 })]);
  map.traverse(node => {
    if (node.name === 'street_soil') roadSoil.value = node.material.map;
    const kind = node.isMesh && kinds.find(([names]) => names.test(node.name));
    if (!kind) return;
    const copy = new THREE.Mesh(node.geometry, kind[1]);
    copy.applyMatrix4(node.matrixWorld);
    scene.add(copy);
  });
  const above = new THREE.OrthographicCamera(-SIDE/2, SIDE/2, SIDE/2, -SIDE/2, 1, 1000);
  above.position.set(WEST+SIDE/2, 500, NORTH+SIDE/2);
  above.rotation.x = -Math.PI/2;
  const target = options => new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, ...options });
  const drawn = target({ depthBuffer: true }), half = target(), done = target({ generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  done.texture.anisotropy = touch ? 1 : 4;
  const blur = new THREE.ShaderMaterial({
    uniforms: { from: { value: null }, step: { value: new THREE.Vector2() } }, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy,0.,1.); }',
    fragmentShader: `varying vec2 at; uniform sampler2D from; uniform vec2 step;
      void main() {
        vec4 sum = vec4(0.); float all = 0.;
        for (int i = -5; i <= 5; i++) { float w = exp(-float(i*i)/${touch ? '2.4' : '9.'}); sum += w*texture2D(from,at+float(i)*step); all += w; }
        gl_FragColor = sum/all;
      }`,
  });
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blur), page = new THREE.Scene().add(sheet);
  sheet.frustumCulled = false;
  const before = renderer.getRenderTarget(), colour = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
  renderer.setClearColor(0, 0);
  for (const [to, from, x, y] of [[drawn], [half, drawn, 1, 0], [done, half, 0, 1]]) {
    renderer.setRenderTarget(to);
    renderer.clear();
    if (from) { blur.uniforms.from.value = from.texture; blur.uniforms.step.value.set(x/size, y/size); }
    renderer.render(from ? page : scene, above);
  }
  renderer.setClearColor(colour, alpha);
  renderer.setRenderTarget(before);
  for (const thing of [drawn, half, blur, sheet.geometry, ...kinds.map(kind => kind[1])]) thing.dispose();
  roadEdges.value = done.texture;
}
