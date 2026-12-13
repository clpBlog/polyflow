// Coordinates are metres (X east, Z south). The skids sit at y = 0 in the model.
const DURATION = 26, SPOOL = 2.2, DEPART = 7.2, ARRIVE = 22.6;
const PI = Math.PI;
const unit = x => Math.max(0, Math.min(1, x));
function smooth(a, b, t) {
  const u = unit((t - a) / (b - a));
  return u * u * (3 - 2 * u);
}

// Integrate a smoothstep speed ramp at either end of a constant-speed cruise.
// This keeps both velocity and acceleration continuous at the two hover points.
const RAMP = 0.23;
function travel(t) {
  const s = Math.min(t, 1 - t), u = s / RAMP;
  const distance = s < RAMP ? s * u * u * (1 - 0.5 * u) : s - RAMP / 2;
  return t < 0.5 ? distance / (1 - RAMP) : 1 - distance / (1 - RAMP);
}

/** Add the parked aircraft to the walking collision checks without putting
 * its mobile meshes in the campus's cached, static triangle patches. */
export function helicopterWalkWorld(world, start) {
  const radius = .23; // Same half-width as the walker's ground probe in campusWalk.
  return {
    ground(x, z, previous, feet) {
      const floor = world.ground(x, z, previous, feet);
      if (floor === null || floor > start.y + 3.9 || floor < start.y - 2.5) return floor;

      // Parked yaw is π/2. The nose points west and the port door faces south.
      // Leave clearance beneath the main blades even during a jump.
      const along = x - start.x, side = Math.max(0, Math.abs(z - start.z) - radius);
      if (along < -3.38 - radius || along > 6.99 + radius || side > 1.32) return floor;
      if (along < -2.48 - radius) {
        const nose = -2.48 - radius - along;
        return nose * nose + side * side <= .91 * .91 ? null : floor;
      }
      if (along <= 1.51 + radius) return side <= 1.19 ? null : floor; // cabin and skids
      if (along >= 4.59 - radius && along <= 5.42 + radius) return null; // stabilizers
      const boom = Math.max(.32, .95 - .34 * (along - radius - 1.51));
      return side <= boom ? null : floor;
    }
  };
}

/** University Square to the guest tower of Hotel ICON. Both legs use the same
 * corridor in reverse, with a separate turn over each end on the way home.
 * Angles are radians for a Three.js YXZ rotation, nose pointing down local -Z.
 */
export function helicopterRoute(scene) {
  const eye = scene.lawnEye, tower = scene.centerOf?.("M");
  const hotel = scene.index?.get("hotel-icon")?.volumes.find(v => v.part === "tower");
  const ring = hotel?.r?.[0];
  if (!eye || !tower || !ring || ring.length < 6) return null;

  // The lawn camera's *initial* heading is fixed even after a visitor looks around.
  const east = tower[0] - eye.x, south = tower[1] - eye.z;
  const length = Math.hypot(east, south);
  if (!length) return null;
  const start = { x: eye.x + 20 * east / length, y: scene.lawnHeight("grass") + 0.012, z: eye.z + 20 * south / length };
  const end = { x: 0, y: hotel.h + 12, z: 0 };
  for (let i = 0; i < ring.length; i += 2) {
    end.x += 2 * ring[i] / ring.length;
    end.z += 2 * ring[i + 1] / ring.length;
  }
  const dx = end.x - start.x, dz = end.z - start.z;
  const bend = 20, peak = end.y + 9;

  function sample(seconds, returning = false, hoverSeconds = 0) {
    const elapsed = Math.max(0, seconds), progress = unit(elapsed / DURATION);
    const t = returning ? Math.max(0, DURATION - elapsed) : Math.min(elapsed, DURATION);
    const leg = unit((t - DEPART) / (ARRIVE - DEPART)), u = travel(leg);
    const x = start.x + dx * u + bend * Math.sin(PI * u), z = start.z + dz * u;

    // Clear the 32 m teaching blocks before moving forward. Reach the high
    // point before the edge of the 114 m tower, then settle above its roof.
    const y = start.y + (46 - start.y) * smooth(SPOOL, DEPART, t)
      + (peak - 46) * smooth(5.2, 20, t) - (peak - end.y) * smooth(20, DURATION, t);

    // Reverse the tangent for the inbound leg. Interpolate an unwrapped heading
    // so the nose swings through the south direction without a full-circle snap.
    const tangent = Math.atan2(dx + bend * PI * Math.cos(PI * u), dz);
    const heading = tangent + PI * (returning ? 1 - smooth(0, DURATION - ARRIVE, elapsed) : 1);
    const yaw = PI / 2 + (heading - PI / 2) * smooth(SPOOL + 0.4, DEPART, t);
    const forward = returning ? 1 - leg : leg;
    const speed = smooth(0, RAMP, Math.min(forward, 1 - forward));
    const acceleration = 4 * speed * (1 - speed) * (forward < 0.5 ? 1 : -1);
    const pitch = -0.075 * speed - 0.16 * acceleration;
    const roll = (returning ? 1 : -1) * 0.12 * Math.sin(PI * u) * speed * speed;

    // Passing the already elapsed hover time preserves the bob when returning.
    const idle = returning ? hoverSeconds + elapsed : elapsed - DURATION;
    const bob = 0.12 * Math.sin(1.65 * idle) * smooth(0, 1, idle) * (returning ? 1 - smooth(0, 1.8, elapsed) : 1);
    const phase = returning
      ? t <= 0 ? "parked" : t < DEPART ? "land" : t < 11 ? "approach" : "cruise"
      : t < SPOOL ? "spool" : t < DEPART ? "lift" : t < 20 ? "cruise" : t < DURATION ? "approach" : "hover";
    return { x, y: y + bob, z, yaw, pitch, roll, rotorSpeed: smooth(0, SPOOL, t), progress, phase };
  }
  return { start, end, duration: DURATION, sample };
}

// Assisted free flight. The surveyed roof envelopes include room for the
// rotor and tail. Only the centre of the launch lawn is a landing zone.
export function manualFlight(scene, start) {
  const { center:[cx,cz], radius, buildings, city=[] } = scene.model;
  const boundary = radius*.86, ceiling = 160;
  const roofs = [...buildings,...city].map(({id,h,r})=>{
    const xs=[], zs=[];
    for (let i=0;i<r[0].length;i+=2) { xs.push(r[0][i]); zs.push(r[0][i+1]); }
    const height = id==="Z" ? Math.max(h,scene.index.get("Z")?.height||0) : h;
    return {left:Math.min(...xs)-8,right:Math.max(...xs)+8,north:Math.min(...zs)-8,south:Math.max(...zs)+8,top:height+7};
  });
  function floor(x,z,forCamera=false) {
    if (Math.hypot(x-start.x,z-start.z)<=5) return start.y;
    let ground=forCamera ? start.y : 19; // Keep the rotor above the trees and walkways.
    for (const r of roofs) {
      if (r.top>ground && x>=r.left && x<=r.right && z>=r.north && z<=r.south) ground=r.top;
    }
    return ground;
  }

  let {x,y,z}=start, yaw=PI/2, pitch=0, roll=0, elapsed=0;
  let forward=0, right=0, lift=0, turn=0, assist=true, home=null;
  let limit="", phase="spool";
  const rotor = () => smooth(0,1.6,elapsed);
  const approach = (from,to,k,dt) => from+(to-from)*(1-Math.exp(-k*dt));
  const angleTo = (a,b) => Math.atan2(Math.sin(b-a),Math.cos(b-a));

  function returnHome() {
    if (home) return;
    const range=Math.hypot(x-start.x,z-start.z);
    let level=y;
    // Climb straight up first if an intervening block is taller. Check the
    // full buffered footprint along the path, even on a slow rendering frame.
    if (range>5) {
      for (const r of roofs) {
        if (r.top<=level) continue;
        let lo=0, hi=1;
        for (const [p,q,min,max] of [[x,start.x,r.left,r.right],[z,start.z,r.north,r.south]]) {
          if (p===q) { if (p<min || p>max) hi=-1; continue; }
          const a=(min-p)/(q-p), b=(max-p)/(q-p);
          lo=Math.max(lo,Math.min(a,b));
          hi=Math.min(hi,Math.max(a,b));
        }
        if (lo<=hi) level=r.top+2;
      }
    }
    const heading=range>5 ? yaw+angleTo(yaw,Math.atan2(x-start.x,z-start.z)) : yaw;
    const depart=Math.max((level-y)/18,Math.abs(heading-yaw)/2.5,.35);
    const arrive=depart+(range>0 ? Math.max(.55,range/48) : 0);
    const stop=arrive+Math.max(.9,(level-start.y)/21,Math.abs(angleTo(heading,PI/2))/2.4);
    home={x,y,z,yaw,pitch,roll,heading,depart,arrive,stop,level,rotor:rotor(),t:0};
  }
  function autoLand(dt) {
    const a=home, t=a.t+=dt;
    const u=smooth(0,a.depart,t), v=t<a.arrive ? smooth(a.depart,a.arrive,t) : 1;
    const w=smooth(a.arrive,a.stop,t);
    x=a.x+(start.x-a.x)*v;
    z=a.z+(start.z-a.z)*v;
    y=a.y+(a.level-a.y)*u+(start.y-a.level)*w;
    yaw=a.yaw+(a.heading-a.yaw)*u+angleTo(a.heading,PI/2)*w;
    pitch=a.pitch*(1-u)-.098*Math.sin(v*PI);
    roll=a.roll*(1-u);
    phase=t>=a.stop+1 ? "parked" : t>=a.arrive ? "land" : "return";
    if (phase==="parked") { x=start.x; y=start.y; z=start.z; yaw=PI/2; pitch=roll=0; }
  }

  function fly(dt,axes) {
    elapsed+=dt;
    if (rotor()<1) return;
    // Start with a vertical climb past the teaching blocks. Either lift
    // direction immediately hands height control to the pilot.
    if (axes.lift || y>=41.95) assist=false;
    phase=assist ? "lift" : "manual";
    const length=Math.max(1,Math.hypot(axes.forward,axes.right));
    const gain=24*smooth(start.y+1,8,y)/length;
    forward=approach(forward,axes.forward*gain,4.1,dt);
    right=approach(right,axes.right*gain,4.1,dt);
    turn=approach(turn,axes.turn,7,dt);
    lift=approach(lift,assist ? Math.min(10,(42-y)*1.8) : axes.lift*11,5.6,dt);
    yaw-=turn*1.38*dt;
    const sin=Math.sin(yaw), cos=Math.cos(yaw);
    const dx=(cos*right-sin*forward)*dt, dz=(-cos*forward-sin*right)*dt;
    const min=floor(x,z);
    if (y+lift*dt<min) {
      if (min===start.y && axes.lift<0) { returnHome(); return; }
      if (axes.lift<0) limit="floor";
      lift=0;
    }
    if (y+lift*dt>ceiling) { y=ceiling; lift=0; limit="ceiling"; }
    y=Math.min(ceiling,Math.max(min,y+lift*dt));
    function clear(px,pz) {
      if (Math.hypot(px-cx,pz-cz)>boundary) { limit="edge"; return false; }
      if (y<floor(px,pz)) { limit="roof"; return false; }
      return true;
    }
    if (Math.abs(dx)>1e-6 && clear(x+dx,z)) x+=dx;
    if (Math.abs(dz)>1e-6 && clear(x,z+dz)) z+=dz;
    pitch=approach(pitch,-.14*forward/24,5,dt);
    roll=approach(roll,-.15*right/24-.105*turn,5,dt);
    if (y<start.y+.8 && axes.lift<0) returnHome();
  }

  function step(dt,axes) {
    const count=Math.max(1,Math.ceil(dt*60));
    limit="";
    for (let i=0;i<count;i++) {
      if (home) autoLand(dt/count);
      else fly(dt/count,axes);
    }
    const rotorSpeed=home ? home.rotor*(1-smooth(home.stop,home.stop+1,home.t)) : rotor();
    return {x,y,z,yaw,pitch,roll,rotorSpeed,phase,manual:true,limit,
      progress:home ? unit(home.t/(home.stop+1)) : 0};
  }
  return {step,returnHome, floor, get returning() { return !!home; }};
}
