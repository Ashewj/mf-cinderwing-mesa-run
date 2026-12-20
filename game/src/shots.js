// Cinderwing: Mesa Run - deterministic staged frames built from real simulation steps.
import { MISSIONS, STEP, RUN } from './config.js';
import { createWorld } from './world.js';
import { createAircraft, stepFlight, autopilotAssist } from './flight.js';

const SHOT_SPECS = {
  cover: { missionId: 'ring', seed: 1 },
  rings: { missionId: 'ring', seed: 2 },
  canyon: { missionId: 'canyon', seed: 3 },
  landing: { missionId: 'ring', seed: 4 },
};

const STEPS = 52;

function setProgress(world, ac, mission, passed, damage, elapsed, fuel) {
  const total = world.rings.length;
  for (let i = 0; i < total; i++) world.rings[i].passed = i < passed;
  ac.ringsPassed = Math.min(passed, total);
  ac.nextRing = Math.min(passed, total);
  ac.damage = damage;
  ac.score = passed * RUN.scoreRing - damage * RUN.scoreDamagePenalty;
  ac.fuel = fuel;
  ac.time = elapsed;
  ac.raceTime = mission.raceTime + passed * mission.ringTimeBonus - elapsed;
  ac.lastGustSlot = -1;
  ac.lastLightningSlot = -1;
  ac.timeUp = false;
}

function runSteps(ac, world, steps, targetX, targetZ, targetAlt) {
  for (let i = 0; i < steps; i++) {
    const input = autopilotAssist(ac, world, targetX, targetZ, targetAlt);
    stepFlight(ac, input, world, STEP);
    if (ac.crashed || ac.landed) break;
  }
}

function resetView(view) {
  if (!view) return;
  if (view.camera) view.camera.init = false;
  if (Array.isArray(view.particles)) view.particles.length = 0;
  view.lastT = null;
  view.flash = 0;
  view.shake = 0;
  view.bolt = null;
}

export function stageShot(name, game, view) {
  const spec = SHOT_SPECS[name];
  if (!spec || !game) return false;
  const mission = MISSIONS.find(m => m.id === spec.missionId) || MISSIONS[0];
  const world = createWorld(mission.id, spec.seed);
  const ac = createAircraft(world, mission.id);
  ac.onGround = false;

  game.world = world;
  game.aircraft = ac;
  game.mission = mission;
  game.missionId = mission.id;
  game.seed = spec.seed;
  game.shot = name;
  game.selectedMission = Math.max(0, MISSIONS.indexOf(mission));
  game.shotMode = true;
  game.phase = 'flying';
  game.time = 0;

  const pos = ac.pos;
  let tx = 0, tz = 0, alt = 50;

  if (name === 'cover') {
    // South-east of the strip looking north-west past ring 0: runway, tower and framing mesas in view.
    pos.x = 180; pos.y = 55.5; pos.z = 540;
    ac.yaw = -0.76; ac.pitch = 0.01; ac.roll = -0.04;
    ac.speed = 55.8; ac.throttle = 0.5; ac.verticalSpeed = 0.4; ac.gearDown = false;
    setProgress(world, ac, mission, 0, 0, 0, 86.2);
    tx = pos.x - 210; tz = pos.z - 250; alt = 56.4;
  } else if (name === 'rings') {
    // Mid-circuit turn toward the fourth ring; the fifth waits beyond it.
    pos.x = -86; pos.y = 163; pos.z = -386;
    ac.yaw = 0.33; ac.pitch = 0.04; ac.roll = 0.28;
    ac.speed = 55.5; ac.throttle = 0.62; ac.verticalSpeed = 1.0; ac.gearDown = false;
    setProgress(world, ac, mission, 3, 4, 19, 75.4);
    tx = world.rings[3].x; tz = world.rings[3].z; alt = 172;
  } else if (name === 'canyon') {
    // Inside the slot, turning back south toward the third beacon framed in the gap.
    pos.x = -28; pos.y = 39.2; pos.z = -900;
    ac.yaw = Math.PI - 0.027; ac.pitch = 0.01; ac.roll = 0;
    ac.speed = 47.5; ac.throttle = 0.38; ac.verticalSpeed = 0; ac.gearDown = false;
    setProgress(world, ac, mission, 2, 8, 22, 64.8);
    tx = world.rings[2].x; tz = world.rings[2].z; alt = 40;
  } else if (name === 'landing') {
    // Final approach from the south threshold, gear down, all rings cleared.
    pos.x = 0; pos.y = 51.5; pos.z = 840;
    ac.yaw = 0; ac.pitch = 0.018; ac.roll = 0;
    ac.speed = 42.4; ac.throttle = 0.34; ac.verticalSpeed = 0.8; ac.gearDown = true;
    setProgress(world, ac, mission, 8, 0, 52, 31.6);
    tx = 0; tz = pos.z - 520; alt = 53.4;
  }

  runSteps(ac, world, STEPS, tx, tz, alt);

  // Keep only the real post-step state; phase stays flying for the staged frame.
  game.phase = 'flying';
  game.time = ac.time;
  resetView(view);
  return true;
}
