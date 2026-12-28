// The small round map in the corner while driving. It turns with the view, so that ahead is always up.
import * as THREE from 'three';

const WEST = -455, NORTH = -335, SIDE = 930; // Metres. The same square as in edges.js: every street inside Kfar Monash.
const SCALE = 1.25; // Screen pixels per metre.
const LAYERS = [
  [/^(leisure_(grass|lawn|turf)|garden_lawn|street_grass)$/, 0x86a878],
  [/^(yard_(drive|path)|leisure_(court|path|pavers|deck|clay|sand)|road_path)$/, 0x9aa794],
  [/^(road_(walk_\w+|kerb|island)|street_(paving|footway))$/, 0xb9c1b0],
  [/^(road_(local|major|track)|street_(yard_)?road)$/, 0xfaf6ea],
  [/^leisure_water/, 0x4fb4e6],
  [/^building_(roof_\w+|tarp|tower_concrete)$/, 0x2b4538],
];

export function roundMap(box) {
  const picture = box.querySelector('canvas'), arrow = box.querySelector('svg'), north = box.querySelector('b');
  let pieces = 0;
  return {
    /** Photograph the streets and roofs from above. Pieces of the map that load later are in the next picture. */
    draw(renderer, map) {
      const size = picture.width, scene = new THREE.Scene();
      const paints = LAYERS.map(([names, colour]) => [names,
        new THREE.MeshBasicMaterial({ color: new THREE.Color().setHex(colour, THREE.LinearSRGBColorSpace), side: THREE.DoubleSide })]);
      map.traverse(node => {
        const paint = node.isMesh && paints.find(([names]) => names.test(node.name));
        if (!paint) return;
        const copy = new THREE.Mesh(node.geometry, paint[1]);
        copy.applyMatrix4(node.matrixWorld);
        scene.add(copy);
      });
      if (scene.children.length === pieces) return;
      pieces = scene.children.length;
      const above = new THREE.OrthographicCamera(-SIDE/2, SIDE/2, -SIDE/2, SIDE/2, 1, 1000); // Upside down: a canvas starts at the top.
      above.position.set(WEST+SIDE/2, 500, NORTH+SIDE/2);
      above.rotation.x = -Math.PI/2;
      const target = new THREE.WebGLRenderTarget(size, size, { samples: 4 }), pixels = new Uint8ClampedArray(size*size*4);
      const before = renderer.getRenderTarget(), colour = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
      renderer.setClearColor(new THREE.Color().setHex(0x64855f, THREE.LinearSRGBColorSpace), 1); // As #compass in index.html.
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, above);
      renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
      renderer.setClearColor(colour, alpha);
      renderer.setRenderTarget(before);
      picture.getContext('2d').putImageData(new ImageData(pixels, size, size), 0, 0);
      for (const thing of [target, ...paints.map(paint => paint[1])]) thing.dispose();
    },
    /** Both angles count from north to the left, like a camera's. */
    turn(x, z, view, car) {
      const middle = box.clientWidth/2, low = middle*1.25; // More of what lies ahead than behind.
      picture.style.transform = `translate(${middle}px,${low}px) rotate(${view}rad) scale(${SIDE*SCALE/picture.width}) translate(${(WEST-x)/SIDE*picture.width}px,${(NORTH-z)/SIDE*picture.width}px)`;
      arrow.style.transform = `translate(${middle}px,${low}px) rotate(${view-car}rad)`;
      north.style.transform = `translate(${middle+Math.sin(view)*(middle-13)}px,${middle-Math.cos(view)*(middle-13)}px)`;
    },
  };
}
