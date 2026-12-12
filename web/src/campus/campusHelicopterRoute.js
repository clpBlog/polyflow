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
