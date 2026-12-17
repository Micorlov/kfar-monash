import * as THREE from 'three';

const CELL = 200;  // Metres per side of the squares that switch detail together.
const NEAR = 320;

/** Replace the tree_FORM_PART templates in the map with instances at every place listed in trees.json. */
export function plantTrees(scene, map, places) {
  const templates = {};
  map.traverse(node => { if (node.isMesh && node.name.startsWith('tree_')) templates[node.name] = node; });
  Object.values(templates).forEach(node => node.removeFromParent());
  const cells = new Map();
  for (const [form, trees] of Object.entries(places)) for (const tree of trees) {
    const key = Math.floor(tree[0]/CELL) + ',' + Math.floor(tree[2]/CELL);
    if (!cells.has(key)) cells.set(key, {});
    (cells.get(key)[form] ??= []).push(tree);
  }
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0,1,0);
  const color = new THREE.Color();
  for (const [key, forms] of cells) {
    const [cx, cz] = key.split(',').map(n => (Number(n)+.5)*CELL);
    const near = new THREE.Group(), far = new THREE.Group(), lod = new THREE.LOD();
    lod.position.set(cx, Object.values(forms)[0][0][1], cz);
    for (const [form, trees] of Object.entries(forms)) for (const part of ['bark', 'leaves', 'far']) {
      const template = templates[`tree_${form}_${part}`];
      const mesh = new THREE.InstancedMesh(template.geometry, template.material, trees.length);
      trees.forEach(([x, y, z, width, height, r, g, b], i) => {
        matrix.compose(new THREE.Vector3(x,y,z).sub(lod.position), turn.setFromAxisAngle(up,(x*7+z*3)%6.283),
          new THREE.Vector3(width,height,width));
        mesh.setMatrixAt(i,matrix);
        if (part !== 'bark') {
          // Keep a tree's hue through LOD changes. Neighbours vary in leaf age and water stress.
          const variation = Math.sin(x*43.5 + z*7.76);
          mesh.setColorAt(i, color.setRGB(r*(1+.23*variation), g*(.93+.105*variation), b*(1-.085*variation)));
        }
      });
      mesh.castShadow = mesh.receiveShadow = true;
      (part === 'far' ? far : near).add(mesh);
    }
    lod.addLevel(near, 0).addLevel(far, NEAR);
    scene.add(lod);
  }
}
