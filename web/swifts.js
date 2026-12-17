import * as THREE from 'three';

// Small groups circle above the village. All birds share a single dynamic mesh.
// Paths use scene X/Z, and heights include clearance above the local tree crowns.
const flocks = [[-82,345,30], [102,206,24], [-9,111,26], [-36,-24,28], [-162,253,29]];
const count = 5;
const triangles = 12;

export function addSwifts(scene) {
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(flocks.length*count*triangles*9),3);
  geometry.setAttribute('position',positions.setUsage(THREE.DynamicDrawUsage));
  const birds = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: 0x38332f, side: THREE.DoubleSide, toneMapped: false
  }));
  birds.frustumCulled = false;
  scene.add(birds);

  // Build in the bird's moving frame. Forward follows the tangent to the orbit.
  let vertex, x,y,z, dx,dz, bankCos,bankSin;
  function point(along,side,up) {
    const horizontal = side*bankCos - up*bankSin;
    positions.setXYZ(vertex++,x + dx*along - dz*horizontal,
      y + side*bankSin + up*bankCos,z + dz*along + dx*horizontal);
  }
  function swift(cx,cz,h,i,time) {
    const phase = i*2.41 + cx*.019;
    const radius = 19 + 2.2*i;
    const speed = 10.5 + 1.4*Math.sin(phase);
    const angle = time*speed/radius + phase;
    dx = -Math.sin(angle);
    dz = Math.cos(angle);
    x = cx + dz*radius;
    z = cz - dx*radius;
    y = h + 1.32*i + 2.4*Math.sin(angle*2+phase);
    const bank = -Math.atan(speed*speed/(9.81*radius));
    bankCos = Math.cos(bank);
    bankSin = Math.sin(bank);
    const effort = THREE.MathUtils.smoothstep(Math.sin(time*2.15+phase),-.25,.68);
    const beat = time*(36+i*.8)+phase;
    const shoulder = .1 + effort*.53*Math.sin(beat);
    const wrist = shoulder + effort*.48*Math.sin(beat-.91);
    const elbow = .127*Math.cos(shoulder), rise = .127*Math.sin(shoulder);
    const tip = elbow+.123*Math.cos(wrist), lift = rise+.123*Math.sin(wrist);
    for (let s=-1;s<=1;s+=2) {
      // Body and forked tail.
      point(.095,0,0); point(-.03,.032*s,0); point(-.079,0,-.022);
      point(.095,0,0); point(-.03,.032*s,0); point(-.079,0,.018);
      point(-.03,.032*s,0); point(-.079,0,-.022); point(-.141,.046*s,0);
      // Shoulder, folding wrist and swept tips.
      point(.043,.014*s,0); point(.045,elbow*s,rise); point(-.028,elbow*s,rise);
      point(.043,.014*s,0); point(-.028,elbow*s,rise); point(-.047,.018*s,0);
      point(.045,elbow*s,rise); point(-.028,elbow*s,rise); point(-.086,tip*s,lift);
    }
  }
  return (time,camera,enabled) => {
    birds.visible = enabled && camera.position.y < 145;
    if (!birds.visible) return;
    vertex = 0;
    for (const [cx,cz,h] of flocks) {
      if (Math.hypot(cx-camera.position.x, cz-camera.position.z) > 145) continue;
      for (let i=0;i<count;i++) swift(cx,cz,h,i,time);
    }
    geometry.setDrawRange(0,vertex);
    positions.needsUpdate = true;
  };
}
