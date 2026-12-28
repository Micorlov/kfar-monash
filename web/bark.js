// Wood: round trunks, and boards with a grain. Leaves: cards that know their middle.
// Trunks: in the map each is a pipe with 5 to 10 flat sides, which looks like a plank from near by.
import * as THREE from 'three';

const WIDE = .1; // Metres. Twigs are left with the sides they have.

/** Smooth the light round each pipe and, with `split`, push the middle of every wide side out to the curve. */
export function roundBark(geometry, split) {
  const { position, normal, uv, color } = geometry.attributes, { index } = geometry;
  if (!normal || !index) return;
  const widths = [3, 3, 2, color?.itemSize ?? 0];
  const [P, N, U, C] = [position, normal, uv, color].map((from, k) => {
    if (!from) return null;
    const out = [];
    for (let i = 0; i < from.count; i++) for (let j = 0; j < widths[k]; j++) out.push(from.getComponent(i, j));
    return out;
  });
  // Corners in the same place share one direction, the mean of the sides that meet there.
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox, unit = 65535/Math.max(max.x-min.x, max.y-min.y, max.z-min.z, 1e-6);
  const place = i => (Math.round((P[i*3]-min.x)*unit)*65536 + Math.round((P[i*3+1]-min.y)*unit))*65536 + Math.round((P[i*3+2]-min.z)*unit);
  const sums = new Map(), places = new Float64Array(position.count);
  for (let i = 0; i < position.count; i++) {
    const key = places[i] = place(i);
    let sum = sums.get(key);
    if (!sum) sums.set(key, sum = [0, 0, 0]);
    for (let j = 0; j < 3; j++) sum[j] += N[i*3+j];
  }
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = sums.get(places[i]), long = Math.hypot(x, y, z) || 1;
    // A square post keeps its edges.
    if ((x*N[i*3]+y*N[i*3+1]+z*N[i*3+2])/long < .75) continue;
    N[i*3] = x/long; N[i*3+1] = y/long; N[i*3+2] = z/long;
  }
  const faces = [];
  const middles = new Map();
  const middle = (a, b) => {
    const key = a < b ? a*4194304+b : b*4194304+a;
    if (middles.has(key)) return middles.get(key);
    const step = [0, 1, 2].map(j => P[b*3+j]-P[a*3+j]);
    const turn = N[a*3]*N[b*3]+N[a*3+1]*N[b*3+1]+N[a*3+2]*N[b*3+2];
    // The width across the pipe alone, not along it.
    const across = [0, 1, 2].map(j => N[b*3+j]-N[a*3+j]);
    const width = Math.abs(step[0]*across[0]+step[1]*across[1]+step[2]*across[2])/(Math.hypot(...across) || 1);
    let made = -1;
    if (turn < .97 && turn > 0 && width > WIDE) {
      made = P.length/3;
      const outA = -(step[0]*N[a*3]+step[1]*N[a*3+1]+step[2]*N[a*3+2])/2, outB = (step[0]*N[b*3]+step[1]*N[b*3+1]+step[2]*N[b*3+2])/2;
      const n = [0, 1, 2].map(j => N[a*3+j]+N[b*3+j]), long = Math.hypot(...n);
      for (let j = 0; j < 3; j++) {
        P.push((P[a*3+j]+P[b*3+j])/2 + (outA*N[a*3+j]+outB*N[b*3+j])/4);
        N.push(n[j]/long);
      }
      for (const [list, size] of [[U, 2], [C, widths[3]]]) if (list) for (let j = 0; j < size; j++) list.push((list[a*size+j]+list[b*size+j])/2);
    }
    middles.set(key, made);
    return made;
  };
  for (let t = 0; t < index.count; t += 3) {
    let [a, b, c] = [index.getX(t), index.getX(t+1), index.getX(t+2)];
    let [ab, bc, ca] = split ? [middle(a, b), middle(b, c), middle(c, a)] : [-1, -1, -1];
    // Turn the triangle until its cut sides come first.
    for (let i = 0; i < 2 && (ab < 0 || (ca >= 0 && bc < 0)); i++) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab];
    if (ab < 0) faces.push(a, b, c);
    else if (bc < 0) faces.push(a, ab, c, ab, b, c);
    else if (ca < 0) faces.push(a, ab, c, ab, bc, c, ab, b, bc);
    else faces.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geometry.setAttribute('normal', new THREE.Int8BufferAttribute(N.map(v => Math.round(v*127)), 3, true));
  if (U) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  if (C) geometry.setAttribute('color', new THREE.Float32BufferAttribute(C, widths[3]));
  geometry.setIndex(faces);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

/** Tell every side of a board which way its grain runs: along the longer of the two edges that are not a diagonal. */
export function boardGrain(geometry) {
  const loose = geometry.toNonIndexed(), { position } = loose.attributes; // The triangles keep their order.
  const board = new Int8Array(position.count*4), p = new THREE.Vector3();
  const corner = [0, 1, 2].map(() => new THREE.Vector3());
  for (let i = 0; i < position.count; i += 3) {
    corner.forEach((v, k) => v.fromBufferAttribute(position, i+k));
    const edges = corner.map((v, k) => p.clone().subVectors(corner[(k+1)%3], v)).sort((a, b) => a.lengthSq()-b.lengthSq());
    // Both halves of a side have to agree, also on which end comes first and on a square side.
    const [short, long] = edges, square = short.length() > .99*long.length();
    const weight = v => Math.abs(v.x)+2.1*Math.abs(v.y)+4.3*Math.abs(v.z);
    const along = square && weight(short) > weight(long) ? short : long;
    along.normalize().multiplyScalar(along.x+2.1*along.y+4.3*along.z < 0 ? -127 : 127);
    for (let k = 0; k < 3; k++) along.toArray(board, (i+k)*4);
  }
  for (const name in loose.attributes) geometry.setAttribute(name, loose.attributes[name]);
  geometry.setAttribute('board', new THREE.BufferAttribute(board, 4, true)); // The fourth value only keeps the rows four bytes long.
  geometry.setIndex([...Array(position.count).keys()]);
}

/** How much open sky reaches each corner of the leaves, 0 to 1, into the third value of part.
 *  The leaves are counted in a grid. From each corner a few ways lead up and out: the more leaves they pass, the darker it is. */
function crownDepth(position, index, part) {
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  let edge = 0;
  for (let i = 0; i < index.count; i += 3) edge += p.fromBufferAttribute(position, index.getX(i)).distanceTo(q.fromBufferAttribute(position, index.getX(i+1)));
  const cell = Math.max(.6*edge/(index.count/3), 1e-3);
  // Eight slots for every corner, so that far cells seldom share one: that would darken leaves by mistake.
  const BITS = Math.min(24, Math.max(18, Math.ceil(Math.log2(position.count))+3)), grid = new Float32Array(1<<BITS);
  const slot = (x, y, z) => (Math.imul(Math.floor(x/cell),73856093)^Math.imul(Math.floor(y/cell),19349663)^Math.imul(Math.floor(z/cell),83492791))>>>(32-BITS);
  for (let i = 0; i < index.count; i++) grid[slot(position.getX(index.getX(i)),position.getY(index.getX(i)),position.getZ(index.getX(i)))] += 1/6; // Six corners make a card.
  const WAYS = [[0,1,0],[.75,.66,0],[-.75,.66,0],[0,.66,.75],[0,.66,-.75],[.9,.1,.42],[-.9,.1,-.42],[-.42,.1,.9],[.42,.1,-.9]];
  for (let v = 0; v < position.count; v++) {
    const x = position.getX(v), y = position.getY(v), z = position.getZ(v);
    let open = 0;
    for (const [a, b, c] of WAYS) {
      let leaves = 0;
      for (let step = 1.2; step < 6; step += 1.2) leaves += grid[slot(x+a*step*cell,y+b*step*cell,z+c*step*cell)];
      open += Math.exp(-.55*leaves);
    }
    part[v*4+2] = 255*open/WAYS.length;
  }
}

/** Tell every corner of a leaf card how far it is from the middle of the card, so that the card can turn to the eye,
 *  and how much of the square picture fits a card that is not square, so that its leaves are not drawn out. */
export function leafCards(geometry) {
  const { position, uv } = geometry.attributes, { index } = geometry;
  if (!uv || !index) return;
  const card = new Float32Array(position.count*3), part = new Uint8Array(position.count*4).fill(255);
  const known = new Uint8Array(position.count), shared = new Set();
  const p = [0, 1, 2].map(() => new THREE.Vector3()), middle = new THREE.Vector3(), arm = new THREE.Vector3(), old = new THREE.Vector3();
  const corners = i => [0, 1, 2].map(k => index.getX(i+k));
  for (let i = 0; i < index.count; i += 3) {
    const at = corners(i);
    at.forEach((v, k) => p[k].fromBufferAttribute(position, v));
    // The diagonal joins opposite corners of the picture. Strips that hold only a part of it stay as they are.
    const from = [0, 1, 2].find(k => [uv.getX, uv.getY].every(get => Math.abs(get.call(uv, at[k])-get.call(uv, at[(k+1)%3])) > .9));
    if (from === undefined) { at.forEach(v => shared.add(v)); continue; }
    middle.addVectors(p[from], p[(from+1)%3]).multiplyScalar(.5);
    // The third corner has one neighbour along the picture and one across.
    const third = (from+2)%3, side = [from, (from+1)%3].map(k => p[k].distanceTo(p[third]));
    if (Math.abs(uv.getX(at[from])-uv.getX(at[third])) < .5) side.reverse();
    const fit = [side[0]/side[1], side[1]/side[0]].map(v => Math.round(255*THREE.MathUtils.clamp(v, .3, 1)));
    at.forEach((v, k) => {
      part.set(fit, v*4);
      arm.subVectors(p[k], middle);
      if (known[v] && old.fromArray(card, v*3).distanceTo(arm) > .01) shared.add(v);
      known[v] = 1;
      arm.toArray(card, v*3);
    });
  }
  // A corner that serves two cards cannot turn with both. Two rounds reach the other half of each card.
  for (let round = 0; shared.size && round < 2; round++) for (let i = 0; i < index.count; i += 3) {
    const at = corners(i);
    if (at.some(v => shared.has(v))) at.forEach(v => shared.add(v));
  }
  for (const v of shared) card.fill(0, v*3, v*3+3);
  crownDepth(position, index, part);
  geometry.setAttribute('card', new THREE.BufferAttribute(card, 3));
  geometry.setAttribute('part', new THREE.BufferAttribute(part, 4, true));
}

/** Let the light run smoothly round posts, pipes and tanks of six sides or more. Boxes and roof ridges keep their edges. */
export function roundPipes(geometry) {
  const { position, normal } = geometry.attributes;
  if (!position || !normal) return;
  const at = new THREE.Vector3(), corners = new Map(), own = [];
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox, unit = 65535/Math.max(max.x-min.x, max.y-min.y, max.z-min.z, 1e-6);
  for (let i = 0; i < position.count; i++) {
    at.fromBufferAttribute(position, i).sub(min).multiplyScalar(unit).round();
    const key = (at.x*65536+at.y)*65536+at.z, side = own[i] = new THREE.Vector3().fromBufferAttribute(normal, i).normalize();
    if (!corners.has(key)) corners.set(key, []);
    // Each side counts once, however many triangles meet here.
    const met = corners.get(key);
    if (!met.some(other => other.dot(side) > .999)) met.push(side);
    side.key = key;
  }
  const sum = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const met = corners.get(own[i].key);
    if (met.length < 2) continue;
    sum.set(0, 0, 0);
    for (const side of met) if (side.dot(own[i]) > .47) sum.add(side); // Less than 62 degrees apart.
    sum.normalize();
    normal.setXYZ(i, sum.x, sum.y, sum.z);
  }
  normal.needsUpdate = true;
}

/** Sheet roofs know their length in metres, but across the slope only a share of the roof's width.
 *  Tell every corner how many metres that share stands for, so that rows of sheets and screws get their true size. */
export function sheetRows(geometry) {
  const { position, uv } = geometry.attributes, { index } = geometry;
  if (!uv || !index) return;
  const span = new Float32Array(position.count).fill(12), fall = new Float32Array(position.count*2), p = [0, 1, 2].map(() => new THREE.Vector3()), side = new THREE.Vector3(), other = new THREE.Vector3(), up = new THREE.Vector3();
  for (let i = 0; i < index.count; i += 3) {
    const at = [0, 1, 2].map(k => index.getX(i+k));
    at.forEach((v, k) => p[k].fromBufferAttribute(position, v));
    side.subVectors(p[1], p[0]); other.subVectors(p[2], p[0]); up.crossVectors(side, other);
    const area = up.lengthSq();
    if (area < 1e-8) continue;
    // Which way it slopes. Both sides of a ridge get the same line, since they share their corners.
    const flat = Math.hypot(up.x, up.z), sign = up.x > 0 || up.x === 0 && up.z > 0 ? 1 : -1;
    if (flat > .02*Math.abs(up.y) && flat < Math.abs(up.y)) for (const v of at) fall.set([up.x*sign/flat, up.z*sign/flat], v*2);
    // The slope of the share over the triangle; one over its length is metres per whole share.
    const a = uv.getY(at[1])-uv.getY(at[0]), b = uv.getY(at[2])-uv.getY(at[0]);
    const slope = other.cross(up).multiplyScalar(a).add(up.clone().cross(side).multiplyScalar(b)).length()/area;
    if (slope > .001 && slope < 1) for (const v of at) span[v] = 1/slope;
  }
  geometry.setAttribute('span', new THREE.BufferAttribute(span, 1));
  geometry.setAttribute('fall', new THREE.BufferAttribute(fall, 2));
}
