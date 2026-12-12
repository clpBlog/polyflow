// Surface displacements are in the Blender mesh's bind space, in metres. The
// skeleton poses the displaced skin just as it poses the original mesh.
import * as THREE from "three";

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);

// The hide can glide over the shoulder blades and flanks. It is attached
// much more firmly around the pelvis, skull and distal joints.
const mobility = {
  hips: .84, spine: 1.0, chest: .97, neck: 1.05, head: .065, jaw: .035,
  upperarm: .43, thigh: .49, forearm: .065, shin: .075
};

function tissueWeights(geometry, spec) {
  const { skinIndex, skinWeight, position } = geometry.attributes;
  const result = new Float32Array(position.count);
  const joints = spec.bones.map(b => mobility[b.name.split(/[._]/)[0]] ?? 0);
  for (let i = 0; i < result.length; i++) {
    for (let k = 0; k < 4; k++) {
      result[i] += (joints[skinIndex.getComponent(i, k)] ?? 0) * skinWeight.getComponent(i, k);
    }
  }
  return result;
}

function triangleNormals(points, index, sums) {
  sums.fill(0);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i] * 3, b = index[i+1] * 3, c = index[i+2] * 3;
    const ux = points[b]-points[a], uy = points[b+1]-points[a+1], uz = points[b+2]-points[a+2];
    const vx = points[c]-points[a], vy = points[c+1]-points[a+1], vz = points[c+2]-points[a+2];
    const x = uy*vz-uz*vy, y = uz*vx-ux*vz, z = ux*vy-uy*vx;
    sums[a] += x; sums[a+1] += y; sums[a+2] += z;
    sums[b] += x; sums[b+1] += y; sums[b+2] += z;
    sums[c] += x; sums[c+1] += y; sums[c+2] += z;
  }
  for (let i = 0; i < sums.length; i += 3) {
    const length = Math.hypot(sums[i], sums[i+1], sums[i+2]) || 1;
    sums[i] /= length; sums[i+1] /= length; sums[i+2] /= length;
  }
}

// Preserve the orientation of the small triangles where the belly joins the
// leg. The signed-area constraint only engages as a triangle starts collapsing.
function areaConstraints(points, index) {
  const constraints = new Float32Array(4*index.length/3);
  for (let i=0, t=0; i<index.length; i+=3, t+=4) {
    const a=index[i]*3, b=index[i+1]*3, c=index[i+2]*3;
    const ux=points[b]-points[a],uy=points[b+1]-points[a+1],uz=points[b+2]-points[a+2];
    const vx=points[c]-points[a],vy=points[c+1]-points[a+1],vz=points[c+2]-points[a+2];
    const x=uy*vz-uz*vy, y=uz*vx-ux*vz, z=ux*vy-uy*vx, area=Math.hypot(x,y,z);
    if (area < 1e-12) continue;
    constraints.set([x/area,y/area,z/area,.20*area], t);
  }
  return constraints;
}

function preserveArea(points, index, constraints, mobility, offsets, rest) {
  for (let pass=0; pass<4; pass++) {
    let changed=false;
    for (let i=0,t=0; i<index.length; i+=3,t+=4) {
      const ia=index[i],ib=index[i+1],ic=index[i+2],a=ia*3,b=ib*3,c=ic*3;
      const ux=points[b]-points[a],uy=points[b+1]-points[a+1],uz=points[b+2]-points[a+2];
      const vx=points[c]-points[a],vy=points[c+1]-points[a+1],vz=points[c+2]-points[a+2];
      const nx=constraints[t],ny=constraints[t+1],nz=constraints[t+2];
      const deficit=constraints[t+3]-nx*(uy*vz-uz*vy)-ny*(uz*vx-ux*vz)-nz*(ux*vy-uy*vx);
      if (deficit<=1e-12) continue;
      const bx=vy*nz-vz*ny, by=vz*nx-vx*nz, bz=vx*ny-vy*nx;
      const cx=uz*ny-uy*nz, cy=ux*nz-uz*nx, cz=uy*nx-ux*ny;
      const ax=-bx-cx, ay=-by-cy, az=-bz-cz;
      const ma=mobility[ia], mb=mobility[ib], mc=mobility[ic];
      const denom=ma*(ax*ax+ay*ay+az*az)+mb*(bx*bx+by*by+bz*bz)+mc*(cx*cx+cy*cy+cz*cz);
      if (denom < 1e-14) continue;
      const gain=deficit/denom;
      points[a]+=gain*ma*ax; points[a+1]+=gain*ma*ay; points[a+2]+=gain*ma*az;
      points[b]+=gain*mb*bx; points[b+1]+=gain*mb*by; points[b+2]+=gain*mb*bz;
      points[c]+=gain*mc*cx; points[c+1]+=gain*mc*cy; points[c+2]+=gain*mc*cz;
      for (let k=0; k<3; k++) {
        offsets[8*ia+k]=points[a+k]-rest[a+k];
        offsets[8*ib+k]=points[b+k]-rest[b+k];
        offsets[8*ic+k]=points[c+k]-rest[c+k];
      }
      changed=true;
    }
    if (!changed) break;
  }
}

// Exact step for a damped mass attached to an anchor. This remains stable
// on a missed frame, including at a sudden change of direction or release.
function spring(rate, damping, dt) {
  const drag = damping * rate, frequency = rate * Math.sqrt(1 - damping*damping);
  const decay = Math.exp(-drag*dt);
  const v = decay*Math.sin(frequency*dt)/frequency, c = decay*Math.cos(frequency*dt);
  return [c+drag*v, v, -rate*rate*v, c-drag*v];
}

export function createPetSoftBody(geometry, spec) {
  const bindPosition = geometry.getAttribute("position"), bindNormal = geometry.getAttribute("normal");
  const position = bindPosition.clone().setUsage(THREE.DynamicDrawUsage);
  const normal = bindNormal.clone().setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("coatRestPosition", bindPosition);
  geometry.setAttribute("coatRestNormal", bindNormal);
  geometry.setAttribute("position", position);
  geometry.setAttribute("normal", normal);

  const rest = bindPosition.array, up = bindNormal.array, count = bindPosition.count;
  const weights = tissueWeights(geometry, spec), index = geometry.index.array;
  const constraints = areaConstraints(rest, index);
  const restFaces = new Float32Array(rest.length), currentFaces = new Float32Array(rest.length);
  triangleNormals(rest, index, restFaces);
  const velocity = new Float32Array(rest.length);
  const width = 128, height = Math.ceil(count*2/width);
  const pixels = new Float32Array(width*height*4);
  const texture = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.name = "Pet skin offset and normal delta";
  texture.needsUpdate = true;

  const isCat = spec.kind === "cat", size = Math.sqrt(spec.scale);
  const radius = .052 + .006*size;
  const maxDepth = isCat ? .018 : .0175 + .002*(size-1);
  const maxShear = isCat ? .051 : .044 + .004*(size-1);
  const center = new THREE.Vector3(), last = new THREE.Vector3(), lastNormal = new THREE.Vector3(), lastForward = new THREE.Vector3();
  const axis = new THREE.Vector3(), forward = new THREE.Vector3(), n = new THREE.Vector3();
  const slip = new THREE.Vector3(), travel = new THREE.Vector3(), start = new THREE.Vector3();
  let held = false, deformed = false, settled = false, lastLoad = 0;

  function publishNormals() {
    preserveArea(position.array,index,constraints,weights,pixels,rest);
    triangleNormals(position.array, index, currentFaces);
    for (let i = 0; i < count; i++) {
      const k = i*3, t = i*8+4;
      // Add the change in geometric normal to the artist's smooth bind normal.
      // Undisturbed ears and seams retain their authored shading.
      const x = up[k]+currentFaces[k]-restFaces[k];
      const y = up[k+1]+currentFaces[k+1]-restFaces[k+1];
      const z = up[k+2]+currentFaces[k+2]-restFaces[k+2];
      const inv = 1 / (Math.hypot(x,y,z) || 1);
      normal.setXYZ(i, x*inv, y*inv, z*inv);
      pixels[t] = normal.array[k]-up[k];
      pixels[t+1] = normal.array[k+1]-up[k+1];
      pixels[t+2] = normal.array[k+2]-up[k+2];
    }
    position.needsUpdate = normal.needsUpdate = texture.needsUpdate = true;
  }

  function reset() {
    held = false;
    settled = false;
    slip.set(0,0,0);
    if (!deformed) return false;
    position.array.set(rest);
    normal.array.set(up);
    pixels.fill(0);
    velocity.fill(0);
    position.needsUpdate = normal.needsUpdate = texture.needsUpdate = true;
    deformed = false;
    return true;
  }

  function step(dt, contact) {
    const load = contact?.bindPoint && contact.bindNormal && contact.region !== "tail"
      ? clamp(contact.pressure ?? .55, 0, 1) : 0;
    if (!load && !deformed) { held = settled = false; return false; }
    if (!(dt > 0)) return false;
    const wasHeld = held;
    held = load > 0;
    let gap = 0;
    if (held) {
      n.copy(contact.bindNormal).normalize();
      if (contact.palmForward) forward.copy(contact.palmForward).projectOnPlane(n);
      else if (contact.palmAxis) forward.crossVectors(n, contact.palmAxis);
      else forward.set(0,0,0);
      if (forward.lengthSq() < .00001) {
        forward.set(Math.abs(n.x)<.8 ? 1 : 0, Math.abs(n.x)<.8 ? 0 : 1, 0).projectOnPlane(n);
      }
      forward.normalize();
      if (settled && wasHeld && load === lastLoad && contact.bindPoint.equals(last)
          && lastNormal.distanceToSquared(n) < 1e-12 && lastForward.distanceToSquared(forward) < 1e-12) return false;
      axis.crossVectors(n,forward).normalize();
      start.copy(contact.bindPoint);
      if (wasHeld && n.dot(lastNormal) > .16 && last.distanceToSquared(start) < (.21*size)**2) {
        travel.subVectors(start,last).projectOnPlane(n);
        gap = travel.length();
        start.copy(last);
      } else {
        travel.set(0,0,0);
        slip.set(0,0,0);
      }
      slip.projectOnPlane(n);
      last.copy(contact.bindPoint);
      lastNormal.copy(n);
      lastForward.copy(forward);
    } else {
      slip.set(0,0,0);
    }

    const steps = held ? clamp(Math.ceil(gap/(radius*.36)), 1, 5) : 1;
    const dtStep = dt/steps, speed = gap/dt;
    lastLoad = load;
    const quick = spring(48, held ? .83 : .86, dtStep);
    const slow = spring(held ? 28 : 40, held ? .83 : .86, dtStep);
    const spread = radius*(.88+.12*Math.sqrt(load)), length = 1.23*spread;
    const reach = 3.18*length, bound = maxShear*(.18+.82*load);
    let changed = false, residue = 0, movement = 0;
    for (let pass = 1; pass <= steps; pass++) {
      if (held) {
        center.lerpVectors(start, last, pass/steps);
        // Static friction entrains the underlying skin. At its travel limit the
        // palm slides over it. Stopping lets shear relax while pressure remains.
        const moving = smooth(.015,.10,speed), memory = .052 + .95*moving;
        slip.multiplyScalar(Math.exp(-dtStep/memory - gap/(steps*bound*2.85)));
        slip.addScaledVector(travel, 1.28/steps).clampLength(0,bound);
      }
      // In the bind pose +X follows the spine. The rib cage restrains sliding
      // around its circumference more strongly than sliding along the back.
      const sx = slip.x, sy = .25*slip.y, sz = .25*slip.z;
      const shear = Math.hypot(sx,sy,sz), invShear = 1/(shear || 1);
      for (let i = 0; i < count; i++) {
        const k = 3*i, t = 8*i;
        let tx = 0, ty = 0, tz = 0, nearby = 0;
        if (held && weights[i] > .001) {
          const x = rest[k]-center.x, y = rest[k+1]-center.y, z = rest[k+2]-center.z;
          if (x*x+y*y+z*z < reach*reach) {
            const nx = up[k], ny = up[k+1], nz = up[k+2];
            const facing = smooth(-.42,.66, nx*n.x+ny*n.y+nz*n.z);
            const depth = x*n.x+y*n.y+z*n.z;
            const along = (x*forward.x+y*forward.y+z*forward.z)/length;
            const across = (x*axis.x+y*axis.y+z*axis.z)/spread;
            const rho = Math.sqrt(along*along+across*across+.54*(depth/spread)**2);
            const bulk = Math.exp(-.57*rho*rho)*(1-smooth(2.55,3.16,rho));
            nearby = 1-smooth(.65,2.12,rho);
            const pressure = maxDepth*load;
            const pad = 1-smooth(.20,1.09,rho);
            const rim = Math.exp(-((rho-1.05)**2)/.21);
            const front = clamp((x*sx+y*sy+z*sz)*invShear/spread, -1, 1);
            const bank = rim*(.16*pressure + .37*shear*Math.max(0,front));
            const softness = weights[i]*facing*(.64+.36*smooth(-.45,.35,ny));
            const slide = softness*bulk;
            const radial = .10*pressure*rim*softness / Math.max(.25*spread, Math.hypot(x,y,z));
            tx = sx*slide + softness*(nx*bank-n.x*pad*pressure) + (x-n.x*depth)*radial;
            ty = sy*slide + softness*(ny*bank-n.y*pad*pressure) + (y-n.y*depth)*radial;
            tz = sz*slide + softness*(nz*bank-n.z*pad*pressure) + (z-n.z*depth)*radial;
          }
        }
        if (!(tx || ty || tz || pixels[t] || pixels[t+1] || pixels[t+2] || velocity[k] || velocity[k+1] || velocity[k+2])) continue;
        // The surrounding shoulder responds more slowly than the directly loaded patch.
        const a = slow[0]+nearby*(quick[0]-slow[0]), b = slow[1]+nearby*(quick[1]-slow[1]);
        const c = slow[2]+nearby*(quick[2]-slow[2]), d = slow[3]+nearby*(quick[3]-slow[3]);
        for (let j = 0; j < 3; j++) {
          const v = velocity[k+j], target = j===0 ? tx : j===1 ? ty : tz;
          const before = pixels[t+j], error = before-target;
          const offset = target+a*error+b*v, nextV = c*error+d*v;
          velocity[k+j] = nextV;
          pixels[t+j] = offset;
          position.array[k+j] = rest[k+j]+offset;
          changed ||= Math.abs(offset-before) > .00000004;
          if (pass===steps) {
            residue = Math.max(residue, Math.abs(offset));
            movement = Math.max(movement, Math.abs(nextV));
          }
        }
      }
    }
    if (!held && residue < .000012 && movement < .00032) return reset();
    settled = held && !gap && slip.lengthSq() < 1e-11 && movement < .00008;
    if (residue > 0) deformed = true;
    if (changed) publishNormals();
    return changed;
  }

  return { bindPosition, bindNormal, texture, step, reset };
}
