// Cinderwing: Mesa Run - browser boot, fixed-step flight loop, mission and pause flow.
import { MISSIONS, MISSION_RING, STEP, FIELD } from './config.js';
import { createWorld } from './world.js';
import { createAircraft, stepFlight } from './flight.js';
import { createInput } from './input.js';
import { createView, renderGame } from './render.js';
import { drawHud, drawOverlay } from './hud.js';
import { stageShot } from './shots.js';

const SHOT_MISSIONS = { cover: 'ring', rings: 'ring', canyon: 'canyon', landing: 'ring' };
const SHOT_SEEDS = { cover: 1, rings: 2, canyon: 3, landing: 4 };
// Keep in sync with the mission card grid drawn by hud.js.
const CARD = { x: 95, y: 192, w: 346, h: 276, gap: 26 };

function cardAt(x, y) {
  if (y < CARD.y || y > CARD.y + CARD.h) return -1;
  for (let i = 0; i < MISSIONS.length; i++) {
    const cx = CARD.x + i * (CARD.w + CARD.gap);
    if (x >= cx && x <= cx + CARD.w) return i;
  }
  return -1;
}

function resetView(view) {
  if (!view) return;
  if (Array.isArray(view.particles)) view.particles.length = 0;
  if (view.camera) view.camera.init = false;
  view.scene = null;
  view.worldRef = null;
  view.clouds = null;
  view.lastT = null;
  view.bolt = null;
  view.flash = 0;
  view.shake = 0;
  if (view.timers) view.timers.crash = view.timers.dust = view.timers.damage = 0;
}

function boot() {
  const canvas = document.getElementById('game');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (canvas.width !== FIELD.width) canvas.width = FIELD.width;
  if (canvas.height !== FIELD.height) canvas.height = FIELD.height;

  const params = new URLSearchParams(window.location.search);
  const requestedShot = params.get('shot') || '';
  const shot = Object.prototype.hasOwnProperty.call(SHOT_MISSIONS, requestedShot) ? requestedShot : '';
  const seedRaw = parseInt(params.get('seed'), 10);
  const seedParam = Number.isFinite(seedRaw) ? seedRaw : null;
  let mission = MISSION_RING;
  if (shot && SHOT_MISSIONS[shot] === 'canyon') {
    mission = MISSIONS.find(m => m.id === 'canyon') || mission;
  }
  const seed = seedParam != null ? seedParam : (shot ? SHOT_SEEDS[shot] : mission.seed);
  const world = createWorld(mission.id, seed);
  const aircraft = createAircraft(world, mission.id);
  const view = createView();
  const input = createInput(canvas);
  const game = {
    world, aircraft, mission, missionId: mission.id, seed, shot,
    phase: 'menu', time: 0, selectedMission: 0, shotMode: false,
  };

  if (shot) {
    stageShot(shot, game, view);
    game.shotMode = true;
    game.phase = 'flying';
  }

  function renderNow() {
    ctx.clearRect(0, 0, FIELD.width, FIELD.height);
    renderGame(ctx, game, view);
    drawHud(ctx, game, view);
    drawOverlay(ctx, game, view);
  }

  function startMission(index) {
    const idx = Math.max(0, Math.min(MISSIONS.length - 1, index | 0));
    const m = MISSIONS[idx];
    const w = createWorld(m.id, m.seed);
    const ac = createAircraft(w, m.id);
    game.world = w;
    game.aircraft = ac;
    game.mission = m;
    game.missionId = m.id;
    game.seed = m.seed;
    game.shot = '';
    game.shotMode = false;
    game.phase = 'flying';
    game.selectedMission = idx;
    game.time = 0;
    resetView(view);
  }

  function syncPhase() {
    const ac = game.aircraft;
    if (ac.crashed) game.phase = 'crashed';
    else if (ac.missionComplete) game.phase = 'complete';
    else if (ac.landedEarly) game.phase = 'landedEarly';
  }

  let navHeld = false;
  function handleMeta() {
    if (game.phase === 'menu') {
      const keys = input.keys;
      const left = !!(keys && keys.has('ArrowLeft'));
      const right = !!(keys && keys.has('ArrowRight'));
      if (left || right) {
        if (!navHeld) {
          const n = MISSIONS.length;
          game.selectedMission = (game.selectedMission + (right ? 1 : n - 1)) % n;
          navHeld = true;
        }
      } else {
        navHeld = false;
      }
      if (input.missionPressed) { startMission(input.missionIndex); return; }
      if (input.enterPressed) { startMission(game.selectedMission); return; }
      for (const c of input.consumeClicks()) {
        const idx = cardAt(c.x, c.y);
        if (idx >= 0) { startMission(idx); return; }
      }
      return;
    }
    if (game.phase === 'flying') {
      if (input.missionPressed) { startMission(input.missionIndex); return; }
      if (input.restartPressed) { startMission(game.selectedMission); return; }
      if (input.pausePressed) { game.phase = 'paused'; return; }
      return;
    }
    if (game.phase === 'paused') {
      if (input.missionPressed) { startMission(input.missionIndex); return; }
      if (input.restartPressed) { startMission(game.selectedMission); return; }
      if (input.pausePressed) game.phase = 'flying';
      return;
    }
    // complete / crashed / landedEarly
    if (input.missionPressed) { startMission(input.missionIndex); return; }
    if (input.restartPressed) { startMission(game.selectedMission); }
  }

  let acc = 0;
  function frame(now) {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (!game.shotMode) {
      handleMeta();
      if (game.phase === 'flying') {
        acc = Math.min(acc + dt, 0.1);
        let steps = 0;
        while (acc >= STEP && steps < 4 && game.phase === 'flying') {
          stepFlight(game.aircraft, input, game.world, STEP);
          game.time += STEP;
          acc -= STEP;
          steps++;
          syncPhase();
        }
        if (acc >= STEP) acc = 0;
      } else {
        acc = 0;
      }
    } else {
      acc = 0;
    }
    input.endFrame();
    renderNow();
    window.requestAnimationFrame(frame);
  }

  renderNow();
  let last = performance.now();
  window.requestAnimationFrame(frame);
}

if (typeof document !== 'undefined') boot();
