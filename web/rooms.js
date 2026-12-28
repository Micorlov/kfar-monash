// Rooms behind the glass. Each window looks into a box with a floor, walls and furniture that exists only in the shader:
// the ray from the eye goes on behind the pane until it meets a side of the box, so the room shifts as one walks past.
import * as THREE from 'three';

const SHOP = [3, 115]; // The village store, east and south.

/** Tell every corner of a pane where its window is: the middle and the sill in world metres, and its width and height.
 *  Panes that share a corner are one window and look into one room. */
export function paneRooms(node) {
  const { geometry } = node, { position } = geometry.attributes, { index } = geometry;
  node.updateWorldMatrix(true, false);
  const parent = [...Array(position.count).keys()], first = new Map(), at = [];
  const root = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let i = 0; i < position.count; i++) {
    const p = at[i] = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
    const key = p.toArray().map(v => Math.round(v*50)).join();
    if (first.has(key)) parent[i] = root(first.get(key)); else first.set(key, i);
  }
  const corners = index?.count ?? position.count, corner = i => index ? index.getX(i) : i;
  for (let i = 0; i < corners; i += 3) for (const k of [1, 2]) parent[root(corner(i+k))] = root(corner(i));
  const boxes = new Map();
  at.forEach((p, i) => {
    const key = root(i);
    if (!boxes.has(key)) boxes.set(key, new THREE.Box3());
    boxes.get(key).expandByPoint(p);
  });
  const middle = new Float32Array(position.count*3), size = new Float32Array(position.count*2);
  at.forEach((_, i) => {
    const { min, max } = boxes.get(root(i));
    middle.set([(min.x+max.x)/2, min.y, (min.z+max.z)/2], i*3);
    size.set([Math.hypot(max.x-min.x, max.z-min.z), max.y-min.y], i*2);
  });
  geometry.setAttribute('pane', new THREE.BufferAttribute(middle, 3));
  geometry.setAttribute('paneSize', new THREE.BufferAttribute(size, 2));
}

/** The colour of the room that a ray from the eye meets behind the glass. `n` points out of the house. */
export const ROOM = `
  vec4 dice(vec2 p) { return fract(sin(vec4(dot(p,vec2(12.99,78.23)),dot(p,vec2(39.35,11.14)),dot(p,vec2(73.16,52.24)),dot(p,vec2(9.15,83.16))))*43758.5); }
  vec3 roomBehind(vec3 at, vec3 ray, vec3 n, vec3 pane, vec2 size) {
    vec2 t = normalize(vec2(-n.z,n.x)+1e-5);
    vec4 luck = dice(floor(pane.xz*2.+.25));
    bool shop = distance(pane.xz,vec2(${SHOP.map(v => v.toFixed(1)).join()})) < 13.;
    float level = pane.y-(size.y < 1.8 ? shop ? .5 : .95 : 0.);
    vec3 room = vec3(max(shop ? 7. : 3.4+1.6*luck.x,size.x+.8),max(2.7,pane.y+size.y+.25-level),shop ? 6. : 3.2+1.6*luck.y);
    vec3 p = vec3(room.x*.5+dot(at.xz-pane.xz,t),at.y-level,0.);
    vec3 d = vec3(dot(ray.xz,t),ray.y,max(.03,-dot(ray.xz,n.xz)));
    d += vec3(lessThan(abs(d),vec3(1e-4)))*1e-4;
    vec3 k = (mix(vec3(0.),room,step(0.,d))-p)/d;
    float hit = min(k.x,min(k.y,k.z));
    vec3 q = p+d*hit, tone;
    vec3 paint = luck.z < .4 ? vec3(.74,.68,.57) : luck.z < .6 ? vec3(.60,.67,.68) : luck.z < .8 ? vec3(.70,.60,.46) : vec3(.62,.66,.52);
    if (hit == k.y) {
      vec2 board = fract(q.xz*vec2(shop ? 2.5 : 7.,shop ? 2.5 : .8));
      tone = d.y > 0. ? vec3(.80,.78,.73) : (shop || luck.w < .5 ? vec3(.58,.55,.50) : vec3(.36,.21,.11))*(.75+.25*smoothstep(.0,.06,min(board.x,board.y)));
      if (d.y > 0. && shop) tone += 3.*(1.-smoothstep(.10,.13,abs(fract(q.x/2.3)-.5)*2.3))*step(.18,fract(q.z/2.)); // Strip lights.
    } else {
      tone = paint;
      float along = hit == k.z ? q.x : q.z+3.1;
      if (shop) { // Shelves of goods from the floor to above the head.
        float shelf = q.y/.42, row = floor(shelf);
        vec2 item = vec2(along/(.11+.05*fract(row*.37)),fract(shelf));
        vec4 goods = dice(vec2(floor(item.x/3.),row+17.*float(hit == k.z)));
        vec3 label = mix(vec3(.75,.12,.07),vec3(.85,.62,.10),step(.3,goods.x));
        label = mix(label,vec3(.10,.38,.20),step(.55,goods.x)); label = mix(label,vec3(.82,.80,.74),step(.72,goods.x));
        float gap = max(1.-smoothstep(.0,.12,min(fract(item.x),1.-fract(item.x))),smoothstep(.62+.25*goods.y,.68+.25*goods.y,item.y));
        if (q.y < 2.1) tone = item.y < .09 ? vec3(.66) : mix(label,vec3(.10,.09,.08),.85*gap);
      } else if (hit == k.z) {
        // A door to the next room, or a picture on the wall.
        float door = room.x*(.2+.6*luck.w);
        if (abs(q.x-door) < .42 && q.y < 2.05) tone = luck.x < .5 ? vec3(.13,.11,.09) : vec3(.42,.27,.16);
        vec2 frame = abs(q.xy-vec2(mod(door+room.x*.5,room.x),1.65))-vec2(.42,.30);
        if (max(frame.x,frame.y) < 0.) tone = max(frame.x,frame.y) > -.045 ? vec3(.09,.07,.06) : mix(vec3(.24,.42,.50),vec3(.68,.44,.22),smoothstep(-.12,.10,q.y-1.65+.12*sin(q.x*7.)));
      }
    }
    // A sofa, a bookcase or a table stands free in the room.
    float stand = room.z*(shop ? .38 : .62), reach = (stand-p.z)/d.z;
    vec3 f = p+d*reach;
    if (reach < hit) {
      if (shop) { // The counter with the till.
        float x = f.x-room.x*.62;
        if (abs(x) < 1.3 && f.y < .95) { q = f; tone = f.y > .88 ? vec3(.72,.70,.66) : vec3(.44,.27,.15); }
        else if (abs(x-.4) < .2 && f.y < 1.3) { q = f; tone = vec3(.07,.075,.085); }
      } else {
        float x = f.x-room.x*(.32+.36*luck.x);
        vec3 cloth = luck.w < .35 ? vec3(.45,.13,.08) : luck.w < .7 ? vec3(.16,.27,.36) : vec3(.55,.50,.42);
        if (luck.y < .5) {
          if (abs(x) < .95 && f.y < .82-.05*pow(abs(x),6.) || abs(abs(x)-1.) < .1 && f.y < .6) { q = f; tone = cloth*(f.y < .45 ? .7 : 1.)*(.9+.1*step(.02,abs(x))); }
        } else if (luck.y < .75) {
          if (abs(x) < .5 && f.y < 1.9) {
            q = f;
            vec2 book = vec2(x/.045,f.y/.34);
            tone = fract(book.y) < .1 || abs(x) > .46 ? vec3(.34,.20,.11) : fract(book.y) > .8 ? vec3(.08,.06,.05) : mix(vec3(.55,.20,.10),vec3(.20,.32,.38),dice(floor(book)).x)*(.5+dice(floor(book)).y);
          }
        } else if (abs(x) < .8 && abs(f.y-.74) < .03 || abs(abs(x)-.7) < .03 && f.y < .74 || length(vec2(x,(f.y-.93)*.8)) < .13) {
          q = f; tone = f.y > .78 ? vec3(.62,.30,.12) : vec3(.38,.24,.13);
        }
      }
    }
    // Daylight comes in through the window and thins out towards the back. Corners are darker.
    vec3 away = q-vec3(p.x,1.5,0.);
    vec3 edge = min(q,room-q);
    float corner = smoothstep(.0,.55,edge.x+.12)*smoothstep(-.1,.5,edge.y+.12);
    float light = (shop ? .20 : .035)+.42/(1.+.42*dot(away,away));
    return tone*light*(.55+.45*corner)*(shop ? vec3(1.,.96,.86) : vec3(1.,.97,.92));
  }
`;
