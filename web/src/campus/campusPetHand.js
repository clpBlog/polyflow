import * as THREE from "three";
import { refreshTailContact } from "./campusPetTail.js";

const animalForward = new THREE.Vector3(), eyeTangent = new THREE.Vector3();
const handUrl = new URL("../../assets/pets/petting-hand.glb", import.meta.url);

// The MCP and interphalangeal axes are measured in the Blender hand's palm frame.
// The last pair is the centre of the distal pulp, clear of the nail and fingertip edge.
const digits=[
  {name:"Index",x:-.025,root:.030,pip:.066,tip:[-.029,.093]},
  {name:"Middle",x:-.005,root:.035,pip:.075,tip:[-.006,.106]},
  {name:"Ring",x:.014,root:.032,pip:.066,tip:[.014,.093]},
  {name:"Little",x:.029,root:.022,pip:.048,tip:[.031,.067]}
];

function bendDigit(y,z,digit,curl,arch) {
  let yy=y,zz=z,angle=0;
  // Bend from the distal joint inwards, so the finger keeps its phalanx lengths.
  for (const [pivot,portion] of [[digit.pip+.52*(digit.tip[1]-digit.pip),arch ? -.13 : .17],[digit.pip,arch ? -1.42 : .43],[digit.root,arch ? .95 : .64]]) {
    const turn=curl*portion*THREE.MathUtils.smoothstep(y,pivot-.008,pivot+.008);
    const c=Math.cos(turn),s=Math.sin(turn),dy=yy-pivot,dz=zz-.020;
    yy=pivot+c*dy-s*dz;zz=.020+s*dy+c*dz;angle+=turn;
  }
  return [yy,zz,angle];
}

function addFingerShapes(node,hand) {
  const g=node.geometry, pos=g.attributes.position, normal=g.attributes.normal;
  if (node.material.name.toLowerCase().includes("knit")) return;
  const skin=node.material.name.toLowerCase()==="skin";
  for (let f=0;f<digits.length;f++) {
    const digit=digits[f];
    const pad=hand.fingerPads[f];
    let best=Infinity,near=Infinity;
    for (const [name,curl] of [["Flex",-1.12],["Extend",.80],["Arch",1]]) {
      const dp=new Float32Array(3*pos.count),dn=new Float32Array(3*pos.count);
      for (let i=0;i<pos.count;i++) {
        const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
        if (y<digit.root-.008) continue;
        const line=d=>THREE.MathUtils.lerp(d.x,d.tip[0],THREE.MathUtils.clamp((y-d.root)/(d.tip[1]-d.root),0,1));
        const dist=Math.abs(x-line(digit));
        const other=Math.min(...digits.filter((_,n)=>n!==f).map(d=>Math.abs(x-line(d))));
        const weight=THREE.MathUtils.smoothstep(other-dist,-.0017,.0017);
        if (!weight || (f===0 && x<-.038 && y<.036)) continue;
        const [yy,zz,angle]=bendDigit(y,z,digit,curl,name==="Arch");
        const k=3*i;
        dp[k+1]=weight*(yy-y);dp[k+2]=weight*(zz-z);
        const ny=normal.getY(i),nz=normal.getZ(i),c=Math.cos(angle),s=Math.sin(angle);
        dn[k+1]=weight*((c-1)*ny-s*nz);dn[k+2]=weight*(s*ny+(c-1)*nz);
        if (skin && name==="Flex" && Math.abs(x-digit.tip[0])<.0045 && Math.abs(y-digit.tip[1])<.0045) {
          const score=z+1.5e2*((x-digit.tip[0])**2+(y-digit.tip[1])**2);
          if (score<best) {best=score;pad.index=i;pad.mesh=node;}
        }
        if (skin && name==="Flex" && Math.abs(x-line(digit))<.0045 && Math.abs(y-digit.pip)<.0045) {
          const score=z+150*((x-line(digit))**2+(y-digit.pip)**2);
          if (score<near) {near=score;pad.mid.index=i;}
        }
      }
      const id=g.morphAttributes.position.length;
      g.morphAttributes.position.push(new THREE.BufferAttribute(dp,3));g.morphAttributes.normal.push(new THREE.BufferAttribute(dn,3));
      node.morphTargetDictionary[digit.name+name]=id;node.morphTargetInfluences[id]=0;
    }
    if (skin && pad.mesh) {
      const ids=node.morphTargetDictionary, shape=g.morphAttributes.position;
      for (const part of [pad,pad.mid]) {
        part.neutral.fromBufferAttribute(pos,part.index);
        part.press.fromBufferAttribute(shape[ids.Press],part.index);
        part.flex.fromBufferAttribute(shape[ids[digit.name+"Flex"]],part.index);
        part.extend.fromBufferAttribute(shape[ids[digit.name+"Extend"]],part.index);
        part.arch.fromBufferAttribute(shape[ids[digit.name+"Arch"]],part.index);
      }
    }
  }
}

// Heel, wrist, ribbed cuff and the first span of sleeve, in the same palm frame as the distal pads.
const wristPads = [[-.016,-.024],[.015,-.024],[-.019,-.038],[0,-.039],[.019,-.038],
  [-.018,-.055],[0,-.055],[.018,-.055],[-.020,-.073],[0,-.075],[.020,-.073],
  [-.021,-.092],[0,-.092],[.021,-.092],[-.020,-.128],[0,-.128],[.020,-.128]];

// Extension starts behind the load-bearing centre, through the fleshy heel. The
// forearm, cuff and their overlapping wrist seam rotate together beyond the joint.
function wristExtension(y,z,out) {
  const angle = .53*THREE.MathUtils.smoothstep(-y,.003,.080);
  const c = Math.cos(angle), sn = Math.sin(angle);
  const dy = y+.008, dz = z-.016;
  out.set((c-1)*dy+sn*dz, -sn*dy+(c-1)*dz);
  return angle;
}

function addWristShape(node, soles) {
  const g = node.geometry, pos = g.attributes.position, norm = g.attributes.normal;
  const press = node.morphTargetDictionary.Press;
  const move = g.morphAttributes.position[press], turn = g.morphAttributes.normal[press];
  const yz = new THREE.Vector2(), index = g.index.array;
  const displacements=[], normals=[];
  for (let state=0; state<2; state++) {
    const xyz = new Float32Array(pos.count*3), dn = new Float32Array(pos.count*3);
    const points = new Float32Array(pos.count*3);
    for (let i=0; i<pos.count; i++) {
      const k=3*i, x=pos.getX(i)+state*move.getX(i), y=pos.getY(i)+state*move.getY(i), z=pos.getZ(i)+state*move.getZ(i);
      points[k]=x; points[k+1]=y; points[k+2]=z;
      const angle=wristExtension(y,z,yz);
      xyz[k+1]=yz.x; xyz[k+2]=yz.y;
      const ny=norm.getY(i)+state*turn.getY(i), nz=norm.getZ(i)+state*turn.getZ(i), c=Math.cos(angle), sn=Math.sin(angle);
      dn[k+1]=(c-1)*ny+sn*nz; dn[k+2]=-sn*ny+(c-1)*nz;
    }
    // Find the actual underside of the two Blender poses, including the cloth.
    for (let i=0;i<index.length;i+=3) {
      const a=index[i]*3,b=index[i+1]*3,c=index[i+2]*3, x=points[a],y=points[a+1];
      const ux=points[b]-x,uy=points[b+1]-y,vx=points[c]-x,vy=points[c+1]-y;
      const det=ux*vy-uy*vx;
      const ymax=Math.max(y,points[b+1],points[c+1]), ymin=Math.min(y,points[b+1],points[c+1]);
      if (Math.abs(det)<1e-12 || ymax<-.13 || ymin>-.023) continue;
      for (let j=0;j<wristPads.length;j++) {
        const [px,py]=wristPads[j]; if (py<ymin || py>ymax) continue;
        const u=((px-x)*vy-(py-y)*vx)/det, v=(ux*(py-y)-uy*(px-x))/det;
        if (u<0 || v<0 || u+v>1) continue;
        const h=points[a+2]+u*(points[b+2]-points[a+2])+v*(points[c+2]-points[a+2]);
        soles[state][j]=Math.min(soles[state][j],h);
      }
    }
    displacements.push(xyz); normals.push(dn);
  }
  // The second target corrects the extension for the hand's original Press morph.
  for (const fields of [displacements,normals]) for (let k=0;k<fields[1].length;k++) fields[1][k]-=fields[0][k];
  for (let state=0;state<2;state++) {
    const name=state ? "WristPress" : "WristExtension";
    const id=g.morphAttributes.position.length;
    g.morphAttributes.position.push(new THREE.BufferAttribute(displacements[state],3));
    g.morphAttributes.normal.push(new THREE.BufferAttribute(normals[state],3));
    node.morphTargetDictionary[name]=id;
    node.morphTargetInfluences[id]=0;
  }
}

function clearWrist(hand,seat,normal,dt,instant) {
  // Account for the rendered hand rotation including its lag during quick reversals.
  const up=hand.sample.copy(normal).applyQuaternion(hand.inverse.copy(hand.model.quaternion).invert());
  const anchor=hand.anchor;
  let bend=.09+.66*Math.max(0,up.y);
  for (let j=0; j<wristPads.length; j++) {
    const h=hand.padHeights[j], neutral=hand.soles[0][j], pressed=hand.soles[1][j];
    if (!Number.isFinite(h+neutral+pressed)) continue;
    const [x,y]=wristPads[j], z=THREE.MathUtils.lerp(neutral,pressed,hand.pressure);
    const current=seat+up.x*(x-anchor.x)+up.y*(y-anchor.y)+up.z*(z-anchor.z);
    wristExtension(y,z,hand.jointDelta);
    const gain=up.y*hand.jointDelta.x + up.z*hand.jointDelta.y;
    const cuff=THREE.MathUtils.smoothstep(-y,.028,.067);
    // The compressible heel shares the palm load. A millimetre of skin contact
    // at this short lever arm must not force maximum wrist extension.
    const margin=THREE.MathUtils.lerp(-.007,.0025,cuff);
    if (gain>.001) bend=Math.max(bend,(.35+.65*cuff)*(h+margin-current)/gain);
  }
  bend=THREE.MathUtils.clamp(bend,0,1);
  const delta=(bend-hand.wristBend)*-Math.expm1(-dt/(bend>hand.wristBend ? 44 : 85));
  hand.wristBend=instant ? bend : hand.wristBend+THREE.MathUtils.clamp(delta,-.0038*dt,.0038*dt);
}

function nearbySkin(hand,geometry,rest,point) {
  let map=hand.surfaceMaps.get(geometry);
  const span=.13;
  if (!map) {
    const cells=new Map(),idx=geometry.index.array;
    for (let i=0;i<idx.length;i+=3) {
      const a=idx[i],b=idx[i+1],c=idx[i+2];
      const x=Math.floor((rest.getX(a)+rest.getX(b)+rest.getX(c))/(3*span));
      const y=Math.floor((rest.getY(a)+rest.getY(b)+rest.getY(c))/(3*span));
      const z=Math.floor((rest.getZ(a)+rest.getZ(b)+rest.getZ(c))/(3*span));
      const key=x+','+y+','+z;
      if (!cells.has(key)) cells.set(key,[]);
      cells.get(key).push(i);
    }
    map={cells,point:new THREE.Vector3(Infinity,0,0),verts:[],faces:[]};hand.surfaceMaps.set(geometry,map);
  }
  if (map.point.distanceToSquared(point)<.030**2) return map;
  map.point.copy(point);map.faces.length=0;
  const found=new Set(),idx=geometry.index.array,r=.27;
  for (let x=Math.floor((point.x-r)/span);x<=Math.floor((point.x+r)/span);x++) {
    for (let y=Math.floor((point.y-r)/span);y<=Math.floor((point.y+r)/span);y++) {
      for (let z=Math.floor((point.z-r)/span);z<=Math.floor((point.z+r)/span);z++) {
        const list=map.cells.get(x+','+y+','+z);if (!list) continue;
        for (const i of list) {
          const a=idx[i],b=idx[i+1],c=idx[i+2];
          if (hand.sample.fromBufferAttribute(rest,a).distanceToSquared(point)>r*r) continue;
          map.faces.push(a*3,b*3,c*3);found.add(a);found.add(b);found.add(c);
        }
      }
    }
  }
  map.verts=Array.from(found);
  return map;
}

// Store the posed skin around the hand once, shared by the palm, finger pads and cuff.
function prepareSkin(hand,hit) {
  hand.faces.length=0;
  hand.padHeights.fill(-Infinity);
  const pet=hit.pet, mesh=pet?.shells[0], rest=pet?.tissue?.bindPosition;
  if (!mesh || !rest || !hit.barycentric || !hit.bindPoint) return;
  const normal=hand.normal, near=nearbySkin(hand,mesh.geometry,rest,hit.bindPoint);
  hand.localVerts=near.verts;
  const size=rest.count*3;
  if (hand.skinPoints?.length!==size) {
    hand.skinPoints=new Float32Array(size);hand.projected=new Float32Array(size);
  }
  const pts=hand.skinPoints,q=hand.sample;
  for (const i of near.verts) {
    if (pet.surface.current) q.fromBufferAttribute(pet.surface.vertices,i);
    else mesh.getVertexPosition(i,q);
    q.applyMatrix4(mesh.matrixWorld).sub(hand.point).toArray(pts,3*i);
  }
  const sum=hand.averageNormal.set(0,0,0), v=hand.triangleEdge, w=hand.triangleSide;
  for (let i=0;i<near.faces.length;i+=3) {
    const a=near.faces[i],b=near.faces[i+1],c=near.faces[i+2];
    hand.faces.push(a,b,c);
    if (hit.region==="tail") continue;
    q.fromArray(pts,a).add(v.fromArray(pts,b)).add(w.fromArray(pts,c)).multiplyScalar(1/3);
    const weight=1-q.lengthSq()/.0036;
    if (weight<=0) continue;
    q.fromArray(pts,a);v.fromArray(pts,b).sub(q);w.fromArray(pts,c).sub(q);
    v.cross(w);
    if (v.dot(normal)>0) sum.addScaledVector(v,weight*weight);
  }
  // A loaded fingertip may hit the steep wall of a skin fold. Orient the palm
  // against the whole contact patch, while its anchor still follows that triangle.
  if (sum.lengthSq()>1e-12) {
    normal.lerp(sum.normalize(),.86).normalize();
    const eye=hand.toEye.subVectors(hand.scene.camera.position,hand.point).normalize();
    // A hand reaching over a convex flank spans from its near face towards
    // the dorsal slope. The finger joints complete the wrap around that curve.
    const flank=1-THREE.MathUtils.smoothstep(normal.dot(eye),.22,.77);
    normal.lerp(eye,.36*flank).normalize();
  }
}

function projectSkin(hand) {
  const p=hand.skinPoints,g=hand.projected,v=hand.sample;
  if (!hand.faces.length) return;
  for (const vertex of hand.localVerts) {
    const i=vertex*3;
    v.fromArray(p,i);
    g[i]=v.dot(hand.across);g[i+1]=v.dot(hand.forward);g[i+2]=v.dot(hand.normal);
  }
  for (const bucket of hand.padGrid) bucket.length=0;
  const faces=hand.faces;
  for (let i=0;i<faces.length;i+=3) {
    const a=faces[i],b=faces[i+1],c=faces[i+2];
    const minX=Math.max(0,padBin(Math.min(g[a],g[b],g[c]))),maxX=Math.min(11,padBin(Math.max(g[a],g[b],g[c])));
    const minY=Math.max(0,padBin(Math.min(g[a+1],g[b+1],g[c+1]))),maxY=Math.min(11,padBin(Math.max(g[a+1],g[b+1],g[c+1])));
    for (let y=minY;y<=maxY;y++) for (let x=minX;x<=maxX;x++) hand.padGrid[y*12+x].push(i);
  }
}

function padBin(x) {return Math.floor(x/.032)+6;}

function skinHeight(hand,x,y,spot) {
  const g=hand.projected,faces=hand.faces;
  let height=-Infinity;
  const bx=padBin(x),by=padBin(y);
  if (bx<0||bx>11||by<0||by>11) return height;
  for (const i of hand.padGrid[by*12+bx]) {
    const a=faces[i],b=faces[i+1],c=faces[i+2];
    if ((x<g[a]&&x<g[b]&&x<g[c]) || (x>g[a]&&x>g[b]&&x>g[c]) ||
        (y<g[a+1]&&y<g[b+1]&&y<g[c+1]) || (y>g[a+1]&&y>g[b+1]&&y>g[c+1])) continue;
    const dx=x-g[a],dy=y-g[a+1],ux=g[b]-g[a],uy=g[b+1]-g[a+1],vx=g[c]-g[a],vy=g[c+1]-g[a+1];
    const det=ux*vy-uy*vx;
    if (det<=1e-10) continue;
    const u=(dx*vy-dy*vx)/det,v=(ux*dy-uy*dx)/det;
    if (u<0||v<0||u+v>1) continue;
    const h=g[a+2]+u*(g[b+2]-g[a+2])+v*(g[c+2]-g[a+2]);
    if (h<=height) continue;
    height=h;
    if (spot) {
      const rest=hand.contact.pet.tissue.bindPosition,wa=1-u-v;
      spot.set(wa*rest.getX(a/3)+u*rest.getX(b/3)+v*rest.getX(c/3),
        wa*rest.getY(a/3)+u*rest.getY(b/3)+v*rest.getY(c/3),wa*rest.getZ(a/3)+u*rest.getZ(b/3)+v*rest.getZ(c/3),0);
    }
  }
  return height;
}

function turnOntoCoat(hand,dt,instant) {
  // At the belly edge the four straight-ahead rays can all miss. A modest
  // turn towards the supported side keeps the fingertips on the animal.
  let chosen=0,best=Infinity;
  const previous=hand.supportYaw;
  // The support direction is a material-frame choice. Preserve the existing
  // solution when adjacent candidates offer nearly the same fingertip support.
  for (const angle of [previous,0,Math.max(-1.25,previous-.18),Math.min(1.25,previous+.18),-.43,.43,-.82,.82,-1.25,1.25]) {
    const c=Math.cos(angle),s=Math.sin(angle);
    let loss=.32*angle*angle+(instant ? 0 : .38)*(angle-previous)**2;
    for (const pad of hand.fingerPads) {
      const x=pad.neutral.x-hand.anchor.x,y=pad.neutral.y-hand.anchor.y;
      const h=skinHeight(hand,c*x-s*y,s*x+c*y);
      if (!Number.isFinite(h)) loss+=2;
      else loss+=Math.abs(h)*4.5+Math.max(0,-h-.033,h-.024)*38;
    }
    if (loss<best) {best=loss;chosen=angle;}
    if (!angle && best<.24) break;
  }
  const step=(chosen-previous)*-Math.expm1(-dt/55);
  hand.supportYaw=instant ? chosen : previous+THREE.MathUtils.clamp(step,-.0028*dt,.0028*dt);
  if (hand.supportYaw) {
    hand.across.applyAxisAngle(hand.normal,hand.supportYaw);
    hand.forward.crossVectors(hand.normal,hand.across).normalize();
    projectSkin(hand);
  }
}

function fitPalm(hand,hit,dt,instant) {
  if (!hand.faces.length) return 0;
  projectSkin(hand);
  if (hit.region!=="tail") turnOntoCoat(hand,dt,instant);
  for (let i=0;i<wristPads.length;i++) {
    const [x,y]=wristPads[i];hand.padHeights[i]=skinHeight(hand,x-hand.anchor.x,y-hand.anchor.y);
  }
  if (hit.region==="tail") return 0;
  // Fit the metacarpals as a plane; a rising haunch under a single fingertip
  // must not lever all four fingers into the air.
  let xx=.0004,xy=0,yy=.0006,xh=0,yh=0;
  for (const [x,y] of [[-.022,.024],[0,.032],[.021,.024],[-.017,-.020],[.015,-.019]]) {
    const h=skinHeight(hand,x,y);
    if (!Number.isFinite(h)) continue;
    xx+=x*x;xy+=x*y;yy+=y*y;xh+=x*h;yh+=y*h;
  }
  const det=xx*yy-xy*xy;
  hand.roll=THREE.MathUtils.clamp((yy*xh-xy*yh)/det,-.43,.43);
  return THREE.MathUtils.clamp((xx*yh-xy*xh)/det,-.34,.52);
}

function padGap(hand,pad,amount,arch,seat,spot) {
  const q=hand.sample.copy(pad.neutral).addScaledVector(pad.press,hand.pressure)
    .addScaledVector(amount>=0 ? pad.flex : pad.extend,Math.abs(amount)).addScaledVector(pad.arch,arch).sub(hand.anchor).applyQuaternion(hand.model.quaternion);
  const h=skinHeight(hand,q.dot(hand.across),q.dot(hand.forward),spot);
  return seat+q.dot(hand.normal)-h;
}

function fitDigitPads(hand,hit,seat,lift,dt,instant) {
  const contact=hit.region!=="tail" && hand.faces.length && hand.tailCup<.2;
  const targetGap=.0018-.00115*hand.pressure;
  const loads=hit.pet?.groom?.uniforms.uFingerContact?.value;
  if (hand.fingerLoads!==loads) {
    for (const point of hand.fingerLoads || []) point.w=0;
    hand.fingerLoads=loads;
  }
  for (let f=0;f<hand.fingerPads.length;f++) {
    const pad=hand.fingerPads[f];
    let desired=0,arch=0;
    if (contact && pad.mesh) {
      for (let pass=0;pass<2;pass++) {
        const gap=padGap(hand,pad,0,arch,seat)-targetGap;
        if (!Number.isFinite(gap)) {desired=.38;break;}
        let low=gap>0 ? 0 : -1,high=gap>0 ? 1 : 0;
        for (let i=0;i<6;i++) {
          const mid=(low+high)*.5;
          if (padGap(hand,pad,mid,arch,seat)>targetGap) low=mid;
          else high=mid;
        }
        desired=(low+high)*.5;
        if (pass) break;
        const middle=padGap(hand,pad.mid,desired,0,seat);
        if (!(middle<.004)) break;
        const raised=padGap(hand,pad.mid,desired,1,seat);
        arch=THREE.MathUtils.clamp((.004-middle)/Math.max(.006,raised-middle),0,1);
        if (!arch) break;
      }
    }
    // A joint can cross from supporting to unsupported at the edge of a single
    // triangle. Limit the combined angular travel of its three phalanges.
    const travel=Math.abs(desired-pad.bend)+1.8*Math.abs(arch-pad.archLoad);
    const t=instant ? 1 : Math.min(-Math.expm1(-dt/39),.00215*dt/Math.max(.00001,travel));
    pad.bend=THREE.MathUtils.lerp(pad.bend,desired,t);
    pad.archLoad=THREE.MathUtils.lerp(pad.archLoad,arch,t);
    if (loads) {
      const spot=loads[f],gap=contact && hand.releasingAt==null ? padGap(hand,pad,pad.bend,pad.archLoad,seat+lift,spot) : Infinity;
      spot.w=Number.isFinite(gap) ? hand.pressure*(1-THREE.MathUtils.smoothstep(Math.abs(gap-targetGap),.0025,.008)) : 0;
    }
  }
}

// Test the line of sight to the actual heel and cuff against the posed trunk.
// Both signs of the tail tangent fit a grip, but only one may leave room to reach it.
function wristOcclusion(hand,hit,normal,sign) {
  const pet=hit.pet, bounds=pet.hitBody, eye=hand.eyeInBody, arm=hand.wristDirection;
  let obstruction=0;
  for (const reach of [.08,.16]) {
    const pad=hand.wristInBody.copy(hit.point).addScaledVector(arm,sign*reach).addScaledVector(normal,.017);
    pet.spine.worldToLocal(pad).sub(bounds.c).divide(bounds.r);
    const ray=hand.sightLine.subVectors(pad,eye);
    const nearest=THREE.MathUtils.clamp(-eye.dot(ray)/Math.max(1e-9,ray.lengthSq()),0,1);
    obstruction+=Math.max(0,1.29-ray.multiplyScalar(nearest).add(eye).length());
  }
  return obstruction;
}

function followTail(hand, hit, normal, dt) {
  const onTail=!!(hand.canCup && hit.region==="tail" && hit.tailTangent && hand.releasingAt==null);
  const radius=hit.tailRadius ?? .022;
  const thick=THREE.MathUtils.smoothstep(radius,.010,.048);
  const target=onTail ? (.98-.42*thick)*(.88+.12*hand.pressure) : 0;
  const step=(target-hand.tailCup)*-Math.expm1(-dt/(onTail ? 92 : 112));
  hand.tailCup=hand.scene.reduced ? target : hand.tailCup+THREE.MathUtils.clamp(step,-.0032*dt,.0032*dt);
  if (hand.tailCup<.001) hand.tailCup=0;
  if (onTail) {
    hand.tailAxis.copy(hit.tailTangent).projectOnPlane(normal);
    if (hand.tailAxis.lengthSq()>.015) {
      hand.tailAxis.normalize();
      // Either end of the tail can point along the hand's width. Preserve the
      // wrist's approach side around a curved tail or a direction reversal.
      const continuing=hand.lastTailPet===hit.pet && hand.tailCup>.04;
      const previous=continuing ? hand.lastTailAxis : hand.across;
      const aligned=hand.tailAxis.dot(previous);
      let orientation=aligned*(continuing ? .36 : .05);
      // Keep the signed axis as the fingers slide. At a curved haunch, physical
      // clearance can still require reaching from the other side of the tail.
      if (hit.pet?.hitBody) {
        const pet=hit.pet, eye=hand.scene.camera.position;
        hand.wristDirection.crossVectors(hand.tailAxis,normal);
        pet.spine.worldToLocal(hand.eyeInBody.copy(eye)).sub(pet.hitBody.c).divide(pet.hitBody.r);
        orientation+=wristOcclusion(hand,hit,normal,-1)-wristOcclusion(hand,hit,normal,1);
        // At the first tail contact, approach from the open side of the rump.
        const toEye=hand.toEye.subVectors(eye,hit.point).normalize();
        const outward=hand.away.copy(pet.hitBody.c);
        pet.spine.localToWorld(outward).sub(hit.point).negate().projectOnPlane(toEye).normalize();
        orientation+=hand.wristDirection.dot(outward)*(continuing ? .07 : .45);
      }
      if (orientation<0) hand.tailAxis.negate();
      hand.lastTailAxis.copy(hand.tailAxis);
      hand.lastTailPet=hit.pet;
    }
  }
  if (hand.tailCup && hand.lastTailPet===hit.pet) {
    hand.tailAxis.copy(hand.lastTailAxis).projectOnPlane(normal);
    if (hand.tailAxis.lengthSq()>.015) {
      hand.tailAxis.normalize();
      const angle=Math.atan2(hand.forward.crossVectors(hand.across,hand.tailAxis).dot(normal),hand.across.dot(hand.tailAxis));
      hand.across.applyAxisAngle(normal,angle*THREE.MathUtils.smoothstep(hand.tailCup,0,.47));
    }
  }
  if (!hand.tailCup) hand.lastTailPet=null;
  hand.anchor.lerpVectors(hand.restCenter,hand.pressedCenter,hand.pressure);
  if (hand.tailCup) {
    hand.cupAnchor.lerpVectors(hand.cupRest,hand.cupPressed,hand.pressure);
    hand.anchor.lerp(hand.cupAnchor,hand.tailCup);
  }
}

// The fingers rest along the animal's back. Keep the forearm within reach from the near side.
export function palmAcross(normal, camera, pet, across, point) {
  across.set(-.42, .91, 0).applyQuaternion(camera.quaternion);
  if (pet) {
    animalForward.setFromMatrixColumn(pet.root.matrixWorld, 0).projectOnPlane(normal);
    if (animalForward.lengthSq() > .06) across.lerp(animalForward.normalize(), .72);
  }
  across.projectOnPlane(normal);
  // Across a rounded flank, the distal pads climb towards the back.
  eyeTangent.subVectors(camera.position, point).normalize();
  const grazing = 1 - THREE.MathUtils.smoothstep(eyeTangent.dot(normal), .12, .78);
  eyeTangent.projectOnPlane(normal).normalize();
  across.addScaledVector(eyeTangent, .32*grazing);
  across.cross(normal);
  if (across.lengthSq() < .012) across.set(1, 0, 0).applyQuaternion(camera.quaternion).projectOnPlane(normal);
  return across.normalize();
}

function releaseModel(root) {
  root?.removeFromParent();
  const resources = new Set();
  root?.traverse(node => {
    if (!node.isMesh) return;
    resources.add(node.geometry);
    for (const material of [].concat(node.material)) {
      resources.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
    }
  });
  for (const resource of resources) resource.dispose();
}

export class PettingHand {
  constructor(scene) {
    this.scene = scene;
    this.restCenter = new THREE.Vector3();
    this.pressedCenter = new THREE.Vector3();
    this.cupRest = new THREE.Vector3();
    this.cupPressed = new THREE.Vector3();
    this.cupAnchor = new THREE.Vector3();
    this.tailAxis = new THREE.Vector3();
    this.lastTailAxis = new THREE.Vector3();
    this.supportYaw=0;
    this.reachFrom=new THREE.Vector3();
    this.reachAt=null;
    this.wristDirection = new THREE.Vector3();
    this.wristInBody = new THREE.Vector3();
    this.eyeInBody = new THREE.Vector3();
    this.sightLine = new THREE.Vector3();
    this.tailCup = 0;
    this.faces = [];
    this.surfaceMaps = new WeakMap();
    this.padGrid = Array.from({length:144},()=>[]);
    this.averageNormal = new THREE.Vector3();
    this.triangleEdge = new THREE.Vector3();
    this.triangleSide = new THREE.Vector3();
    const landmark=()=>({neutral:new THREE.Vector3(),press:new THREE.Vector3(),flex:new THREE.Vector3(),extend:new THREE.Vector3(),arch:new THREE.Vector3()});
    this.fingerPads=digits.map(()=>({...landmark(),mid:landmark(),bend:0,archLoad:0}));
    this.verts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    this.point = new THREE.Vector3();
    this.normal = new THREE.Vector3();
    this.across = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.dorsal = new THREE.Vector3();
    this.sample = new THREE.Vector3();
    this.padHeights = new Float32Array(wristPads.length);
    this.soles = [new Float32Array(wristPads.length).fill(Infinity),new Float32Array(wristPads.length).fill(Infinity)];
    this.jointDelta = new THREE.Vector2();
    this.inverse = new THREE.Quaternion();
    this.wristBend = 0;
    this.toEye = new THREE.Vector3();
    this.away = new THREE.Vector3();
    this.anchor = new THREE.Vector3();
    this.basis = new THREE.Matrix4();
    this.rotation = new THREE.Quaternion();
    this.morphs = [];
    this.pressure = this.targetPressure = 0;
  }

  load() {
    if (this.model || this.loading) return;
    const controller = this.controller = new AbortController();
    this.loading = (async () => {
      const [{ GLTFLoader }, response] = await Promise.all([
        import("../../vendor/gltf-loader.module.min.js"), fetch(handUrl, { signal: controller.signal, cache: "no-cache" })
      ]);
      if (!response.ok) throw new Error("Hand model HTTP " + response.status);
      const { scene: root } = await new GLTFLoader().parseAsync(await response.arrayBuffer(), "");
      if (controller.signal.aborted) { releaseModel(root); return; }
      try { this.attach(root); }
      catch (error) { releaseModel(root); throw error; }
      this.scene.requestRender();
    })().catch(error => {
      if (!controller.signal.aborted) console.warn("Could not load the petting hand", error);
    }).finally(() => { this.loading = null; });
  }

  attach(root) {
    const data = root.getObjectByName("PettingHand").userData;
    this.restCenter.fromArray(data.palmCenterNeutral);
    this.pressedCenter.fromArray(data.palmCenterPressed);
    this.cupRest.fromArray(data.tailContactNeutral ?? data.palmCenterNeutral);
    this.cupPressed.fromArray(data.tailContactPressed ?? data.palmCenterPressed);
    root.traverse(node => {
      if (!node.isMesh) return;
      if (node.morphTargetDictionary?.Press != null) {
        addWristShape(node,this.soles);
        addFingerShapes(node,this);
        if (node.morphTargetDictionary.TailCup!=null && data.tailContactNeutral && data.tailContactPressed) this.canCup=true;
        this.morphs.push(node);
      }
      node.receiveShadow = true;
    });
    root.visible = false;
    this.model = root;
    this.scene.scene.add(root);
  }

  touch(contact, pressure = 0) {
    if (!contact) { this.hide(); return; }
    const now = performance.now();
    const previous=this.contact;
    if (!previous || !this.model?.visible) {
      this.arrivingAt=now;this.reachAt=null;this.supportYaw=0;
    } else if (!this.scene.reduced) {
      const changed=contact!==previous && contact.bindPoint && previous.bindPoint &&
        contact.bindPoint.distanceToSquared(previous.bindPoint)>.038**2;
      const returning=this.releasingAt!=null && now-this.releasingAt>58;
      if (returning || (changed && this.point.distanceToSquared(contact.point)>.035**2)) {
        this.model.localToWorld(this.reachFrom.copy(this.anchor));
        this.reachAt=now;
        this.reachTime=THREE.MathUtils.clamp(1000*this.reachFrom.distanceTo(contact.point)/.90,85,195);
      }
      if (this.releasingAt!=null) this.arrivingAt=null;
    }
    this.contact = contact;
    this.releasingAt = null;
    this.targetPressure = THREE.MathUtils.clamp(pressure, 0, 1);
    this.update();
  }

  withdraw() {
    if (!this.contact || this.releasingAt != null) return;
    this.scene.canvas.style.cursor = "";
    if (!this.model?.visible || this.scene.reduced) { this.hide(); return; }
    this.targetPressure = 0;
    this.releasingAt = performance.now();
    this.scene.requestRender();
  }

  hide() {
    this.contact = null;
    for (const point of this.fingerLoads || []) point.w=0;
    this.tailCup = 0; this.lastTailPet = null;this.reachAt=null;this.supportYaw=0;
    this.releasingAt = this.arrivingAt = this.lastFrame = null;
    if (this.model) this.model.visible = false;
    this.scene.canvas.style.cursor = "";
  }

  update() {
    const hit = this.contact, root = this.model;
    if (!root || !hit) return;
    const { camera } = this.scene;
    const normal = this.normal, point = this.point;
    const onTail = hit.region === "tail" && hit.pet?.tailProfile && Number.isFinite(hit.tailAt);
    if (onTail) refreshTailContact(hit);
    if (!onTail && hit.barycentric) {
      const mesh = hit.pet.shells[0], index = mesh.geometry.index, weights = hit.barycentric;
      hit.pet.root.updateMatrixWorld(true);
      point.set(0, 0, 0);
      for (let i = 0; i < 3; i++) {
        const vertex = mesh.getVertexPosition(index.getX(hit.faceIndex * 3 + i), this.verts[i]);
        point.addScaledVector(vertex, weights.getComponent(i));
      }
      mesh.localToWorld(point);
      // Use the unindented triangle for the initial neighbourhood normal.
      // The actual, loaded skin then supplies the broad palm support plane.
      for (let i=0;i<3;i++) {
        const id=index.getX(hit.faceIndex*3+i);
        mesh.applyBoneTransform(id,this.verts[i].fromBufferAttribute(hit.pet.tissue.bindPosition,id));
      }
      THREE.Triangle.getNormal(...this.verts, normal).transformDirection(mesh.matrixWorld);
      if (normal.dot(hit.worldNormal) < 0) normal.negate();
    } else {
      point.copy(hit.point);
      if (hit.worldNormal) normal.copy(hit.worldNormal);
      else if (!root.visible || normal.lengthSq() < .01) normal.set(0, 1, 0);
    }
    const now = performance.now(), dt = Math.max(0, now - (this.lastFrame ?? now));
    const instant = !root.visible || this.scene.reduced;
    const retreat = this.releasingAt == null ? 0 : THREE.MathUtils.smoothstep(now - this.releasingAt, 58, 260);
    if (retreat >= 1) { this.hide(); return; }
    const approach = this.arrivingAt != null && !this.scene.reduced ? 1 - THREE.MathUtils.smoothstep(now - this.arrivingAt, 0, 125) : 0;
    const lift = this.releasingAt == null ? approach : retreat;
    this.pressure = THREE.MathUtils.lerp(this.pressure, this.targetPressure, instant ? 1 : 1 - Math.exp(-dt / 48));
    prepareSkin(this,hit);
    palmAcross(normal, camera, hit.pet, this.across, point);
    followTail(this,hit,normal,dt);
    this.toEye.subVectors(camera.position, point).normalize();
    const loft = (hit.pet?.spec.fur || 0) * (hit.coatLoft ?? 1);
    const seat = loft*(.54-.52*this.pressure);
    this.forward.crossVectors(normal,this.across).normalize();
    this.roll = 0;
    const pitch = fitPalm(this,hit,dt,instant);
    this.dorsal.copy(normal).addScaledVector(this.across,-this.roll).addScaledVector(this.forward,-pitch).normalize();
    const width=this.verts[0].copy(this.across).addScaledVector(normal,this.roll).normalize();
    const length=this.verts[1].crossVectors(this.dorsal,width).normalize();
    this.rotation.setFromRotationMatrix(this.basis.makeBasis(width,length,this.dorsal));
    // The palm anchor follows its posed triangle directly. Only the anatomical
    // rotation is bounded when an edge exposes a differently oriented patch.
    const turn=root.quaternion.angleTo(this.rotation);
    const angularStep=instant ? turn : Math.min(turn*-Math.expm1(-dt/(onTail ? 63 : 38)),dt*.004);
    root.quaternion.rotateTowards(this.rotation,angularStep);
    this.lastFrame = now;
    clearWrist(this,seat,normal,dt,instant);
    const reaching=this.reachAt==null ? 0 : 1-THREE.MathUtils.smoothstep(now-this.reachAt,0,this.reachTime);
    if (!reaching) this.reachAt=null;
    const reachGap=reaching ? this.reachFrom.distanceTo(point)*reaching : 0;
    fitDigitPads(this,hit,seat,.029*lift+reachGap,dt,instant);
    for (const node of this.morphs) {
      const ids=node.morphTargetDictionary, influences=node.morphTargetInfluences;
      influences[ids.Press]=this.pressure;
      influences[ids.WristExtension]=this.wristBend;
      influences[ids.WristPress]=this.wristBend*this.pressure;
      if (ids.TailCup!=null) influences[ids.TailCup]=this.tailCup;
      for (let f=0;f<digits.length;f++) {
        const flex=ids[digits[f].name+'Flex'];
        if (flex==null) continue;
        const bend=this.fingerPads[f].bend;
        influences[flex]=Math.max(0,bend);influences[ids[digits[f].name+'Extend']]=Math.max(0,-bend);
        influences[ids[digits[f].name+'Arch']]=this.fingerPads[f].archLoad;
      }
    }
    root.position.copy(point).addScaledVector(normal,seat).sub(this.sample.copy(this.anchor).applyQuaternion(root.quaternion));
    root.position.addScaledVector(normal, .029 * lift);
    if (reaching) {
      const target=this.sample.copy(this.anchor).applyQuaternion(root.quaternion).add(root.position);
      root.position.addScaledVector(target.sub(this.reachFrom),-reaching);
    }
    if (retreat) {
      const depth = this.toEye.copy(camera.position).sub(point).length();
      const height = 2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov/2));
      this.away.set(.12, -1, 0).applyQuaternion(camera.quaternion);
      root.position.addScaledVector(this.away, height * 1.15 * retreat);
    }
    root.visible = true;
    if (!retreat && this.releasingAt == null) this.scene.canvas.style.cursor = "none";
  }

  dispose() {
    this.controller?.abort();
    this.touch(null);
    releaseModel(this.model);
    this.model = null;
    this.morphs.length = 0;
  }
}
