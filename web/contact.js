// The soft dark patch where no light reaches the road: under a car, and at the feet of someone walking.
import * as THREE from 'three';

const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI/2);
const material = new THREE.MeshBasicMaterial({ color: '#04050a', transparent: true, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
material.onBeforeCompile = shader => {
  shader.vertexShader = 'varying vec2 spot;\nvarying vec2 reach;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
    #include <begin_vertex>
    reach = .5*vec2(length(modelMatrix[0].xyz),length(modelMatrix[2].xyz));
    spot = position.xz*2.*reach;`);
  shader.fragmentShader = 'varying vec2 spot;\nvarying vec2 reach;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
    // Distance to a round-cornered box, in metres. Darkest in the middle, gone at the rim.
    float soft = min(.55,reach.x*.9);
    vec2 past = abs(spot)-reach+soft;
    float rim = length(max(past,0.))/soft;
    diffuseColor.a = .86*pow(1.-smoothstep(0.,1.,rim),1.3);`);
};

/** A patch of this size in metres, to hang under something that stands with its feet at height 0. */
export function contactShade(width, length) {
  const patch = new THREE.Mesh(plane, material);
  patch.name = 'contact_shade';
  patch.scale.set(width, 1, length);
  patch.position.y = .045; // The road bulges a little between the points where its height is known.
  return patch;
}
