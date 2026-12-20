// Cinderwing: Mesa Run - deterministic procedural world builder (pure data, no DOM).
import { WORLD, RUNWAY, COLORS, MISSIONS } from './config.js';

const TAU = Math.PI * 2;
const SUN = norm3([0.48, 0.78, 0.4]);
const CANYON_RINGS = [
  [-40, 38, 140], [10, 42, -150], [-40, 46, -450], [40, 50, -760],
  [-45, 54, -1060], [42, 58, -1370], [-38, 62, -1670], [30, 68, -1950],
];
const GAP_HALF = 90;
const WALL_THICK = 78;
const WALL_Z_N = -2380;
const WALL_Z_S = -700;

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

function norm3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

export function hash2(i, j, seed = 0) {
  let h = (Math.imul(i | 0, 374761393) + Math.imul(j | 0, 668265263) + Math.imul(seed | 0, 1442695041) + 1013904223) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function noise2(x, z, seed = 0) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(xi, zi, seed), b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed), d = hash2(xi + 1, zi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function mulberry32(a) {
  let t = a >>> 0;
  return function () {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  let t = ((px - ax) * dx + (pz - az) * dz) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function tri(faces, a, b, c, color, ref) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  if (nx * ref[0] + ny * ref[1] + nz * ref[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
  const d = Math.max(0, nx * SUN[0] + ny * SUN[1] + nz * SUN[2]);
  const shade = Math.min(1, 0.42 + d * 0.62);
  faces.push({ points: [a, b, c], normal: [nx, ny, nz], shade, color });
}

function quad(faces, a, b, c, d, color, ref) {
  tri(faces, a, b, c, color, ref);
  tri(faces, a, c, d, color, ref);
}

function buildRock(kind, x, z, rx, rz, height, seed, colors) {
  const rng = mulberry32(seed >>> 0);
  const sides = kind === 'mesa' ? 6 + Math.floor(rng() * 4) : 5 + Math.floor(rng() * 3);
  const off = Math.floor(rng() * 4);
  const strata = [0, 1, 2, 3].map(k => colors.rockStrata[(off + k) % 4]);
  const color = kind === 'mesa' ? colors.rockMid : colors.rockLow;
  const topColor = kind === 'mesa' ? colors.rockTop : strata[3];
  const shape = [];
  for (let s = 0; s < sides; s++) {
    shape.push({ ang: (s / sides) * TAU + (rng() - 0.5) * 0.24, jr: 0.84 + rng() * 0.32 });
  }
  const tiers = kind === 'mesa'
    ? [[0, 1], [0.3, 0.95], [0.62, 0.89], [0.86, 0.85], [1, 0.76]]
    : [[0, 1], [0.24, 0.82], [0.52, 0.63], [0.8, 0.46], [1, 0.32]];
  const bandColors = kind === 'mesa'
    ? [colors.rockLow, colors.rockMid, strata[0], strata[1]]
    : [colors.rockLow, strata[0], colors.rockMid, strata[2]];
  const ringsV = tiers.map(([f, sc]) => shape.map(v => [
    x + Math.cos(v.ang) * rx * v.jr * sc,
    height * f,
    z + Math.sin(v.ang) * rz * v.jr * sc,
  ]));
  const faces = [];
  for (let t = 0; t < tiers.length - 1; t++) {
    for (let s = 0; s < sides; s++) {
      const s2 = (s + 1) % sides;
      const a = ringsV[t][s], b = ringsV[t][s2], c = ringsV[t + 1][s2], d = ringsV[t + 1][s];
      quad(faces, a, b, c, d, bandColors[t], [(a[0] + c[0]) * 0.5 - x, 0.0001, (a[2] + c[2]) * 0.5 - z]);
    }
  }
  const top = ringsV[ringsV.length - 1];
  const apex = [x, height, z];
  for (let s = 0; s < sides; s++) {
    tri(faces, top[s], top[(s + 1) % sides], apex, topColor, [0, 1, 0]);
  }
  return { kind, x, z, rx, rz, height, seed: seed >>> 0, sides, color, topColor, strata, faces };
}

function buildWall(side, zN, zS, gapHalf, thick, colors, seed) {
  const faces = [];
  const segs = 15;
  const len = (zS - zN) / segs;
  const xi = side * gapHalf;
  const xo = side * (gapHalf + thick);
  const hs = [];
  for (let k = 0; k < segs; k++) {
    const n = noise2(k * 0.85, side * 5.3, (seed + 77) | 0);
    let h = 100 + n * 36;
    if (k === 0 || k === segs - 1) h *= 0.86;
    hs.push(h);
  }
  let maxH = 0;
  for (let k = 0; k < segs; k++) {
    const h = hs[k];
    const za = zN + k * len, zb = za + len;
    maxH = Math.max(maxH, h);
    const h1 = h * 0.34, h2 = h * 0.68, ht = h * 0.72;
    const topCol = colors.rockStrata[(k + (side > 0 ? 1 : 0)) % 4];
    const bands = [[0, h1, colors.rockLow], [h1, h2, colors.rockMid], [h2, h, topCol]];
    for (const [y0, y1, col] of bands) {
      quad(faces, [xi, y0, za], [xi, y0, zb], [xi, y1, zb], [xi, y1, za], col, [-side, 0, 0]);
    }
    quad(faces, [xi, h, za], [xi, h, zb], [xo, ht, zb], [xo, ht, za], colors.rockTop, [0, 1, 0]);
    quad(faces, [xo, 0, zb], [xo, 0, za], [xo, ht, za], [xo, ht, zb], colors.rockLow, [side, 0, 0]);
    if (k === 0) quad(faces, [xi, 0, za], [xo, 0, za], [xo, ht, za], [xi, h, za], colors.rockMid, [0, 0, -1]);
    if (k === segs - 1) quad(faces, [xi, 0, zb], [xi, h, zb], [xo, ht, zb], [xo, 0, zb], colors.rockMid, [0, 0, 1]);
    if (k > 0 && Math.abs(h - hs[k - 1]) > 0.5) {
      const hp = hs[k - 1];
      const lo = Math.min(hp, h), hi = Math.max(hp, h);
      quad(faces, [xi, lo, za], [xi, hi, za], [xo, Math.max(hp, h) * 0.72, za], [xo, Math.min(hp, h) * 0.72, za],
        colors.rockMid, [0, 0, hp > h ? 1 : -1]);
    }
  }
  return {
    id: side < 0 ? 'wall-west' : 'wall-east', side, x: side * (gapHalf + thick / 2), z: (zN + zS) / 2,
    xInner: xi, zMin: zN, zMax: zS, gapHalf, thickness: thick, height: maxH, faces,
  };
}

export function createWorld(missionId = 'ring', seed = 1337) {
  const mission = MISSIONS.find(m => m.id === missionId) || MISSIONS[0];
  const id = mission.id;
  const s = seed | 0;
  const rng = mulberry32(Math.floor(hash2(s, hashStr(id), 911) * 4294967296) >>> 0);
  const palette = mission.palette === 'dusk' ? 'dusk' : 'day';
  const colors = palette === 'dusk' ? COLORS.dusk : COLORS;
  const weather = { ...mission.weather };
  const bounds = WORLD.bounds;
  const runway = {
    ...RUNWAY, z: 0, keepOut: { ...WORLD.runwayClear },
    corridor: { minX: -130, maxX: 130, minZ: -1400, maxZ: 720 },
  };
  const isCanyon = id === 'canyon';
  const canyon = isCanyon
    ? { centerX: 0, gap: GAP_HALF * 2, gapHalf: GAP_HALF, thickness: WALL_THICK, zNorth: WALL_Z_N, zSouth: WALL_Z_S, height: 0 }
    : null;

  const sampleHeight = (x, z) => {
    if (x > -130 && x < 130 && z > -1400 && z < 720) return 0;
    const ex = clamp((Math.abs(x) - 2000) / 600, 0, 1);
    const en = clamp((-z - 2750) / 650, 0, 1);
    const es = clamp((z - 1600) / 600, 0, 1);
    const e = Math.max(ex, en, es);
    let dune = noise2(x * 0.0055 + 31.7, z * 0.0055 - 17.3, s + 5) * 8.5
      + noise2(x * 0.017 - 9.1, z * 0.017 + 4.4, s + 19) * 2.6;
    if (isCanyon && Math.abs(x) < 210 && z < WALL_Z_S + 20 && z > WALL_Z_N) dune *= 0.2;
    return Math.max(0, dune - 1.2) + e * e * 150;
  };

  // Rings: ordered 8-ring circuit, conic over the hints, low beacons inside the canyon slot.
  const src = isCanyon ? CANYON_RINGS : mission.ringsHint;
  const rings = [];
  for (let i = 0; i < 8; i++) {
    const hint = src[i];
    let x = Array.isArray(hint) ? hint[0] : hint.x;
    let y = Array.isArray(hint) ? hint[1] : hint.y;
    let z = Array.isArray(hint) ? hint[2] : hint.z;
    if (i > 0) {
      const prev = rings[i - 1];
      const dx = x - prev.x, dz = z - prev.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d < 255) { const f = 255 / d; x = prev.x + dx * f; z = prev.z + dz * f; }
      else if (d > 585) { const f = 585 / d; x = prev.x + dx * f; z = prev.z + dz * f; }
    }
    x = clamp(x, bounds.minX + 180, bounds.maxX - 180);
    z = clamp(z, bounds.minZ + 180, bounds.maxZ - 180);
    const yy = clamp(Math.max(y, sampleHeight(x, z) + 22), bounds.minY + 25, bounds.maxY - 40);
    rings.push({ x, y: yy, z, r: mission.ringRadius, index: i, passed: false });
  }

  const mesas = [];
  const spires = [];
  const outsideRunway = (x, z, R) => x - R > 155 || x + R < -155 || z - R < -685 || z + R > 745;
  const clearOfRings = (x, z, R, pad) => {
    for (const r of rings) if (Math.hypot(x - r.x, z - r.z) < R + pad) return false;
    return true;
  };
  const clearOfPath = (x, z, R, pad) => {
    for (let i = 0; i < rings.length - 1; i++) {
      const a = rings[i], b = rings[i + 1];
      if (segDist(x, z, a.x, a.z, b.x, b.z) < R + pad) return false;
    }
    return true;
  };
  const clearOfRocks = (x, z, R, factor) => {
    for (const r of mesas) if (Math.hypot(x - r.x, z - r.z) < (R + Math.max(r.rx, r.rz)) * factor) return false;
    for (const r of spires) if (Math.hypot(x - r.x, z - r.z) < (R + Math.max(r.rx, r.rz)) * factor) return false;
    return true;
  };
  const inBounds = (x, z, rx, rz, pad) => x - rx > bounds.minX + pad && x + rx < bounds.maxX - pad
    && z - rz > bounds.minZ + pad && z + rz < bounds.maxZ - pad;

  // Prominent framing mesas for the open-desert circuits (ring + storm).
  const placeProminent = (target) => {
    let placed = 0;
    for (let guard = 0; guard < 2600 && placed < target; guard++) {
      const a = rings[guard % 8];
      const b = rings[(guard % 8 + 1) % 8];
      const ax = b.x - a.x, az = b.z - a.z;
      const tx = ax / (Math.hypot(ax, az) || 1), tz = az / (Math.hypot(ax, az) || 1);
      const side = (guard % 16) < 8 ? 1 : -1;
      const rx = 64 + rng() * 86;
      const rz = clamp(rx * (0.8 + rng() * 0.45), 62, 166);
      const height = 58 + rng() * 90;
      const R = Math.max(rx, rz);
      const off = R + 96 + rng() * 95;
      const along = (rng() - 0.5) * 40;
      const x = a.x - tz * side * off + tx * along;
      const z = a.z + tx * side * off + tz * along;
      if (!inBounds(x, z, rx, rz, 80)) continue;
      if (!outsideRunway(x, z, R)) continue;
      if (Math.hypot(x - 62, z + 380) < R + 45) continue;
      let near = Infinity;
      for (const r of rings) near = Math.min(near, Math.hypot(x - r.x, z - r.z));
      if (near < R + 72 || near < 120 || near > 420) continue;
      if (!clearOfPath(x, z, R, 55)) continue;
      if (!clearOfRocks(x, z, R, 0.86)) continue;
      mesas.push(buildRock('mesa', x, z, rx, rz, height, (Math.imul(s, 2654435761) + placed * 40503 + 7) >>> 0, colors));
      placed++;
    }
  };

  const placeScattered = (kind, count, rim) => {
    let placed = 0;
    for (let guard = 0; guard < 5000 && placed < count; guard++) {
      const rx = kind === 'mesa' ? 60 + rng() * 96 : 14 + rng() * 20;
      const rz = kind === 'mesa' ? clamp(rx * (0.78 + rng() * 0.45), 60, 165) : rx * (0.82 + rng() * 0.36);
      const height = kind === 'mesa' ? 36 + rng() * 132 : 46 + rng() * 118;
      const R = Math.max(rx, rz);
      let x, z;
      if (rim) {
        const side = (placed + guard) % 2 ? 1 : -1;
        x = side * (198 + R * 0.55 + rng() * 100);
        z = -830 - rng() * 1450;
      } else {
        x = bounds.minX + 180 + rng() * (bounds.maxX - bounds.minX - 360);
        z = bounds.minZ + 200 + rng() * (bounds.maxZ - bounds.minZ - 400);
      }
      if (!inBounds(x, z, rx, rz, 70)) continue;
      if (!outsideRunway(x, z, R)) continue;
      if (Math.hypot(x - 62, z + 380) < R + 50) continue;
      if (isCanyon && !rim && Math.abs(x) < 190 + R && z > WALL_Z_N - 60 && z < WALL_Z_S + 60) continue;
      if (!clearOfRings(x, z, R, kind === 'mesa' ? 62 : 55)) continue;
      if (!clearOfPath(x, z, R, kind === 'mesa' ? 40 : 35)) continue;
      if (!clearOfRocks(x, z, R, kind === 'mesa' ? 0.84 : 1.02)) continue;
      const seedVal = (Math.imul(s, 2654435761) + (kind === 'mesa' ? 30000 : 70000) + guard * 224683) >>> 0;
      const rock = buildRock(kind, x, z, rx, rz, height, seedVal, colors);
      if (kind === 'mesa') mesas.push(rock); else spires.push(rock);
      placed++;
    }
  };

  if (isCanyon) {
    placeScattered('mesa', 8, true);
    placeScattered('mesa', 6, false);
  } else {
    placeProminent(9);
    placeScattered('mesa', 14 + Math.floor(rng() * 3) - mesas.length, false);
  }
  placeScattered('spire', 5 + Math.floor(rng() * 3), false);

  const canyonWalls = [];
  if (isCanyon) {
    for (const side of [-1, 1]) canyonWalls.push(buildWall(side, WALL_Z_N, WALL_Z_S, GAP_HALF, WALL_THICK, colors, s));
    canyon.height = Math.max(...canyonWalls.map(w => w.height));
  }

  const tw = RUNWAY.tower;
  const tower = {
    x: tw.x, z: tw.z, height: tw.baseH + tw.cabH + tw.mastH,
    baseW: tw.baseW, baseH: tw.baseH, cabW: tw.cabW, cabH: tw.cabH, mastH: tw.mastH,
    radius: Math.max(11, tw.cabW * 0.8), top: tw.baseH + tw.cabH + tw.mastH,
  };
  const ws = RUNWAY.windsock;
  const windMag = Math.hypot(weather.windX, weather.windZ);
  const windDir = Math.atan2(weather.windX, -weather.windZ);
  const windsock = {
    x: ws.x, z: ws.z, height: ws.poleH, poleH: ws.poleH, length: ws.length,
    dir: windDir, windDir, strength: clamp(windMag / 12, 0.12, 1),
  };

  const lights = [];
  for (let z = RUNWAY.northThresholdZ; z <= RUNWAY.southThresholdZ + 0.01; z += RUNWAY.edgeLightSpacing) {
    for (const side of [-1, 1]) {
      lights.push({
        x: side * RUNWAY.halfWidth, y: 0.55, z, side, color: colors.runwayEdge, size: 0.85, kind: 'edge',
        phase: (Math.round(z / RUNWAY.edgeLightSpacing) * 0.37 + (side > 0 ? 0 : 0.19)) % TAU,
      });
    }
  }
  for (const [tz, dir] of [[RUNWAY.southThresholdZ, 1.2], [RUNWAY.northThresholdZ, -1.2]]) {
    for (let i = -4; i <= 4; i++) {
      lights.push({
        x: i * (RUNWAY.width / 10), y: 0.55, z: tz + dir, side: Math.sign(i), color: colors.hudOk,
        size: 0.7, kind: 'threshold', phase: (i + 4) * 0.41,
      });
    }
  }
  RUNWAY.papi.forEach((p, i) => {
    lights.push({ x: p.x, y: p.y, z: p.z, side: -1, color: colors.papi[i < 2 ? 0 : 1], size: 1.0, kind: 'papi', phase: i * 0.83 });
  });
  lights.push({ x: tower.x, y: tower.height, z: tower.z, side: 0, color: colors.beacon, size: 1.7, kind: 'beacon', phase: 0.3 });
  lights.push({ x: windsock.x, y: windsock.poleH, z: windsock.z, side: 0, color: colors.beaconLight, size: 0.85, kind: 'windsock', phase: 1.7 });

  const hazards = [];
  for (const m of mesas) hazards.push({ x: m.x, z: m.z, radius: Math.max(m.rx, m.rz) * 0.92, height: m.height, type: 'mesa' });
  for (const sp of spires) hazards.push({ x: sp.x, z: sp.z, radius: Math.max(sp.rx, sp.rz) * 0.9, height: sp.height, type: 'spire' });
  hazards.push({ x: tower.x, z: tower.z, radius: tower.radius, height: tower.height, type: 'tower' });
  for (const w of canyonWalls) {
    for (let z = w.zMin + 60; z <= w.zMax - 60; z += 120) {
      hazards.push({ x: w.side * GAP_HALF, z, radius: 34, height: w.height, type: 'canyonWall', side: w.side });
    }
  }

  const stormCells = [];
  if (id === 'storm') {
    const count = 7 + Math.floor(rng() * 3);
    for (let i = 0; i < count; i++) {
      const anchor = rings[(i * 3) % 8];
      const ang = rng() * TAU;
      const dist = 60 + rng() * 220;
      const rx = 95 + rng() * 85;
      const rz = 110 + rng() * 120;
      const base = 230 + rng() * 170;
      stormCells.push({
        x: clamp(anchor.x + Math.cos(ang) * dist, bounds.minX + rx + 80, bounds.maxX - rx - 80),
        z: clamp(anchor.z + Math.sin(ang) * dist, bounds.minZ + rz + 80, bounds.maxZ - rz - 80),
        rx, rz, base, top: base + 260 + rng() * 200, intensity: 0.55 + rng() * 0.45,
        seed: Math.floor(rng() * 4294967296) >>> 0, index: i,
      });
    }
  }

  return {
    missionId: id, seed: s, palette, colors, weather, bounds,
    runway, canyon, tower, windsock, lights, mesas, spires, canyonWalls, hazards, rings, stormCells,
    sampleHeight,
  };
}
