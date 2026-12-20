// Cinderwing: Mesa Run - deterministic aircraft flight, rings, weather and landing simulation.
import { STEP, UNITS, RUN, RUNWAY, MISSIONS } from './config.js';
import { hash2 } from './world.js';

const TAU = Math.PI * 2;
const STALL_MPS = RUN.stallSpeedKt * UNITS.knotsToMps;
const OVERSPEED_MPS = RUN.overspeedKt * UNITS.knotsToMps;
const TAKEOFF_MPS = STALL_MPS * 1.12;
const LANDING_MAX_MPS = RUN.landingMaxSpeedKt * UNITS.knotsToMps;
const MAX_ROLL = 0.95;
const MIN_PITCH = -1.25;
const MAX_PITCH = 0.8;

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function wrapAngle(a) { return ((a + Math.PI) % TAU + TAU) % TAU - Math.PI; }

function missionOf(state) {
  return MISSIONS.find(m => m.id === state.missionId) || MISSIONS[0];
}

function emit(state, e) {
  state.events.push(e);
  if (state.events.length > 80) state.events.shift();
}

function addDamage(state, amount) {
  if (amount <= 0) return;
  state.damage = Math.min(100, state.damage + amount);
  state.score = Math.max(0, state.score - amount * RUN.scoreDamagePenalty);
}

function crash(state, reason) {
  if (state.crashed) return state;
  state.crashed = true;
  state.crashReason = reason;
  state.speed = 0;
  state.verticalSpeed = 0;
  state.throttle = 0;
  state.stalled = false;
  emit(state, { type: 'crash', reason });
  return state;
}

export function createAircraft(world, missionId) {
  const mission = MISSIONS.find(m => m.id === missionId) || MISSIONS[0];
  const state = {};
  return resetAircraft(state, world, mission.id);
}

export function resetAircraft(state, world, missionId) {
  const mission = MISSIONS.find(m => m.id === missionId) || MISSIONS[0];
  const st = RUNWAY.start;
  state.missionId = mission.id;
  state.pos = { x: st.x, y: st.y, z: st.z };
  state.yaw = st.heading || 0;
  state.pitch = 0;
  state.roll = 0;
  state.speed = st.speedKt ? st.speedKt * UNITS.knotsToMps : 0;
  state.throttle = 0.35;
  state.fuel = mission.fuelStart;
  state.fuelStart = mission.fuelStart;
  state.damage = 0;
  state.verticalSpeed = 0;
  state.onGround = true;
  state.gearDown = true;
  state.landed = false;
  state.crashed = false;
  state.crashReason = '';
  state.stalled = false;
  state.missionComplete = false;
  state.landedEarly = false;
  state.ringsPassed = 0;
  state.nextRing = 0;
  state.score = 0;
  state.raceTime = mission.raceTime;
  state.time = 0;
  state.events = [];
  state.trail = [];
  state.landingRoll = 0;
  state.landingRating = '';
  // internal bookkeeping
  state.timeUp = false;
  state.terrainY = 0;
  state.trailTimer = 0;
  state.gustBoost = 0;
  state.gustDirX = 0;
  state.gustDirZ = 0;
  state.lastGustSlot = -1;
  state.lastLightningSlot = -1;
  state.boundaryTimer = 0;
  state.fuelOut = false;
  state.landingBonusGiven = false;
  state.finishReported = false;
  state.flash = 0;
  state.shake = 0;
  if (world && world.rings) for (const r of world.rings) r.passed = false;
  return state;
}

function windAt(state, world, stormCell) {
  const w = world.weather || {};
  const g = w.gust || 0;
  const t = state.time;
  let wx = (w.windX || 0) + Math.sin(t * 0.83 + 1.7) * g * 0.55 + Math.sin(t * 2.1 + 0.4) * g * 0.25;
  let wz = (w.windZ || 0) + Math.cos(t * 0.67 + 0.3) * g * 0.55 + Math.sin(t * 1.9 + 2.2) * g * 0.25;
  wx += state.gustDirX * state.gustBoost;
  wz += state.gustDirZ * state.gustBoost;
  if (stormCell) {
    wx += Math.sin(t * 3.1 + stormCell.index) * g * 1.5 * stormCell.intensity;
    wz += Math.cos(t * 2.7 + stormCell.index * 1.7) * g * 1.5 * stormCell.intensity;
  }
  return [wx, wz];
}

export function stepFlight(state, input = {}, world, dt = STEP) {
  dt = clamp(dt || 0, 0, 0.05);
  if (!state || !world || dt <= 0) return state;
  const inp = {
    throttleDelta: input && typeof input.throttleDelta === 'number' ? clamp(input.throttleDelta, -1, 1) : 0,
    pitch: input && typeof input.pitch === 'number' ? clamp(input.pitch, -1, 1) : 0,
    roll: input && typeof input.roll === 'number' ? clamp(input.roll, -1, 1) : 0,
    yaw: input && typeof input.yaw === 'number' ? clamp(input.yaw, -1, 1) : 0,
    mouseSteer: !!(input && input.mouseSteer),
  };
  const mission = missionOf(state);
  const pos = state.pos;
  state.time += dt;
  state.flash = Math.max(0, state.flash - dt * 2.2);
  state.shake = Math.max(0, state.shake - dt * 1.8);
  state.gustBoost *= Math.exp(-dt * 1.1);

  // Trail: fade, prune and append periodically.
  for (const p of state.trail) p.life -= dt;
  while (state.trail.length && state.trail[0].life <= 0) state.trail.shift();
  if (!state.crashed && !state.landed) {
    state.trailTimer -= dt;
    if (state.trailTimer <= 0 && state.speed > 5) {
      state.trailTimer = 0.09;
      state.trail.push({ x: pos.x, y: pos.y, z: pos.z, life: 2.4 });
      if (state.trail.length > 80) state.trail.shift();
    }
  }

  if (state.crashed) {
    state.speed = Math.max(0, state.speed - 12 * dt);
    return state;
  }

  // ----- Rollout after a valid touchdown -----
  if (state.landed) {
    if (state.speed <= 0 && state.finishReported) return state;
    state.throttle = clamp(state.throttle + inp.throttleDelta * 1.4 * dt, 0, 1);
    state.landingRoll += state.speed * dt;
    const decel = 4.2 + state.speed * 0.09 + (1 - state.throttle) * 2.4;
    state.speed = Math.max(0, state.speed - decel * dt);
    const steerAuth = clamp(state.speed / 8, 0, 1);
    state.yaw += inp.yaw * RUN.yawRate * 0.55 * steerAuth * dt;
    if (inp.yaw === 0) state.yaw += wrapAngle(-state.yaw) * Math.min(1, dt * (state.speed < 12 ? 1.2 : 0.15));
    state.yaw = wrapAngle(state.yaw);
    state.roll += (0 - state.roll) * Math.min(1, dt * 4);
    state.pitch += (0 - state.pitch) * Math.min(1, dt * 4);
    pos.x += Math.sin(state.yaw) * state.speed * dt + (world.weather ? (world.weather.windX || 0) * 0.05 * dt * steerAuth : 0);
    pos.z += -Math.cos(state.yaw) * state.speed * dt;
    pos.y = 2.0;
    state.verticalSpeed = 0;
    state.onGround = true;
    state.terrainY = 0;
    if (Math.abs(pos.x) > RUNWAY.halfWidth - 0.5 || pos.z < RUNWAY.northThresholdZ || pos.z > RUNWAY.southThresholdZ) {
      if (state.speed > 4) { crash(state, 'Crashed - ran off the runway'); return state; }
      state.speed = 0;
    }
    if (state.speed <= 1.0) {
      state.speed = 0;
      if (!state.finishReported) {
        state.finishReported = true;
        const allRings = state.ringsPassed >= world.rings.length;
        if (allRings) {
          state.missionComplete = true;
          if (!state.landingBonusGiven) { state.score += RUN.scoreLandingBonus; state.landingBonusGiven = true; }
          emit(state, { type: 'complete', score: Math.round(state.score), rating: state.landingRating });
          emit(state, { type: 'landed', rating: state.landingRating, complete: true, roll: state.landingRoll });
        } else {
          state.landedEarly = true;
          emit(state, { type: 'landedEarly', ringsPassed: state.ringsPassed, rating: state.landingRating });
          emit(state, { type: 'landed', rating: state.landingRating, complete: false, roll: state.landingRoll });
        }
      }
    }
    return state;
  }

  // ----- Takeoff roll on the runway -----
  if (state.onGround) {
    state.throttle = clamp(state.throttle + inp.throttleDelta * 1.4 * dt, 0, 1);
    const thrust = state.fuel > 0 ? state.throttle * RUN.thrustAccel : 0;
    const drag = RUN.idleDrag + RUN.dragCoeff * state.speed * state.speed + 0.5 + (1 - state.throttle) * 0.6;
    state.speed = Math.max(0, state.speed + (thrust - drag) * dt);
    const steerAuth = clamp(state.speed / 10, 0, 1);
    state.yaw = wrapAngle(state.yaw + inp.yaw * RUN.yawRate * 0.6 * steerAuth * dt);
    pos.x += Math.sin(state.yaw) * state.speed * dt;
    pos.z += -Math.cos(state.yaw) * state.speed * dt;
    state.roll += (0 - state.roll) * Math.min(1, dt * 5);
    state.pitch += (0 - state.pitch) * Math.min(1, dt * 5);
    state.verticalSpeed = 0;
    state.stalled = false;
    state.terrainY = 0;
    const onStrip = Math.abs(pos.x) <= RUNWAY.halfWidth && pos.z >= RUNWAY.northThresholdZ && pos.z <= RUNWAY.southThresholdZ;
    if (!onStrip) {
      if (state.speed > 25) { crash(state, 'Veered off the runway'); return state; }
      pos.x = clamp(pos.x, -RUNWAY.halfWidth, RUNWAY.halfWidth);
      pos.z = clamp(pos.z, RUNWAY.northThresholdZ, RUNWAY.southThresholdZ);
      state.speed = 0;
    }
    // Fuel burn
    state.fuel = Math.max(0, state.fuel - (RUN.fuelBurnBase + state.throttle * RUN.fuelBurnThrottle) * dt);
    if (state.fuel <= 0 && !state.fuelOut) { state.fuelOut = true; emit(state, { type: 'fuelOut' }); }
    // Rotate
    if (state.speed >= TAKEOFF_MPS && (inp.pitch > 0.15 || state.speed >= STALL_MPS * 1.35)) {
      state.onGround = false;
      state.pitch = 0.12;
      state.verticalSpeed = 2.0;
      pos.y += 0.15;
      emit(state, { type: 'takeoff', speedKt: state.speed * UNITS.mpsToKnots });
    }
    return state;
  }

  // ----- Free flight -----
  state.throttle = clamp(state.throttle + inp.throttleDelta * 1.4 * dt, 0, 1);
  const stall = state.speed < STALL_MPS;
  state.stalled = stall;
  const authority = stall ? 0.32 : clamp((state.speed - STALL_MPS * 0.82) / (STALL_MPS * 0.45), 0.45, 1);

  // Attitude controls
  if (stall) {
    state.roll += (0 - state.roll) * Math.min(1, dt * 2.4);
    state.pitch -= 0.9 * dt;
  } else {
    if (inp.roll !== 0) state.roll += inp.roll * RUN.rollRate * authority * dt;
    else state.roll += (0 - state.roll) * Math.min(1, dt * 0.85);
    if (inp.pitch !== 0) state.pitch += inp.pitch * RUN.pitchRate * authority * dt;
    else state.pitch += (0.015 - state.pitch) * Math.min(1, dt * 0.5);
  }
  state.roll = clamp(state.roll, -MAX_ROLL, MAX_ROLL);
  state.pitch = clamp(state.pitch, MIN_PITCH, MAX_PITCH);

  // Bank-to-turn + rudder
  const bankTurn = Math.tan(clamp(state.roll, -1.2, 1.2)) * RUN.gravity * 1.15 / Math.max(state.speed, 18);
  state.yaw = wrapAngle(state.yaw + (bankTurn * (stall ? 0.35 : 1) + inp.yaw * RUN.yawRate * authority) * dt);

  // Vertical speed follows pitch; stalls sink.
  let vsTarget = state.speed * Math.sin(state.pitch) * (stall ? 0.5 : 1);
  vsTarget = clamp(vsTarget, -120, 90);
  state.verticalSpeed += (vsTarget - state.verticalSpeed) * Math.min(1, dt * 3.2);
  if (stall) state.verticalSpeed -= RUN.gravity * 0.55 * dt;

  // Thrust, drag, gravity along the flight path
  const thrust = state.fuel > 0 ? state.throttle * RUN.thrustAccel : 0;
  const drag = RUN.idleDrag + RUN.dragCoeff * state.speed * state.speed + (state.gearDown ? 0.35 : 0);
  state.speed = Math.max(0, state.speed + (thrust - drag - RUN.gravity * Math.sin(state.pitch)) * dt);

  // Fuel
  state.fuel = Math.max(0, state.fuel - (RUN.fuelBurnBase + state.throttle * RUN.fuelBurnThrottle) * dt);
  if (state.fuel <= 0 && !state.fuelOut) { state.fuelOut = true; emit(state, { type: 'fuelOut' }); }

  // Race clock
  if (!state.timeUp) state.raceTime = Math.max(0, state.raceTime - dt);

  // Gusts for canyon/storm missions (deterministic slots)
  const hasGusts = world.missionId === 'canyon' || world.missionId === 'storm' || (world.weather && world.weather.gust > 3);
  if (hasGusts) {
    const gslot = Math.floor(state.time / 3.4);
    if (gslot !== state.lastGustSlot) {
      state.lastGustSlot = gslot;
      const h = hash2(gslot + 7, 91, (world.seed | 0) & 0xffff);
      if (h < 0.55) {
        const ang = hash2(gslot + 13, 57, (world.seed | 0) & 0xffff) * TAU;
        const strength = (world.weather.gust || 0) * (1.4 + h * 1.5);
        state.gustBoost = strength;
        state.gustDirX = Math.cos(ang);
        state.gustDirZ = Math.sin(ang);
        emit(state, { type: 'gust', strength, dirX: state.gustDirX, dirZ: state.gustDirZ });
      }
    }
  }

  // Storm cells: turbulence + deterministic lightning
  let stormCell = null;
  if (world.stormCells && world.stormCells.length) {
    for (const c of world.stormCells) {
      if (pos.y < c.base - 80 || pos.y > c.top + 120) continue;
      const ex = (pos.x - c.x) / c.rx, ez = (pos.z - c.z) / c.rz;
      if (ex * ex + ez * ez < 1) { stormCell = c; break; }
    }
    if (stormCell) {
      const slot = Math.floor(state.time * 1.25);
      if (slot !== state.lastLightningSlot) {
        state.lastLightningSlot = slot;
        const h = hash2(slot + 1, stormCell.index + 3, (stormCell.seed | 0) & 0xffff);
        if (h < 0.10 + stormCell.intensity * 0.14) {
          addDamage(state, 12);
          state.flash = 1;
          state.shake = 1;
          emit(state, { type: 'lightning', x: pos.x, y: pos.y, z: pos.z, cell: stormCell.index, intensity: stormCell.intensity });
          if (state.damage >= 100) { crash(state, 'Struck by lightning'); return state; }
        }
      }
    }
  }

  // Move through the air + wind drift
  const [wx, wz] = windAt(state, world, stormCell);
  const fx = Math.sin(state.yaw), fz = -Math.cos(state.yaw);
  pos.x += (fx * state.speed + wx * 0.6) * dt;
  pos.z += (fz * state.speed + wz * 0.6) * dt;
  pos.y += state.verticalSpeed * dt;

  // World bounds push-back
  const b = world.bounds;
  state.boundaryTimer -= dt;
  let out = false;
  if (pos.x < b.minX) { pos.x = b.minX; out = true; } else if (pos.x > b.maxX) { pos.x = b.maxX; out = true; }
  if (pos.z < b.minZ) { pos.z = b.minZ; out = true; } else if (pos.z > b.maxZ) { pos.z = b.maxZ; out = true; }
  if (pos.y > b.maxY) { pos.y = b.maxY; state.verticalSpeed = Math.min(0, state.verticalSpeed); out = true; }
  if (out) {
    state.speed *= Math.max(0, 1 - 0.6 * dt);
    if (state.boundaryTimer <= 0) {
      state.boundaryTimer = 1.6;
      emit(state, { type: 'boundary', x: pos.x, z: pos.z });
    }
  }

  // Rings
  if (state.nextRing < world.rings.length) {
    const ring = world.rings[state.nextRing];
    const dx = pos.x - ring.x, dy = pos.y - ring.y, dz = pos.z - ring.z;
    const rr = ring.r || mission.ringRadius;
    if (dx * dx + dy * dy + dz * dz <= rr * rr) {
      ring.passed = true;
      state.ringsPassed++;
      state.nextRing++;
      state.score += RUN.scoreRing;
      if (!state.timeUp) state.raceTime += mission.ringTimeBonus;
      emit(state, { type: 'ring', index: ring.index, ringsPassed: state.ringsPassed, bonus: state.timeUp ? 0 : mission.ringTimeBonus });
      if (state.nextRing >= world.rings.length) emit(state, { type: 'allRings', time: state.time });
    }
  }
  if (!state.timeUp && state.raceTime <= 0) {
    state.timeUp = true;
    emit(state, { type: 'timeUp' });
  }

  // Overspeed damage
  if (state.speed > OVERSPEED_MPS) {
    addDamage(state, RUN.overspeedDamagePerSec * dt * (1 + (state.speed - OVERSPEED_MPS) * 0.05));
    if (state.damage >= 100) { crash(state, 'Overspeed structural failure'); return state; }
  }

  // Hazards (mesas, spires, tower, canyon walls)
  if (world.hazards) {
    for (const h of world.hazards) {
      if (pos.y >= h.height + 1.2) continue;
      const dx = pos.x - h.x, dz = pos.z - h.z;
      const rr = h.radius + 2.5;
      if (dx * dx + dz * dz < rr * rr) {
        const reason = h.type === 'tower' ? 'Hit a tower' : h.type === 'canyonWall' ? 'Hit a canyon wall' : h.type === 'spire' ? 'Hit a spire' : 'Hit a mesa';
        crash(state, reason);
        return state;
      }
    }
  }

  // Ground / runway contact
  state.terrainY = world.sampleHeight ? world.sampleHeight(pos.x, pos.z) : 0;
  const surf = state.terrainY;
  const inRunwayX = Math.abs(pos.x) <= RUNWAY.halfWidth;
  const pastNorth = pos.z < RUNWAY.northThresholdZ && pos.z > RUNWAY.northThresholdZ - 600;
  if (pos.y <= surf + 1.8) {
    const onRunway = inRunwayX && pos.z >= RUNWAY.northThresholdZ && pos.z <= RUNWAY.southThresholdZ;
    if (onRunway) {
      const hdgErrDeg = Math.abs(wrapAngle(state.yaw)) * 180 / Math.PI;
      const rollDegT = Math.abs(state.roll) * 180 / Math.PI;
      const kt = state.speed * UNITS.mpsToKnots;
      let reason = '';
      if (!state.gearDown || hdgErrDeg > RUN.landingMaxHeadingDeg || rollDegT > RUN.landingMaxRollDeg) reason = 'Crashed - bad attitude';
      else if (kt > RUN.landingMaxSpeedKt) reason = 'Crashed - too fast';
      else if (state.verticalSpeed < -RUN.landingMaxDescent - 0.01) reason = 'Crashed - hard landing';
      if (reason) {
        pos.y = surf + 1.2;
        crash(state, reason);
        return state;
      }
      const vsT = state.verticalSpeed;
      const q = (kt <= RUN.landingMaxSpeedKt * 0.9 ? 1 : 0) + (vsT >= -3.0 ? 1 : 0) + (rollDegT <= 5 ? 1 : 0) + (hdgErrDeg <= 7 ? 1 : 0);
      state.landingRating = q >= 4 ? 'Smooth' : q >= 2 ? 'Good' : 'Bumpy';
      state.landed = true;
      state.onGround = true;
      state.roll = 0;
      state.pitch = 0;
      state.verticalSpeed = 0;
      state.stalled = false;
      pos.y = 2.0;
      state.yaw = wrapAngle(state.yaw);
      state.landingRoll = 0;
      emit(state, { type: 'touchdown', rating: state.landingRating, speedKt: kt, vs: vsT });
      return state;
    }
    if (inRunwayX && pastNorth && state.verticalSpeed < -0.3 && state.gearDown) {
      crash(state, 'Overshot the runway');
      return state;
    }
    if (state.stalled) crash(state, 'Stalled into the desert');
    else if (state.fuel <= 0) crash(state, 'Out of fuel');
    else crash(state, 'Terrain impact');
    return state;
  }
  // Low approach past the runway's north end while descending: overshot.
  if (inRunwayX && pastNorth && state.gearDown && state.verticalSpeed < -0.4 && pos.y < surf + 4) {
    crash(state, 'Overshot the runway');
    return state;
  }
  if (pastNorth && state.gearDown && state.verticalSpeed < -0.3 && pos.y <= surf + 1.8) {
    crash(state, 'Overshot the runway');
    return state;
  }
  return state;
}

export function computeFlightMetrics(state) {
  const speedMs = state.speed || 0;
  const speedKt = speedMs * UNITS.mpsToKnots;
  const altM = state.pos.y;
  const terrain = state.terrainY || 0;
  const fuelStart = state.fuelStart || 100;
  const fuelPct = clamp((state.fuel / fuelStart) * 100, 0, 100);
  const headingDeg = (((state.yaw * 180) / Math.PI) % 360 + 360) % 360;
  const flying = !state.onGround && !state.crashed && !state.landed;
  const stall = !!state.stalled || (flying && speedKt < RUN.stallSpeedKt);
  return {
    speedKt,
    speedMs,
    altM,
    altFt: altM * UNITS.metersToFeet,
    aglM: Math.max(0, altM - terrain),
    vsMps: state.verticalSpeed,
    vsFpm: state.verticalSpeed * UNITS.metersToFeet * 60,
    headingDeg,
    pitchDeg: (state.pitch * 180) / Math.PI,
    rollDeg: (state.roll * 180) / Math.PI,
    throttlePct: state.throttle * 100,
    fuelPct,
    damagePct: state.damage,
    stall,
    overspeed: speedKt > RUN.overspeedKt,
    lowFuel: fuelPct < 20,
    gearDown: state.gearDown,
    onGround: state.onGround,
    time: state.time,
    raceTime: state.raceTime,
    nextRing: state.nextRing,
    ringsPassed: state.ringsPassed,
    score: Math.max(0, Math.round(state.score)),
  };
}

export function autopilotAssist(state, world, targetX, targetZ, targetAlt) {
  const pos = state.pos;
  if (state.onGround && !state.landed) {
    return {
      throttleDelta: 1,
      pitch: state.speed >= TAKEOFF_MPS ? 1 : 0,
      roll: 0,
      yaw: clamp(-wrapAngle(state.yaw) * 2.5, -1, 1),
      mouseSteer: false,
    };
  }
  let ax = targetX, az = targetZ;
  // Far from the target, intercept the line from the previous ring and fly it outbound.
  if (world && world.missionId === 'canyon' && world.rings && state.nextRing > 0 && state.nextRing <= world.rings.length) {
    const prev = world.rings[state.nextRing - 1];
    const segX = targetX - prev.x, segZ = targetZ - prev.z, segL = Math.hypot(segX, segZ);
    if (prev && segL > 1 && Math.hypot(targetX - pos.x, targetZ - pos.z) > 170) {
      const ux = segX / segL, uz = segZ / segL;
      const along = clamp((pos.x - prev.x) * ux + (pos.z - prev.z) * uz + 110, 0, segL - 30);
      ax = prev.x + ux * along;
      az = prev.z + uz * along;
    }
  }
  const dx = ax - pos.x, dz = az - pos.z, d = Math.hypot(dx, dz);
  const bearing = Math.atan2(dx, -dz);
  const err = wrapAngle(bearing - state.yaw);
  const v = Math.max(state.speed, 20);
  // Bank toward the target heading; roll out and extend if the turn circle would miss a near target.
  let targetRoll = clamp(err * 2.1, -0.88, 0.88);
  if (Math.abs(err) > Math.PI / 2 && d < 150) targetRoll = 0;
  else if (Math.abs(err) > Math.PI / 2) targetRoll = Math.sign(err) * 0.88;
  const rollIn = clamp((targetRoll - state.roll) * 2.6, -1, 1);
  const altErr = targetAlt - pos.y;
  const targetVs = clamp(altErr * 0.6, -8, 16);
  const targetPitch = clamp(Math.asin(clamp(targetVs / v, -0.48, 0.52)), -0.55, 0.56);
  const pitchIn = clamp((targetPitch - state.pitch) * 3.2 + (targetVs - state.verticalSpeed) * 0.1, -1, 1);
  const targetSpeed = 72 * UNITS.knotsToMps;
  const thrIn = clamp((targetSpeed - state.speed) * 0.35 + (altErr > 10 ? 0.7 : 0), -1, 1);
  return { throttleDelta: thrIn, pitch: pitchIn, roll: rollIn, yaw: 0, mouseSteer: false };
}
