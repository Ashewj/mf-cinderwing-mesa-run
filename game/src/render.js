// Cinderwing: Mesa Run - procedural 3D scene renderer (Canvas 2D only, no DOM at import time).
import { FIELD, RUNWAY, COLORS } from './config.js';
import { hash2, mulberry32 } from './world.js';

const W = FIELD.width, H = FIELD.height, CX = W / 2, CY = H / 2;
const FOCAL = 735, NEAR = 0.55, TAU = Math.PI * 2;
const FOG_STEP = 0.065, FOG_MAX = 8;
const SUN_DAY = norm3([-0.42, 0.22, -1]);
const SUN_DUSK = norm3([-0.30, 0.10, -1]);
const LIGHT_DIR = norm3([-0.35, 0.8, -0.45]);

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
function smooth(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
function norm3(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

// ---------- colour helpers ----------
const RGB_CACHE = new Map();
function rgbOf(hex) {
  if (Array.isArray(hex)) return hex;
  let c = RGB_CACHE.get(hex);
  if (!c) {
    let h = hex.charAt(0) === '#' ? hex.slice(1) : hex;
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16) || 0;
    c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    RGB_CACHE.set(hex, c);
  }
  return c;
}
function css(rgb, a = 1) {
  const r = clamp(Math.round(rgb[0]), 0, 255), g = clamp(Math.round(rgb[1]), 0, 255), b = clamp(Math.round(rgb[2]), 0, 255);
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${Math.round(a * 1000) / 1000})`;
}
function mixRgb(a, b, t) {
  const A = rgbOf(a), B = rgbOf(b);
  return [lerp(A[0], B[0], t), lerp(A[1], B[1], t), lerp(A[2], B[2], t)];
}
function mix(a, b, t, alpha = 1) { return css(mixRgb(a, b, t), alpha); }
function litRgb(rgb, f, warm = 0) {
  return [clamp(rgb[0] * f + warm, 0, 255), clamp(rgb[1] * f + warm * 0.45, 0, 255), clamp(rgb[2] * f, 0, 255)];
}
const TONE_CACHE = new Map();
function tone(hex, f, a = 1) {
  const key = hex + '|' + Math.round(f * 24) + '|' + Math.round(a * 100);
  let v = TONE_CACHE.get(key);
  if (!v) { v = css(litRgb(rgbOf(hex), f), a); TONE_CACHE.set(key, v); }
  return v;
}

// ---------- view state ----------
export function createView() {
  return {
    particles: [], time: 0, clock: 0, shake: 0, flash: 0,
    rand: mulberry32(0x51f15e), rng: mulberry32(0x1337c0de),
    camera: { init: false, x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, yaw: 0 },
    sprites: {}, seenEvents: new WeakSet(), worldRef: null, scene: null, clouds: null,
    lastT: null, bolt: null, horizonY: CY, horizonTilt: 0,
    timers: { crash: 0, dust: 0, damage: 0 },
  };
}

function ensureScene(view, world) {
  if (view.scene && view.worldRef === world) return view.scene;
  const c = world.colors || COLORS;
  const dusk = world.palette === 'dusk';
  const fogRgb = dusk ? mixRgb(c.haze, c.sand, 0.22) : mixRgb(c.skyHorizon, c.haze, 0.5);
  const faces = [];
  const scene = {
    world, faces, fogRgb, sunDir: dusk ? SUN_DUSK : SUN_DAY, heightCache: new Map(),
    rings: orientRings(world, c), groundCols: new Map(), ridgeSeed: (world.seed || 0) & 0xffff,
  };

  function pushFace(pts, normal, baseRgb, edge) {
    let cx = 0, cy = 0, cz = 0;
    for (const p of pts) { cx += p[0]; cy += p[1]; cz += p[2]; }
    cx /= pts.length; cy /= pts.length; cz /= pts.length;
    let rad = 0;
    for (const p of pts) rad = Math.max(rad, Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz));
    faces.push({ pts, n: normal, c: [cx, cy, cz], rad, base: baseRgb, fills: new Array(FOG_MAX + 1), edge: edge !== false });
  }
  function addBox(x0, x1, y0, y1, z0, z1, colorHex, bump = 1) {
    const col = rgbOf(colorHex);
    const P = [
      [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], 1.08 * bump,
      [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], 0.95 * bump,
      [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], 0.78 * bump,
      [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], 0.82 * bump,
      [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], 0.7 * bump,
    ];
    for (let i = 0; i < P.length; i += 3) pushFace(P[i], P[i + 1], litRgb(col, P[i + 2]), false);
  }

  for (const rock of world.mesas || []) for (const f of rock.faces) pushFace(f.points, f.normal, litRgb(rgbOf(f.color), 0.6 + f.shade * 0.5, 4), true);
  for (const rock of world.spires || []) for (const f of rock.faces) pushFace(f.points, f.normal, litRgb(rgbOf(f.color), 0.6 + f.shade * 0.5, 4), true);
  for (const wall of world.canyonWalls || []) for (const f of wall.faces) pushFace(f.points, f.normal, litRgb(rgbOf(f.color), 0.6 + f.shade * 0.5, 4), true);

  // Control tower: concrete shaft, glass cab, roof slab and antenna mast.
  const tw = world.tower || { x: 62, z: -380, baseW: 8, baseH: 20, cabW: 13, cabH: 7, mastH: 11, height: 38 };
  const bx0 = tw.x - tw.baseW / 2, bx1 = tw.x + tw.baseW / 2, bz0 = tw.z - tw.baseW / 2, bz1 = tw.z + tw.baseW / 2;
  const cabZ0 = tw.z - tw.cabW / 2, cabZ1 = tw.z + tw.cabW / 2, cabX0 = tw.x - tw.cabW / 2, cabX1 = tw.x + tw.cabW / 2;
  const yBase = tw.baseH, yCab = yBase + tw.cabH, yRoof = yCab + 1.3;
  addBox(bx0, bx1, 0, yBase, bz0, bz1, c.tower, 1.0);
  addBox(bx0 - 0.7, bx1 + 0.7, yBase - 1.3, yBase + 0.2, bz0 - 0.7, bz1 + 0.7, mix(c.tower, '#2a2c34', 0.35), 0.95);
  addBox(cabX0, cabX1, yBase + 0.2, yCab, cabZ0, cabZ1, mix(c.towerCab, c.hudCyan, 0.34), 1.08);
  addBox(cabX0 - 1.1, cabX1 + 1.1, yCab, yRoof, cabZ0 - 1.1, cabZ1 + 1.1, mix(c.tower, '#30323a', 0.4), 0.95);
  // Window mullions on the south-facing glass wall.
  for (let k = -1; k <= 1; k++) {
    const mx = tw.x + k * (tw.cabW / 3.2), mw = 0.55;
    pushFace([[mx - mw, yBase + 0.2, cabZ1 + 0.08], [mx + mw, yBase + 0.2, cabZ1 + 0.08], [mx + mw, yCab, cabZ1 + 0.08], [mx - mw, yCab, cabZ1 + 0.08]], [0, 0, 1], litRgb(rgbOf(c.towerCab), 0.6), false);
  }
  const my0 = yRoof, my1 = my0 + (tw.mastH || 11) - 1.3;
  addBox(tw.x - 0.5, tw.x + 0.5, my0, my1, tw.z - 0.5, tw.z + 0.5, c.tower, 1.05);
  addBox(tw.x - 0.28, tw.x + 0.28, my1 - 0.3, my1 + 1.0, tw.z - 0.28, tw.z + 0.28, '#d9d4cc', 1.1);
  addBox(tw.x - 1.0, tw.x + 1.0, yBase + 3.0, yBase + 3.7, bz1, bz1 + 0.3, mix(c.towerCab, c.hudCyan, 0.45), 1.15);

  // Clouds (at infinity, deterministic from seed).
  const crng = mulberry32(((world.seed | 0) ^ 0x51c10d) >>> 0);
  const clouds = [];
  for (let i = 0; i < 15; i++) {
    const az = -2.75 + crng() * 5.8;
    const el = 0.045 + Math.pow(crng(), 1.5) * 0.3;
    const ce = Math.cos(el);
    clouds.push({
      dir: [Math.sin(az) * ce, Math.sin(el), -Math.cos(az) * ce],
      size: 0.09 + crng() * 0.13, stretch: 2.0 + crng() * 1.8, alpha: 0.34 + crng() * 0.3, seed: (crng() * 1e9) | 0,
    });
  }
  view.clouds = clouds;
  view.worldRef = world; view.scene = scene;
  return scene;
}

function orientRings(world, c) {
  const rings = world.rings || [];
  const start = { x: RUNWAY.start.x, z: RUNWAY.start.z };
  return rings.map((r, i) => {
    const prev = i > 0 ? rings[i - 1] : start;
    const nextR = i < rings.length - 1 ? rings[i + 1] : null;
    let ix = r.x - prev.x, iz = r.z - prev.z;
    const il = Math.hypot(ix, iz) || 1; ix /= il; iz /= il;
    let dx = ix, dz = iz;
    if (nextR) {
      let ox = nextR.x - r.x, oz = nextR.z - r.z;
      const ol = Math.hypot(ox, oz) || 1; ox /= ol; oz /= ol;
      if (ox * ix + oz * iz > 0.25) { dx = ix + ox; dz = iz + oz; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
    }
    const yaw = Math.atan2(dx, -dz);
    return { right: [Math.cos(yaw), 0, Math.sin(yaw)], up: [0, 1, 0], fwd: [dx, 0, dz], yaw };
  });
}

// ---------- camera & projection ----------
function updateCamera(view, ac, world, dt) {
  const cam = view.camera;
  const yaw = ac.yaw || 0;
  const hfx = Math.sin(yaw), hfz = -Math.cos(yaw);
  const px = ac.pos.x, py = ac.pos.y, pz = ac.pos.z;
  const back = 18.6, height = 5.25, look = 31;
  let tx = px - hfx * back, ty = py + height, tz = pz - hfz * back;
  const under = world.sampleHeight ? world.sampleHeight(tx, tz) : 0;
  ty = Math.max(ty, under + 2.4);
  if (!cam.init || Math.hypot(tx - cam.x, ty - cam.y, tz - cam.z) > 110) {
    cam.x = tx; cam.y = ty; cam.z = tz; cam.init = true;
  } else if (dt > 0) {
    const k = 1 - Math.exp(-dt * 9);
    cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k; cam.z += (tz - cam.z) * k;
  }
  const ly = py + 3.0 + clamp(ac.pitch || 0, -0.6, 0.6) * 9;
  let fx = px + hfx * look - cam.x, fy = ly - cam.y, fz = pz + hfz * look - cam.z;
  let fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
  // world-up based right vector
  let rx = -fz, rz = fx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
  const ux0 = -rz * fy, uy0 = rz * fx - rx * fz, uz0 = rx * fy;
  const camRoll = clamp(ac.roll || 0, -0.95, 0.95) * 0.2;
  const cr = Math.cos(camRoll), sr = Math.sin(camRoll);
  cam.fx = fx; cam.fy = fy; cam.fz = fz;
  cam.rx = rx * cr - ux0 * sr; cam.ry = -uy0 * sr; cam.rz = rz * cr - uz0 * sr;
  cam.ux = ux0 * cr + rx * sr; cam.uy = uy0 * cr; cam.uz = uz0 * cr + rz * sr;
  cam.yaw = yaw;
  // shake
  const amp = Math.min(1.4, ac.shake || 0) * 0.42 + view.shake * 0.35;
  if (amp > 0.002) {
    cam.x += Math.sin(view.clock * 61.3) * amp;
    cam.y += Math.cos(view.clock * 47.1) * amp * 0.65;
    cam.z += Math.sin(view.clock * 53.7 + 1.2) * amp * 0.6;
  }
  view.horizonY = CY + FOCAL * cam.fy / cam.uy;
  view.horizonTilt = Math.atan2(cam.ry, cam.uy);
}

function camSpace(cam, p) {
  const dx = p[0] - cam.x, dy = p[1] - cam.y, dz = p[2] - cam.z;
  return { x: dx * cam.rx + dy * cam.ry + dz * cam.rz, y: dx * cam.ux + dy * cam.uy + dz * cam.uz, z: dx * cam.fx + dy * cam.fy + dz * cam.fz };
}
function toScreen(cs) { return [CX + FOCAL * cs.x / cs.z, CY - FOCAL * cs.y / cs.z]; }
function projectPoint(cam, x, y, z) {
  const cs = camSpace(cam, [x, y, z]);
  if (cs.z <= NEAR) return null;
  const s = toScreen(cs); s.push(cs.z); return s;
}
function projectDir(cam, d) {
  const cz = d[0] * cam.fx + d[1] * cam.fy + d[2] * cam.fz;
  if (cz <= 0.02) return null;
  const cx = d[0] * cam.rx + d[1] * cam.ry + d[2] * cam.rz;
  const cy = d[0] * cam.ux + d[1] * cam.uy + d[2] * cam.uz;
  return [CX + FOCAL * cx / cz, CY - FOCAL * cy / cz, cz];
}
function nearCut(a, b) {
  const t = (NEAR - a.z) / (b.z - a.z);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: NEAR };
}
function projectPoly3(cam, pts) {
  const n = pts.length, cs = new Array(n);
  for (let i = 0; i < n; i++) cs[i] = camSpace(cam, pts[i]);
  const out = [];
  let a = cs[n - 1], ain = a.z >= NEAR;
  for (let i = 0; i < n; i++) {
    const b = cs[i], bin = b.z >= NEAR;
    if (bin) { if (!ain) out.push(nearCut(a, b)); out.push(b); }
    else if (ain) out.push(nearCut(a, b));
    a = b; ain = bin;
  }
  if (out.length < 3) return null;
  const sp = new Array(out.length);
  for (let i = 0; i < out.length; i++) sp[i] = toScreen(out[i]);
  return sp;
}
function tracePoly(ctx, pts) {
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}
function fillPoly(ctx, pts, fill, stroke, lw = 1) {
  tracePoly(ctx, pts); ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}
function fill3(ctx, cam, pts, fill, stroke, lw = 1) {
  const sp = projectPoly3(cam, pts); if (!sp) return false;
  fillPoly(ctx, sp, fill, stroke, lw); return true;
}
function line3(ctx, cam, a, b, width, style) {
  let ca = camSpace(cam, a), cb = camSpace(cam, b);
  if (ca.z < NEAR && cb.z < NEAR) return;
  if (ca.z < NEAR) ca = nearCut(ca, cb); else if (cb.z < NEAR) cb = nearCut(ca, cb);
  const pa = toScreen(ca), pb = toScreen(cb);
  ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]);
  ctx.strokeStyle = style; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.stroke(); ctx.lineCap = 'butt';
}

// ---------- procedural sprites & particles ----------
function spriteFor(view, ctx, key, w, h, paint) {
  const k = key + w;
  if (k in view.sprites) return view.sprites[k];
  const doc = ctx && ctx.canvas && ctx.canvas.ownerDocument;
  if (!doc || !doc.createElement) { view.sprites[k] = null; return null; }
  const c = doc.createElement('canvas'); c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  view.sprites[k] = c; return c;
}
function softSprite(view, ctx, color) {
  return spriteFor(view, ctx, 'soft' + color, 96, 96, (g, w, h) => {
    const col = rgbOf(color), gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, css(col, 0.95)); gr.addColorStop(0.38, css(col, 0.5));
    gr.addColorStop(0.72, css(col, 0.16)); gr.addColorStop(1, css(col, 0));
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
}
function drawSoft(ctx, view, color, x, y, r, alpha) {
  if (r <= 0.2 || alpha <= 0.004) return;
  const sp = softSprite(view, ctx, color);
  if (sp) { ctx.globalAlpha = alpha; ctx.drawImage(sp, x - r, y - r, r * 2, r * 2); ctx.globalAlpha = 1; }
  else {
    const col = rgbOf(color), g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, css(col, 0.9 * alpha)); g.addColorStop(0.5, css(col, 0.4 * alpha)); g.addColorStop(1, css(col, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
}
function spawnP(view, kind, o) {
  if (view.particles.length >= 240) view.particles.shift();
  const life = o.life || 1;
  view.particles.push({
    kind, x: o.x, y: o.y, z: o.z, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0,
    life, max: life, size: o.size || 1, grow: o.grow || 0, grav: o.grav || 0, lift: o.lift || 0,
    drag: o.drag == null ? 0.6 : o.drag, color: o.color || '#ffffff', rot: view.rng() * TAU, spin: (view.rng() - 0.5) * 9,
  });
}
function updateParticles(view, dt) {
  if (dt <= 0) return;
  const ps = view.particles, dragK = Math.exp(-dt * 1.2);
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i]; p.life -= dt;
    if (p.life <= 0) { ps.splice(i, 1); continue; }
    const d = Math.pow(p.drag, dt);
    p.vx *= d; p.vz *= d; p.vy = p.vy * d + (p.lift - p.grav) * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.size += p.grow * dt; p.rot += p.spin * dt * dragK;
  }
}

// ---------- sky, sun, clouds, mountains ----------
function skyline(az, layer, seed) {
  const s = (seed % 977) * 0.013 + layer * 17.3;
  if (layer === 0) {
    const a = 0.48 + 0.26 * Math.sin(az * 2.3 + s) + 0.17 * Math.sin(az * 5.9 + 1.7 + s * 1.7) + 0.09 * Math.sin(az * 13.1 + 0.4 + s * 0.6);
    const ridge = 1 - Math.abs(Math.sin(az * 3.35 + s * 0.7));
    const peak = Math.pow(Math.abs(Math.sin(az * 4.7 + s * 0.9)), 6);
    return 16 + 42 * clamp(a, 0, 1.15) + 44 * Math.pow(ridge, 1.6) + 48 * peak;
  }
  const b = 0.46 + 0.26 * Math.sin(az * 3.9 + 1.1 + s * 1.9) + 0.16 * Math.sin(az * 8.3 + s * 0.5) + 0.09 * Math.sin(az * 17.7 + s * 1.3);
  const mesa = smooth(0.61, 0.71, b);
  const peak = Math.pow(Math.max(0, Math.sin(az * 6.2 + s * 0.8)), 10);
  return 7 + 20 * clamp(b, 0, 1) + 36 * mesa + 22 * peak;
}

function drawSky(ctx, cam, view, world, c, scene, pal, clock) {
  const dusk = pal === 'dusk';
  const storm = (world.weather && ((world.weather.lightning || 0) > 0 || (world.weather.dust || 0) > 0.45));
  const hy = clamp(view.horizonY, 80, H - 80);
  // multi-stop sky dome wash
  const grad = ctx.createLinearGradient(0, -30, 0, hy + 8);
  if (dusk) {
    grad.addColorStop(0, tone(c.skyTop, 0.72));
    grad.addColorStop(0.34, c.skyTop);
    grad.addColorStop(0.62, mixHex(c.skyTop, c.skyMid, 0.72));
    grad.addColorStop(0.84, c.skyMid);
    grad.addColorStop(1, c.skyHorizon);
  } else {
    grad.addColorStop(0, mixHex(c.skyTop, '#154a90', 0.34));
    grad.addColorStop(0.32, c.skyTop);
    grad.addColorStop(0.62, mixHex(c.skyMid, c.skyTop, 0.28));
    grad.addColorStop(0.86, mixHex(c.skyHorizon, c.skyMid, 0.46));
    grad.addColorStop(1, c.skyHorizon);
  }
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  // horizon haze band + warm low wash
  const hb = ctx.createLinearGradient(0, hy - 150, 0, hy + 8);
  hb.addColorStop(0, css(rgbOf(c.haze), 0)); hb.addColorStop(0.72, css(rgbOf(c.haze), dusk ? 0.22 : 0.17)); hb.addColorStop(1, css(rgbOf(c.skyHorizon), dusk ? 0.55 : 0.5));
  ctx.fillStyle = hb; ctx.fillRect(0, hy - 150, W, 158);

  // sun, bloom and soft outer glow
  const sun = projectDir(cam, scene.sunDir);
  if (sun) {
    const [sx, sy] = sun, glow = rgbOf(c.sunGlow), sunRgb = rgbOf(c.sun);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const g1 = ctx.createRadialGradient(sx, sy, 0, sx, sy, 430);
    g1.addColorStop(0, css(glow, dusk ? 0.4 : 0.3)); g1.addColorStop(0.12, css(glow, dusk ? 0.24 : 0.18));
    g1.addColorStop(0.36, css(glow, dusk ? 0.1 : 0.075)); g1.addColorStop(0.7, css(glow, 0.025)); g1.addColorStop(1, css(glow, 0));
    ctx.fillStyle = g1; ctx.beginPath(); ctx.arc(sx, sy, 430, 0, TAU); ctx.fill();
    const g2 = ctx.createRadialGradient(sx, sy, 0, sx, sy, dusk ? 78 : 70);
    g2.addColorStop(0, css(sunRgb, 1)); g2.addColorStop(0.26, css(sunRgb, 1));
    g2.addColorStop(0.38, css(glow, 0.72)); g2.addColorStop(0.64, css(glow, 0.16)); g2.addColorStop(1, css(glow, 0));
    ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(sx, sy, dusk ? 78 : 70, 0, TAU); ctx.fill();
    ctx.fillStyle = dusk ? '#fff4dc' : '#fffdf4'; ctx.beginPath(); ctx.arc(sx, sy, dusk ? 22 : 20, 0, TAU); ctx.fill();
    ctx.restore();
  }

  // layered soft cumulus clouds
  const clouds = view.clouds || [];
  const cloudCol = dusk ? mixHex(c.cloud, '#4f3d51', 0.3) : c.cloud;
  const cloudHi = mixHex(cloudCol, c.sun, dusk ? 0.22 : 0.3);
  for (const cl of clouds) {
    const P = projectDir(cam, cl.dir); if (!P || P[2] < 0.06) continue;
    const [sx, sy, cz] = P, base = FOCAL * cl.size * 1.3 / cz, span = base * cl.stretch;
    if (sx + span < 0 || sx - span > W || sy > hy + base * 1.3 || sy < -base * 2.8) continue;
    const a = cl.alpha * (dusk ? 0.62 : 0.95) * (storm ? 0.45 : 1), sd = cl.seed || 1;
    for (let k = 0; k < 7; k++) {
      const u = (k - 3) / 3, h = hash2(k, sd, 13);
      drawSoft(ctx, view, c.cloudShade, sx + u * span * 0.5 + (hash2(k, sd, 7) - 0.5) * base * 0.24, sy + base * (0.1 + 0.08 * (1 - u * u)) + (hash2(k, sd, 11) - 0.5) * base * 0.2,
        base * (0.38 + h * 0.34) * (1 - Math.abs(u) * 0.24), a * 0.58);
    }
    for (let k = 0; k < 7; k++) {
      const u = (k - 3) / 3, h = hash2(k, sd, 23);
      drawSoft(ctx, view, cloudCol, sx + u * span * 0.44 + (hash2(k, sd, 17) - 0.5) * base * 0.28, sy - base * 0.08 + (hash2(k, sd, 19) - 0.5) * base * 0.26 - base * 0.1 * (1 - u * u),
        base * (0.42 + h * 0.38) * (1 - Math.abs(u) * 0.22), a * 0.86);
    }
    for (let k = 0; k < 5; k++) {
      const u = (k - 2) / 2;
      drawSoft(ctx, view, cloudHi, sx + u * span * 0.32, sy - base * (0.22 + 0.12 * (1 - u * u)) + (hash2(k, sd, 29) - 0.5) * base * 0.16,
        base * (0.23 + hash2(k, sd, 31) * 0.18) * (1 - Math.abs(u) * 0.18), a * 0.55);
    }
  }

  // storm deck: bruised cloud banks circling the horizon
  if (storm) {
    const sd = (world.seed | 0) ^ 0x57a3;
    const bankDark = dusk ? mixHex(c.cloudShade, '#121020', 0.62) : mixHex(c.cloudShade, '#242b38', 0.5);
    const bankMid = dusk ? mixHex(c.skyTop, '#5b455f', 0.48) : mixHex(c.cloudShade, c.skyMid, 0.24);
    const bankLit = dusk ? mixHex(c.sunGlow, '#a6605c', 0.46) : mixHex(c.cloud, c.sunGlow, 0.22);
    for (let i = 0; i < 14; i++) {
      const az = i / 14 * TAU + (hash2(i, sd, 3) - 0.5) * 0.3;
      const el = 0.15 + hash2(i, sd, 5) * 0.27, ce = Math.cos(el);
      const dir = [Math.sin(az) * ce, Math.sin(el), -Math.cos(az) * ce];
      const P = projectDir(cam, dir); if (!P || P[2] < 0.08) continue;
      const [sx, sy, cz] = P, base = FOCAL * (0.185 + hash2(i, sd, 7) * 0.09) / cz, span = base * (2.3 + hash2(i, sd, 9) * 1.4);
      if (sx + span < 0 || sx - span > W || sy - base * 1.5 > hy + 20 || sy + base * 2 < -60) continue;
      const a = 0.72 + hash2(i, sd, 11) * 0.22;
      for (let k = 0; k < 9; k++) {
        const u = (k - 4) / 4, h = hash2(k + i * 17, sd, 31);
        drawSoft(ctx, view, bankDark, sx + u * span * 0.56 + (h - 0.5) * base * 0.3, sy + base * (0.12 + 0.08 * (1 - u * u)) + (hash2(k + i * 7, sd, 33) - 0.5) * base * 0.3,
          base * (0.48 + h * 0.42) * (1 - Math.abs(u) * 0.25), a * 0.78);
      }
      for (let k = 0; k < 8; k++) {
        const u = (k - 3.5) / 3.5, h = hash2(k + i * 19, sd, 37);
        drawSoft(ctx, view, bankMid, sx + u * span * 0.5 + (h - 0.5) * base * 0.34, sy - base * 0.14 + (hash2(k + i * 11, sd, 39) - 0.5) * base * 0.3 - base * 0.12 * (1 - u * u),
          base * (0.42 + h * 0.36) * (1 - Math.abs(u) * 0.22), a * 0.68);
      }
      for (let k = 0; k < 5; k++) {
        const u = (k - 2) / 2, h = hash2(k + i * 23, sd, 41);
        drawSoft(ctx, view, bankLit, sx + u * span * 0.34 + (h - 0.5) * base * 0.24, sy - base * (0.34 + 0.1 * (1 - u * u)) - hash2(k + i * 5, sd, 43) * base * 0.2,
          base * (0.24 + h * 0.22), a * (0.24 + hash2(k + i * 3, sd, 45) * 0.2));
      }
    }
    // low wind-driven dust veil across the horizon
    const veil = ctx.createLinearGradient(0, hy - 36, 0, hy + 26);
    veil.addColorStop(0, css(rgbOf(c.haze), 0)); veil.addColorStop(0.55, css(rgbOf(mixRgb(c.haze, c.sand, 0.45)), 0.34)); veil.addColorStop(1, css(rgbOf(c.skyHorizon), 0));
    ctx.fillStyle = veil; ctx.fillRect(0, hy - 36, W, 62);
  }

  // lightning bolts (storm ambience + event triggered)
  if (storm) {
    const phase = clock * 0.62, slot = Math.floor(phase), local = phase - slot;
    if (local < 0.16 && hash2(slot, 91, (world.seed | 0) + 5) > 0.38) {
      const h = hash2(slot, 17, world.seed | 0);
      const x0 = W * (0.12 + h * 0.76), y0 = Math.max(20, hy - 190 - hash2(slot, 23, 3) * 90);
      drawBolt(ctx, x0, y0, x0 + (hash2(slot, 29, 7) - 0.5) * 130, hy - 6, slot * 131 + 7, Math.sin(local / 0.16 * Math.PI), 3);
      if (local < 0.06) view.flash = Math.max(view.flash, 0.42);
    }
  }
  if (view.bolt && view.bolt.life > 0) {
    const b = view.bolt;
    drawBolt(ctx, b.x, Math.max(16, hy - 230), b.x + b.dx, hy - 4, b.seed, clamp(b.life / 0.2, 0, 1), 4);
  }

  // ground base + haze + distant mountains, rotated with the horizon
  ctx.save();
  ctx.translate(CX, hy); ctx.rotate(view.horizonTilt);
  const R = W * 1.45;
  const gg = ctx.createLinearGradient(0, 0, 0, H + 220);
  gg.addColorStop(0, mix(c.haze, c.sand, 0.58));
  gg.addColorStop(0.1, c.sand);
  gg.addColorStop(0.42, c.sandDark);
  gg.addColorStop(1, tone(c.sandDark, dusk ? 0.5 : 0.76));
  ctx.fillStyle = gg; ctx.fillRect(-R, 0, R * 2, H + 400);
  // sun glow spill on the horizon ground
  if (sun) {
    const hg = ctx.createLinearGradient(0, 0, 0, 130);
    hg.addColorStop(0, css(rgbOf(c.haze), dusk ? 0.42 : 0.5)); hg.addColorStop(1, css(rgbOf(c.haze), 0));
    ctx.fillStyle = hg; ctx.fillRect(-R, 0, R * 2, 130);
  }
  const camYaw = cam.yaw || 0;
  const layers = dusk
    ? [['#332f4e', '#80665b'], ['#3c2d42', '#6c5049']]
    : [['#7e93bd', '#cfdfe7'], ['#8c7892', '#e2c7a7']];
  for (let layer = 0; layer < 2; layer++) {
    const [topCol, botCol] = layers[layer], tops = [];
    ctx.beginPath(); ctx.moveTo(-R, 30);
    for (let x = -R; x <= R; x += 22) {
      const y = -skyline(camYaw + x / FOCAL, layer, scene.ridgeSeed + layer * 31) + 5;
      tops.push([x, y]); ctx.lineTo(x, y);
    }
    ctx.lineTo(R, 30); ctx.closePath();
    const mg = ctx.createLinearGradient(0, -175, 0, 16);
    mg.addColorStop(0, topCol); mg.addColorStop(0.6, mix(topCol, botCol, 0.5)); mg.addColorStop(1, css(rgbOf(botCol), 0.94));
    ctx.fillStyle = mg; ctx.fill();
    ctx.beginPath(); ctx.moveTo(tops[0][0], tops[0][1]);
    for (let i = 1; i < tops.length; i++) ctx.lineTo(tops[i][0], tops[i][1]);
    ctx.strokeStyle = css(mixRgb(topCol, '#fff4e4', dusk ? 0.2 : 0.34), layer === 0 ? 0.34 : 0.28);
    ctx.lineWidth = layer === 0 ? 1.2 : 1.4; ctx.stroke();
    ctx.fillStyle = css(mixRgb(botCol, c.haze, 0.3), 0.4);
    ctx.fillRect(-R, -2, R * 2, 6);
  }
  ctx.restore();
}

function drawBolt(ctx, x0, y0, x1, y1, seed, alpha, branches) {
  if (alpha <= 0.02) return;
  const pts = [], n = 10;
  for (let i = 0; i <= n; i++) {
    const t = i / n, env = Math.sin(Math.PI * t);
    pts.push([lerp(x0, x1, t) + (hash2(i, seed, 3) - 0.5) * 92 * env, lerp(y0, y1, t) + (hash2(i, seed, 5) - 0.5) * 12]);
  }
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const passes = [[18, 'rgba(150,195,255,' + (0.07 * alpha).toFixed(3) + ')'], [7, 'rgba(180,215,255,' + (0.28 * alpha).toFixed(3) + ')'], [2.2, 'rgba(255,252,240,' + (0.95 * alpha).toFixed(3) + ')']];
  for (const [lw, col] of passes) {
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    for (let b = 0; b < branches; b++) {
      const k = 2 + (b * 2 + (seed % 3)) % 5, p = pts[k];
      const dir = (hash2(b, seed, 7) > 0.5 ? 1 : -1) * (35 + hash2(b, seed, 9) * 60);
      ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + dir, p[1] + 28 + hash2(b, seed, 11) * 35);
      ctx.lineTo(p[0] + dir * 1.4, p[1] + 58 + hash2(b, seed, 13) * 40);
    }
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke();
  }
  ctx.restore();
}

// ---------- desert floor, scrub, runway & shadows ----------
const CELL = 136;
function drawGroundMesh(ctx, cam, view, world, scene, c, pal) {
  const dusk = pal === 'dusk';
  const seed = world.seed | 0;
  const range = 1750, cmin = 1.45;
  const i0 = Math.floor((cam.x - range) / CELL), i1 = Math.floor((cam.x + range) / CELL);
  const j0 = Math.floor((cam.z - range) / CELL), j1 = Math.floor((cam.z + range) / CELL);
  const hc = scene.heightCache;
  const getH = (i, j) => {
    const k = i * 100003 + j; let h = hc.get(k);
    if (h === undefined) { h = world.sampleHeight ? world.sampleHeight(i * CELL, j * CELL) : 0; hc.set(k, h); }
    return h;
  };
  const cells = [];
  const sand = rgbOf(c.sand), sandD = rgbOf(c.sandDark), fog = scene.fogRgb;
  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      const x0 = i * CELL, z0 = j * CELL, x1 = x0 + CELL, z1 = z0 + CELL;
      const wx = x0 + CELL * 0.5, wz = z0 + CELL * 0.5;
      const dx = wx - cam.x, dz = wz - cam.z, dist = Math.hypot(dx, dz);
      if (dist > range) continue;
      if (dx * cam.fx + dz * cam.fz < -CELL * 1.4) continue;
      const h00 = getH(i, j), h10 = getH(i + 1, j), h11 = getH(i + 1, j + 1), h01 = getH(i, j + 1);
      const pts = [[x0, h00 + 0.05, z0], [x1, h10 + 0.05, z0], [x1, h11 + 0.05, z1], [x0, h01 + 0.05, z1]];
      const cs = camSpace(cam, [wx, (h00 + h10 + h11 + h01) * 0.25 + 0.05, wz]);
      if (cs.z < -CELL) continue;
      const sp = projectPoly3(cam, pts); if (!sp) continue;
      let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
      for (const p of sp) { if (p[0] < minx) minx = p[0]; if (p[0] > maxx) maxx = p[0]; if (p[1] < miny) miny = p[1]; if (p[1] > maxy) maxy = p[1]; }
      if (maxx < 0 || minx > W || maxy < -20 || miny > H + 20) continue;
      const dune = noise2f(wx * 0.0042 + 13.1, wz * 0.0042 - 7.7, seed + 31);
      const dune2 = noise2f(wx * 0.011 - 3.3, wz * 0.011 + 9.1, seed + 67);
      const ripple = 0.5 + 0.5 * Math.sin(wx * 0.052 - wz * 0.036 + dune * 5.4 + seed * 0.13);
      const avgH = (h00 + h10 + h11 + h01) * 0.25;
      const hf = clamp(avgH / 34, 0, 1);
      const nb = Math.round(clamp(dune * 0.68 + dune2 * 0.32, 0, 1) * 7);
      const rb = Math.round(ripple * 2);
      const fb = Math.round(clamp((dist - 360) / 1900, 0, 0.62) / FOG_FLOOR);
      const key = nb + '|' + fb + '|' + Math.round(hf * 4) + '|' + rb;
      let fill = scene.groundCols.get(key);
      if (!fill) {
        let col = mixRgb(sandD, sand, 0.24 + (nb / 7) * 0.62);
        const warm = rgbOf(mixHex(c.rockMid, c.sandDark, 0.38));
        const sandLight = rgbOf(mixHex(c.sand, '#fff1cc', 0.58));
        col = mixRgb(col, warm, clamp(0.1 + (1 - dune2) * 0.2 + ripple * 0.16, 0, 0.48));
        col = mixRgb(col, sandLight, clamp((dist - 260) / 1500, 0, 0.62) * 0.42 + ripple * 0.05);
        if (dusk) col = litRgb(col, 0.86, 2);
        col = litRgb(col, 0.92 + hf * 0.2, 4 + hf * 10);
        col = mixRgb(col, fog, Math.min(0.62, fb * FOG_FLOOR));
        fill = css(col); scene.groundCols.set(key, fill);
      }
      cells.push({ d: cs.z, sp, fill });
    }
  }
  cells.sort((a, b) => b.d - a.d);
  for (const q of cells) fillPoly(ctx, q.sp, q.fill, q.fill, 1.1);
}
const FOG_FLOOR = 0.062;
function noise2f(x, z, seed) {
  const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
  const a = hash2(xi, zi, seed), b = hash2(xi + 1, zi, seed), c = hash2(xi, zi + 1, seed), d = hash2(xi + 1, zi + 1, seed);
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

function drawScrub(ctx, cam, world, scene, c, pal) {
  const seed = (world.seed | 0) ^ 0x51a7, S = 96;
  const i0 = Math.floor((cam.x - 620) / S), i1 = Math.floor((cam.x + 620) / S);
  const j0 = Math.floor((cam.z - 620) / S), j1 = Math.floor((cam.z + 620) / S);
  const col = mix(c.rockLow, '#6d6a3c', 0.5), colHi = mix(c.sandDark, '#8f8a54', 0.5);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    for (let k = 0; k < 2; k++) {
      if (hash2(i * 2 + k, j, seed) > 0.58) continue;
      const x = (i + hash2(i * 2 + k, j, seed + 1)) * S, z = (j + hash2(i * 2 + k, j, seed + 2)) * S;
      if (Math.abs(x) < 31 && z > -545 && z < 545) continue;
      const dx = x - cam.x, dz = z - cam.z, dist = Math.hypot(dx, dz);
      if (dist < 14 || dist > 680) continue;
      const gy = (world.sampleHeight ? world.sampleHeight(x, z) : 0) + 0.08;
      const cs = camSpace(cam, [x, gy, z]); if (cs.z < 2) continue;
      const p = toScreen(cs); if (p[0] < -30 || p[0] > W + 30 || p[1] < -30 || p[1] > H + 30) continue;
      const sizeM = 0.55 + hash2(i, j, seed + 5 + k) * 1.5;
      const r = clamp(FOCAL * sizeM / cs.z, 0.7, 15), a = clamp(1.35 - dist / 620, 0.2, 1);
      ctx.globalAlpha = a * 0.55; ctx.fillStyle = col;
      ctx.beginPath(); ctx.ellipse(p[0] + r * 0.45, p[1] + r * 0.1, r * 1.15, r * 0.4, 0, 0, TAU); ctx.fill();
      ctx.globalAlpha = a; ctx.fillStyle = col;
      ctx.beginPath(); ctx.ellipse(p[0], p[1] - r * 0.25, r, r * 0.62, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = colHi; ctx.globalAlpha = a * 0.6;
      ctx.beginPath(); ctx.ellipse(p[0] - r * 0.25, p[1] - r * 0.48, r * 0.5, r * 0.26, 0, 0, TAU); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

function groundQuad(ctx, cam, x0, x1, z0, z1, y, fill, stroke) {
  return fill3(ctx, cam, [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], fill, stroke, 0.8);
}
const SEG7 = { '0': 'ABCDEF', '1': 'BC', '2': 'ABGED', '3': 'ABGCD', '4': 'FGBC', '5': 'AFGCD', '6': 'AFGECD', '7': 'ABC', '8': 'ABCDEFG', '9': 'ABCDFG' };
function drawRunwayNumber(ctx, cam, info, text, y, color) {
  const yaw = info.yaw || 0, rx = Math.cos(yaw), rz = Math.sin(yaw), fx = Math.sin(yaw), fz = -Math.cos(yaw);
  const dw = 4.55, dh = 15.8, tu = 1.25, tv = 1.3, gap = 1.35;
  const total = text.length * dw + (text.length - 1) * gap;
  for (let d = 0; d < text.length; d++) {
    const u0 = -total / 2 + d * (dw + gap), segs = SEG7[text[d]] || '';
    const put = (x0, x1, v0, v1) => fill3(ctx, cam, [[info.x + rx * x0 + fx * v0, y, info.z + rz * x0 + fz * v0], [info.x + rx * x1 + fx * v0, y, info.z + rz * x1 + fz * v0], [info.x + rx * x1 + fx * v1, y, info.z + rz * x1 + fz * v1], [info.x + rx * x0 + fx * v1, y, info.z + rz * x0 + fz * v1]], color);
    if (segs.includes('A')) put(u0 + dw * 0.08, u0 + dw * 0.92, dh - tv * 0.5, dh + tv * 0.5);
    if (segs.includes('G')) put(u0 + dw * 0.08, u0 + dw * 0.92, dh * 0.5 - tv * 0.5, dh * 0.5 + tv * 0.5);
    if (segs.includes('D')) put(u0 + dw * 0.08, u0 + dw * 0.92, -tv * 0.5, tv * 0.5);
    if (segs.includes('F')) put(u0, u0 + tu, dh * 0.52, dh * 0.96);
    if (segs.includes('E')) put(u0, u0 + tu, dh * 0.04, dh * 0.48);
    if (segs.includes('B')) put(u0 + dw - tu, u0 + dw, dh * 0.52, dh * 0.96);
    if (segs.includes('C')) put(u0 + dw - tu, u0 + dw, dh * 0.04, dh * 0.48);
  }
}

function drawRunway(ctx, cam, view, world, scene, c, pal) {
  const y = 0.07, half = RUNWAY.halfLength, hw = RUNWAY.halfWidth;
  const asphalt = rgbOf(c.runway), fog = scene.fogRgb;
  // dirt shoulders / apron
  const shoulder = groundQuad(ctx, cam, -hw - 8, hw + 8, -half - 18, half + 18, y - 0.02, mix(c.sandDark, c.runway, 0.36));
  if (shoulder) {
    groundQuad(ctx, cam, -hw - 14, hw + 14, -half - 34, half + 34, y - 0.035, css(mixRgb(c.sandDark, c.runway, 0.2), 0.55));
    groundQuad(ctx, cam, -hw - 8, hw + 8, -half - 18, half + 18, y - 0.015, css(mixRgb(c.sandDark, c.runway, 0.38), 0.85));
  }
  // asphalt in lengthwise segments for depth fade
  const nSeg = 12, len = half * 2 / nSeg;
  for (let k = 0; k < nSeg; k++) {
    const z0 = -half + k * len, z1 = z0 + len, zc = (z0 + z1) * 0.5;
    const cs = camSpace(cam, [0, y, zc]); if (cs.z < -len) continue;
    const fogT = clamp((Math.hypot(zc, 210) - 170) / 1300, 0, 0.62);
    const col = litRgb(asphalt, k % 2 ? 1.045 : 0.975, 2);
    groundQuad(ctx, cam, -hw, hw, z0, z1, y, css(mixRgb(col, fog, fogT)), css(mixRgb(col, fog, fogT)));
  }
  // rubber / tire wear streaks
  const tire = 'rgba(14,12,14,0.12)';
  groundQuad(ctx, cam, -5.4, -1.8, 365, half - 2, y + 0.012, tire);
  groundQuad(ctx, cam, 1.8, 5.4, 365, half - 2, y + 0.012, tire);
  groundQuad(ctx, cam, -5.4, -1.8, -half + 2, -365, y + 0.012, tire);
  groundQuad(ctx, cam, 1.8, 5.4, -half + 2, -365, y + 0.012, tire);
  groundQuad(ctx, cam, -hw, -hw + 2.4, -half, half, y + 0.01, 'rgba(0,0,0,0.13)');
  groundQuad(ctx, cam, hw - 2.4, hw, -half, half, y + 0.01, 'rgba(0,0,0,0.13)');
  // edge lines
  const line = css(rgbOf(c.runwayEdge), 0.9), mark = css(rgbOf(c.marking), 0.96), markSoft = css(rgbOf(c.marking), 0.82);
  groundQuad(ctx, cam, -hw + 0.55, -hw + 1.35, -half + 1, half - 1, y + 0.02, line);
  groundQuad(ctx, cam, hw - 1.35, hw - 0.55, -half + 1, half - 1, y + 0.02, line);
  // threshold piano keys
  for (const s of [1, -1]) {
    const zIn = s * (half - RUNWAY.thresholdDepth), zOut = s * (half - 1);
    const z0 = Math.min(zIn, zOut), z1 = Math.max(zIn, zOut);
    for (const side of [-1, 1]) for (let k = 0; k < 6; k++) {
      const a = 2.75 + k * 2.66, b = a + 1.86;
      groundQuad(ctx, cam, side > 0 ? a : -b, side > 0 ? b : -a, z0, z1, y + 0.02, mark);
    }
    // aiming point blocks
    for (const side of [-1, 1]) {
      const a = 6.8, b = 13.0, az0 = s * (half - 105), az1 = s * (half - 132);
      groundQuad(ctx, cam, side > 0 ? a : -b, side > 0 ? b : -a, Math.min(az0, az1), Math.max(az0, az1), y + 0.02, markSoft);
    }
  }
  // centreline dashes
  for (let z = -half + 18; z < half - 18; z += 44) {
    groundQuad(ctx, cam, -0.48, 0.48, z, Math.min(z + 23, half - 14), y + 0.02, mark);
  }
  // painted runway designators in perspective
  for (const info of RUNWAY.numbers || []) drawRunwayNumber(ctx, cam, info, String(info.text), y + 0.03, mark);
  // threshold piano bars across the ends
  groundQuad(ctx, cam, -hw + 2.4, hw - 2.4, half - 1.6, half - 0.5, y + 0.025, markSoft);
  groundQuad(ctx, cam, -hw + 2.4, hw - 2.4, -half + 0.5, -half + 1.6, y + 0.025, markSoft);
}

function groundEllipsePts(cx, cz, rx, rz, rot, y, n = 12) {
  const cr = Math.cos(rot), sr = Math.sin(rot), pts = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * TAU, u = Math.cos(a) * rx, v = Math.sin(a) * rz;
    pts.push([cx + u * cr - v * sr, y, cz + u * sr + v * cr]);
  }
  return pts;
}

function drawShadows(ctx, cam, view, world, ac, scene, c, pal) {
  const sun = scene.sunDir;
  let dirx = -sun[0], dirz = -sun[2]; const dl = Math.hypot(dirx, dirz) || 1; dirx /= dl; dirz /= dl;
  const shCol = pal === 'dusk' ? 'rgba(20,14,18,0.25)' : 'rgba(58,34,24,0.23)';
  ctx.save(); ctx.filter = 'blur(7px)';
  for (const list of [world.mesas || [], world.spires || []]) {
    for (const rock of list) {
      const cs = camSpace(cam, [rock.x, 2, rock.z]); if (cs.z < 20 || cs.z > 1850) continue;
      const sh = Math.min(rock.height * 0.85, 125), len = Math.max(rock.rx, rock.rz);
      const gy = (world.sampleHeight ? world.sampleHeight(rock.x, rock.z) : 0) + 0.11;
      const tipX = rock.x + dirx * sh, tipZ = rock.z + dirz * sh;
      const base = groundEllipsePts(rock.x, rock.z, rock.rx * 1.03, rock.rz * 1.03, 0, gy, 10);
      const tip = groundEllipsePts(tipX, tipZ, rock.rx * 0.58, rock.rz * 0.86, Math.atan2(dirz, dirx) - Math.PI / 2, gy, 10);
      const lobe = [[rock.x - dirz * len * 0.78, gy, rock.z + dirx * len * 0.78], [rock.x + dirz * len * 0.78, gy, rock.z - dirx * len * 0.78], [tipX + dirz * len * 0.58, gy, tipZ - dirx * len * 0.58], [tipX - dirz * len * 0.58, gy, tipZ + dirx * len * 0.58]];
      const a = clamp(1.05 - cs.z / 1600, 0.25, 1);
      ctx.globalAlpha = a;
      fill3(ctx, cam, lobe, shCol, shCol, 0.6); fill3(ctx, cam, base, shCol, shCol, 0.6); fill3(ctx, cam, tip, 'rgba(22,12,14,0.13)', 'rgba(22,12,14,0.13)', 0.6);
    }
  }
  ctx.restore();
  if (!ac) return;
  const alt = Math.max(0, ac.pos.y - (world.sampleHeight ? world.sampleHeight(ac.pos.x, ac.pos.z) : 0));
  const gx = ac.pos.x + dirx * alt * 0.52, gz = ac.pos.z + dirz * alt * 0.52;
  const gy = (world.sampleHeight ? world.sampleHeight(gx, gz) : 0) + 0.12;
  const yaw = ac.yaw || 0, hfx = Math.sin(yaw), hfz = -Math.cos(yaw), rx = Math.cos(yaw), rz = Math.sin(yaw);
  const scale = clamp(1 - alt / 420, 0.55, 1);
  const alpha = clamp(0.44 / (1 + alt / 90), 0.04, 0.44) * (ac.crashed ? 0.55 : 1);
  const pts = [[-1, 1], [1, 1], [1, 0.72], [1.5, 0.55], [1.5, -0.35], [1, -0.58], [0.35, -1], [-0.35, -1], [-1, -0.58], [-1.5, -0.35], [-1.5, 0.55], [-1, 0.72]];
  const poly = pts.map(([u, v]) => [gx + rx * (u * 3.7 * scale) + hfx * (v * 4.2 * scale), gy, gz + rz * (u * 3.7 * scale) + hfz * (v * 4.2 * scale)]);
  const soft = `rgba(18,12,15,${alpha.toFixed(3)})`;
  ctx.save(); ctx.filter = 'blur(6px)';
  fill3(ctx, cam, poly, soft, soft, 0.8);
  fill3(ctx, cam, groundEllipsePts(gx, gz, 6.4 * scale, 4.7 * scale, Math.atan2(-hfz, hfx) + Math.PI / 2, gy - 0.01, 12), `rgba(18,12,15,${(alpha * 0.55).toFixed(3)})`);
  ctx.restore();
}

// ---------- world objects: rock faces, rings, windsock, lights ----------
function hexOf(rgb) {
  return '#' + ((1 << 24) + (Math.round(clamp(rgb[0], 0, 255)) << 16) + (Math.round(clamp(rgb[1], 0, 255)) << 8) + Math.round(clamp(rgb[2], 0, 255))).toString(16).slice(1);
}
function mixHex(a, b, t) { return hexOf(mixRgb(a, b, t)); }

function faceFill(f, fi, fogRgb) {
  let v = f.fills[fi];
  if (!v) {
    const t = fi * FOG_STEP, b = f.base;
    v = css([lerp(b[0], fogRgb[0], t), lerp(b[1], fogRgb[1], t), lerp(b[2], fogRgb[2], t)]);
    f.fills[fi] = v;
  }
  return v;
}

function drawRing(ctx, cam, view, world, scene, ac, idx, c, pal, clock) {
  const ring = world.rings[idx]; if (!ring) return;
  const o = scene.rings[idx];
  const passed = !!ring.passed, next = !passed && ac && ac.nextRing === idx;
  const r = (ring.r || 20) * (next ? 1 + 0.015 * Math.sin(clock * 5.4) : 1);
  const depthC = camSpace(cam, [ring.x, ring.y, ring.z]).z;
  if (depthC < -r - 2) return;
  const rx = o.right[0], rz = o.right[2], fx = o.fwd[0], fz = o.fwd[2];
  const baseCol = passed ? mixHex(c.ring, c.sandDark, 0.55) : next ? mixHex(c.ring, c.ringGlow, 0.42) : c.ring;
  const glowCol = next ? c.ringGlow : c.ringGlow;

  // projected circumference for halo / faint passed rings
  const N = 32, ringPts = [], ok = depthC > r + NEAR;
  if (ok) {
    for (let i = 0; i < N; i++) {
      const a = i / N * TAU;
      const p = [ring.x + rx * Math.cos(a) * r, ring.y + Math.sin(a) * r, ring.z + rz * Math.cos(a) * r];
      const cs = camSpace(cam, p); if (cs.z <= NEAR) { ringPts.length = 0; break; }
      ringPts.push(toScreen(cs));
    }
  }
  const traceRing = (scale = 1) => {
    ctx.beginPath();
    for (let i = 0; i < ringPts.length; i++) {
      const x = CX + (ringPts[i][0] - CX) * scale, y = CY + (ringPts[i][1] - CY) * scale;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  };
  if (passed) {
    if (ringPts.length === N) {
      traceRing(1);
      ctx.strokeStyle = css(rgbOf(baseCol), 0.24); ctx.lineWidth = clamp(FOCAL * 1.1 / Math.max(depthC, 20), 0.8, 5); ctx.stroke();
    }
    return;
  }
  const pulse = next ? 0.8 + 0.2 * Math.sin(clock * 5.4) : 0.72;
  if (ringPts.length === N) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineJoin = 'round';
    const wide = clamp(FOCAL * 4.4 / Math.max(depthC, 24), 2.5, 44);
    traceRing(1); ctx.strokeStyle = css(rgbOf(next ? c.ringNext : c.ring), 0.09 * pulse); ctx.lineWidth = wide * 2.7; ctx.stroke();
    traceRing(1); ctx.strokeStyle = css(rgbOf(glowCol), 0.18 * pulse); ctx.lineWidth = wide * 1.35; ctx.stroke();
    traceRing(1); ctx.strokeStyle = css(rgbOf(c.ring), 0.42 * (next ? pulse : 0.75)); ctx.lineWidth = Math.max(1.1, wide * 0.48); ctx.stroke();
    if (next) { traceRing(1.07); ctx.strokeStyle = css(rgbOf(c.ringNext), 0.35 * pulse); ctx.lineWidth = Math.max(1, wide * 0.28); ctx.stroke(); }
    ctx.restore();
  }
  // 3D torus built from luminous tube quads
  const maj = next ? 28 : 22, min = next ? 6 : 5, tube = next ? 1.18 : 0.86;
  const quads = [];
  const tubePt = (th, ph) => {
    const ct = Math.cos(th), st = Math.sin(th), cp = Math.cos(ph), sp = Math.sin(ph);
    const nx = rx * ct * cp + fx * sp, ny = st * cp, nz = rz * ct * cp + fz * sp;
    return [ring.x + rx * ct * r + nx * tube, ring.y + st * r + ny * tube, ring.z + rz * ct * r + nz * tube];
  };
  for (let i = 0; i < maj; i++) {
    const t1 = i / maj * TAU, t2 = (i + 1) / maj * TAU, tm = (t1 + t2) * 0.5;
    for (let j = 0; j < min; j++) {
      const p1 = j / min * TAU, p2 = (j + 1) / min * TAU, pm = (p1 + p2) * 0.5;
      const pts = [tubePt(t1, p1), tubePt(t2, p1), tubePt(t2, p2), tubePt(t1, p2)];
      const nx = rx * Math.cos(tm) * Math.cos(pm) + fx * Math.sin(pm);
      const ny = Math.sin(tm) * Math.cos(pm);
      const nz = rz * Math.cos(tm) * Math.cos(pm) + fz * Math.sin(pm);
      const sun = Math.max(0, nx * LIGHT_DIR[0] + ny * LIGHT_DIR[1] + nz * LIGHT_DIR[2]);
      const shade = clamp(0.7 + sun * 0.6 + (next ? 0.08 : 0), 0.55, 1.32);
      const fill = tone(baseCol === c.ring ? c.ring : baseCol, shade, 1);
      const cs = camSpace(cam, [ring.x, ring.y, ring.z]);
      quads.push({ d: cs.z + (pts[0][0] - ring.x) * cam.fx + (pts[0][2] - ring.z) * cam.fz, pts, fill, hot: sun > 0.72 });
    }
  }
  quads.sort((a, b) => b.d - a.d);
  for (const q of quads) {
    const sp = projectPoly3(cam, q.pts); if (!sp) continue;
    fillPoly(ctx, sp, q.fill, q.hot ? css(rgbOf(c.ringGlow), next ? 0.55 : 0.35) : null, 0.8);
  }
  // shimmering sparkles & direction ticks on the active gate
  if (ringPts.length === N || ok) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const count = next ? 12 : 7;
    for (let k = 0; k < count; k++) {
      const a = k / count * TAU + clock * (next ? 0.9 : 0.4) + idx;
      const rr = r * (1.06 + 0.03 * Math.sin(clock * 4 + k));
      const cs = camSpace(cam, [ring.x + rx * Math.cos(a) * rr, ring.y + Math.sin(a) * rr, ring.z + rz * Math.cos(a) * rr]);
      if (cs.z <= NEAR) continue;
      const p = toScreen(cs), tw = 0.45 + 0.55 * Math.abs(Math.sin(clock * 5.2 + k * 1.9 + idx));
      const rad = clamp(FOCAL * (next ? 0.95 : 0.6) / cs.z, 1.6, next ? 11 : 7) * (0.7 + 0.5 * tw);
      drawSoft(ctx, view, next && k % 3 === 0 ? c.ringNext : c.ringGlow, p[0], p[1], rad * 2.4, (next ? 0.9 : 0.6) * tw);
      ctx.fillStyle = css(rgbOf(c.sun), (next ? 0.9 : 0.65) * tw); ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(0.8, rad * 0.38), 0, TAU); ctx.fill();
    }
    if (next) {
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2 + Math.PI / 4 + clock * 0.35;
        const cs = camSpace(cam, [ring.x + rx * Math.cos(a) * r * 1.17, ring.y + Math.sin(a) * r * 1.17, ring.z + rz * Math.cos(a) * r * 1.17]);
        if (cs.z <= NEAR) continue;
        const p = toScreen(cs), sz = clamp(FOCAL * 1.25 / cs.z, 2.5, 15) * (0.85 + 0.25 * Math.sin(clock * 6 + k));
        ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(Math.PI / 4);
        ctx.fillStyle = css(rgbOf(c.ringNext), 0.9); ctx.fillRect(-sz * 0.55, -sz * 0.55, sz * 1.1, sz * 1.1);
        ctx.fillStyle = css(rgbOf(c.sun), 0.9); ctx.fillRect(-sz * 0.24, -sz * 0.24, sz * 0.48, sz * 0.48); ctx.restore();
      }
    }
    ctx.restore();
  }
}

function drawWindsock(ctx, cam, view, world, c, clock) {
  const ws = world.windsock; if (!ws) return;
  const topY = ws.poleH || 9;
  const cs = camSpace(cam, [ws.x, topY * 0.6, ws.z]); if (cs.z < 1.2) return;
  const pw = clamp(FOCAL * 0.38 / cs.z, 1.2, 5);
  line3(ctx, cam, [ws.x, 0, ws.z], [ws.x, topY, ws.z], pw, c.tower);
  line3(ctx, cam, [ws.x - 1.1, topY - 0.55, ws.z], [ws.x + 1.1, topY - 0.55, ws.z], pw * 0.8, tone(c.tower, 0.7));
  const dir = ws.dir || 0, ax = Math.sin(dir), az = -Math.cos(dir);
  const qx = -az, qz = ax, len = ws.length || 5.5, strength = clamp(ws.strength || 0.4, 0.15, 1);
  const segs = 6, quads = [];
  const ringAt = (i) => {
    const t = i / segs, d = t * len;
    const droop = (0.15 + 0.45 * strength) * t * t * len + Math.sin(clock * 5.5 + i * 1.3) * 0.12 * t;
    const cx = ws.x + ax * d, cy = topY - droop, cz = ws.z + az * d;
    const rad = 0.82 * (1 - 0.7 * t) * (0.85 + 0.25 * strength);
    return [[cx + qx * rad, cy, cz + qz * rad], [cx, cy + rad, cz], [cx - qx * rad, cy, cz - qz * rad], [cx, cy - rad, cz]];
  };
  for (let i = 0; i < segs; i++) {
    const a = ringAt(i), b = ringAt(i + 1);
    const col = i % 2 ? c.marking : c.windsock;
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      const pts = [a[k], a[k2], b[k2], b[k]];
      quads.push({ pts, fill: tone(col, 0.82 + (k === 0 || k === 1 ? 0.2 : 0)) });
    }
  }
  for (let i = quads.length - 1; i >= 0; i--) fill3(ctx, cam, quads[i].pts, quads[i].fill, 'rgba(40,22,12,0.25)', 0.6);
  // mouth ring
  const m = ringAt(0);
  for (let k = 0; k < 4; k++) line3(ctx, cam, m[k], m[(k + 1) % 4], Math.max(1, pw * 0.7), tone(c.tower, 0.55));
}

function drawLights(ctx, cam, view, world, c, pal, clock) {
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (const L of world.lights || []) {
    const cs = camSpace(cam, [L.x, L.y, L.z]); if (cs.z < 1.4 || cs.z > 1700) continue;
    const p = toScreen(cs); if (p[0] < -40 || p[0] > W + 40 || p[1] < -40 || p[1] > H + 40) continue;
    let col = L.color || '#ffffff', inten = 1, size = L.size || 1;
    if (L.kind === 'edge') { col = pal === 'dusk' ? '#ffe1a6' : '#fff0c4'; inten = pal === 'dusk' ? 1.0 : 0.85; }
    else if (L.kind === 'threshold') { col = c.hudOk; inten = 0.95; }
    else if (L.kind === 'papi') { inten = 1.0; size = 1.15; }
    else if (L.kind === 'beacon') { const bl = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(clock * 4.4 + L.phase), 3); inten = 0.35 + bl; size = 1.45; }
    else if (L.kind === 'windsock') { inten = 0.8; }
    const core = clamp(FOCAL * size * (L.kind === 'edge' ? 0.42 : 0.6) / cs.z, 1.0, 16);
    const halo = core * (L.kind === 'edge' ? 4.4 : 5.2);
    drawSoft(ctx, view, col, p[0], p[1], halo, Math.min(0.85, 0.58 * inten));
    ctx.fillStyle = css(rgbOf(col), Math.min(1, 0.92 * inten)); ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(0.8, core * 0.62), 0, TAU); ctx.fill();
    if (L.kind === 'beacon' || L.kind === 'papi') { ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(0.5, core * 0.28), 0, TAU); ctx.fill(); }
  }
  ctx.restore();
}

function drawWorldItems(ctx, cam, view, world, scene, ac, c, pal, clock) {
  const items = [];
  for (const f of scene.faces) {
    const dx = cam.x - f.c[0], dy = cam.y - f.c[1], dz = cam.z - f.c[2];
    if (f.n[0] * dx + f.n[1] * dy + f.n[2] * dz <= 0) continue;
    const cs = camSpace(cam, f.c);
    if (cs.z < -f.rad - 1 || cs.z > 2650) continue;
    if (cs.z > f.rad + 1) {
      const sx = CX + FOCAL * cs.x / cs.z, sy = CY - FOCAL * cs.y / cs.z, rp = FOCAL * f.rad / cs.z;
      if (sx + rp < -10 || sx - rp > W + 10 || sy + rp < -10 || sy - rp > H + 10) continue;
    }
    items.push({ d: cs.z, k: 0, f });
  }
  for (let i = 0; i < (world.rings || []).length; i++) {
    const ring = world.rings[i], r = ring.r || 20;
    const cs = camSpace(cam, [ring.x, ring.y, ring.z]);
    if (cs.z < -r - 2 || cs.z > 2500) continue;
    if (cs.z > r + 1) {
      const sx = CX + FOCAL * cs.x / cs.z, sy = CY - FOCAL * cs.y / cs.z, rp = FOCAL * (r + 2) / cs.z;
      if (sx + rp < -20 || sx - rp > W + 20 || sy + rp < -20 || sy - rp > H + 20) continue;
    }
    items.push({ d: cs.z, k: 1, i });
  }
  const ws = world.windsock;
  if (ws) { const cs = camSpace(cam, [ws.x, ws.poleH * 0.7, ws.z]); if (cs.z > 0.8 && cs.z < 2400) items.push({ d: cs.z, k: 2 }); }
  items.sort((a, b) => b.d - a.d);
  for (const it of items) {
    if (it.k === 0) {
      const f = it.f;
      const fi = Math.min(FOG_MAX, Math.round(clamp((it.d - 300) / 2350, 0, 0.56) / FOG_STEP));
      const sp = projectPoly3(cam, f.pts); if (!sp) continue;
      const fill = faceFill(f, fi, scene.fogRgb);
      tracePoly(ctx, sp); ctx.fillStyle = fill; ctx.fill();
      if (f.edge && it.d < 1250) {
        ctx.strokeStyle = `rgba(30,14,10,${it.d < 520 ? 0.24 : 0.15})`; ctx.lineWidth = it.d < 520 ? 0.9 : 0.7; ctx.stroke();
      }
    } else if (it.k === 1) drawRing(ctx, cam, view, world, scene, ac, it.i, c, pal, clock);
    else drawWindsock(ctx, cam, view, world, c, clock);
  }
}

// ---------- chase-view aircraft (locally built low-wing prop racer) ----------
function drawAircraft(ctx, cam, view, game, c, pal, clock) {
  const ac = game.aircraft; if (!ac) return;
  const yaw = ac.yaw || 0, pitch = ac.pitch || 0, roll = (ac.roll || 0) + (ac.crashed ? 0.16 : 0);
  const sf = Math.sin(yaw), cf = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch), sr = Math.sin(roll), cr = Math.cos(roll);
  const Fx = sf * cp, Fy = sp, Fz = -cf * cp;
  const R0x = cf, R0z = sf, U0x = -sf * sp, U0y = cp, U0z = cf * sp;
  const Rx = R0x * cr - U0x * sr, Ry = -U0y * sr, Rz = R0z * cr - U0z * sr;
  const Ux = U0x * cr + R0x * sr, Uy = U0y * cr, Uz = U0z * cr + R0z * sr;
  const px = ac.pos.x, py = ac.pos.y, pz = ac.pos.z;
  const toWorld = (lx, ly, lz) => [px + Rx * lx + Ux * ly + Fx * lz, py + Ry * lx + Uy * ly + Fy * lz, pz + Rz * lx + Uz * ly + Fz * lz];
  const llx = LIGHT_DIR[0] * Rx + LIGHT_DIR[1] * Ry + LIGHT_DIR[2] * Rz;
  const lly = LIGHT_DIR[0] * Ux + LIGHT_DIR[1] * Uy + LIGHT_DIR[2] * Uz;
  const llz = LIGHT_DIR[0] * Fx + LIGHT_DIR[1] * Fy + LIGHT_DIR[2] * Fz;
  const dusk = pal === 'dusk';
  const base = ac.crashed ? mixHex(c.aircraft, '#40302c', 0.38) : c.aircraft;
  const accent = c.aircraftAccent, lightCol = mixHex(base, '#ffffff', 0.32), shadeCol = mixHex(base, '#5f6a76', 0.36);
  const glassA = mixHex(c.cockpit, '#0c1820', 0.25), glassB = mixHex(c.cockpit, '#5fb8da', 0.42), glassC = mixHex(c.cockpit, '#9be8ff', 0.6);
  const faces = [];
  const addFace = (ptsL, colorHex, nL, opts = {}) => {
    const pts = ptsL.map(p => toWorld(p[0], p[1], p[2])), sp = [];
    let d = 0;
    const nl = Math.hypot(nL[0], nL[1], nL[2]) || 1, nx = nL[0] / nl, ny = nL[1] / nl, nz = nL[2] / nl;
    for (const p of pts) {
      const cs = camSpace(cam, p); if (cs.z <= NEAR) return;
      d += cs.z; sp.push(toScreen(cs));
    }
    d /= pts.length;
    const lum = Math.max(0, nx * llx + ny * lly + nz * llz);
    const f = opts.flat ? 1 : clamp((dusk ? 0.68 : 0.7) + lum * 0.48 + (opts.lift || 0), 0.48, 1.32);
    faces.push({ d, sp, fill: opts.fill || tone(colorHex, f, opts.alpha == null ? 1 : opts.alpha), edge: opts.edge });
  };

  // Fuselage stations (z, half-width, half-height, centre-y)
  const st = [
    [4.35, 0.34, 0.34, 0.02], [3.85, 0.58, 0.6, 0.02], [2.85, 0.69, 0.72, 0.04], [1.6, 0.7, 0.74, 0.06],
    [0.2, 0.66, 0.72, 0.08], [-1.4, 0.54, 0.6, 0.12], [-2.9, 0.36, 0.42, 0.2], [-4.1, 0.17, 0.22, 0.33], [-4.66, 0.045, 0.08, 0.42],
  ];
  const sides = 8;
  for (let j = 0; j < st.length - 1; j++) {
    const A = st[j], B = st[j + 1];
    for (let k = 0; k < sides; k++) {
      const a1 = (k + 0.5) / sides * TAU, a2 = (k + 1.5) / sides * TAU, am = (a1 + a2) * 0.5;
      const p1 = [Math.cos(a1) * A[1], A[3] + Math.sin(a1) * A[2], A[0]];
      const p2 = [Math.cos(a2) * A[1], A[3] + Math.sin(a2) * A[2], A[0]];
      const p3 = [Math.cos(a2) * B[1], B[3] + Math.sin(a2) * B[2], B[0]];
      const p4 = [Math.cos(a1) * B[1], B[3] + Math.sin(a1) * B[2], B[0]];
      const as = Math.sin(am);
      const col = j === 0 ? accent : as < -0.2 ? accent : base;
      addFace([p1, p2, p3, p4], col, [Math.cos(am), Math.sin(am), 0], { edge: true, lift: 0.02 });
    }
  }
  // thin cream livery pinstripe along upper fuselage sides
  for (const side of [-1, 1]) {
    const p = [[side * 0.705, 0.38, 2.3], [side * 0.72, 0.38, 0.25], [side * 0.72, 0.5, 0.25], [side * 0.705, 0.5, 2.3]];
    addFace(p, lightCol, [side, 0.25, 0], { edge: false, lift: 0.08 });
  }

  // Main wings with cream panels and crimson root cuff / tip
  const wT = [0, 0.17, 0.55, 0.79, 1], wZLE = [1.82, 1.72, 1.3, 0.92, 0.46], wZTE = [-1.12, -1.08, -0.88, -0.68, -0.56];
  const wY = t => -0.09 + 0.46 * t;
  const wTh = t => 0.17 * (1 - 0.58 * t);
  for (const side of [-1, 1]) {
    for (let p = 0; p < wT.length - 1; p++) {
      const t0 = wT[p], t1 = wT[p + 1];
      const x0 = side * lerp(0.42, 6.2, t0), x1 = side * lerp(0.42, 6.2, t1);
      const y0 = wY(t0), y1 = wY(t1), th0 = wTh(t0), th1 = wTh(t1);
      const le0 = wZLE[p], le1 = wZLE[p + 1], te0 = wZTE[p], te1 = wZTE[p + 1];
      const panelCols = [accent, base, p === 2 ? mixHex(base, '#aeb8c4', 0.28) : base, accent];
      addFace([[x0, y0 + th0, le0], [x1, y1 + th1, le1], [x1, y1 + th1, te1], [x0, y0 + th0, te0]], panelCols[p], [side * 0.06, 1, 0], { edge: true, lift: 0.04 });
      addFace([[x0, y0 - th0, te0], [x1, y1 - th1, te1], [x1, y1 - th1, le1], [x0, y0 - th0, le0]], p === 1 || p === 2 ? shadeCol : mixHex(accent, '#3a1512', 0.35), [side * 0.06, -1, 0], { edge: false });
      addFace([[x0, y0 + th0, le0], [x1, y1 + th1, le1], [x1, y1 - th1, le1], [x0, y0 - th0, le0]], lightCol, [0.2, 0.35, 1], { edge: false, lift: 0.06 });
      // hinged flap / aileron hint on trailing edge
      if (p >= 1 && p <= 2) {
        const zt0 = te0 - 0.02, zt1 = te1 - 0.02;
        addFace([[x0, y0 + th0 + 0.02, zt0], [x1, y1 + th1 + 0.02, zt1], [x1, y1 + th1 + 0.02, zt1 - 0.28], [x0, y0 + th0 + 0.02, zt0 - 0.32]], mixHex(shadeCol, base, 0.45), [side * 0.06, 1, 0], { edge: true });
      }
    }
    // wingtip cap
    const tx = side * 6.2, ty = wY(1), tzL = wZLE[4], tzT = wZTE[4];
    addFace([[tx, ty + 0.075, tzL], [tx, ty + 0.075, tzT], [tx, ty - 0.075, tzT], [tx, ty - 0.075, tzL]], accent, [side, 0, 0], { edge: true });
  }

  // Horizontal stabilisers
  for (const side of [-1, 1]) {
    const hT = [0, 0.62, 1], hX = [0.2, 1.45, 2.5], hY = t => 0.35 + 0.12 * t, hLE = [-3.45, -3.8, -4.12], hTE = [-4.52, -4.68, -4.78], hTh = t => 0.075 * (1 - 0.4 * t);
    for (let p = 0; p < 2; p++) {
      const x0 = side * hX[p], x1 = side * hX[p + 1], y0 = hY(hT[p]), y1 = hY(hT[p + 1]), th0 = hTh(hT[p]), th1 = hTh(hT[p + 1]);
      const col = p === 0 ? base : accent;
      addFace([[x0, y0 + th0, hLE[p]], [x1, y1 + th1, hLE[p + 1]], [x1, y1 + th1, hTE[p + 1]], [x0, y0 + th0, hTE[p]]], col, [side * 0.05, 1, 0], { edge: true, lift: 0.03 });
      addFace([[x0, y0 - th0, hTE[p]], [x1, y1 - th1, hTE[p + 1]], [x1, y1 - th1, hLE[p + 1]], [x0, y0 - th0, hLE[p]]], shadeCol, [side * 0.05, -1, 0], { edge: false });
      addFace([[x0, y0 + th0, hLE[p]], [x1, y1 + th1, hLE[p + 1]], [x1, y1 - th1, hLE[p + 1]], [x0, y0 - th0, hLE[p]]], lightCol, [0.2, 0.3, 1], { edge: false, lift: 0.05 });
    }
  }

  // Vertical fin (both sides) with cream flash
  for (const side of [-1, 1]) {
    const x = side * 0.075;
    const rLE = [-3.42, 0.32, 0], tLE = [-4.03, 2.2, 0], tTE = [-4.64, 2.2, 0], rTE = [-4.64, 0.28, 0];
    const P = (y, z) => [x, y, z];
    addFace([P(0.32, -3.42), P(2.2, -4.03), P(2.2, -4.64), P(0.28, -4.64)], accent, [side, 0, 0], { edge: true, lift: 0.03 });
    const a = [x, 0.95, -3.72], b = [x, 1.38, -3.88], c = [x, 1.38, -4.65], d = [x, 0.92, -4.65];
    addFace([a, b, c, d], lightCol, [side, 0, 0], { edge: false, lift: 0.09 });
    addFace([P(2.2, -4.03), P(2.24, -4.08), P(2.24, -4.66), P(2.2, -4.64)], accent, [0, 1, 0.3], { edge: false });
    void rLE; void tLE; void tTE; void rTE;
  }

  // Glass canopy (teardrop dome, rows of glossy panels)
  const can = [[2.55, 0.12, 0.5], [1.95, 0.42, 1.02], [0.95, 0.55, 1.3], [-0.05, 0.49, 1.12], [-0.88, 0.28, 0.72]];
  const cu = [-1, -0.58, 0, 0.58, 1];
  const canopyRow = (k, i) => {
    const s = can[k], u = cu[i];
    return [s[1] * u, 0.52 + (s[2] - 0.52) * Math.pow(Math.max(0, 1 - u * u), 0.72), s[0]];
  };
  const cCols = [glassA, glassB, glassC, glassA];
  for (let k = 0; k < can.length - 1; k++) for (let i = 0; i < 4; i++) {
    const pts = [canopyRow(k, i), canopyRow(k, i + 1), canopyRow(k + 1, i + 1), canopyRow(k + 1, i)];
    const uM = (cu[i] + cu[i + 1]) * 0.5;
    addFace(pts, cCols[i], [uM * 0.7, 0.8, k < 2 ? 0.35 : -0.2], { edge: true, lift: 0.16, flat: false });
  }
  // canopy sill / rear fairing
  for (const side of [-1, 1]) {
    addFace([[side * 0.12, 0.54, 2.52], [side * 0.57, 0.56, 0.95], [side * 0.57, 0.63, 0.95], [side * 0.12, 0.6, 2.52]], lightCol, [side, 0.3, 0], { edge: false, lift: 0.12 });
    addFace([[side * 0.6, 0.52, 0.9], [side * 0.34, 0.5, -0.85], [side * 0.34, 0.6, -0.85], [side * 0.6, 0.6, 0.9]], accent, [side, 0.3, 0], { edge: true, lift: 0.04 });
  }

  // Spinner plus propeller blur disc / blades
  const spinSt = [[4.3, 0.35], [4.55, 0.31], [4.82, 0.18], [5.02, 0.02]];
  for (let j = 0; j < spinSt.length - 1; j++) for (let k = 0; k < 8; k++) {
    const a1 = k / 8 * TAU, a2 = (k + 1) / 8 * TAU;
    const p1 = [Math.cos(a1) * spinSt[j][1], 0.02 + Math.sin(a1) * spinSt[j][1], spinSt[j][0]];
    const p2 = [Math.cos(a2) * spinSt[j][1], 0.02 + Math.sin(a2) * spinSt[j][1], spinSt[j][0]];
    const p3 = [Math.cos(a2) * spinSt[j + 1][1], 0.02 + Math.sin(a2) * spinSt[j + 1][1], spinSt[j + 1][0]];
    const p4 = [Math.cos(a1) * spinSt[j + 1][1], 0.02 + Math.sin(a1) * spinSt[j + 1][1], spinSt[j + 1][0]];
    addFace([p1, p2, p3, p4], j === 0 ? lightCol : accent, [Math.cos((a1 + a2) / 2), Math.sin((a1 + a2) / 2), 0.2], { edge: false, flat: j === 0 });
  }
  const propZ = 4.9, propRad = 1.95, propAng = clock * ((ac.throttle || 0) * 58 + 2) + 0.6;
  if ((ac.throttle || 0) > 0.08 && !ac.crashed) {
    for (let k = 0; k < 14; k++) {
      const a1 = k / 14 * TAU, a2 = (k + 1) / 14 * TAU;
      const pts = [];
      for (const [a, r] of [[a1, 1.02], [a2, 1.02], [a2, propRad], [a1, propRad]]) pts.push([Math.cos(a) * r, 0.02 + Math.sin(a) * r, propZ]);
      const cs = camSpace(cam, toWorld(pts[0][0], pts[0][1], pts[0][2]));
      faces.push({ d: cs.z, sp: [] }); // placeholder replaced below
      faces.pop();
      // bluish translucent blur ring
      const sp = [];
      for (const p of pts) { const cw = camSpace(cam, toWorld(p[0], p[1], p[2])); if (cw.z <= NEAR) { sp.length = 0; break; } sp.push(toScreen(cw)); }
      if (sp.length === 4) faces.push({ d: cs.z, sp, fill: css(rgbOf(c.propDisc), 0.13), edge: false });
    }
    for (let k = 0; k < 3; k++) {
      const a = propAng + k * TAU / 3, da = 0.15;
      const pts = [[-0.55 * Math.sin(a) * 0.35, 0.02 + 0.55 * Math.cos(a) * 0.35, propZ], [1.96 * Math.cos(a), 0.02 + 1.96 * Math.sin(a), propZ]];
      void pts;
      const q = [
        [Math.cos(a - da) * 0.36, 0.02 + Math.sin(a - da) * 0.36, propZ], [Math.cos(a + da) * 0.36, 0.02 + Math.sin(a + da) * 0.36, propZ],
        [Math.cos(a + da * 0.55) * propRad, 0.02 + Math.sin(a + da * 0.55) * propRad, propZ], [Math.cos(a - da * 0.55) * propRad, 0.02 + Math.sin(a - da * 0.55) * propRad, propZ],
      ];
      const sp = []; let d = 0, ok = true;
      for (const p of q) { const cw = camSpace(cam, toWorld(p[0], p[1], p[2])); if (cw.z <= NEAR) { ok = false; break; } d += cw.z; sp.push(toScreen(cw)); }
      if (ok) faces.push({ d: d / 4, sp, fill: css(rgbOf(c.prop), 0.42), edge: false });
    }
  } else {
    for (let k = 0; k < 3; k++) {
      const a = propAng + k * TAU / 3;
      const q = [[Math.cos(a - 0.05) * 0.38, 0.02 + Math.sin(a - 0.05) * 0.38, propZ], [Math.cos(a + 0.05) * 0.38, 0.02 + Math.sin(a + 0.05) * 0.38, propZ], [Math.cos(a + 0.09) * 1.95, 0.02 + Math.sin(a + 0.09) * 1.95, propZ], [Math.cos(a - 0.09) * 1.95, 0.02 + Math.sin(a - 0.09) * 1.95, propZ]];
      const sp = []; let d = 0, ok = true;
      for (const p of q) { const cw = camSpace(cam, toWorld(p[0], p[1], p[2])); if (cw.z <= NEAR) { ok = false; break; } d += cw.z; sp.push(toScreen(cw)); }
      if (ok) faces.push({ d: d / 4, sp, fill: tone(c.prop, 0.85), edge: false });
    }
  }

  // Landing gear wheels (cylinders seen from behind) and belly exhaust
  if (ac.gearDown !== false) {
    const addWheel = (cx, cy, cz, rad, halfW) => {
      const n = 8;
      for (const side of [-1, 1]) {
        const pts = [];
        for (let k = 0; k < n; k++) { const a = k / n * TAU; pts.push([cx + side * halfW, cy + Math.cos(a) * rad, cz + Math.sin(a) * rad]); }
        addFace(pts, '#191b20', [side, 0, 0], { edge: false, flat: true, lift: -0.06 });
        const hub = [];
        for (let k = 0; k < n; k++) { const a = k / n * TAU; hub.push([cx + side * (halfW + 0.015), cy + Math.cos(a) * rad * 0.42, cz + Math.sin(a) * rad * 0.42]); }
        addFace(hub, '#9aa2aa', [side, 0, 0], { edge: false, lift: 0.02 });
      }
      for (let k = 0; k < n; k++) {
        const a1 = k / n * TAU, a2 = (k + 1) / n * TAU;
        addFace([[cx - halfW, cy + Math.cos(a1) * rad, cz + Math.sin(a1) * rad], [cx - halfW, cy + Math.cos(a2) * rad, cz + Math.sin(a2) * rad], [cx + halfW, cy + Math.cos(a2) * rad, cz + Math.sin(a2) * rad], [cx + halfW, cy + Math.cos(a1) * rad, cz + Math.sin(a1) * rad]], '#22242a', [0, Math.cos((a1 + a2) / 2), Math.sin((a1 + a2) / 2)], { edge: false, flat: true, lift: -0.1 });
      }
    };
    addWheel(1.32, -1.38, 0.72, 0.42, 0.13); addWheel(-1.32, -1.38, 0.72, 0.42, 0.13); addWheel(0, -0.86, -3.95, 0.18, 0.07);
  }

  faces.sort((a, b) => b.d - a.d);
  for (const f of faces) {
    if (!f.sp || f.sp.length < 3) continue;
    fillPoly(ctx, f.sp, f.fill, f.edge ? 'rgba(22,14,14,0.34)' : null, 0.85);
  }
  // gear struts over the mesh
  if (ac.gearDown !== false) {
    const sw = clamp(FOCAL * 0.14 / 18, 1.5, 6);
    for (const side of [-1, 1]) {
      line3(ctx, cam, toWorld(side * 1.5, -0.12, 0.86), toWorld(side * 1.32, -1.26, 0.74), sw, '#2c3036');
      line3(ctx, cam, toWorld(side * 1.02, -0.2, 0.86), toWorld(side * 1.32, -0.95, 0.76), sw * 0.62, '#3b4047');
    }
    line3(ctx, cam, toWorld(0, -0.2, -3.85), toWorld(0, -0.78, -3.95), sw * 0.55, '#2c3036');
  }
  // navigation lights, tail strobe and canopy glint
  const navs = [
    [toWorld(-6.26, wY(1) + 0.02, 0.32), '#ff4a4a', 0.85 + 0.15 * Math.sin(clock * 4)],
    [toWorld(6.26, wY(1) + 0.02, 0.32), '#52ff8a', 0.85 + 0.15 * Math.sin(clock * 4 + 1)],
    [toWorld(0, 2.26, -4.62), '#fff8e6', (Math.sin(clock * 5.2 + 1.7) > 0.72 ? 1 : 0.22)],
  ];
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  for (const [wp, col, a] of navs) {
    const cs = camSpace(cam, wp); if (cs.z <= NEAR) continue;
    const p = toScreen(cs), rr = clamp(FOCAL * (col === '#fff8e6' ? 0.5 : 0.62) / cs.z, 2.2, 18);
    drawSoft(ctx, view, col, p[0], p[1], rr * 2.7, Math.min(1, 0.82 * a));
    ctx.fillStyle = css(rgbOf(col), Math.min(1, a)); ctx.beginPath(); ctx.arc(p[0], p[1], rr * 0.5, 0, TAU); ctx.fill();
  }
  const gl = camSpace(cam, toWorld(0, 1.24, 0.95));
  if (gl.z > NEAR) { const gp = toScreen(gl); drawSoft(ctx, view, '#8fe7ff', gp[0], gp[1], clamp(FOCAL * 0.75 / gl.z, 3, 26), 0.26); }
  ctx.restore();
}

// ---------- events, exhaust trail and particles ----------
const FIRE_COLS = ['#fff4b8', '#ffd166', '#ffab35', '#ff7b22', '#ec4a1c'];
const SMOKE_COLS = ['#241f1f', '#342c2b', '#443b38', '#1b1819'];
function consumeEvents(view, game, world, scene, c, pal) {
  const ac = game.aircraft, rnd = () => view.rng();
  for (const e of ac.events || []) {
    if (!e || view.seenEvents.has(e)) continue;
    view.seenEvents.add(e);
    if (e.type === 'ring') {
      const ring = world.rings[e.index], o = scene.rings[e.index], r = ring ? ring.r || 20 : 20;
      if (ring && o) {
        for (let k = 0; k < 30; k++) {
          const a = rnd() * TAU, rr = r * (0.9 + rnd() * 0.14);
          const x = ring.x + o.right[0] * Math.cos(a) * rr, y = ring.y + Math.sin(a) * rr, z = ring.z + o.right[2] * Math.cos(a) * rr;
          const sp = 2 + rnd() * 8;
          spawnP(view, k % 3 === 0 ? 'fire' : 'spark', {
            x, y, z, vx: o.right[0] * Math.cos(a) * sp + o.fwd[0] * (rnd() * 6 - 2), vy: Math.sin(a) * sp + 1.5,
            vz: o.right[2] * Math.cos(a) * sp + o.fwd[2] * (rnd() * 6 - 2), life: 0.55 + rnd() * 0.7, size: 0.7 + rnd() * 0.8,
            grow: 0.8, drag: 0.9, lift: 1.4, color: k % 4 === 0 ? '#ffffff' : k % 3 === 0 ? c.ringGlow : c.ring,
          });
        }
      }
    } else if (e.type === 'crash') {
      const p = ac.pos;
      for (let k = 0; k < 38; k++) {
        const a = rnd() * TAU, sp = 3 + rnd() * 13;
        spawnP(view, 'fire', {
          x: p.x + (rnd() - 0.5) * 2.5, y: p.y + rnd() * 1.5, z: p.z + (rnd() - 0.5) * 2.5,
          vx: Math.cos(a) * sp, vy: 2 + rnd() * 9, vz: Math.sin(a) * sp, life: 0.55 + rnd() * 0.95, size: 1.4 + rnd() * 2.1,
          grow: 2.2, drag: 0.7, lift: 3.4, color: FIRE_COLS[k % FIRE_COLS.length],
        });
      }
      for (let k = 0; k < 22; k++) {
        const a = rnd() * TAU, sp = 1 + rnd() * 5;
        spawnP(view, 'smoke', {
          x: p.x + (rnd() - 0.5) * 3, y: p.y + 1 + rnd() * 2, z: p.z + (rnd() - 0.5) * 3,
          vx: Math.cos(a) * sp, vy: 3 + rnd() * 5, vz: Math.sin(a) * sp, life: 1.8 + rnd() * 2.0, size: 1.8 + rnd() * 1.8,
          grow: 1.7, drag: 0.55, lift: 1.6, color: SMOKE_COLS[k % SMOKE_COLS.length],
        });
      }
      for (let k = 0; k < 18; k++) {
        const a = rnd() * TAU, sp = 5 + rnd() * 14;
        spawnP(view, 'debris', {
          x: p.x, y: p.y + 0.6, z: p.z, vx: Math.cos(a) * sp, vy: 5 + rnd() * 11, vz: Math.sin(a) * sp,
          life: 1.4 + rnd() * 1.2, size: 0.25 + rnd() * 0.45, grav: 14, drag: 0.35, color: k % 2 ? '#2b211e' : accentOf(c),
        });
      }
      for (let k = 0; k < 16; k++) {
        const a = rnd() * TAU, sp = 6 + rnd() * 16;
        spawnP(view, 'spark', { x: p.x, y: p.y + 0.8, z: p.z, vx: Math.cos(a) * sp, vy: 3 + rnd() * 10, vz: Math.sin(a) * sp, life: 0.5 + rnd() * 0.6, size: 0.5 + rnd() * 0.5, grav: 5, drag: 0.6, color: '#ffd166' });
      }
    } else if (e.type === 'touchdown') {
      const p = ac.pos;
      for (let k = 0; k < 14; k++) {
        const side = k % 2 ? 1 : -1, a = rnd() * TAU, sp = 0.8 + rnd() * 2.8;
        spawnP(view, 'tire', {
          x: p.x + side * 1.3 + (rnd() - 0.5), y: 0.45, z: p.z - 1.2 + (rnd() - 0.5) * 2,
          vx: Math.cos(a) * sp, vy: 0.5 + rnd() * 1.6, vz: Math.sin(a) * sp + 1.2, life: 0.7 + rnd() * 0.9, size: 0.8 + rnd() * 0.9,
          grow: 1.6, drag: 1.1, lift: 1.0, color: mixHex(c.smoke, '#ffffff', 0.3),
        });
      }
    } else if (e.type === 'lightning') {
      view.flash = Math.max(view.flash, 0.9 * (e.intensity || 0.8));
      view.bolt = { life: 0.24, x: W * (0.18 + rnd() * 0.64), dx: (rnd() - 0.5) * 140, seed: ((rnd() * 1e6) | 0) + 17 };
      for (let k = 0; k < 8; k++) spawnP(view, 'spark', { x: ac.pos.x + (rnd() - 0.5) * 3, y: ac.pos.y + rnd() * 2, z: ac.pos.z + (rnd() - 0.5) * 3, vx: (rnd() - 0.5) * 12, vy: (rnd() - 0.5) * 10, vz: (rnd() - 0.5) * 12, life: 0.25 + rnd() * 0.3, size: 0.45, color: '#cfe9ff' });
    } else if (e.type === 'allRings' || e.type === 'complete') {
      const p = ac.pos;
      for (let k = 0; k < 26; k++) {
        const a = rnd() * TAU, b = rnd() * Math.PI, sp = 2.5 + rnd() * 6.5;
        spawnP(view, k % 2 ? 'spark' : 'fire', { x: p.x, y: p.y + 0.5, z: p.z, vx: Math.sin(b) * Math.cos(a) * sp, vy: Math.cos(b) * sp + 1.5, vz: Math.sin(b) * Math.sin(a) * sp, life: 0.7 + rnd() * 0.8, size: 0.65 + rnd() * 0.6, grow: 0.6, drag: 0.8, lift: 0.8, color: k % 3 ? c.ring : c.ringGlow });
      }
    } else if (e.type === 'gust') {
      for (let k = 0; k < 7; k++) spawnP(view, 'dust', { x: ac.pos.x + (rnd() - 0.5) * 7, y: ac.pos.y + 1 + (rnd() - 0.5) * 3, z: ac.pos.z + (rnd() - 0.5) * 7, vx: -(e.dirX || 0) * (3 + rnd() * 5), vy: 0.3, vz: -(e.dirZ || 0) * (3 + rnd() * 5), life: 0.6 + rnd() * 0.5, size: 1.0 + rnd(), grow: 1.4, drag: 1.0, color: mixHex(c.sand, c.haze, 0.35) });
    }
  }
}
function accentOf(c) { return c.aircraftAccent || '#c8382f'; }

function emitAmbientParticles(view, ac, world, c, pal, dt) {
  if (dt <= 0) return;
  const rnd = () => view.rng(), tm = view.timers;
  if (ac.crashed) {
    tm.crash -= dt;
    if (tm.crash <= 0) {
      tm.crash = 0.075;
      const p = ac.pos;
      for (let k = 0; k < 2; k++) spawnP(view, 'smoke', {
        x: p.x + (rnd() - 0.5) * 2.4, y: p.y + 1.2 + rnd() * 1.4, z: p.z + (rnd() - 0.5) * 2.4,
        vx: (rnd() - 0.5) * 1.8 + 0.8, vy: 3.2 + rnd() * 2.8, vz: (rnd() - 0.5) * 1.8, life: 2.2 + rnd() * 1.8, size: 1.9 + rnd() * 1.7, grow: 1.5, drag: 0.5, lift: 1.3, color: SMOKE_COLS[(rnd() * 4) | 0],
      });
      if (rnd() < 0.75) spawnP(view, 'fire', {
        x: p.x + (rnd() - 0.5) * 2.0, y: p.y + 0.6 + rnd(), z: p.z + (rnd() - 0.5) * 2.0,
        vx: (rnd() - 0.5) * 2.2, vy: 2.5 + rnd() * 3, vz: (rnd() - 0.5) * 2.2, life: 0.45 + rnd() * 0.5, size: 1.0 + rnd() * 1.0, grow: 1.6, drag: 0.7, lift: 2.6, color: FIRE_COLS[(rnd() * FIRE_COLS.length) | 0],
      });
    }
  } else tm.crash = 0;
  if (ac.onGround && !ac.crashed && (ac.speed || 0) > 8) {
    tm.dust -= dt;
    if (tm.dust <= 0) {
      tm.dust = 0.065;
      const yw = ac.yaw || 0, bx = -Math.sin(yw), bz = Math.cos(yw), side = rnd() < 0.5 ? -1 : 1;
      spawnP(view, 'dust', { x: ac.pos.x + bx * 1.8 + Math.cos(yw) * side * 1.3, y: 0.35, z: ac.pos.z + bz * 1.8 + Math.sin(yw) * side * 1.3, vx: bx * (1.5 + rnd() * 2), vy: 0.5 + rnd(), vz: bz * (1.5 + rnd() * 2), life: 0.55 + rnd() * 0.55, size: 0.6 + rnd() * 0.7, grow: 1.6, drag: 1.2, lift: 0.6, color: mixHex(c.sand, c.smoke, 0.28) });
    }
  } else tm.dust = 0;
  if (!ac.crashed && !ac.onGround && (ac.damage || 0) > 55) {
    tm.damage -= dt;
    if (tm.damage <= 0) {
      tm.damage = 0.07;
      const yw = ac.yaw || 0;
      spawnP(view, 'smoke', { x: ac.pos.x - Math.sin(yw) * 2.4, y: ac.pos.y + 0.25, z: ac.pos.z + Math.cos(yw) * 2.4, vx: -Math.sin(yw) * 2 + (rnd() - 0.5) * 1.4, vy: 0.8 + rnd(), vz: Math.cos(yw) * 2 + (rnd() - 0.5) * 1.4, life: 0.8 + rnd() * 0.7, size: 0.7 + rnd() * 0.5, grow: 1.3, drag: 1.1, lift: 0.8, color: ac.damage > 82 ? '#2a2424' : '#58514e' });
    }
  } else tm.damage = 0;
}

function drawTrail(ctx, cam, view, ac, c, pal) {
  const smoke = pal === 'dusk' ? mixHex(c.smoke, c.sand, 0.34) : mixHex(c.smoke, '#ffffff', 0.26);
  for (let i = 0; i < (ac.trail || []).length; i++) {
    const p = ac.trail[i], age = 2.4 - p.life;
    if (age < 0) continue;
    const cs = camSpace(cam, [p.x, p.y + 0.1, p.z]); if (cs.z < 2.2 || cs.z > 1100) continue;
    const s = toScreen(cs), rad = clamp(FOCAL * (0.5 + age * 0.96) / cs.z, 1.6, 74);
    const alpha = clamp(age / 0.14, 0, 1) * clamp(p.life / 2.4, 0, 1) * (cs.z < 10 ? 0.05 : 0.17);
    drawSoft(ctx, view, smoke, s[0], s[1], rad, alpha);
  }
}

function drawParticles(ctx, cam, view, c, pal) {
  const ps = view.particles; if (!ps.length) return;
  ctx.save();
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i], age = 1 - p.life / p.max, a = clamp(p.life / p.max, 0, 1);
    const cs = camSpace(cam, [p.x, p.y, p.z]); if (cs.z < 0.8 || cs.z > 1500) continue;
    const s = toScreen(cs);
    if (s[0] < -160 || s[0] > W + 160 || s[1] < -160 || s[1] > H + 160) continue;
    const rpx = FOCAL * p.size / cs.z;
    if (p.kind === 'debris') {
      const sz = clamp(rpx * 1.1, 1.2, 22);
      ctx.globalCompositeOperation = 'source-over';
      ctx.save(); ctx.translate(s[0], s[1]); ctx.rotate(p.rot); ctx.globalAlpha = clamp(a * 2.2, 0, 1);
      ctx.fillStyle = p.color; ctx.fillRect(-sz, -sz * 0.55, sz * 2, sz * 1.1);
      ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fillRect(-sz, -sz * 0.55, sz * 0.6, sz * 1.1);
      ctx.restore();
    } else if (p.kind === 'fire') {
      ctx.globalCompositeOperation = 'lighter';
      const rr = clamp(rpx * (1.15 + age * 0.5), 1.6, 150);
      drawSoft(ctx, view, p.color, s[0], s[1], rr * 1.7, a * 0.85);
      drawSoft(ctx, view, '#fff3c4', s[0], s[1], rr * 0.7, Math.pow(a, 2) * 0.9);
    } else if (p.kind === 'spark') {
      ctx.globalCompositeOperation = 'lighter';
      const rr = clamp(rpx, 0.7, 20);
      drawSoft(ctx, view, p.color, s[0], s[1], rr * 3.4, a * 0.95);
      ctx.globalAlpha = a; ctx.fillStyle = '#fff9dc'; ctx.beginPath(); ctx.arc(s[0], s[1], Math.max(0.6, rr * 0.5), 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      const rr = clamp(rpx * 1.25, 1.2, 140);
      const puffA = a * (p.kind === 'smoke' ? 0.62 : p.kind === 'tire' ? 0.52 : p.kind === 'dust' ? 0.3 : 0.42);
      drawSoft(ctx, view, p.color, s[0], s[1], rr, puffA * Math.min(1, cs.z / 7));
    }
  }
  ctx.restore(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
}

// ---------- storm rain/dust, flash, canopy frame & vignette ----------
function drawWeather(ctx, view, world, scene, c, pal, clock, hy) {
  const w = world.weather || {}, seed = world.seed | 0;
  if (pal === 'dusk') {
    // drifting dust haze low over the desert
    const dg = ctx.createLinearGradient(0, H * 0.6, 0, H);
    dg.addColorStop(0, css(rgbOf(c.sand), 0)); dg.addColorStop(1, css(rgbOf(c.sand), 0.2));
    ctx.fillStyle = dg; ctx.fillRect(0, H * 0.6, W, H * 0.4);
    const n = (w.lightning || 0) > 0 ? 120 : 34;
    const slant = clamp((w.windX || 0) * 0.022, -0.36, 0.42) + 0.08;
    ctx.save(); ctx.lineCap = 'round';
    for (let pass = 0; pass < 2; pass++) {
      ctx.beginPath();
      for (let i = pass; i < n; i += 2) {
        const sp = 660 + hash2(i, 2, seed + 5) * 460;
        const y = ((hash2(i, 3, seed + 5) * (H + 140) + clock * sp) % (H + 140)) - 70;
        let x = (hash2(i, 4, seed + 5) * W + clock * (45 + (w.windX || 0) * 9) + y * slant) % W;
        if (x < 0) x += W;
        const len = 13 + hash2(i, 6, seed + 3) * 24;
        ctx.moveTo(x, y); ctx.lineTo(x + slant * len, y + len);
      }
      ctx.strokeStyle = (w.lightning || 0) > 0 ? 'rgba(196,220,242,0.19)' : 'rgba(220,206,186,0.1)';
      ctx.lineWidth = pass === 0 ? 1.4 : 0.9; ctx.stroke();
    }
    ctx.restore();
    // wind-blown dust sheets
    for (let i = 0; i < 5; i++) {
      const x = ((hash2(i, 31, seed + 8) * W + clock * (60 + i * 22)) % (W + 500)) - 250;
      const y = hy + 80 + i * 42 + (H - hy) * 0.18;
      drawSoft(ctx, view, c.sand, x, y, 230 + i * 35, 0.075);
    }
  } else if ((w.dust || 0) > 3) {
    const dg = ctx.createLinearGradient(0, H * 0.72, 0, H);
    dg.addColorStop(0, css(rgbOf(c.sand), 0)); dg.addColorStop(1, css(rgbOf(c.sand), 0.14));
    ctx.fillStyle = dg; ctx.fillRect(0, H * 0.72, W, H * 0.28);
  }
}

function drawFlash(ctx, view, ac) {
  const f = Math.max(view.flash, (ac.flash || 0) * 0.55);
  if (f > 0.004) { ctx.fillStyle = `rgba(255,247,230,${Math.min(0.58, f * 0.52).toFixed(3)})`; ctx.fillRect(0, 0, W, H); }
}

function drawCanopyFrame(ctx) {
  // soft vignette
  const vg = ctx.createRadialGradient(CX, CY * 0.98, H * 0.3, CX, CY, W * 0.62);
  vg.addColorStop(0, 'rgba(4,6,10,0)'); vg.addColorStop(0.62, 'rgba(4,6,10,0.10)'); vg.addColorStop(1, 'rgba(2,4,8,0.5)');
  ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  // curved canopy rails at the top corners
  ctx.save(); ctx.lineCap = 'round';
  const rail = (side) => {
    ctx.save(); if (side > 0) { ctx.translate(W, 0); ctx.scale(-1, 1); }
    ctx.beginPath(); ctx.moveTo(-12, 196); ctx.quadraticCurveTo(26, 64, 206, -12);
    ctx.strokeStyle = 'rgba(7,10,15,0.86)'; ctx.lineWidth = 24; ctx.stroke();
    ctx.strokeStyle = 'rgba(120,160,182,0.16)'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(-8, 184); ctx.quadraticCurveTo(30, 58, 196, -8); ctx.stroke();
    ctx.fillStyle = 'rgba(180,208,222,0.34)'; ctx.beginPath(); ctx.arc(12, 46, 2.4, 0, TAU); ctx.fill();
    ctx.restore();
  };
  rail(-1); rail(1);
  for (const side of [-1, 1]) {
    ctx.save(); if (side > 0) { ctx.translate(W, 0); ctx.scale(-1, 1); }
    ctx.beginPath(); ctx.moveTo(-16, H - 132); ctx.quadraticCurveTo(38, H - 30, 190, H + 12);
    ctx.strokeStyle = 'rgba(7,10,15,0.62)'; ctx.lineWidth = 20; ctx.stroke();
    ctx.strokeStyle = 'rgba(120,160,182,0.1)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-12, H - 124); ctx.quadraticCurveTo(40, H - 34, 184, H + 6); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

// ---------- main render entry ----------
export function renderGame(ctx, game, view) {
  if (!ctx || !game || !game.world || !game.aircraft) return;
  const world = game.world, ac = game.aircraft, c = world.colors || COLORS;
  const pal = world.palette === 'dusk' ? 'dusk' : 'day';
  const scene = ensureScene(view, world);
  const t = game.time != null ? game.time : (ac.time || 0);
  let dt = view.lastT == null ? 0 : t - view.lastT;
  if (!isFinite(dt) || dt > 0.5 || dt < -0.001) {
    if (dt < -0.001 || dt > 0.5) { view.particles.length = 0; view.flash = 0; view.bolt = null; view.camera.init = false; view.timers.crash = view.timers.dust = view.timers.damage = 0; }
    dt = 0;
  }
  dt = clamp(dt, 0, 0.05);
  view.lastT = t; view.time = t;
  view.clock += dt > 0 ? dt : 1 / 60;
  const clock = view.clock;
  view.flash = Math.max(0, view.flash - dt * 3.2);
  if (view.bolt) { view.bolt.life -= dt; if (view.bolt.life <= 0) view.bolt = null; }
  consumeEvents(view, game, world, scene, c, pal);
  emitAmbientParticles(view, ac, world, c, pal, dt);
  updateParticles(view, dt);
  updateCamera(view, ac, world, dt);
  const cam = view.camera;

  ctx.save(); ctx.lineJoin = 'round';
  drawSky(ctx, cam, view, world, c, scene, pal, clock);
  drawGroundMesh(ctx, cam, view, world, scene, c, pal);
  drawScrub(ctx, cam, world, scene, c, pal);
  drawRunway(ctx, cam, view, world, scene, c, pal);
  drawShadows(ctx, cam, view, world, ac, scene, c, pal);
  drawWorldItems(ctx, cam, view, world, scene, ac, c, pal, clock);
  drawLights(ctx, cam, view, world, c, pal, clock);
  drawTrail(ctx, cam, view, ac, c, pal);
  drawAircraft(ctx, cam, view, game, c, pal, clock);
  drawParticles(ctx, cam, view, c, pal);
  drawWeather(ctx, view, world, scene, c, pal, clock, view.horizonY);
  drawFlash(ctx, view, ac);
  drawCanopyFrame(ctx);
  ctx.restore();
}
