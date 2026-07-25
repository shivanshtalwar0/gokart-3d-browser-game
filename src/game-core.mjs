// game-core.mjs — deterministic browser-independent six-racer race simulation
// A02-race-core atom. Native ESM. No browser/time/random dependencies.

// --- helpers ---

function deepFreeze(obj) {
  if (obj == null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key]);
  }
  return obj;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normalizeAngle(a) {
  let r = a % (2 * Math.PI);
  if (r > Math.PI) r -= 2 * Math.PI;
  if (r < -Math.PI) r += 2 * Math.PI;
  return r;
}

// --- track geometry (private, not on TRACK export) ---

const RAW_WAYPOINTS = [
  { x: 0,   z: -72 },
  { x: 38,  z: -66 },
  { x: 68,  z: -42 },
  { x: 78,  z: -6  },
  { x: 66,  z: 28  },
  { x: 38,  z: 54  },
  { x: 2,   z: 64  },
  { x: -34, z: 58  },
  { x: -64, z: 36  },
  { x: -76, z: 4   },
  { x: -68, z: -30 },
  { x: -42, z: -58 },
];

function buildSegs(waypoints) {
  const n = waypoints.length;
  const segs = [];
  let totalLen = 0;

  for (let i = 0; i < n; i++) {
    const p0 = waypoints[i];
    const p1 = waypoints[(i + 1) % n];
    const dx = p1.x - p0.x;
    const dz = p1.z - p0.z;
    const len = Math.sqrt(dx * dx + dz * dz);
    const invLen = 1 / len;
    segs.push({
      index: i,
      p0: { x: p0.x, z: p0.z },
      p1: { x: p1.x, z: p1.z },
      dx,
      dz,
      len,
      invLen,
      tangentX: dx * invLen,
      tangentZ: dz * invLen,
    });
    totalLen += len;
  }

  let cum = 0;
  for (let i = 0; i < n; i++) {
    segs[i].cumStart = cum / totalLen;
    cum += segs[i].len;
    segs[i].cumEnd = cum / totalLen;
  }

  return { segs, totalLen };
}

const _trackData = buildSegs(RAW_WAYPOINTS);
const _segs = _trackData.segs;

// --- public constants ---

export const TRACK = deepFreeze({
  roadWidth: 16,
  barrierMargin: 2,
  checkpointProgress: Object.freeze([0.2, 0.45, 0.7, 0.95]),
  waypoints: Object.freeze(RAW_WAYPOINTS.map(w => Object.freeze({ x: w.x, z: w.z }))),
});

export const DEFAULT_CONFIG = deepFreeze({
  targetLaps: 3,
  countdownMs: 3000,
  maxDt: 0.05,
  playerAcceleration: 22,
  playerBrake: 32,
  playerReverseAcceleration: 12,
  maxForwardSpeed: 38,
  maxReverseSpeed: 9,
  linearDrag: 1.4,
  lateralGrip: 7,
  steerRate: 2.25,
  highSpeedSteerFactor: 0.04,
  offRoadMaxSpeed: 16,
  offRoadDrag: 5,
  barrierRestitution: 0.2,
  recoveryDistance: 32,
  maxProgressDelta: 0.18,
  aiSpeeds: Object.freeze([31, 30, 29, 28, 27]),
  aiLaneOffsets: Object.freeze([-4, 4, -2, 2, 0]),
  aiLookAhead: 0.035,
});

// --- projectToTrack (x, z only; no alternate track parameter) ---

export function projectToTrack(x, z) {
  if (arguments.length !== 2) {
    throw new TypeError('projectToTrack expects exactly 2 arguments: x, z');
  }
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    throw new TypeError('Coordinates must be finite numbers');
  }

  let bestDist = Infinity;
  let bestSegIdx = -1;
  let bestT = 0;
  let bestCX = 0;
  let bestCZ = 0;

  for (let i = 0; i < _segs.length; i++) {
    const s = _segs[i];
    const wx = x - s.p0.x;
    const wz = z - s.p0.z;
    let t = (wx * s.dx + wz * s.dz) * s.invLen * s.invLen;
    if (!Number.isFinite(t)) t = 0;
    t = clamp(t, 0, 1);
    const cx = s.p0.x + t * s.dx;
    const cz = s.p0.z + t * s.dz;
    const dist = Math.hypot(x - cx, z - cz);
    const finiteDist = Number.isFinite(dist) ? dist : Number.MAX_VALUE;
    if (bestSegIdx < 0 || finiteDist < bestDist) {
      bestDist = finiteDist;
      bestSegIdx = i;
      bestT = t;
      bestCX = cx;
      bestCZ = cz;
    }
  }

  const seg = _segs[bestSegIdx];
  const progress = seg.cumStart + bestT * (seg.cumEnd - seg.cumStart);

  const dxP = x - bestCX;
  const dzP = z - bestCZ;
  let lateralOffset = dxP * seg.tangentZ + dzP * (-seg.tangentX);
  if (!Number.isFinite(lateralOffset)) {
    lateralOffset = lateralOffset > 0 ? Number.MAX_VALUE : -Number.MAX_VALUE;
  }

  const tangentX = seg.tangentX;
  const tangentZ = seg.tangentZ;
  const yaw = Math.atan2(tangentX, tangentZ);

  const onRoad = bestDist <= TRACK.roadWidth / 2;

  return { x: bestCX, z: bestCZ, segmentIndex: bestSegIdx, segmentT: bestT, lateralOffset, progress, tangentX, tangentZ, yaw, distance: bestDist, onRoad };
}

// --- track helper: get point at progress (uses private _segs) ---

function getPointAtProgress(progress) {
  let p = progress % 1;
  if (p < 0) p += 1;
  for (let i = 0; i < _segs.length; i++) {
    const s = _segs[i];
    if (p >= s.cumStart && p < s.cumEnd) {
      const t = (p - s.cumStart) / (s.cumEnd - s.cumStart);
      return {
        x: s.p0.x + t * s.dx,
        z: s.p0.z + t * s.dz,
        tangentX: s.tangentX,
        tangentZ: s.tangentZ,
      };
    }
  }
  const s = _segs[_segs.length - 1];
  return { x: s.p1.x, z: s.p1.z, tangentX: s.tangentX, tangentZ: s.tangentZ };
}

// --- validity predicate (one recovery per violation, before physics) ---

function validateAndRecoverRacer(racer, targetLaps, racersLength) {
  const mpFields = ['x', 'z', 'yaw', 'speed', 'lateralSpeed', 'steer', 'progress', 'lastProgress'];
  let violation = mpFields.some(f => !Number.isFinite(racer[f]));

  if (!violation) {
    violation = !Number.isFinite(racer.lap) || !Number.isInteger(racer.lap) ||
      racer.lap < 0 || racer.lap > targetLaps;
  }
  if (!violation) {
    violation = !Number.isFinite(racer.nextCheckpoint) || !Number.isInteger(racer.nextCheckpoint) ||
      racer.nextCheckpoint < 0 || racer.nextCheckpoint > 4;
  }
  if (!violation) {
    violation = !Number.isFinite(racer.recoveryCount) || !Number.isInteger(racer.recoveryCount) ||
      racer.recoveryCount < 0;
  }
  if (!violation) {
    if (racer.finishTimeMs !== null) {
      violation = !Number.isFinite(racer.finishTimeMs) || racer.finishTimeMs < 0;
    }
  }
  if (!violation) {
    if (racer.finishPosition !== null) {
      violation = !Number.isFinite(racer.finishPosition) || !Number.isInteger(racer.finishPosition) ||
        racer.finishPosition < 1 || racer.finishPosition > racersLength;
    }
  }

  if (!violation) return false;

  // Normalize: motion/progress projection; lap clamp(trunc finite else 0); next similarly
  const proj = (Number.isFinite(racer.x) && Number.isFinite(racer.z))
    ? projectToTrack(racer.x, racer.z)
    : projectToTrack(0, 0);
  racer.x = proj.x;
  racer.z = proj.z;
  racer.yaw = proj.yaw;
  racer.progress = proj.progress;
  racer.lastProgress = proj.progress;
  racer.speed = 0;
  racer.lateralSpeed = 0;
  racer.steer = 0;
  racer.offRoad = false;

  racer.lap = clamp(Math.trunc(Number.isFinite(racer.lap) ? racer.lap : 0), 0, targetLaps);
  racer.nextCheckpoint = clamp(Math.trunc(Number.isFinite(racer.nextCheckpoint) ? racer.nextCheckpoint : 0), 0, 4);
  racer.recoveryCount = Math.max(0, Math.trunc(Number.isFinite(racer.recoveryCount) ? racer.recoveryCount : 0)) + 1;

  if (racer.finishTimeMs !== null && (!Number.isFinite(racer.finishTimeMs) || racer.finishTimeMs < 0)) {
    racer.finishTimeMs = null;
  }
  if (racer.finishPosition !== null &&
      (!Number.isFinite(racer.finishPosition) || !Number.isInteger(racer.finishPosition) ||
       racer.finishPosition < 1 || racer.finishPosition > racersLength)) {
    racer.finishPosition = null;
  }
  return true;
}

// --- racer creation ---

const RACER_DEFS = [
  { id: 'player', name: 'You',  color: '#FF4444', isPlayer: true  },
  { id: 'ai-1',   name: 'Comet', color: '#44AAFF', isPlayer: false },
  { id: 'ai-2',   name: 'Bolt',  color: '#FFAA00', isPlayer: false },
  { id: 'ai-3',   name: 'Drift', color: '#44FF44', isPlayer: false },
  { id: 'ai-4',   name: 'Nova',  color: '#FF44FF', isPlayer: false },
  { id: 'ai-5',   name: 'Apex',  color: '#00CCCC', isPlayer: false },
];

function makeRacer(def, row, col) {
  const wp0 = TRACK.waypoints[0];
  const wp1 = TRACK.waypoints[1];
  const tdx = wp1.x - wp0.x;
  const tdz = wp1.z - wp0.z;
  const tlen = Math.sqrt(tdx * tdx + tdz * tdz);
  const tx = tdx / tlen;
  const tz = tdz / tlen;
  const startYaw = Math.atan2(tx, tz);

  const px = tz;
  const pz = -tx;

  // All racers start just after start stripe on segment0 (waypoint0→1).
  // Rows placed longitudinally (along tangent) at 8, 5.5, 3 metres ahead;
  // column 1 staggered 0.5 m behind for deterministic tie-free progress order.
  const rowOffsets = [8, 5.5, 3];
  const colOffsets = [-3, 3];
  const columnBackOffsets = [0, -0.5];

  const longitudinal = rowOffsets[row] + columnBackOffsets[col];
  const lateral = colOffsets[col];

  const x = wp0.x + longitudinal * tx + lateral * px;
  const z = wp0.z + longitudinal * tz + lateral * pz;

  return {
    id: def.id,
    name: def.name,
    color: def.color,
    isPlayer: def.isPlayer,
    x,
    z,
    yaw: startYaw,
    speed: 0,
    lateralSpeed: 0,
    steer: 0,
    progress: 0,
    lastProgress: 0,
    lap: 0,
    nextCheckpoint: 0,
    offRoad: false,
    recoveryCount: 0,
    finished: false,
    finishTimeMs: null,
    finishPosition: null,
  };
}

// --- createRaceState ---

function isPlainObject(obj) {
  if (obj == null || typeof obj !== 'object') return false;
  return Object.getPrototypeOf(obj) === Object.prototype;
}

export function createRaceState(options) {
  // undefined → {}
  if (options === undefined) options = {};
  if (!isPlainObject(options)) {
    throw new TypeError('options must be a plain object or undefined');
  }

  // Top keys only seed / config — use Reflect.ownKeys to catch nonenumerable/symbol
  const topKeys = Reflect.ownKeys(options);
  for (const key of topKeys) {
    if (typeof key === 'symbol') {
      throw new TypeError('Symbol keys are not allowed in options');
    }
    if (key !== 'seed' && key !== 'config') {
      throw new TypeError(`Unknown top-level option: ${key}`);
    }
  }

  // seed: default 1, must be non-negative safe integer if supplied
  // Retrieve via Object.getOwnPropertyDescriptor only; inherited ignored.
  let seed = 1;
  const seedDesc = Object.getOwnPropertyDescriptor(options, 'seed');
  if (seedDesc) {
    if ('get' in seedDesc || 'set' in seedDesc) {
      throw new TypeError('Accessor descriptors are not allowed for seed');
    }
    const seedVal = seedDesc.value;
    if (typeof seedVal !== 'number' || !Number.isSafeInteger(seedVal) || seedVal < 0) {
      throw new TypeError('seed must be a non-negative safe integer');
    }
    seed = seedVal;
  }

  // config: omitted → {}, must be plain object
  // Retrieve via Object.getOwnPropertyDescriptor only; inherited ignored.
  const overridesDesc = Object.getOwnPropertyDescriptor(options, 'config');
  if (overridesDesc && ('get' in overridesDesc || 'set' in overridesDesc)) {
    throw new TypeError('Accessor descriptors are not allowed for config');
  }
  let overrides;
  if (!overridesDesc) {
    overrides = {};
  } else {
    if (!isPlainObject(overridesDesc.value)) {
      throw new TypeError('config must be a plain object or omitted');
    }
    overrides = overridesDesc.value;
  }

  const immutableKeys = new Set(['targetLaps', 'countdownMs', 'maxDt']);

  // Reserved Object.prototype property names — must reject
  const RESERVED_NAMES = new Set([
    'toString', 'valueOf', 'toLocaleString', 'hasOwnProperty',
    'isPrototypeOf', 'propertyIsEnumerable', '__proto__',
    '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__',
    'constructor',
  ]);

  // Snapshot override values via descriptor (descriptor once each own key, accessor reject, no repeated property reads)
  const overridesMap = new Map();
  for (const key of Reflect.ownKeys(overrides)) {
    if (typeof key === 'symbol') {
      throw new TypeError('Symbol keys are not allowed in config');
    }
    if (RESERVED_NAMES.has(key)) {
      throw new TypeError(`Reserved config key: ${key}`);
    }
    const desc = Object.getOwnPropertyDescriptor(overrides, key);
    if ('get' in desc || 'set' in desc) {
      throw new TypeError(`Accessor descriptors are not allowed for config key: ${key}`);
    }
    const val = desc.value;
    if (!Object.hasOwn(DEFAULT_CONFIG, key)) {
      throw new TypeError(`Unknown config key: ${key}`);
    }
    if (Array.isArray(DEFAULT_CONFIG[key])) {
      throw new TypeError(`Config key "${key}" cannot be overridden (array)`);
    }
    if (immutableKeys.has(key)) {
      throw new TypeError(`Config key "${key}" cannot be overridden`);
    }
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new TypeError(`Config key "${key}" must be a finite number`);
    }
    overridesMap.set(key, val);
  }

  // Build config via Object.defineProperty to bypass Object.prototype setters
  const config = {};
  for (const key of Reflect.ownKeys(DEFAULT_CONFIG)) {
    if (typeof key !== 'string') continue; // skip symbols on DEFAULT_CONFIG
    const val = overridesMap.has(key)
      ? overridesMap.get(key)
      : (Array.isArray(DEFAULT_CONFIG[key]) ? [...DEFAULT_CONFIG[key]] : DEFAULT_CONFIG[key]);
    Object.defineProperty(config, key, {
      value: val,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }

  const racerGrid = [
    [0, 0], [0, 1],
    [1, 0], [1, 1],
    [2, 0], [2, 1],
  ];

  const racers = RACER_DEFS.map((def, i) => {
    const [row, col] = racerGrid[i];
    return makeRacer(def, row, col);
  });

  for (const r of racers) {
    const proj = projectToTrack(r.x, r.z);
    r.progress = proj.progress;
    r.lastProgress = proj.progress;
    r.yaw = proj.yaw;
    r.offRoad = !proj.onRoad;
  }

  const rankings = computeRankings(racers);

  return {
    phase: 'ready',
    resumePhase: null,
    countdownRemainingMs: config.countdownMs,
    elapsedMs: 0,
    targetLaps: config.targetLaps,
    config,
    seed,
    playerId: 'player',
    racers,
    rankings,
    result: null,
    events: [],
  };
}

// --- deep clone state (returns independent plain copy) ---

function cloneState(state) {
  const config = { ...state.config };
  for (const key of Object.keys(config)) {
    if (Array.isArray(config[key])) {
      config[key] = [...config[key]];
    }
  }
  return {
    phase: state.phase,
    resumePhase: state.resumePhase,
    countdownRemainingMs: state.countdownRemainingMs,
    elapsedMs: state.elapsedMs,
    targetLaps: state.targetLaps,
    config,
    seed: state.seed,
    playerId: state.playerId,
    racers: state.racers.map(r => ({
      id: r.id,
      name: r.name,
      color: r.color,
      isPlayer: r.isPlayer,
      x: r.x,
      z: r.z,
      yaw: r.yaw,
      speed: r.speed,
      lateralSpeed: r.lateralSpeed,
      steer: r.steer,
      progress: r.progress,
      lastProgress: r.lastProgress,
      lap: r.lap,
      nextCheckpoint: r.nextCheckpoint,
      offRoad: r.offRoad,
      recoveryCount: r.recoveryCount,
      finished: r.finished,
      finishTimeMs: r.finishTimeMs,
      finishPosition: r.finishPosition,
    })),
    rankings: [...state.rankings],
    result: state.result ? { ...state.result } : null,
    events: state.events.map(e => ({ ...e })),
  };
}

// --- validation helpers ---

function validateState(state) {
  if (!state || typeof state !== 'object') throw new TypeError('Invalid state');
  if (!Array.isArray(state.racers) || state.racers.length !== 6) throw new TypeError('Invalid racers');
  if (!Array.isArray(state.events)) throw new TypeError('Invalid events');
}

function validateControls(controls) {
  if (!controls || typeof controls !== 'object') {
    return { accelerate: false, brake: false, left: false, right: false };
  }
  return {
    accelerate: controls.accelerate === true,
    brake: controls.brake === true,
    left: controls.left === true,
    right: controls.right === true,
  };
}

// --- player physics (speed/steer/yaw only, no displacement) ---

function stepPlayerPhysics(racer, dt, controls, config) {
  let steerTarget = 0;
  if (controls.left) steerTarget -= 1;
  if (controls.right) steerTarget += 1;

  const steerDiff = steerTarget - racer.steer;
  const maxSteerChange = config.steerRate * dt;
  if (Math.abs(steerDiff) <= maxSteerChange) {
    racer.steer = steerTarget;
  } else {
    racer.steer += Math.sign(steerDiff) * maxSteerChange;
  }

  if (controls.accelerate) {
    racer.speed += config.playerAcceleration * dt;
  } else if (controls.brake) {
    if (racer.speed > 0) {
      racer.speed -= config.playerBrake * dt;
    } else {
      racer.speed -= config.playerReverseAcceleration * dt;
    }
  } else {
    const dragForce = config.linearDrag * dt;
    if (racer.speed > dragForce) {
      racer.speed -= dragForce;
    } else if (racer.speed < -dragForce) {
      racer.speed += dragForce;
    } else {
      racer.speed = 0;
    }
  }

  racer.speed = clamp(racer.speed, -config.maxReverseSpeed, config.maxForwardSpeed);

  const absSpeed = Math.abs(racer.speed);
  if (absSpeed > 0.001) {
    const speedSign = racer.speed >= 0 ? 1 : -1;
    const dampening = 1 / (1 + absSpeed * config.highSpeedSteerFactor);
    const yawRate = racer.steer * config.steerRate * dampening * speedSign;
    racer.yaw += yawRate * dt;
  }

  const gripDecay = Math.max(0, 1 - config.lateralGrip * dt);
  racer.lateralSpeed *= gripDecay;
  if (Math.abs(racer.lateralSpeed) < 0.0001) racer.lateralSpeed = 0;
}

// --- AI physics (speed/steer/yaw only, no displacement) ---

function stepAIPhysics(racer, dt, config, aiIndex) {
  const aiSpeed = config.aiSpeeds[aiIndex];
  const laneOffset = config.aiLaneOffsets[aiIndex];

  let targetProgress = racer.progress + config.aiLookAhead;
  if (targetProgress >= 1) targetProgress -= 1;
  if (targetProgress < 0) targetProgress += 1;

  const tp = getPointAtProgress(targetProgress);

  const perpRX = tp.tangentZ;
  const perpRZ = -tp.tangentX;

  const targetX = tp.x + laneOffset * perpRX;
  const targetZ = tp.z + laneOffset * perpRZ;

  const dx = targetX - racer.x;
  const dz = targetZ - racer.z;
  const desiredYaw = Math.atan2(dx, dz);

  let yawDiff = desiredYaw - racer.yaw;
  yawDiff = normalizeAngle(yawDiff);

  const maxTurnRate = config.steerRate * 2;
  const maxTurn = maxTurnRate * dt;
  const turnAmount = clamp(yawDiff, -maxTurn, maxTurn);
  racer.yaw += turnAmount;

  racer.steer = clamp(yawDiff / (maxTurnRate * dt), -1, 1);

  racer.speed = aiSpeed;

  const gripDecay = Math.max(0, 1 - config.lateralGrip * dt);
  racer.lateralSpeed *= gripDecay;
  if (Math.abs(racer.lateralSpeed) < 0.0001) racer.lateralSpeed = 0;
}

// --- displacement (shared between player and AI) ---

function applyDisplacement(racer, dt) {
  const sinYaw = Math.sin(racer.yaw);
  const cosYaw = Math.cos(racer.yaw);
  racer.x += racer.speed * dt * sinYaw + racer.lateralSpeed * dt * cosYaw;
  racer.z += racer.speed * dt * cosYaw - racer.lateralSpeed * dt * sinYaw;
}

// --- terrain effects (before displacement) ---

function applyOffRoadTerrain(racer, config, dt) {
  racer.speed = clamp(racer.speed, -config.offRoadMaxSpeed, config.offRoadMaxSpeed);
  const dragAmount = config.offRoadDrag * dt;
  if (racer.speed > dragAmount) {
    racer.speed -= dragAmount;
  } else if (racer.speed < -dragAmount) {
    racer.speed += dragAmount;
  } else {
    racer.speed = 0;
  }
}

// --- barrier: clamp inward, convert lateral velocity to bounded nonzero inward push ---

function applyBarrier(racer, proj, config) {
  const barrierBound = TRACK.roadWidth / 2 + TRACK.barrierMargin;
  const { lateralOffset } = proj;
  if (Math.abs(lateralOffset) > barrierBound) {
    const sign = lateralOffset > 0 ? 1 : -1;
    const perpRX = proj.tangentZ;
    const perpRZ = -proj.tangentX;
    racer.x = proj.x + sign * barrierBound * perpRX;
    racer.z = proj.z + sign * barrierBound * perpRZ;

    if (racer.isPlayer) {
      const outwardNX = sign * perpRX;
      const outwardNZ = sign * perpRZ;
      const origSpeed = racer.speed;
      const origSign = origSpeed >= 0 ? 1 : -1;
      const vx = origSpeed * Math.sin(racer.yaw);
      const vz = origSpeed * Math.cos(racer.yaw);
      const dotV = vx * outwardNX + vz * outwardNZ;

      if (Math.abs(origSpeed) > 1e-10 && dotV > 1e-10) {
        const e = clamp(config.barrierRestitution, 0, 1);
        const rx = vx - (1 + e) * dotV * outwardNX;
        const rz = vz - (1 + e) * dotV * outwardNZ;
        const mag = Math.sqrt(rx * rx + rz * rz);
        if (Number.isFinite(mag) && mag > 1e-10) {
          const boundedMag = Math.min(mag, Math.abs(origSpeed));
          racer.speed = origSign * boundedMag;
          racer.yaw = Math.atan2(rx * origSign, rz * origSign);
          racer.lateralSpeed = 0;
        } else {
          racer.speed = 0;
          racer.yaw = proj.yaw;
          const inward = Math.abs(racer.lateralSpeed) * config.barrierRestitution;
          racer.lateralSpeed = -sign * Math.max(inward, 0.5);
        }
      } else {
        const inward = Math.abs(racer.lateralSpeed) * config.barrierRestitution;
        racer.lateralSpeed = -sign * Math.max(inward, 0.5);
      }
    } else {
      const inward = Math.abs(racer.lateralSpeed) * config.barrierRestitution;
      racer.lateralSpeed = -sign * Math.max(inward, 0.5);
    }
  }
}

// --- recovery: restore all numeric racer fields to finite safe values ---

function recoverRacer(racer, proj, targetLaps) {
  racer.x = proj.x;
  racer.z = proj.z;
  racer.yaw = proj.yaw;
  racer.speed = 0;
  racer.lateralSpeed = 0;
  racer.steer = 0;
  racer.progress = proj.progress;
  racer.lastProgress = proj.progress;
  racer.offRoad = false;
  racer.lap = clamp(Number.isFinite(racer.lap) ? racer.lap : 0, 0, targetLaps);
  racer.nextCheckpoint = clamp(
    Number.isFinite(racer.nextCheckpoint) ? Math.round(racer.nextCheckpoint) : 0,
    0,
    4
  );
  if (!Number.isFinite(racer.recoveryCount) || racer.recoveryCount < 0) {
    racer.recoveryCount = 0;
  }
  racer.recoveryCount++;
  if (racer.finishTimeMs !== null && !Number.isFinite(racer.finishTimeMs)) {
    racer.finishTimeMs = null;
  }
  if (racer.finishPosition !== null && !Number.isFinite(racer.finishPosition)) {
    racer.finishPosition = null;
  }
}

// --- wrapped signed delta ---

function computeWrappedDelta(prev, curr) {
  let d = curr - prev;
  if (d < -0.5) d += 1;
  if (d > 0.5) d -= 1;
  return d;
}

// --- checkpoint / lap logic: no subdivision, no loop ---

function updateCheckpoints(racer, rawDelta, config, elapsedMs) {
  const maxDelta = DEFAULT_CONFIG.maxProgressDelta;
  const prevLastProgress = racer.lastProgress;
  racer.lastProgress = racer.progress;

  if (rawDelta <= 0 || rawDelta > maxDelta) {
    return null;
  }

  const cps = TRACK.checkpointProgress;
  let cpCrossed = false;

  if (racer.nextCheckpoint < cps.length) {
    const targetCp = cps[racer.nextCheckpoint];
    if (prevLastProgress <= racer.progress) {
      cpCrossed = prevLastProgress < targetCp && targetCp <= racer.progress;
    } else {
      cpCrossed = targetCp > prevLastProgress || targetCp <= racer.progress;
    }
    if (cpCrossed) {
      racer.nextCheckpoint++;
    }
  }

  const wasWrapping = rawDelta > 0 && racer.progress < prevLastProgress;

  if (wasWrapping && racer.nextCheckpoint >= cps.length) {
    racer.lap++;
    racer.nextCheckpoint = 0;

    if (racer.lap >= config.targetLaps) {
      racer.lap = config.targetLaps;
      racer.finished = true;
      racer.finishTimeMs = Math.round(elapsedMs);
    }
    return 'lap';
  }

  return null;
}

// --- startRace ---

export function startRace(state) {
  validateState(state);
  const s = cloneState(state);
  if (s.phase === 'ready') {
    s.phase = 'countdown';
    s.resumePhase = null;
    s.countdownRemainingMs = s.config.countdownMs;
    s.events = [{ type: 'countdown-start', elapsedMs: s.elapsedMs }];
  }
  return s;
}

// --- stepRace ---

export function stepRace(state, dt, controls) {
  validateState(state);

  if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0) {
    dt = 0;
  }
  const configMaxDt = (Number.isFinite(state.config.maxDt) && state.config.maxDt > 0)
    ? state.config.maxDt
    : DEFAULT_CONFIG.maxDt;
  const effectiveMaxDt = Math.min(DEFAULT_CONFIG.maxDt, configMaxDt);
  if (dt > effectiveMaxDt) {
    dt = effectiveMaxDt;
  }

  const ctrl = validateControls(controls);
  const config = state.config;

  switch (state.phase) {
    case 'ready':
    case 'paused':
    case 'finished': {
      const s = cloneState(state);
      s.events = [];
      return s;
    }

    case 'countdown': {
      const s = cloneState(state);
      s.events = [];
      if (dt === 0) return s;
      s.countdownRemainingMs -= dt * 1000;
      if (s.countdownRemainingMs <= 0) {
        s.countdownRemainingMs = 0;
        s.phase = 'racing';
        s.resumePhase = null;
        s.events = [{ type: 'race-start', elapsedMs: s.elapsedMs }];
      }
      return s;
    }

    case 'racing': {
      const s = cloneState(state);
      s.events = [];
      if (dt === 0) return s;

      s.elapsedMs += dt * 1000;

      for (let i = 0; i < s.racers.length; i++) {
        const racer = s.racers[i];

        // Validity predicate before physics — one recovery per violation, no gate
        // MUST run BEFORE finished skip to catch invalid fields on finished racers
        const wasRecovered = validateAndRecoverRacer(racer, s.targetLaps, s.racers.length);
        if (wasRecovered) {
          s.events.push({ type: 'recovered', racerId: racer.id, elapsedMs: s.elapsedMs });
          racer.lastProgress = racer.progress;
          continue;
        }

        if (racer.finished) continue;

        // Pre-move projection (for off-road status and terrain)
        const preProj = projectToTrack(racer.x, racer.z);
        const oldOffRoad = racer.offRoad;
        racer.offRoad = !preProj.onRoad;

        // Physics (speed, steer, yaw)
        if (racer.isPlayer) {
          stepPlayerPhysics(racer, dt, ctrl, config);
        } else {
          stepAIPhysics(racer, dt, config, i - 1);
        }

        // Terrain BEFORE displacement: off-road speed cap and drag
        if (!preProj.onRoad) {
          applyOffRoadTerrain(racer, config, dt);
        }

        // Displacement
        applyDisplacement(racer, dt);

        // Post-move projection
        const postProj = projectToTrack(racer.x, racer.z);

        if (postProj.distance > config.recoveryDistance) {
          // Far recovery
          recoverRacer(racer, postProj, s.targetLaps);
          s.events.push({ type: 'recovered', racerId: racer.id, elapsedMs: s.elapsedMs });
          racer.lastProgress = racer.progress;
        } else {
          // Barrier
          applyBarrier(racer, postProj, config);

          // Final projection after barrier to get accurate progress
          const finalProj = projectToTrack(racer.x, racer.z);
          racer.progress = finalProj.progress;
          racer.offRoad = !finalProj.onRoad;

          // Off-road event
          if (!oldOffRoad && racer.offRoad) {
            s.events.push({ type: 'offroad', racerId: racer.id, elapsedMs: s.elapsedMs });
          }

          // Checkpoints and laps
          const rawDelta = computeWrappedDelta(racer.lastProgress, racer.progress);
          const cpResult = updateCheckpoints(racer, rawDelta, config, s.elapsedMs);
          if (cpResult === 'lap') {
            s.events.push({ type: 'lap', racerId: racer.id, lap: racer.lap, elapsedMs: s.elapsedMs });
          }
        }
      }

      // Rankings
      s.rankings = computeRankings(s.racers);

      // Player finish — use computeRankings tie-breaking (finish time → code-unit ID)
      const player = s.racers.find(r => r.isPlayer);
      if (player && player.finished && s.phase === 'racing') {
        const rankingIds = computeRankings(s.racers);
        const playerPos = rankingIds.indexOf('player') + 1;

        player.finishPosition = playerPos;
        s.phase = 'finished';
        s.result = {
          timeMs: player.finishTimeMs,
          position: playerPos,
          totalRacers: s.racers.length,
        };
        s.events.push({ type: 'finish', racerId: 'player', position: playerPos, timeMs: player.finishTimeMs, elapsedMs: s.elapsedMs });
      }

      // Assign finish positions to all finished racers — same comparator (time → code-unit ID)
      const finishedList = s.racers.filter(r => r.finished && r.finishTimeMs !== null);
      if (finishedList.length > 0) {
        finishedList.sort((a, b) => {
          const aTime = Number.isFinite(a.finishTimeMs) ? a.finishTimeMs : Infinity;
          const bTime = Number.isFinite(b.finishTimeMs) ? b.finishTimeMs : Infinity;
          if (aTime < bTime) return -1;
          if (aTime > bTime) return 1;
          // same finish time → tie-break by code-unit ID
          if (a.id < b.id) return -1;
          if (a.id > b.id) return 1;
          return 0;
        });
        for (let j = 0; j < finishedList.length; j++) {
          finishedList[j].finishPosition = j + 1;
        }
      }

      return s;
    }

    default:
      throw new TypeError(`Unknown phase: ${state.phase}`);
  }
}

function computeRankings(racers) {
  const sorted = [...racers].sort((a, b) => {
    if (a.finished && b.finished) {
      const aTime = Number.isFinite(a.finishTimeMs) ? a.finishTimeMs : Infinity;
      const bTime = Number.isFinite(b.finishTimeMs) ? b.finishTimeMs : Infinity;
      if (aTime < bTime) return -1;
      if (aTime > bTime) return 1;
      // same finish time → tie-break by code-unit ID
      if (a.id < b.id) return -1;
      if (a.id > b.id) return 1;
      return 0;
    }
    if (a.finished && !b.finished) return -1;
    if (!a.finished && b.finished) return 1;

    if (b.lap !== a.lap) return b.lap - a.lap;
    if (a.progress !== b.progress) return b.progress - a.progress;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });

  return sorted.map(r => r.id);
}

// --- togglePause ---

export function togglePause(state) {
  validateState(state);
  const s = cloneState(state);

  if (s.phase === 'countdown' || s.phase === 'racing') {
    s.resumePhase = s.phase;
    s.phase = 'paused';
  } else if (s.phase === 'paused') {
    if (s.resumePhase === 'countdown' || s.resumePhase === 'racing') {
      s.phase = s.resumePhase;
      s.resumePhase = null;
    }
  }
  return s;
}

// --- resetRace ---

export function resetRace(state) {
  validateState(state);

  const overrides = {};
  const immutableKeys = new Set(['targetLaps', 'countdownMs', 'maxDt']);

  for (const key of Reflect.ownKeys(DEFAULT_CONFIG)) {
    if (typeof key !== 'string') continue;
    if (!Object.hasOwn(DEFAULT_CONFIG, key)) continue;
    if (Array.isArray(DEFAULT_CONFIG[key])) continue;
    if (immutableKeys.has(key)) continue;

    const desc = Object.getOwnPropertyDescriptor(state.config, key);
    if (desc && !('get' in desc || 'set' in desc) && typeof desc.value === 'number' && Number.isFinite(desc.value)) {
      Object.defineProperty(overrides, key, {
        value: desc.value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  const seed = (Number.isSafeInteger(state.seed) && state.seed >= 0) ? state.seed : 1;

  return createRaceState({ seed, config: overrides });
}

// --- rankRacers ---

export function rankRacers(racers) {
  if (!Array.isArray(racers)) throw new TypeError('racers must be an array');
  if (racers.length === 0) return [];
  for (const r of racers) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string') {
      throw new TypeError('Each racer must have a string id');
    }
  }
  return computeRankings(racers);
}

// --- formatRaceTime ---

export function formatRaceTime(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return '0:00.000';
  }

  const totalSec = ms / 1000;
  const minutes = Math.floor(totalSec / 60);
  const seconds = Math.floor(totalSec % 60);
  const millis = Math.floor(ms % 1000);

  const secStr = String(seconds).padStart(2, '0');
  const millisStr = String(millis).padStart(3, '0');

  return `${minutes}:${secStr}.${millisStr}`;
}
