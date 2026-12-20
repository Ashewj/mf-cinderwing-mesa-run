// Cinderwing: Mesa Run - illuminated glass-cockpit HUD and overlay screens (Canvas 2D only).
import { FIELD, RUN, RUNWAY, MISSIONS } from './config.js';
import { computeFlightMetrics } from './flight.js';

const W = FIELD.width, H = FIELD.height, CX = W / 2, CY = H / 2;
const TAU = Math.PI * 2, FOCAL = 735;
const FONT = 'Consolas, "Segoe UI", monospace';

const CYAN = '#5fe8ff';
const CYAN_SOFT = '#b8eaf4';
const CYAN_DIM = 'rgba(130,214,236,0.55)';
const WHITE = '#f4fbff';
const SOFT = '#cfe5ed';
const GOLD = '#ffd24a';
const AMBER = '#ffc04d';
const RED = '#ff5c4d';
const GREEN = '#72ff9f';
const TRACK = 'rgba(2,7,11,0.8)';

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function wrapPi(a) { return ((a + Math.PI) % TAU + TAU) % TAU - Math.PI; }

function rr(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function measure(ctx, str, size, weight = 700) {
  let w = 0;
  const s = String(str);
  ctx.save();
  ctx.font = weight + ' ' + size + 'px ' + FONT;
  if (typeof ctx.measureText === 'function') {
    const mm = ctx.measureText(s);
    if (mm && isFinite(mm.width)) w = mm.width;
  }
  ctx.restore();
  return w > 0 ? w : s.length * size * 0.58;
}

function txt(ctx, s, x, y, size, color, align = 'left', weight = 700, glow = 0, glowColor = null) {
  s = String(s);
  ctx.save();
  ctx.font = weight + ' ' + size + 'px ' + FONT;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  if (glow > 0) { ctx.shadowColor = glowColor || color; ctx.shadowBlur = glow; }
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
  ctx.restore();
}

function wrapLines(ctx, text, maxW, size, weight = 600) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const word of words) {
    const test = cur ? cur + ' ' + word : word;
    if (cur && measure(ctx, test, size, weight) > maxW) {
      lines.push(cur);
      cur = word;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function glass(ctx, x, y, w, h, r, accent = CYAN, alpha = 0.74) {
  ctx.save();
  rr(ctx, x, y, w, h, r);
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, 'rgba(13,29,40,' + Math.min(0.96, alpha + 0.08).toFixed(3) + ')');
  g.addColorStop(0.55, 'rgba(7,19,28,' + alpha.toFixed(3) + ')');
  g.addColorStop(1, 'rgba(4,11,17,' + Math.min(0.96, alpha + 0.08).toFixed(3) + ')');
  ctx.fillStyle = g;
  ctx.fill();
  rr(ctx, x + 3, y + 3, w - 6, Math.min(24, h * 0.3), Math.max(2, r - 3));
  ctx.fillStyle = 'rgba(255,255,255,0.045)';
  ctx.fill();
  rr(ctx, x, y, w, h, r);
  ctx.globalAlpha = 0.6;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.7;
  ctx.stroke();
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  rr(ctx, x + 2.5, y + 2.5, w - 5, h - 5, Math.max(2, r - 2.5));
  ctx.stroke();
  ctx.restore();
}

function pill(ctx, x, y, w, h, fill, stroke, lw = 1.4, glow = 0) {
  ctx.save();
  rr(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = fill;
  ctx.fill();
  if (glow > 0) { ctx.shadowColor = stroke; ctx.shadowBlur = glow; }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();
}

function bar(ctx, x, y, w, h, frac, color, glow = 5) {
  const f = clamp(frac, 0, 1);
  rr(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = TRACK;
  ctx.fill();
  if (f > 0.004) {
    const fw = Math.max(h, w * f);
    ctx.save();
    rr(ctx, x, y, fw, h, h / 2);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = glow;
    ctx.fill();
    ctx.restore();
  }
  rr(ctx, x, y, w, h, h / 2);
  ctx.strokeStyle = 'rgba(160,220,235,0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function formatClock(sec) {
  let s = Number.isFinite(sec) ? sec : 0;
  const neg = s < -0.001;
  s = Math.abs(s);
  const total = Math.floor(s + 1e-6);
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return (neg ? '-' : '') + mm + ':' + ss;
}

function missionOf(game) {
  const list = MISSIONS;
  let mission = game && game.mission;
  if (!mission && game && game.missionId) mission = list.find(m => m.id === game.missionId);
  if (!mission) mission = list[0];
  let index = list.indexOf(mission);
  if (index < 0) index = list.findIndex(m => m.id === mission.id);
  if (index < 0) index = 0;
  return { mission, index };
}

function metricsOf(game) {
  const ac = game && game.aircraft;
  if (!ac || !ac.pos) return null;
  return computeFlightMetrics(ac);
}

function accentFor(m) {
  return m.fuelPct < 20 ? AMBER : GREEN;
}

function drawVignette(ctx) {
  const g = ctx.createRadialGradient(CX, CY, 250, CX, CY, 780);
  g.addColorStop(0, 'rgba(2,6,10,0)');
  g.addColorStop(0.68, 'rgba(2,6,10,0.08)');
  g.addColorStop(1, 'rgba(2,6,10,0.38)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// ---------- HUD: mission block / heading tape / annunciators ----------
function drawMissionBlock(ctx, game, world, ac, m) {
  const x = 16, y = 14, w = 356, h = 146;
  glass(ctx, x, y, w, h, 15, AMBER, 0.76);
  const { mission, index } = missionOf(game);
  const total = (world.rings && world.rings.length) || 8;
  txt(ctx, mission.name.toUpperCase(), x + 16, y + 28, 20, WHITE, 'left', 700, 5);
  txt(ctx, (index + 1) + ' / ' + MISSIONS.length, x + w - 14, y + 26, 13, CYAN_DIM, 'right', 700);
  const lines = wrapLines(ctx, mission.objective, w - 32, 13.5, 500).slice(0, 2);
  for (let i = 0; i < lines.length; i++) txt(ctx, lines[i], x + 16, y + 49 + i * 17, 13.5, SOFT, 'left', 500);
  ctx.save();
  ctx.strokeStyle = 'rgba(130,214,236,0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x + 14, y + 77); ctx.lineTo(x + w - 14, y + 77); ctx.stroke();
  ctx.restore();
  const curRing = Math.min(total, Math.max(1, (m.nextRing || 0) + 1));
  txt(ctx, 'RING ' + curRing + ' / ' + total, x + 16, y + 100, 19, GOLD, 'left', 700, 5);
  txt(ctx, 'SCORE ' + m.score, x + w - 14, y + 100, 19, WHITE, 'right', 700, 4);
  const urgent = (m.raceTime != null && m.raceTime <= 10);
  txt(ctx, 'TIME ' + formatClock(m.raceTime), x + 16, y + 132, 24, urgent ? RED : AMBER, 'left', 700, urgent ? 8 : 5);
  const status = ac.crashed ? 'LOST' : (ac.landed ? 'LANDED' : (ac.onGround ? 'ON STRIP' : 'AIRBORNE'));
  txt(ctx, status, x + w - 14, y + 130, 13.5, ac.crashed ? RED : (ac.onGround ? CYAN : GREEN), 'right', 700);
}

function drawHeadingTape(ctx, m) {
  const x = 456, y = 10, w = 368, h = 98;
  glass(ctx, x, y, w, h, 15, CYAN, 0.74);
  const hdg = ((m.headingDeg % 360) + 360) % 360;
  ctx.save();
  rr(ctx, x + 8, y + 5, w - 16, h - 10, 10);
  ctx.clip();
  const start = Math.floor((hdg - 64) / 5) * 5;
  for (let d = start; d <= hdg + 64; d += 5) {
    const diff = d - hdg;
    const px = CX + diff * 3.02;
    if (px < x + 12 || px > x + w - 12) continue;
    const deg = ((d % 360) + 360) % 360;
    const major = deg % 10 === 0, cardinal = deg % 90 === 0, labelled = deg % 30 === 0;
    const len = cardinal ? 15 : (labelled ? 11 : (major ? 7 : 4));
    ctx.strokeStyle = cardinal ? AMBER : (labelled ? CYAN : 'rgba(130,214,236,0.38)');
    ctx.lineWidth = cardinal ? 2.1 : (major ? 1.4 : 1);
    ctx.beginPath(); ctx.moveTo(px, y + 42); ctx.lineTo(px, y + 42 + len); ctx.stroke();
    if (labelled) {
      let lab;
      if (deg === 0) lab = 'N'; else if (deg === 90) lab = 'E'; else if (deg === 180) lab = 'S'; else if (deg === 270) lab = 'W';
      else lab = String(deg).padStart(2, '0');
      txt(ctx, lab, px, y + 34, cardinal ? 16 : 12.5, cardinal ? AMBER : CYAN_SOFT, 'center', 700, cardinal ? 5 : 0);
    }
  }
  ctx.strokeStyle = 'rgba(95,232,255,0.5)';
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(CX, y + 42); ctx.lineTo(CX, y + 64); ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.beginPath(); ctx.moveTo(CX - 7, y + 16); ctx.lineTo(CX + 7, y + 16); ctx.lineTo(CX, y + 27); ctx.closePath();
  ctx.fillStyle = AMBER; ctx.shadowColor = AMBER; ctx.shadowBlur = 8; ctx.fill();
  ctx.restore();
  const padded = String(Math.round(hdg) % 360).padStart(3, '0');
  txt(ctx, 'HDG ' + padded, CX, y + 86, 33, WHITE, 'center', 700, 8, CYAN);
}

function drawAnnunciators(ctx, m, ac, world) {
  const labels = ['STALL', 'OVERSPEED', 'LOW FUEL', 'PULL UP', 'PULL OUT', 'BOUNDARY'];
  const flying = !m.onGround && !ac.landed && !ac.crashed;
  let boundary = !!(ac.boundaryTimer > 0.01);
  const b = world && world.bounds;
  if (!boundary && b && ac.pos) {
    const edge = 180;
    boundary = ac.pos.x < b.minX + edge || ac.pos.x > b.maxX - edge || ac.pos.z < b.minZ + edge || ac.pos.z > b.maxZ - edge || ac.pos.y > b.maxY - 45;
  }
  const pullUp = flying && ((m.aglM < 110 && m.vsMps < -7) || (m.aglM < 55 && m.vsMps < -2.5));
  const pullOut = flying && ((m.aglM < 24 && m.vsMps < -0.6) || (m.stall && m.aglM < 70));
  const active = [m.stall, m.overspeed, m.lowFuel, pullUp, pullOut, boundary];
  const colors = [RED, RED, AMBER, RED, RED, AMBER];
  const bw = 82, gap = 5, bh = 29, startX = CX - (labels.length * bw + (labels.length - 1) * gap) / 2, y = 114;
  for (let i = 0; i < labels.length; i++) {
    const x = startX + i * (bw + gap), on = !!active[i], col = colors[i];
    ctx.save();
    rr(ctx, x, y, bw, bh, 7);
    ctx.fillStyle = on ? 'rgba(44,16,12,0.9)' : 'rgba(6,15,22,0.62)';
    ctx.fill();
    if (on) { ctx.shadowColor = col; ctx.shadowBlur = 10; }
    ctx.strokeStyle = on ? col : 'rgba(120,165,180,0.28)';
    ctx.lineWidth = on ? 2 : 1.2;
    ctx.stroke();
    ctx.restore();
    if (on) {
      ctx.save();
      ctx.beginPath(); ctx.arc(x + 11, y + bh / 2, 3.4, 0, TAU);
      ctx.fillStyle = col; ctx.shadowColor = col; ctx.shadowBlur = 8; ctx.fill();
      ctx.restore();
    }
    const tx = on ? x + bw / 2 + 4 : x + bw / 2;
    txt(ctx, labels[i], tx, y + 19, labels[i].length > 8 ? 11.5 : 12.5, on ? col : 'rgba(140,178,190,0.38)', 'center', 700, on ? 5 : 0);
  }
}

// ---------- HUD: circular glass dials ----------
function drawBezel(ctx, cx, cy, r, accent) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r + 4, 0, TAU);
  ctx.fillStyle = 'rgba(2,7,11,0.62)'; ctx.fill();
  const g = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.36, r * 0.12, cx, cy, r);
  g.addColorStop(0, 'rgba(32,62,76,0.92)');
  g.addColorStop(0.6, 'rgba(11,27,38,0.93)');
  g.addColorStop(1, 'rgba(3,9,14,0.96)');
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = g; ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(2,7,11,0.9)'; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU);
  ctx.lineWidth = 2.4; ctx.strokeStyle = accent; ctx.shadowColor = accent; ctx.shadowBlur = 8; ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.beginPath(); ctx.arc(cx, cy, r - 5, 0, TAU);
  ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.stroke();
  ctx.restore();
}

function glassArc(ctx, cx, cy, r) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r - 10, Math.PI * 1.04, Math.PI * 1.42);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.stroke();
  ctx.restore();
}

function arcStroke(ctx, cx, cy, r, a0, a1, color, lw, glow = 0) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1);
  ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'butt';
  if (glow > 0) { ctx.shadowColor = color; ctx.shadowBlur = glow; }
  ctx.stroke();
  ctx.restore();
}

function drawNeedle(ctx, cx, cy, angle, len, color, glow = 8) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(-14, -3.4);
  ctx.lineTo(len - 10, -2.6);
  ctx.lineTo(len, 0);
  ctx.lineTo(len - 10, 2.6);
  ctx.lineTo(-14, 3.4);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = glow;
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, 7.5, 0, TAU);
  ctx.fillStyle = '#08141c'; ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, 2.6, 0, TAU);
  ctx.fillStyle = color; ctx.fill();
  ctx.restore();
}

function drawAirspeed(ctx, m) {
  const cx = 116, cy = 384, r = 90;
  drawBezel(ctx, cx, cy, r, CYAN);
  const a0 = Math.PI * 0.75, span = Math.PI * 1.5, maxV = 280;
  const ang = v => a0 + clamp(v / maxV, 0, 1) * span;
  arcStroke(ctx, cx, cy, r - 12, ang(0), ang(RUN.stallSpeedKt), RED, 5, 6);
  arcStroke(ctx, cx, cy, r - 12, ang(RUN.stallSpeedKt), ang(RUN.overspeedKt), 'rgba(95,232,255,0.38)', 3.4);
  arcStroke(ctx, cx, cy, r - 12, ang(RUN.overspeedKt), ang(maxV), RED, 5, 6);
  for (let v = 0; v <= maxV; v += 20) {
    const a = ang(v), major = v % 40 === 0;
    const r1 = r - 9, r2 = r - (major ? 20 : 15);
    ctx.save();
    ctx.strokeStyle = v <= RUN.stallSpeedKt || v >= RUN.overspeedKt ? RED : (major ? CYAN_SOFT : 'rgba(170,220,235,0.6)');
    ctx.lineWidth = major ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    ctx.stroke();
    ctx.restore();
    if (major && v >= 40 && v <= 240) txt(ctx, String(v), cx + Math.cos(a) * (r - 31), cy + Math.sin(a) * (r - 31) + 4, 11, CYAN_SOFT, 'center', 700);
  }
  const fast = m.speedKt > RUN.overspeedKt || m.speedKt < RUN.stallSpeedKt;
  drawNeedle(ctx, cx, cy, ang(m.speedKt), r - 22, fast ? RED : AMBER, 9);
  ctx.save();
  rr(ctx, cx - 52, cy + 15, 104, 38, 10);
  ctx.fillStyle = 'rgba(3,9,14,0.94)'; ctx.fill();
  ctx.strokeStyle = fast ? 'rgba(255,92,77,0.75)' : 'rgba(95,232,255,0.5)'; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.restore();
  txt(ctx, String(Math.round(m.speedKt)), cx + 10, cy + 44, 34, fast ? RED : WHITE, 'right', 700, 5);
  txt(ctx, 'KT', cx + 14, cy + 43, 13, CYAN, 'left', 700);
  txt(ctx, 'AIRSPEED', cx, cy + 74, 12.5, CYAN_DIM, 'center', 700);
  glassArc(ctx, cx, cy, r);
}

function drawAltimeter(ctx, m) {
  const cx = 1164, cy = 378, r = 90;
  drawBezel(ctx, cx, cy, r, CYAN);
  const a0 = Math.PI * 0.75, span = Math.PI * 1.5, maxAlt = 3000;
  const ang = v => a0 + clamp(v / maxAlt, 0, 1) * span;
  arcStroke(ctx, cx, cy, r - 12, ang(0), ang(maxAlt), 'rgba(95,232,255,0.34)', 3.4);
  for (let v = 0; v <= maxAlt; v += 250) {
    const a = ang(v), major = v % 500 === 0;
    const r1 = r - 9, r2 = r - (major ? 20 : 15);
    ctx.save();
    ctx.strokeStyle = major ? CYAN_SOFT : 'rgba(170,220,235,0.55)';
    ctx.lineWidth = major ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
    ctx.stroke();
    ctx.restore();
    if (major && v >= 500 && v <= 2500) txt(ctx, String(v), cx + Math.cos(a) * (r - 32), cy + Math.sin(a) * (r - 32) + 4, 10, CYAN_SOFT, 'center', 700);
  }
  drawNeedle(ctx, cx, cy, ang(m.altFt), r - 22, AMBER, 9);
  ctx.save();
  rr(ctx, cx - 52, cy + 15, 104, 38, 10);
  ctx.fillStyle = 'rgba(3,9,14,0.94)'; ctx.fill();
  ctx.strokeStyle = 'rgba(95,232,255,0.5)'; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.restore();
  txt(ctx, String(Math.round(m.altFt)), cx + 10, cy + 44, 34, WHITE, 'right', 700, 5);
  txt(ctx, 'FT', cx + 14, cy + 43, 13, CYAN, 'left', 700);
  txt(ctx, 'ALTIMETER', cx, cy + 74, 12.5, CYAN_DIM, 'center', 700);
  glassArc(ctx, cx, cy, r);
  // metric readout: AGL first, then MSL
  const my = cy + r + 4;
  glass(ctx, cx - 112, my, 224, 28, 9, CYAN, 0.78);
  txt(ctx, 'AGL ' + Math.round(m.aglM) + ' M  MSL ' + Math.round(m.altM) + ' M', cx, my + 19, 13.5, CYAN_SOFT, 'center', 700);
  // vertical speed
  const vy = my + 32, vs = Math.round(m.vsFpm), vstr = (vs >= 0 ? '+' : '') + vs;
  const steep = vs < -1000 || vs > 1600;
  glass(ctx, cx - 112, vy, 224, 28, 9, steep ? AMBER : CYAN, 0.78);
  txt(ctx, 'VS ' + vstr + ' FPM', cx, vy + 19, 15, steep ? AMBER : GREEN, 'center', 700, steep ? 5 : 0);
}

function drawSystems(ctx, m) {
  const x = 18, y = 484, w = 204, h = 188;
  glass(ctx, x, y, w, h, 14, CYAN, 0.76);
  txt(ctx, 'POWER & STATUS', x + 14, y + 24, 13, CYAN, 'left', 700);
  const rows = [
    { label: 'THROTTLE', pct: m.throttlePct, frac: m.throttlePct / 100, color: m.throttlePct < 25 ? AMBER : CYAN, valColor: m.throttlePct < 25 ? AMBER : WHITE },
    { label: 'FUEL', pct: m.fuelPct, frac: m.fuelPct / 100, color: accentFor(m), valColor: m.lowFuel ? AMBER : GREEN },
    { label: 'DAMAGE', pct: m.damagePct, frac: m.damagePct / 100, color: m.damagePct >= 60 ? RED : (m.damagePct >= 25 ? AMBER : GREEN), valColor: m.damagePct >= 60 ? RED : (m.damagePct >= 25 ? AMBER : GREEN) },
  ];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], ly = y + 51 + i * 46;
    txt(ctx, row.label, x + 14, ly, 13, SOFT, 'left', 700);
    txt(ctx, Math.round(clamp(row.pct, 0, 100)) + '%', x + w - 14, ly, 17, row.valColor, 'right', 700, 3);
    bar(ctx, x + 14, ly + 8, w - 28, 11, row.frac, row.color, 5);
  }
}

function drawAttitude(ctx, m) {
  const cx = 318, cy = 592, r = 82, ir = r - 10;
  drawBezel(ctx, cx, cy, r, CYAN);
  const roll = (m.rollDeg || 0) * Math.PI / 180;
  const pitch = clamp((m.pitchDeg || 0), -55, 55) * Math.PI / 180;
  const shift = pitch * 105;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, ir, 0, TAU); ctx.clip();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-roll);
  const sky = ctx.createLinearGradient(0, shift - 150, 0, shift);
  sky.addColorStop(0, '#1f6fa3'); sky.addColorStop(1, '#77d0f2');
  ctx.fillStyle = sky; ctx.fillRect(-160, shift - 180, 320, 180);
  const gnd = ctx.createLinearGradient(0, shift, 0, shift + 150);
  gnd.addColorStop(0, '#9a6238'); gnd.addColorStop(1, '#3a2415');
  ctx.fillStyle = gnd; ctx.fillRect(-160, shift, 320, 180);
  ctx.strokeStyle = 'rgba(255,246,225,0.92)'; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(-140, shift); ctx.lineTo(140, shift); ctx.stroke();
  for (let d = -30; d <= 30; d += 10) {
    if (d === 0) continue;
    const py = shift - d * Math.PI / 180 * 105;
    if (py < -ir - 8 || py > ir + 8) continue;
    const half = (d % 20 === 0) ? 26 : 17;
    ctx.strokeStyle = 'rgba(255,255,255,0.74)'; ctx.lineWidth = d > 0 ? 1.8 : 1.3;
    ctx.beginPath(); ctx.moveTo(-half, py); ctx.lineTo(half, py); ctx.stroke();
  }
  ctx.restore();
  // fixed bank arc and pointer
  const arcR = ir - 8;
  ctx.save();
  ctx.beginPath(); ctx.arc(0, 0, arcR, -Math.PI / 2 - Math.PI / 3, -Math.PI / 2 + Math.PI / 3);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
  for (let d = -60; d <= 60; d += 15) {
    const a = -Math.PI / 2 + d * Math.PI / 180;
    const l = d % 30 === 0 ? 9 : 5;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * arcR, Math.sin(a) * arcR);
    ctx.lineTo(Math.cos(a) * (arcR - l), Math.sin(a) * (arcR - l));
    ctx.strokeStyle = 'rgba(255,255,255,0.62)'; ctx.lineWidth = 1.4; ctx.stroke();
  }
  const pa = -Math.PI / 2 + clamp(roll, -Math.PI / 3, Math.PI / 3);
  ctx.save();
  ctx.translate(Math.cos(pa) * (arcR - 3), Math.sin(pa) * (arcR - 3));
  ctx.rotate(pa + Math.PI / 2);
  ctx.beginPath(); ctx.moveTo(0, 1); ctx.lineTo(-5, -8); ctx.lineTo(5, -8); ctx.closePath();
  ctx.fillStyle = AMBER; ctx.fill();
  ctx.restore();
  ctx.restore();
  // fixed aircraft symbol
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = AMBER; ctx.shadowColor = AMBER; ctx.shadowBlur = 6;
  ctx.lineWidth = 4.4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-32, 0); ctx.lineTo(-11, 0); ctx.moveTo(11, 0); ctx.lineTo(32, 0);
  ctx.moveTo(0, -5); ctx.lineTo(0, 7);
  ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 4.2, 0, TAU); ctx.fillStyle = AMBER; ctx.fill();
  ctx.restore();
  ctx.restore();
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, ir, 0, TAU);
  ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.restore();
  glassArc(ctx, cx, cy, r);
  txt(ctx, 'ATTITUDE', cx, cy + r + 17, 12.5, CYAN_DIM, 'center', 700);
}

// ---------- HUD: landing checklist ----------
function drawChecklist(ctx, world, ac, m) {
  if (!ac || ac.crashed || ac.landed) return;
  const rwy = (world && world.runway) || RUNWAY;
  const rx = rwy.x || 0;
  const dx = ac.pos.x - rx;
  // Approach-only: near the strip, aligned, airborne, and not rolling or climbing away.
  if (Math.abs(dx) >= 350 || ac.pos.z <= 250 || ac.pos.z >= 1100) return;
  if (m.altM >= 150 || ac.onGround) return;
  const hdgErr = Math.abs(wrapPi((ac.yaw || 0) - (rwy.heading || 0))) * 180 / Math.PI;
  if (hdgErr > 35) return;
  const halfW = rwy.halfWidth || RUNWAY.halfWidth;
  const lateral = Math.abs(dx);
  const alignOk = hdgErr <= RUN.landingMaxHeadingDeg && Math.abs(m.rollDeg) <= RUN.landingMaxRollDeg && lateral <= halfW * 1.15;
  let speedOk = true, speedText = 'OK', speedCol = GREEN;
  if (m.speedKt > RUN.landingMaxSpeedKt) { speedOk = false; speedText = 'TOO FAST'; speedCol = RED; }
  else if (m.speedKt < RUN.stallSpeedKt * 0.9) { speedOk = false; speedText = 'TOO SLOW'; speedCol = AMBER; }
  let descOk = true, descText = 'OK', descCol = GREEN;
  if (m.vsMps < -RUN.landingMaxDescent) { descOk = false; descText = 'TOO STEEP'; descCol = RED; }
  else if (m.vsMps > 1.5) { descOk = false; descText = 'CLIMBING'; descCol = AMBER; }
  const rows = [
    { label: 'GEAR', ok: m.gearDown, text: m.gearDown ? 'OK' : 'GEAR UP', color: m.gearDown ? GREEN : RED },
    { label: 'ALIGN', ok: alignOk, text: alignOk ? 'OK' : 'LINE UP', color: alignOk ? GREEN : AMBER },
    { label: 'SPEED', ok: speedOk, text: speedText, color: speedCol },
    { label: 'DESCENT', ok: descOk, text: descText, color: descCol },
  ];
  const x = 994, y = 148, w = 270, h = 130;
  glass(ctx, x, y, w, h, 13, AMBER, 0.8);
  txt(ctx, 'LANDING CHECK', x + 14, y + 23, 13, AMBER, 'left', 700);
  txt(ctx, 'RWY 18/36', x + w - 14, y + 23, 11.5, CYAN_DIM, 'right', 700);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], by = y + 49 + i * 23;
    ctx.save();
    ctx.beginPath(); ctx.arc(x + 19, by - 4, 3.6, 0, TAU);
    ctx.fillStyle = row.color; ctx.shadowColor = row.color; ctx.shadowBlur = row.ok ? 5 : 8; ctx.fill();
    ctx.restore();
    txt(ctx, row.label, x + 30, by, 14, SOFT, 'left', 700);
    txt(ctx, row.text, x + w - 14, by, 14, row.color, 'right', 700, row.ok ? 0 : 5);
  }
}

// ---------- HUD: next-ring marker and minimap ----------
function drawArrowHead(ctx, x, y, angle, size, color, glow = 9, alpha = 1) {
  ctx.save();
  ctx.translate(x, y); ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(size * 1.35, 0);
  ctx.lineTo(-size * 0.78, -size * 0.86);
  ctx.lineTo(-size * 0.35, 0);
  ctx.lineTo(-size * 0.78, size * 0.86);
  ctx.closePath();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = glow;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(5,11,15,0.9)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
}

function drawPillLabel(ctx, text, cx, cy, color, size = 16) {
  const w = measure(ctx, text, size, 700) + 30, h = size + 15;
  const px = clamp(cx, w / 2 + 8, W - w / 2 - 8);
  ctx.save();
  rr(ctx, px - w / 2, cy - h / 2, w, h, h / 2);
  ctx.fillStyle = 'rgba(6,14,19,0.9)'; ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.shadowColor = color; ctx.shadowBlur = 6; ctx.stroke();
  ctx.restore();
  txt(ctx, text, px, cy + size * 0.35, size, color, 'center', 700, 4);
}

function drawNextRing(ctx, game, world, ac, m, view, clock) {
  const rings = (world && world.rings) || [];
  const acPos = ac.pos;
  let target = null, isRing = false;
  const idx = ac.nextRing || 0;
  if (rings.length && idx >= 0 && idx < rings.length) { target = rings[idx]; isRing = true; }
  else { target = { x: 0, y: 4, z: 0 }; }
  if (!target) return;
  const dx = target.x - acPos.x, dy = (target.y || 0) - (acPos.y || 0), dz = target.z - acPos.z;
  const dist = Math.hypot(dx, dy, dz) || 0;
  const cam = view && view.camera;
  let csx = 0, csy = 0, csz = 0, sx = 0, sy = 0, hasProj = false;
  if (cam && isFinite(cam.x) && isFinite(cam.y) && isFinite(cam.z) &&
      isFinite(cam.fx) && isFinite(cam.fy) && isFinite(cam.fz) &&
      isFinite(cam.rx) && isFinite(cam.ry) && isFinite(cam.rz) &&
      isFinite(cam.ux) && isFinite(cam.uy) && isFinite(cam.uz)) {
    const px = dx, py = dy, pz = dz;
    csx = px * cam.rx + py * cam.ry + pz * cam.rz;
    csy = px * cam.ux + py * cam.uy + pz * cam.uz;
    csz = px * cam.fx + py * cam.fy + pz * cam.fz;
    if (csz > 0.6) { sx = CX + FOCAL * csx / csz; sy = CY - FOCAL * csy / csz; hasProj = true; }
  } else if (ac) {
    const yaw = ac.yaw || 0;
    csx = dx * Math.cos(yaw) + dz * Math.sin(yaw);
    csy = dy;
    csz = dx * Math.sin(yaw) - dz * Math.cos(yaw);
    if (csz > 0.6) { sx = CX + FOCAL * csx / csz; sy = CY - FOCAL * csy / csz; hasProj = true; }
  }
  const pulse = 0.5 + 0.5 * Math.sin(clock * 5.2);
  const label = (isRing ? 'NEXT RING ' : 'RUNWAY ') + Math.round(dist) + ' m';
  const onScreen = hasProj && sx > 64 && sx < W - 64 && sy > 158 && sy < H - 52;
  if (onScreen) {
    const rr0 = clamp(FOCAL * ((target.r || 22) / csz), 20, 150);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,210,74,' + (0.32 + pulse * 0.32).toFixed(3) + ')';
    ctx.lineWidth = 2;
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([7, 7]);
    ctx.beginPath(); ctx.arc(sx, sy, rr0, 0, TAU); ctx.stroke();
    ctx.restore();
    const ds = 10 + pulse * 2.5;
    ctx.save();
    ctx.translate(sx, sy); ctx.rotate(Math.PI / 4);
    rr(ctx, -ds / 2, -ds / 2, ds, ds, 2.5);
    ctx.fillStyle = 'rgba(8,16,20,0.55)'; ctx.fill();
    ctx.strokeStyle = GOLD; ctx.lineWidth = 2.2; ctx.shadowColor = GOLD; ctx.shadowBlur = 7; ctx.stroke();
    ctx.restore();
    const vx = sx - CX, vy = sy - CY, vl = Math.hypot(vx, vy) || 1;
    const ux = vx / vl, uy = vy / vl;
    drawArrowHead(ctx, sx - ux * (rr0 + 14), sy - uy * (rr0 + 14), Math.atan2(uy, ux), 8.5, GOLD, 7, 0.85 + pulse * 0.15);
    let ly = sy + rr0 + 34;
    if (ly > H - 42) ly = sy - rr0 - 24;
    drawPillLabel(ctx, label, sx, clamp(ly, 164, H - 34), GOLD, 16);
    return;
  }
  // Off-screen or behind: edge arrow toward the target.
  let vx, vy;
  if (hasProj) { vx = sx - CX; vy = sy - 392; }
  else { vx = csx; vy = 120 + Math.max(0, -csz) * 0.6 - csy * 0.35; }
  if (!isFinite(vx) || !isFinite(vy) || Math.hypot(vx, vy) < 0.001) { vx = 0; vy = 1; }
  const vl = Math.hypot(vx, vy);
  vx /= vl; vy /= vl;
  const bx = CX, by = 398, hw = 388, hh = 250;
  const t = Math.min(hw / Math.max(Math.abs(vx), 1e-4), hh / Math.max(Math.abs(vy), 1e-4));
  const ex = bx + vx * t, ey = by + vy * t;
  ctx.save();
  ctx.beginPath(); ctx.arc(ex, ey, 19 + pulse * 5, 0, TAU);
  ctx.strokeStyle = isRing ? 'rgba(255,210,74,' + (0.25 + pulse * 0.35).toFixed(3) + ')' : 'rgba(95,232,255,0.4)';
  ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
  drawArrowHead(ctx, ex, ey, Math.atan2(vy, vx), 13, isRing ? GOLD : CYAN, 9, 0.86 + pulse * 0.14);
  let ly = ey + (vy >= 0 ? 38 : -38);
  if (ey > 590) ly = ey - 36; else if (ey < 210) ly = ey + 40;
  drawPillLabel(ctx, label, ex, clamp(ly, 164, H - 34), isRing ? GOLD : CYAN, 16);
}

function drawMinimap(ctx, game, world, ac, m, clock) {
  const x = 1028, y = 540, w = 236, h = 164;
  glass(ctx, x, y, w, h, 13, CYAN, 0.86);
  txt(ctx, 'RADAR', x + 13, y + 19, 12.5, CYAN, 'left', 700);
  txt(ctx, 'N', x + w - 25, y + 19, 12.5, AMBER, 'right', 700);
  ctx.save();
  ctx.beginPath(); ctx.moveTo(x + w - 20, y + 11); ctx.lineTo(x + w - 15, y + 2); ctx.lineTo(x + w - 10, y + 11); ctx.closePath();
  ctx.fillStyle = AMBER; ctx.fill();
  ctx.restore();
  const vx = x + 7, vy = y + 26, vw = w - 14, vh = h - 33;
  ctx.save();
  rr(ctx, vx, vy, vw, vh, 7);
  ctx.fillStyle = 'rgba(2,11,16,0.72)'; ctx.fill();
  ctx.strokeStyle = 'rgba(95,232,255,0.32)'; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.clip();
  const pos = ac.pos || { x: 0, z: 0 };
  const rangeZ = clamp(Math.max(660, Math.abs(pos.z) * 0.62 + 440, Math.abs(pos.x) * 0.34 + 380), 660, 2200);
  const mapCx = pos.x * 0.45, mapCz = pos.z * 0.45;
  const scale = vh / (2 * rangeZ);
  const mx = px => vx + vw / 2 + (px - mapCx) * scale;
  const mz = pz => vy + vh / 2 + (pz - mapCz) * scale;
  // faint range rings
  ctx.save();
  ctx.strokeStyle = 'rgba(95,232,255,0.12)'; ctx.lineWidth = 1;
  for (let k = 1; k <= 2; k++) {
    ctx.beginPath(); ctx.arc(mx(pos.x), mz(pos.z), k * 36, 0, TAU); ctx.stroke();
  }
  ctx.restore();
  // storm cells
  for (const sc of (world.stormCells || [])) {
    const cx = mx(sc.x), cy = mz(sc.z), r = Math.max(5, Math.max(sc.rx, sc.rz) * scale);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU);
    ctx.fillStyle = 'rgba(126,86,164,0.30)'; ctx.fill();
    ctx.strokeStyle = 'rgba(196,148,232,0.5)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
  }
  // mesas and spires as rock blobs
  for (const rock of (world.mesas || [])) {
    const cx = mx(rock.x), cy = mz(rock.z), r = Math.max(2.2, Math.max(rock.rx || 50, rock.rz || 50) * scale);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU);
    ctx.fillStyle = 'rgba(214,138,78,0.62)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,206,148,0.42)'; ctx.lineWidth = 0.8; ctx.stroke();
  }
  for (const rock of (world.spires || [])) {
    const cx = mx(rock.x), cy = mz(rock.z), r = Math.max(1.2, Math.max(rock.rx || 20, rock.rz || 20) * scale * 0.7);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU);
    ctx.fillStyle = 'rgba(200,126,72,0.58)'; ctx.fill();
  }
  // canyon walls
  for (const wall of (world.canyonWalls || [])) {
    let wx = wall.xInner;
    if (wx == null) wx = wall.x != null ? wall.x : (wall.side || 1) * ((wall.gapHalf || 38) + (wall.thickness || 12) / 2);
    const z0 = wall.zMin != null ? wall.zMin : -1400;
    const z1 = wall.zMax != null ? wall.zMax : 720;
    ctx.save();
    ctx.strokeStyle = 'rgba(196,126,74,0.82)';
    ctx.lineWidth = Math.max(2, (wall.thickness || 12) * scale);
    ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.moveTo(mx(wx), mz(z0)); ctx.lineTo(mx(wx), mz(z1)); ctx.stroke();
    ctx.restore();
  }
  // runway strip with threshold ticks
  const rwy = (world.runway) || RUNWAY;
  const rz0 = rwy.northThresholdZ != null ? rwy.northThresholdZ : -500;
  const rz1 = rwy.southThresholdZ != null ? rwy.southThresholdZ : 500;
  ctx.save();
  ctx.strokeStyle = '#e6edf0'; ctx.lineWidth = Math.max(2.4, (rwy.width || 40) * scale * 0.42); ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.moveTo(mx(0), mz(rz0)); ctx.lineTo(mx(0), mz(rz1)); ctx.stroke();
  ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  for (const zz of [rz0, rz1]) {
    ctx.beginPath(); ctx.moveTo(mx(-10), mz(zz)); ctx.lineTo(mx(10), mz(zz)); ctx.stroke();
  }
  ctx.restore();
  // rings circuit and dots
  const rings = world.rings || [];
  const nextIdx = ac.nextRing != null ? ac.nextRing : m.nextRing || 0;
  if (rings.length > 1) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,210,74,0.2)'; ctx.lineWidth = 1;
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(mx(rings[0].x), mz(rings[0].z));
    for (let i = 1; i < rings.length; i++) ctx.lineTo(mx(rings[i].x), mz(rings[i].z));
    ctx.stroke(); ctx.restore();
  }
  for (let i = 0; i < rings.length; i++) {
    const r = rings[i], cx = mx(r.x), cy = mz(r.z);
    const passed = !!r.passed || i < (ac.ringsPassed || 0);
    if (i === nextIdx && !passed) {
      const pulse = 0.5 + 0.5 * Math.sin(clock * 5.2);
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, 6.5 + pulse * 3, 0, TAU);
      ctx.fillStyle = 'rgba(255,210,74,' + (0.15 + pulse * 0.16).toFixed(3) + ')'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,225,128,' + (0.45 + pulse * 0.45).toFixed(3) + ')'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, 3.2, 0, TAU);
      ctx.fillStyle = GOLD; ctx.shadowColor = GOLD; ctx.shadowBlur = 6; ctx.fill();
      ctx.restore();
    } else {
      ctx.beginPath(); ctx.arc(cx, cy, passed ? 1.8 : 2.3, 0, TAU);
      ctx.fillStyle = passed ? 'rgba(114,180,190,0.45)' : 'rgba(255,210,74,0.72)';
      ctx.fill();
    }
  }
  // own aircraft triangle, north-up
  ctx.save();
  ctx.translate(mx(pos.x), mz(pos.z));
  ctx.rotate(ac.yaw || 0);
  ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(5.2, 6); ctx.lineTo(0, 3.4); ctx.lineTo(-5.2, 6); ctx.closePath();
  ctx.fillStyle = '#ffffff'; ctx.shadowColor = CYAN; ctx.shadowBlur = 6; ctx.fill();
  ctx.shadowBlur = 0; ctx.strokeStyle = '#0a151d'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
  ctx.restore();
  txt(ctx, 'N-UP  ' + Math.round(rangeZ) + 'm', x + w - 12, y + h - 7, 9.5, 'rgba(150,196,208,0.55)', 'right', 700);
}

export function drawHud(ctx, game, view) {
  if (!ctx || !game || !game.aircraft || !game.aircraft.pos) return;
  const ac = game.aircraft, world = game.world || {};
  const m = computeFlightMetrics(ac);
  const v = view || {};
  const clock = v.clock != null ? v.clock : (ac.time || 0);
  ctx.save();
  drawVignette(ctx);
  drawMissionBlock(ctx, game, world, ac, m);
  drawHeadingTape(ctx, m);
  drawAnnunciators(ctx, m, ac, world);
  drawAirspeed(ctx, m);
  drawAltimeter(ctx, m);
  drawSystems(ctx, m);
  drawAttitude(ctx, m);
  drawChecklist(ctx, world, ac, m);
  drawMinimap(ctx, game, world, ac, m, clock);
  drawNextRing(ctx, game, world, ac, m, v, clock);
  ctx.restore();
}

// ---------- HUD overlay screens ----------
function dimBackdrop(ctx, top, mid, bottom) {
  ctx.save();
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, top); g.addColorStop(0.45, mid); g.addColorStop(1, bottom);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const v = ctx.createRadialGradient(CX, CY, 200, CX, CY, 800);
  v.addColorStop(0, 'rgba(2,5,9,0)'); v.addColorStop(1, 'rgba(2,5,9,0.62)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function controlItem(ctx, x, y, key, desc) {
  const ks = 13.5;
  const kw = measure(ctx, key, ks, 700) + 16;
  ctx.save();
  rr(ctx, x, y - 15, kw, 23, 5);
  ctx.fillStyle = 'rgba(255,192,77,0.13)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,192,77,0.62)'; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.restore();
  txt(ctx, key, x + kw / 2, y + 1, ks, AMBER, 'center', 700);
  txt(ctx, desc, x + kw + 9, y + 1, 14, SOFT, 'left', 600);
}

function drawMenu(ctx, game, view, clock) {
  dimBackdrop(ctx, 'rgba(4,10,16,0.9)', 'rgba(4,10,16,0.68)', 'rgba(2,7,11,0.88)');
  const pulse = 0.76 + 0.24 * (0.5 + 0.5 * Math.sin(clock * 4.2));
  txt(ctx, 'CINDERWING: MESA RUN', CX, 124, 64, WHITE, 'center', 800, 20, CYAN);
  ctx.save();
  const underline = ctx.createLinearGradient(CX - 300, 0, CX + 300, 0);
  underline.addColorStop(0, 'rgba(95,232,255,0)'); underline.addColorStop(0.25, CYAN);
  underline.addColorStop(0.5, AMBER); underline.addColorStop(0.75, CYAN); underline.addColorStop(1, 'rgba(95,232,255,0)');
  ctx.strokeStyle = underline; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(CX - 300, 143); ctx.lineTo(CX + 300, 143); ctx.stroke();
  ctx.restore();
  txt(ctx, 'Three missions over the red-rock desert', CX, 172, 22, CYAN_SOFT, 'center', 600, 5);

  let sel = Number.isInteger(game.selectedMission) ? game.selectedMission : -1;
  if (sel < 0 || sel >= MISSIONS.length) sel = missionOf(game).index;
  const cardW = 346, cardH = 276, gap = 26;
  const startX = (W - (3 * cardW + 2 * gap)) / 2, cardY = 192;
  for (let i = 0; i < MISSIONS.length; i++) {
    const mission = MISSIONS[i], x = startX + i * (cardW + gap), y = cardY;
    const selected = i === sel;
    const accent = selected ? (mission.palette === 'dusk' ? AMBER : CYAN) : 'rgba(120,176,194,0.4)';
    ctx.save();
    rr(ctx, x, y, cardW, cardH, 18);
    const cg = ctx.createLinearGradient(0, y, 0, y + cardH);
    cg.addColorStop(0, selected ? 'rgba(23,46,60,0.94)' : 'rgba(10,24,34,0.88)');
    cg.addColorStop(1, selected ? 'rgba(8,20,29,0.94)' : 'rgba(6,15,23,0.86)');
    ctx.fillStyle = cg;
    if (selected) { ctx.shadowColor = accent; ctx.shadowBlur = 22; }
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = accent; ctx.lineWidth = selected ? 2.8 : 1.4; ctx.stroke();
    ctx.restore();
    if (selected) {
      ctx.save();
      rr(ctx, x + 16, y + 3, cardW - 32, 4, 2);
      ctx.fillStyle = accent; ctx.shadowColor = accent; ctx.shadowBlur = 10; ctx.fill();
      ctx.restore();
    }
    // number badge
    const bx = x + 36, by = y + 39;
    ctx.save();
    ctx.beginPath(); ctx.arc(bx, by, 18, 0, TAU);
    ctx.fillStyle = selected ? accent : 'rgba(18,40,53,0.92)'; ctx.fill();
    ctx.strokeStyle = selected ? accent : 'rgba(130,196,214,0.6)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
    txt(ctx, String(i + 1), bx, by + 7, 22, selected ? '#061018' : WHITE, 'center', 700);
    txt(ctx, 'MISSION ' + (i + 1), x + 64, y + 36, 13, selected ? accent : CYAN_DIM, 'left', 700);
    txt(ctx, '8 RINGS', x + cardW - 20, y + 36, 12.5, CYAN_DIM, 'right', 700);
    txt(ctx, mission.name, x + 20, y + 83, 26, selected ? WHITE : '#d7ecf3', 'left', 700, selected ? 4 : 0);
    const tagLines = wrapLines(ctx, mission.tagline, cardW - 40, 15, 600).slice(0, 2);
    for (let k = 0; k < tagLines.length; k++) txt(ctx, tagLines[k], x + 20, y + 112 + k * 21, 15, SOFT, 'left', 600);
    ctx.save();
    ctx.strokeStyle = 'rgba(130,214,236,0.22)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + 20, y + 157); ctx.lineTo(x + cardW - 20, y + 157); ctx.stroke();
    ctx.restore();
    const objLines = wrapLines(ctx, mission.objective, cardW - 40, 14, 500).slice(0, 3);
    for (let k = 0; k < objLines.length; k++) txt(ctx, objLines[k], x + 20, y + 181 + k * 20, 14, '#ffe0a3', 'left', 500);
    txt(ctx, 'TIME ' + formatClock(mission.raceTime) + '   FUEL ' + mission.fuelStart + '%', x + 20, y + 253, 13, selected ? CYAN_SOFT : CYAN_DIM, 'left', 700);
  }

  // controls panel
  const cx = 196, cy = 482, cw = 888, ch = 106;
  glass(ctx, cx, cy, cw, ch, 15, CYAN, 0.8);
  txt(ctx, 'CONTROLS', cx + 20, cy + 23, 13, CYAN, 'left', 700);
  const r1 = cy + 52, r2 = cy + 84;
  controlItem(ctx, 218, r1, 'W / S', 'THROTTLE');
  controlItem(ctx, 432, r1, 'ARROWS', 'PITCH / ROLL');
  controlItem(ctx, 664, r1, 'A / D', 'RUDDER');
  controlItem(ctx, 886, r1, 'MOUSE', 'STEER');
  controlItem(ctx, 218, r2, 'P / ESC', 'PAUSE');
  controlItem(ctx, 432, r2, 'R', 'RESTART');
  controlItem(ctx, 664, r2, '1 / 2 / 3', 'MISSIONS');
  controlItem(ctx, 886, r2, 'ENTER', 'FLY');

  // prompt
  const prompt = 'PRESS ENTER OR CLICK A MISSION TO FLY';
  const pw = measure(ctx, prompt, 26, 700) + 72;
  ctx.save();
  ctx.globalAlpha = pulse;
  rr(ctx, CX - pw / 2, 618, pw, 52, 26);
  ctx.fillStyle = 'rgba(8,18,24,0.88)'; ctx.fill();
  ctx.strokeStyle = GOLD; ctx.lineWidth = 2; ctx.shadowColor = GOLD; ctx.shadowBlur = 12; ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = pulse;
  txt(ctx, prompt, CX, 653, 26, GOLD, 'center', 700, 8);
  ctx.restore();
}

function drawPaused(ctx) {
  dimBackdrop(ctx, 'rgba(3,9,14,0.74)', 'rgba(3,9,14,0.58)', 'rgba(2,6,10,0.82)');
  const x = 336, y = 152, w = 608, h = 416;
  glass(ctx, x, y, w, h, 22, CYAN, 0.9);
  txt(ctx, 'PAUSED', CX, 242, 60, CYAN, 'center', 800, 16);
  ctx.save();
  ctx.strokeStyle = 'rgba(255,192,77,0.75)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(CX - 190, 268); ctx.lineTo(CX + 190, 268); ctx.stroke();
  ctx.restore();
  const rows = [
    ['W / S', 'THROTTLE'], ['ARROWS', 'PITCH / ROLL'], ['A / D', 'RUDDER'], ['MOUSE', 'STEER'],
    ['P / ESC', 'PAUSE'], ['R', 'RESTART'], ['1 / 2 / 3', 'MISSIONS'], ['ENTER', 'CONFIRM'],
  ];
  for (let i = 0; i < rows.length; i++) {
    const col = i < 4 ? 0 : 1, row = i % 4;
    const ix = col === 0 ? x + 52 : x + 332, iy = 312 + row * 36;
    controlItem(ctx, ix, iy, rows[i][0], rows[i][1]);
  }
  txt(ctx, 'P / ESC to resume', CX, 520, 28, GOLD, 'center', 700, 8);
}

function drawComplete(ctx, game, world, m) {
  dimBackdrop(ctx, 'rgba(2,14,18,0.78)', 'rgba(3,16,20,0.62)', 'rgba(2,8,11,0.84)');
  const { mission } = missionOf(game);
  const ac = game.aircraft || {};
  const total = (world.rings && world.rings.length) || 8;
  const score = m ? m.score : Math.max(0, Math.round(ac.score || 0));
  const passed = m ? m.ringsPassed : (ac.ringsPassed || 0);
  const rating = ac.landingRating || 'Good';
  const x = 330, y = 106, w = 620, h = 500;
  glass(ctx, x, y, w, h, 24, GREEN, 0.92);
  txt(ctx, 'MISSION COMPLETE', CX, 188, 50, GREEN, 'center', 800, 16);
  txt(ctx, mission.name, CX, 232, 26, WHITE, 'center', 700);
  ctx.save();
  ctx.strokeStyle = 'rgba(114,255,159,0.3)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(CX - 210, 252); ctx.lineTo(CX + 210, 252); ctx.stroke();
  ctx.restore();
  txt(ctx, 'SCORE', CX, 288, 16, CYAN, 'center', 700);
  txt(ctx, String(score), CX, 356, 68, GOLD, 'center', 800, 16);
  txt(ctx, 'RINGS ' + passed + ' / ' + total, CX - 112, 398, 23, CYAN_SOFT, 'center', 700);
  txt(ctx, 'LANDING: ' + rating, CX + 112, 398, 23, GREEN, 'center', 700);
  ctx.save();
  ctx.strokeStyle = 'rgba(130,214,236,0.22)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(CX - 210, 424); ctx.lineTo(CX + 210, 424); ctx.stroke();
  ctx.restore();
  txt(ctx, 'R to fly again', CX, 486, 27, GOLD, 'center', 700, 8);
  txt(ctx, '1/2/3 for another mission', CX, 532, 19, SOFT, 'center', 600);
}

function drawCrashed(ctx, game, world, m) {
  dimBackdrop(ctx, 'rgba(18,4,4,0.82)', 'rgba(18,4,4,0.66)', 'rgba(8,2,2,0.88)');
  const ac = game.aircraft || {};
  const total = (world.rings && world.rings.length) || 8;
  const score = m ? m.score : Math.max(0, Math.round(ac.score || 0));
  const passed = m ? m.ringsPassed : (ac.ringsPassed || 0);
  const reason = ac.crashReason || 'Aircraft destroyed';
  const x = 318, y = 122, w = 644, h = 470;
  glass(ctx, x, y, w, h, 24, RED, 0.93);
  txt(ctx, 'CRASHED', CX, 210, 62, RED, 'center', 800, 18);
  txt(ctx, reason, CX, 282, 32, '#ffb055', 'center', 700, 8, RED);
  ctx.save();
  ctx.strokeStyle = 'rgba(255,92,77,0.34)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(CX - 210, 310); ctx.lineTo(CX + 210, 310); ctx.stroke();
  ctx.restore();
  txt(ctx, 'SCORE ' + score, CX - 118, 366, 25, WHITE, 'center', 700);
  txt(ctx, 'RINGS ' + passed + ' / ' + total, CX + 118, 366, 25, CYAN_SOFT, 'center', 700);
  txt(ctx, 'R to retry', CX, 488, 30, GOLD, 'center', 700, 8);
}

function drawLandedEarly(ctx, game, world, m) {
  dimBackdrop(ctx, 'rgba(14,9,3,0.8)', 'rgba(14,9,3,0.62)', 'rgba(6,4,2,0.86)');
  const ac = game.aircraft || {};
  const total = (world.rings && world.rings.length) || 8;
  const passed = m ? m.ringsPassed : (ac.ringsPassed || 0);
  const missed = Math.max(0, total - passed);
  const x = 326, y = 132, w = 628, h = 446;
  glass(ctx, x, y, w, h, 24, AMBER, 0.93);
  txt(ctx, 'LANDED EARLY', CX, 222, 56, AMBER, 'center', 800, 16);
  txt(ctx, 'The strip is safe, but the circuit is unfinished.', CX, 268, 19, SOFT, 'center', 600);
  ctx.save();
  ctx.strokeStyle = 'rgba(255,192,77,0.32)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(CX - 200, 294); ctx.lineTo(CX + 200, 294); ctx.stroke();
  ctx.restore();
  txt(ctx, 'RINGS MISSED ' + missed, CX, 358, 40, WHITE, 'center', 800, 6);
  txt(ctx, 'RINGS ' + passed + ' / ' + total, CX, 396, 22, CYAN_SOFT, 'center', 700);
  txt(ctx, 'R to retry', CX, 494, 30, GOLD, 'center', 700, 8);
}

export function drawOverlay(ctx, game, view) {
  if (!ctx || !game) return;
  const phase = game.phase;
  if (!phase || phase === 'flying') return;
  const v = view || {};
  const clock = v.clock != null ? v.clock : ((game.time || 0));
  const world = game.world || {};
  ctx.save();
  if (phase === 'menu') drawMenu(ctx, game, v, clock);
  else if (phase === 'paused') drawPaused(ctx);
  else if (phase === 'complete') drawComplete(ctx, game, world, metricsOf(game));
  else if (phase === 'crashed') drawCrashed(ctx, game, world, metricsOf(game));
  else if (phase === 'landedEarly') drawLandedEarly(ctx, game, world, metricsOf(game));
  ctx.restore();
}
