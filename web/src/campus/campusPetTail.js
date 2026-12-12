// Surface contacts use arc length along the five Blender tail bones, from hip to tip.
import * as THREE from "three";

const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
const d = new THREE.Vector3(), e = new THREE.Vector3();
const world = new THREE.Quaternion();
const clamp = THREE.MathUtils.clamp;

function closest(points, stations, p, preferred = -1) {
  let best = Infinity, fraction = 0;
  for (let i=0; i<points.length-1; i++) {
    if (preferred >= 0 && Math.abs(i-preferred) > 1.55) continue;
    d.subVectors(points[i+1],points[i]);
    const f = clamp(e.subVectors(p,points[i]).dot(d)/(d.lengthSq() || 1),0,1);
    const distance = e.addScaledVector(d,-f).lengthSq();
    if (distance < best) {
      best = distance;
      fraction = THREE.MathUtils.lerp(stations[i],stations[i+1],f);
    }
  }
  return { at: fraction, radius: Math.sqrt(best) };
}

export function tailProfile(tail, end, skeleton, geometry, scale) {
  const indices = tail.map(bone=>skeleton.bones.indexOf(bone));
  const rest = indices.map(i=>new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert()));
  rest.push(end.clone().applyMatrix4(skeleton.boneInverses[indices.at(-1)].clone().invert()));
  const stations=[0];
  for (let i=1;i<rest.length;i++) stations.push(stations[i-1]+rest[i-1].distanceTo(rest[i]));
  const length=stations.at(-1);
  for (let i=0;i<stations.length;i++) stations[i]/=length;
  const bins=Array.from({length:16},()=>[]);
  const {skinIndex,skinWeight,coatRestPosition: position}=geometry.attributes;
  for (let i=0;i<position.count;i++) {
    let sum=0, mean=0;
    for (let k=0;k<4;k++) {
      const j=indices.indexOf(skinIndex.getComponent(i,k)), w=skinWeight.getComponent(i,k);
      if (j>=0) {sum+=w; mean+=w*j;}
    }
    if (sum<.72) continue;
    const q=closest(rest,stations,v.fromBufferAttribute(position,i),mean/sum);
    bins[Math.round(q.at*(bins.length-1))].push(q.radius);
  }
  const radii=bins.map((bin,i)=>{
    bin.sort((x,y)=>x-y);
    return bin.length ? Math.max(.0028,bin[Math.floor(.65*(bin.length-1))]) : null;
  });
  for (let i=0;i<radii.length;i++) if (radii[i]==null) {
    let j=i+1;while(j<radii.length && radii[j]==null) j++;
    radii[i]=radii[i-1] ?? radii[j] ?? .018*scale;
  }
  return {rest,stations,radii,length};
}

function segment(profile,at) {
  const s=profile.stations;
  for (let i=0;i<s.length-2;i++) if(at<s[i+1])return i;
  return s.length-2;
}

function station(pet,at,out) {
  const profile=pet.tailProfile,i=segment(profile,at),s=profile.stations;
  const u=clamp((at-s[i])/(s[i+1]-s[i]),0,1);
  const next=pet.tail[i+1]?.position || pet.tailEnd;
  return pet.tail[i].localToWorld(out.copy(next).multiplyScalar(u));
}

export function refreshTailContact(hit) {
  const {pet,tailAt}=hit;
  const profile=pet.tailProfile,scaled=tailAt*(profile.radii.length-1);
  const i=Math.min(Math.floor(scaled),profile.radii.length-2);
  hit.tailRadius=THREE.MathUtils.lerp(profile.radii[i],profile.radii[i+1],scaled-i);
  hit.tailTangent ||= new THREE.Vector3();
  station(pet,Math.max(0,tailAt-.035),a);
  station(pet,Math.min(1,tailAt+.035),b);
  hit.tailTangent.subVectors(b,a).normalize();
  hit.tailCenter ||= new THREE.Vector3();
  station(pet,tailAt,hit.tailCenter);
  if (hit.barycentric) {
    const mesh=pet.shells[0],idx=mesh.geometry.index,offset=hit.faceIndex*3;
    mesh.getVertexPosition(idx.getX(offset),a);
    mesh.getVertexPosition(idx.getX(offset+1),b);
    mesh.getVertexPosition(idx.getX(offset+2),v);
    const bary=hit.barycentric;
    hit.point.copy(a).multiplyScalar(bary.x).addScaledVector(b,bary.y).addScaledVector(v,bary.z).applyMatrix4(mesh.matrixWorld);
    THREE.Triangle.getNormal(a,b,v,hit.worldNormal).transformDirection(mesh.matrixWorld);
    if (hit.worldNormal.dot(e.subVectors(hit.point,hit.tailCenter)) < 0) hit.worldNormal.negate();
  } else {
    hit.worldNormal.copy(hit.tailUp).projectOnPlane(hit.tailTangent);
    if (hit.worldNormal.lengthSq()<.0001) hit.worldNormal.set(1,0,0).projectOnPlane(hit.tailTangent);
    hit.worldNormal.normalize();
    hit.point.copy(hit.tailCenter).addScaledVector(hit.worldNormal,hit.tailRadius);
  }
  return hit;
}

export function markTailHit(hit,preferred) {
  const profile=hit.pet.tailProfile;
  hit.tailAt=closest(profile.rest,profile.stations,hit.bindPoint,preferred).at;
  return refreshTailContact(hit);
}

export function tailContactAt(pet,at,up) {
  const profile=pet.tailProfile,i=segment(profile,at),s=profile.stations;
  const t=(at-s[i])/(s[i+1]-s[i]);
  const hit = {pet, region:"tail", tailAt:at, tailUp:up.clone(),point:new THREE.Vector3(),worldNormal:new THREE.Vector3(),
    bindPoint:new THREE.Vector3().lerpVectors(profile.rest[i],profile.rest[i+1],t),bindNormal:new THREE.Vector3(0,1,0),coatLoft:1};
  refreshTailContact(hit);
  // Brush memory is stored on the undeformed surface.
  const bone=pet.tail[i];
  hit.bindNormal.copy(hit.worldNormal).applyQuaternion(bone.getWorldQuaternion(world).invert());
  hit.bindPoint.addScaledVector(hit.bindNormal,hit.tailRadius);
  return hit;
}

export function nearestTailStation(pet,point) {
  const p=pet.tail.map(bone=>bone.getWorldPosition(new THREE.Vector3()));
  p.push(pet.tail.at(-1).localToWorld(pet.tailEnd.clone()));
  return closest(p,pet.tailProfile.stations,point).at;
}

/** Capture the displayed pose, even when re-entering during an idle blend. */
export function setTailContact(pet, touching) {
  const state = pet.s.tailRest;
  if (touching && !state?.touching) {
    const hips = pet.tail[0].parent;
    pet.s.tailRest = {
      touching: true, elapsed: 0, hipPosition: hips.position.clone(), hipRotation: hips.quaternion.clone(),
      rotations: pet.tail.map(bone => bone.quaternion.clone())
    };
  } else if (!touching && state?.touching) {
    state.touching = false;
    state.elapsed = 0;
  }
}

/** The live clip still runs on the body. Hold the shared base of the tail and
 * its local rotations so its skinned surface keeps the exact contact pose. */
export function applyTailRest(pet, dt) {
  const state = pet.s.tailRest;
  if (!state) return;
  if (!state.touching) {
    state.elapsed += dt;
    if (state.elapsed >= .42) {
      pet.s.tailRest = null;
      return;
    }
  }
  const weight = 1 - THREE.MathUtils.smoothstep(state.elapsed, 0, .42);
  const hips = pet.tail[0].parent;
  hips.position.lerp(state.hipPosition, weight);
  hips.quaternion.slerp(state.hipRotation, weight);
  pet.tail.forEach((bone, i) => bone.quaternion.slerp(state.rotations[i], weight));
}
