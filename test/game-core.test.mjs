// game-core.test.mjs — behavioral public-API tests for A02-race-core
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRACK,
  DEFAULT_CONFIG,
  createRaceState,
  startRace,
  stepRace,
  togglePause,
  resetRace,
  projectToTrack,
  rankRacers,
  formatRaceTime,
} from '../src/game-core.mjs';

// --- helpers ---

function enterRacing(state, dt = 0.05) {
  let s = startRace(state);
  const stepsNeeded = Math.ceil(s.config.countdownMs / (dt * 1000));
  for (let i = 0; i < stepsNeeded + 2; i++) {
    s = stepRace(s, dt, {});
    if (s.phase === 'racing') break;
  }
  return s;
}

function runSimSteps(state, steps, dt = 0.05, controls = {}) {
  let s = state;
  for (let i = 0; i < steps; i++) {
    s = stepRace(s, dt, controls);
  }
  return s;
}

// ============================================================================
describe('TRACK constant', () => {
  it('is deep-frozen', () => {
    assert.throws(() => { TRACK.roadWidth = 999; }, TypeError);
    assert.throws(() => { TRACK.newProp = 1; }, TypeError);
    assert.throws(() => { TRACK.waypoints[0].x = 999; }, TypeError);
    assert.throws(() => { TRACK.checkpointProgress[0] = 0.99; }, TypeError);
  });

  it('has exactly four enumerable keys', () => {
    const keys = Object.keys(TRACK).sort();
    assert.deepStrictEqual(keys, ['barrierMargin', 'checkpointProgress', 'roadWidth', 'waypoints']);
  });

  it('has correct roadWidth and barrierMargin', () => {
    assert.strictEqual(TRACK.roadWidth, 16);
    assert.strictEqual(TRACK.barrierMargin, 2);
  });

  it('has correct checkpointProgress', () => {
    assert.deepStrictEqual([...TRACK.checkpointProgress], [0.2, 0.45, 0.7, 0.95]);
  });

  it('has 12 waypoints', () => {
    assert.strictEqual(TRACK.waypoints.length, 12);
    assert.deepStrictEqual(TRACK.waypoints[0], { x: 0, z: -72 });
    assert.deepStrictEqual(TRACK.waypoints[11], { x: -42, z: -58 });
  });
});

// ============================================================================
describe('DEFAULT_CONFIG constant', () => {
  it('is deep-frozen', () => {
    assert.throws(() => { DEFAULT_CONFIG.targetLaps = 10; }, TypeError);
    assert.throws(() => { DEFAULT_CONFIG.aiSpeeds[0] = 99; }, TypeError);
    assert.throws(() => { DEFAULT_CONFIG.newKey = 1; }, TypeError);
  });

  it('has exact expected values', () => {
    assert.strictEqual(DEFAULT_CONFIG.targetLaps, 3);
    assert.strictEqual(DEFAULT_CONFIG.countdownMs, 3000);
    assert.strictEqual(DEFAULT_CONFIG.maxDt, 0.05);
    assert.strictEqual(DEFAULT_CONFIG.playerAcceleration, 22);
    assert.strictEqual(DEFAULT_CONFIG.playerBrake, 32);
    assert.strictEqual(DEFAULT_CONFIG.playerReverseAcceleration, 12);
    assert.strictEqual(DEFAULT_CONFIG.maxForwardSpeed, 38);
    assert.strictEqual(DEFAULT_CONFIG.maxReverseSpeed, 9);
    assert.strictEqual(DEFAULT_CONFIG.linearDrag, 1.4);
    assert.strictEqual(DEFAULT_CONFIG.lateralGrip, 7);
    assert.strictEqual(DEFAULT_CONFIG.steerRate, 2.25);
    assert.strictEqual(DEFAULT_CONFIG.highSpeedSteerFactor, 0.04);
    assert.strictEqual(DEFAULT_CONFIG.offRoadMaxSpeed, 16);
    assert.strictEqual(DEFAULT_CONFIG.offRoadDrag, 5);
    assert.strictEqual(DEFAULT_CONFIG.barrierRestitution, 0.2);
    assert.strictEqual(DEFAULT_CONFIG.recoveryDistance, 32);
    assert.strictEqual(DEFAULT_CONFIG.maxProgressDelta, 0.18);
    assert.strictEqual(DEFAULT_CONFIG.aiLookAhead, 0.035);
  });

  it('aiSpeeds and aiLaneOffsets are correct frozen arrays', () => {
    assert.deepStrictEqual([...DEFAULT_CONFIG.aiSpeeds], [31, 30, 29, 28, 27]);
    assert.deepStrictEqual([...DEFAULT_CONFIG.aiLaneOffsets], [-4, 4, -2, 2, 0]);
  });
});

// ============================================================================
describe('projectToTrack', () => {
  it('accepts exactly two arguments', () => {
    assert.throws(() => projectToTrack(0, 0, TRACK), TypeError);
    assert.doesNotThrow(() => projectToTrack(0, 0));
  });

  it('projects waypoint 0 correctly', () => {
    const wp = TRACK.waypoints[0];
    const result = projectToTrack(wp.x, wp.z);
    assert.ok(result.distance < 0.001);
    assert.strictEqual(result.progress, 0);
    assert.strictEqual(result.onRoad, true);
  });

  it('returns correct lateralOffset for off-track point', () => {
    const wp0 = TRACK.waypoints[0];
    const wp1 = TRACK.waypoints[1];
    const tdx = wp1.x - wp0.x;
    const tdz = wp1.z - wp0.z;
    const tlen = Math.sqrt(tdx * tdx + tdz * tdz);
    const px = tdz / tlen;
    const pz = -tdx / tlen;
    const offX = wp0.x + 20 * px;
    const offZ = wp0.z + 20 * pz;
    const result = projectToTrack(offX, offZ);
    assert.ok(Math.abs(result.lateralOffset - 20) < 0.01);
    assert.strictEqual(result.onRoad, false);
  });

  it('onRoad true within roadWidth/2 (<=8), false outside', () => {
    const wp0 = TRACK.waypoints[0];
    const wp1 = TRACK.waypoints[1];
    const tdx = wp1.x - wp0.x;
    const tdz = wp1.z - wp0.z;
    const tlen = Math.sqrt(tdx * tdx + tdz * tdz);
    const px = tdz / tlen;
    const pz = -tdx / tlen;
    // Exactly at 8: should be on road (includes endpoint)
    const r8 = projectToTrack(wp0.x + 8 * px, wp0.z + 8 * pz);
    assert.strictEqual(r8.onRoad, true, 'endpoint 8 should be onRoad');
    // At 8.01: should be off road
    const r81 = projectToTrack(wp0.x + 8.01 * px, wp0.z + 8.01 * pz);
    assert.strictEqual(r81.onRoad, false, '8.01 should be offRoad');
    // Inside
    const r7 = projectToTrack(wp0.x + 7 * px, wp0.z + 7 * pz);
    assert.strictEqual(r7.onRoad, true);
    const r9 = projectToTrack(wp0.x + 9 * px, wp0.z + 9 * pz);
    assert.strictEqual(r9.onRoad, false);
  });

  it('yaw aligns with tangent', () => {
    const wp0 = TRACK.waypoints[0];
    const result = projectToTrack(wp0.x, wp0.z);
    const dot = Math.sin(result.yaw) * result.tangentX + Math.cos(result.yaw) * result.tangentZ;
    assert.ok(dot > 0.99);
  });

  it('throws TypeError for non-finite coordinates', () => {
    assert.throws(() => projectToTrack(NaN, 0), TypeError);
    assert.throws(() => projectToTrack(0, Infinity), TypeError);
    assert.throws(() => projectToTrack(-Infinity, 0), TypeError);
  });

  it('onRoad field equals distance <= roadWidth/2', () => {
    const wp0 = TRACK.waypoints[0];
    const wp1 = TRACK.waypoints[1];
    const tdx = wp1.x - wp0.x;
    const tdz = wp1.z - wp0.z;
    const tlen = Math.sqrt(tdx * tdx + tdz * tdz);
    const px = tdz / tlen;
    const pz = -tdx / tlen;
    for (let d = 0; d <= 20; d += 0.5) {
      const r = projectToTrack(wp0.x + d * px, wp0.z + d * pz);
      const expected = r.distance <= TRACK.roadWidth / 2;
      assert.strictEqual(r.onRoad, expected, `distance ${r.distance.toFixed(4)} onRoad ${r.onRoad} expected ${expected}`);
    }
  });

  it('is pure', () => {
    const r1 = projectToTrack(10, -50);
    const r2 = projectToTrack(10, -50);
    assert.deepStrictEqual(r1, r2);
  });

  it('returns finite fields for extreme ±1e200 coordinates', () => {
    const r = projectToTrack(1e200, -1e200);
    assert.ok(Number.isFinite(r.x), 'x must be finite');
    assert.ok(Number.isFinite(r.z), 'z must be finite');
    assert.ok(Number.isFinite(r.distance), 'distance must be finite');
    assert.ok(Number.isFinite(r.lateralOffset), 'lateralOffset must be finite');
    assert.ok(Number.isFinite(r.progress), 'progress must be finite');
    assert.ok(Number.isFinite(r.tangentX), 'tangentX must be finite');
    assert.ok(Number.isFinite(r.tangentZ), 'tangentZ must be finite');
    assert.ok(Number.isFinite(r.yaw), 'yaw must be finite');
    assert.ok(Number.isFinite(r.segmentIndex), 'segmentIndex must be finite');
    assert.ok(Number.isFinite(r.segmentT), 'segmentT must be finite');
  });

  it('returns finite fields for ±Number.MAX_VALUE coordinates', () => {
    const r = projectToTrack(Number.MAX_VALUE, -Number.MAX_VALUE);
    assert.ok(Number.isFinite(r.x), 'x must be finite');
    assert.ok(Number.isFinite(r.z), 'z must be finite');
    assert.ok(Number.isFinite(r.distance), 'distance must be finite');
    assert.ok(Number.isFinite(r.lateralOffset), 'lateralOffset must be finite');
    assert.ok(Number.isFinite(r.progress), 'progress must be finite');
    assert.ok(Number.isFinite(r.yaw), 'yaw must be finite');
  });

  it('distance never squared — Math.hypot avoids overflow for extreme values', () => {
    const r = projectToTrack(1e154, 1e154);
    assert.ok(Number.isFinite(r.distance), 'hypot must avoid squaring overflow');
    assert.ok(r.distance > 0, 'distance must be positive');
  });
});

// ============================================================================
describe('createRaceState', () => {
  it('returns serializable ready state', () => {
    const s = createRaceState();
    assert.strictEqual(s.phase, 'ready');
    assert.strictEqual(s.resumePhase, null);
    assert.strictEqual(s.countdownRemainingMs, 3000);
    assert.strictEqual(s.elapsedMs, 0);
    assert.strictEqual(s.targetLaps, 3);
    assert.strictEqual(s.playerId, 'player');
    assert.strictEqual(s.result, null);
    assert.deepStrictEqual(s.events, []);
    assert.ok(typeof s.config === 'object');
    assert.ok(Number.isFinite(s.seed));
    JSON.parse(JSON.stringify(s));
  });

  it('creates six racers with correct IDs and names', () => {
    const s = createRaceState();
    assert.strictEqual(s.racers.length, 6);
    assert.deepStrictEqual(s.racers.map(r => r.id), ['player', 'ai-1', 'ai-2', 'ai-3', 'ai-4', 'ai-5']);
    assert.strictEqual(s.racers[0].name, 'You');
    assert.strictEqual(s.racers[1].name, 'Comet');
    assert.strictEqual(s.racers[2].name, 'Bolt');
    assert.strictEqual(s.racers[3].name, 'Drift');
    assert.strictEqual(s.racers[4].name, 'Nova');
    assert.strictEqual(s.racers[5].name, 'Apex');
  });

  it('player.isPlayer=true, rest false', () => {
    const s = createRaceState();
    assert.strictEqual(s.racers[0].isPlayer, true);
    for (let i = 1; i < 6; i++) assert.strictEqual(s.racers[i].isPlayer, false);
  });

  it('racer grid positions are non-overlapping', () => {
    const s = createRaceState();
    for (let i = 0; i < 6; i++) {
      for (let j = i + 1; j < 6; j++) {
        const dx = s.racers[i].x - s.racers[j].x;
        const dz = s.racers[i].z - s.racers[j].z;
        assert.ok(Math.sqrt(dx * dx + dz * dz) > 0.5);
      }
    }
  });

  it('all racer fields properly initialized', () => {
    const s = createRaceState();
    for (const r of s.racers) {
      assert.strictEqual(r.speed, 0);
      assert.strictEqual(r.lateralSpeed, 0);
      assert.strictEqual(r.steer, 0);
      assert.strictEqual(r.lap, 0);
      assert.strictEqual(r.nextCheckpoint, 0);
      assert.strictEqual(r.finished, false);
      assert.strictEqual(r.finishTimeMs, null);
      assert.strictEqual(r.finishPosition, null);
      assert.strictEqual(r.recoveryCount, 0);
      assert.ok(Number.isFinite(r.x) && Number.isFinite(r.z) && Number.isFinite(r.yaw));
      assert.ok(r.progress >= 0 && r.progress <= 1);
    }
  });

  it('initial rankings are all 6 IDs', () => {
    assert.deepStrictEqual(createRaceState().rankings, ['player', 'ai-1', 'ai-2', 'ai-3', 'ai-4', 'ai-5']);
  });

  it('seed defaults to 1', () => {
    assert.strictEqual(createRaceState().seed, 1);
  });

  // --- nested options: valid ---

  it('scalar config overrides via nested config', () => {
    const s = createRaceState({ config: { playerAcceleration: 50 } });
    assert.strictEqual(s.config.playerAcceleration, 50);
  });

  it('custom seed via nested options', () => {
    const s = createRaceState({ seed: 42 });
    assert.strictEqual(s.seed, 42);
  });

  it('custom seed and config together', () => {
    const s = createRaceState({ seed: 7, config: { playerBrake: 99 } });
    assert.strictEqual(s.seed, 7);
    assert.strictEqual(s.config.playerBrake, 99);
  });

  it('config omitted defaults to all defaults', () => {
    const s = createRaceState({ seed: 10 });
    assert.deepStrictEqual([...s.config.aiSpeeds], [31, 30, 29, 28, 27]);
    assert.strictEqual(s.config.playerAcceleration, 22);
  });

  // --- nested options: invalid seed ---

  it('throws for negative seed', () => {
    assert.throws(() => createRaceState({ seed: -1 }), TypeError);
  });

  it('throws for non-integer seed', () => {
    assert.throws(() => createRaceState({ seed: 1.5 }), TypeError);
    assert.throws(() => createRaceState({ seed: NaN }), TypeError);
  });

  it('throws for non-safe-integer seed', () => {
    assert.throws(() => createRaceState({ seed: Number.MAX_SAFE_INTEGER + 1 }), TypeError);
  });

  // --- nested options: invalid config values ---

  it('throws for non-scalar config override values', () => {
    assert.throws(() => createRaceState({ config: { playerAcceleration: {} } }), TypeError);
    assert.throws(() => createRaceState({ config: { playerAcceleration: [] } }), TypeError);
    assert.throws(() => createRaceState({ config: { playerAcceleration: 'fast' } }), TypeError);
    assert.throws(() => createRaceState({ config: { playerAcceleration: true } }), TypeError);
    assert.throws(() => createRaceState({ config: { lateralGrip: null } }), TypeError);
  });

  it('throws for array keys in config override', () => {
    assert.throws(() => createRaceState({ config: { aiSpeeds: [99] } }), TypeError);
    assert.throws(() => createRaceState({ config: { aiLaneOffsets: [] } }), TypeError);
  });

  it('throws for forbidden config keys (targetLaps, countdownMs, maxDt)', () => {
    assert.throws(() => createRaceState({ config: { targetLaps: 5 } }), TypeError);
    assert.throws(() => createRaceState({ config: { countdownMs: 100 } }), TypeError);
    assert.throws(() => createRaceState({ config: { maxDt: 0.1 } }), TypeError);
  });

  it('throws for unknown config keys', () => {
    assert.throws(() => createRaceState({ config: { unknown: 1 } }), TypeError);
  });

  it('throws for non-finite scalar overrides', () => {
    assert.throws(() => createRaceState({ config: { playerAcceleration: NaN } }), TypeError);
    assert.throws(() => createRaceState({ config: { offRoadDrag: Infinity } }), TypeError);
  });

  // --- nested options: invalid top-level ---

  it('throws for unknown top-level options key', () => {
    assert.throws(() => createRaceState({ playerAcceleration: 50 }), TypeError);
    assert.throws(() => createRaceState({ aiSpeeds: [1] }), TypeError);
  });

  it('throws for non-plain-object options', () => {
    assert.throws(() => createRaceState(null), TypeError);
    assert.throws(() => createRaceState(42), TypeError);
    assert.throws(() => createRaceState([]), TypeError);
    assert.throws(() => createRaceState(new Date()), TypeError);
  });

  it('throws for config: undefined (own descriptor present, value undefined)', () => {
    assert.throws(() => createRaceState({ config: undefined }), TypeError);
  });

  it('throws for non-plain-object config', () => {
    assert.throws(() => createRaceState({ config: null }), TypeError);
    assert.throws(() => createRaceState({ config: 42 }), TypeError);
    assert.throws(() => createRaceState({ config: [] }), TypeError);
  });

  it('accepts undefined (no options)', () => {
    assert.doesNotThrow(() => createRaceState());
    assert.doesNotThrow(() => createRaceState(undefined));
  });

  it('config arrays are independent copies, not shared references', () => {
    const s1 = createRaceState();
    const s2 = createRaceState();
    assert.notStrictEqual(s1.config.aiSpeeds, s2.config.aiSpeeds);
    assert.notStrictEqual(s1.config.aiLaneOffsets, s2.config.aiLaneOffsets);
    assert.notStrictEqual(s1.config.aiSpeeds, DEFAULT_CONFIG.aiSpeeds);
    assert.notStrictEqual(s1.config.aiLaneOffsets, DEFAULT_CONFIG.aiLaneOffsets);
    assert.deepStrictEqual([...s1.config.aiSpeeds], [...DEFAULT_CONFIG.aiSpeeds]);
    assert.deepStrictEqual([...s1.config.aiLaneOffsets], [...DEFAULT_CONFIG.aiLaneOffsets]);
  });

  // --- Reflect.ownKeys: symbol / reserved / nonenumerable ---
  it('throws for symbol key in options', () => {
    const sym = Symbol('test');
    assert.throws(() => createRaceState({ [sym]: 1 }), TypeError);
  });

  it('throws for symbol key in config', () => {
    const sym = Symbol('test');
    assert.throws(() => createRaceState({ config: { [sym]: 1 } }), TypeError);
  });

  it('throws for reserved Object.prototype name in config', () => {
    assert.throws(() => createRaceState({ config: { toString: 1 } }), TypeError);
    assert.throws(() => createRaceState({ config: { valueOf: 2 } }), TypeError);
    assert.throws(() => createRaceState({ config: { constructor: 3 } }), TypeError);
    assert.throws(() => createRaceState({ config: { hasOwnProperty: 4 } }), TypeError);
    // __proto__ in literal is special; must use defineProperty to set as own key
    const protoCfg = {};
    Object.defineProperty(protoCfg, '__proto__', { value: 5, enumerable: true, writable: true, configurable: true });
    assert.throws(() => createRaceState({ config: protoCfg }), TypeError);
  });

  it('accepts nonenumerable valid scalar config via Object.defineProperty', () => {
    const overrides = {};
    Object.defineProperty(overrides, 'playerAcceleration', {
      value: 50,
      enumerable: false,
      writable: true,
      configurable: true,
    });
    const s = createRaceState({ config: overrides });
    assert.strictEqual(s.config.playerAcceleration, 50);
  });

  it('rejects nonenumerable invalid value (array) via Object.defineProperty', () => {
    const overrides = {};
    Object.defineProperty(overrides, 'aiSpeeds', {
      value: 99,
      enumerable: false,
      writable: true,
      configurable: true,
    });
    assert.throws(() => createRaceState({ config: overrides }), TypeError);
  });

  it('rejects nonenumerable unknown key via Object.defineProperty', () => {
    const overrides = {};
    Object.defineProperty(overrides, 'bogus', {
      value: 1,
      enumerable: false,
      writable: true,
      configurable: true,
    });
    assert.throws(() => createRaceState({ config: overrides }), TypeError);
  });

  it('inherited properties rejected — non-plain object fails plain-object check', () => {
    const proto = { playerAcceleration: 99 };
    const overrides = Object.create(proto);
    // Object.create(proto) has proto !== Object.prototype → isPlainObject rejects
    assert.throws(() => createRaceState({ config: overrides }), TypeError);
  });

  // --- Object.prototype pollution: setters not invoked, defaults used ---
  it('Object.prototype.config setter never called; default own22 used', () => {
    let configSetCallCount = 0;
    let playerAccelSetCallCount = 0;
    try {
      Object.defineProperty(Object.prototype, 'config', {
        set(v) { configSetCallCount++; },
        configurable: true,
        enumerable: false,
      });
      Object.defineProperty(Object.prototype, 'playerAcceleration', {
        set(v) { playerAccelSetCallCount++; },
        configurable: true,
        enumerable: false,
      });
      const s = createRaceState();
      assert.strictEqual(s.config.playerAcceleration, 22, 'must use default own22');
      assert.strictEqual(configSetCallCount, 0, 'Object.prototype.config setter must never be called');
      assert.strictEqual(playerAccelSetCallCount, 0, 'Object.prototype.playerAcceleration setter must never be called');
      // Also test with explicit config override
      const s2 = createRaceState({ config: { playerAcceleration: 50 } });
      assert.strictEqual(s2.config.playerAcceleration, 50, 'scalar override respected');
      assert.strictEqual(configSetCallCount, 0, 'setter still not called with override');
      assert.strictEqual(playerAccelSetCallCount, 0, 'setter still not called with override');
    } finally {
      delete Object.prototype.config;
      delete Object.prototype.playerAcceleration;
    }
  });

  it('config accessor getter on overrides key throws TypeError without invoking getter', () => {
    let getterCallCount = 0;
    const overrides = {};
    Object.defineProperty(overrides, 'playerAcceleration', {
      get() { getterCallCount++; return 50; },
      configurable: true,
      enumerable: true,
    });
    assert.throws(() => createRaceState({ config: overrides }), TypeError);
    assert.strictEqual(getterCallCount, 0, 'getter must never be invoked');
  });

  it('config accessor setter on overrides key throws TypeError', () => {
    let setterCallCount = 0;
    const overrides = {};
    Object.defineProperty(overrides, 'playerAcceleration', {
      set(v) { setterCallCount++; },
      configurable: true,
      enumerable: true,
    });
    assert.throws(() => createRaceState({ config: overrides }), TypeError);
    assert.strictEqual(setterCallCount, 0, 'setter must never be invoked');
  });

  // --- R04 start-grid: coherent segment0 placement and deterministic progress ranks ---
  it('all racers project to segment0, onRoad, ~3m from centreline', () => {
    const s = createRaceState();
    const eps = 1e-6;
    for (const r of s.racers) {
      const proj = projectToTrack(r.x, r.z);
      assert.strictEqual(proj.segmentIndex, 0, `${r.id} must be on segment 0`);
      assert.strictEqual(proj.onRoad, true, `${r.id} must be on-road`);
      assert.ok(Math.abs(proj.distance - 3) < 0.5, `${r.id} distance ${proj.distance} not ~3`);
    }
  });

  it('racer progress equals projection and yaw equals projection', () => {
    const s = createRaceState();
    for (const r of s.racers) {
      const proj = projectToTrack(r.x, r.z);
      assert.strictEqual(r.progress, proj.progress, `${r.id} progress mismatch`);
      assert.strictEqual(r.lastProgress, proj.progress, `${r.id} lastProgress mismatch`);
      assert.strictEqual(r.yaw, proj.yaw, `${r.id} yaw mismatch`);
      assert.strictEqual(r.lap, 0, `${r.id} lap must be 0`);
    }
  });

  it('initial progress strictly descending in expected ID order', () => {
    const s = createRaceState();
    const byProgress = [...s.racers].sort((a, b) => b.progress - a.progress);
    const expectedIds = ['player', 'ai-1', 'ai-2', 'ai-3', 'ai-4', 'ai-5'];
    assert.deepStrictEqual(byProgress.map(r => r.id), expectedIds, 'progress order must match expected grid');
    for (let i = 1; i < byProgress.length; i++) {
      assert.ok(byProgress[i - 1].progress > byProgress[i].progress, `progress must be strictly descending at index ${i}`);
    }
  });

  it('rankings equal exact ID order derived from progress', () => {
    const s = createRaceState();
    const expected = ['player', 'ai-1', 'ai-2', 'ai-3', 'ai-4', 'ai-5'];
    assert.deepStrictEqual(s.rankings, expected);
  });
});

// ============================================================================
describe('Lifecycle — fresh returns (no mutation)', () => {
  it('startRace returns new object, does not mutate input', () => {
    const s1 = createRaceState();
    const s2 = startRace(s1);
    assert.notStrictEqual(s1, s2);
    assert.strictEqual(s1.phase, 'ready');
    assert.strictEqual(s2.phase, 'countdown');
  });

  it('stepRace returns new object, does not mutate input', () => {
    let s1 = createRaceState();
    s1 = startRace(s1);
    const s2 = stepRace(s1, 0.05, {});
    assert.notStrictEqual(s1, s2);
  });

  it('togglePause returns new object, does not mutate input', () => {
    let s = createRaceState();
    s = startRace(s);
    const s2 = togglePause(s);
    assert.notStrictEqual(s, s2);
    assert.strictEqual(s.phase, 'countdown');
    assert.strictEqual(s2.phase, 'paused');
  });

  it('resetRace returns new object, does not mutate input', () => {
    let s = createRaceState();
    s = startRace(s);
    const s2 = resetRace(s);
    assert.notStrictEqual(s, s2);
    assert.strictEqual(s.phase, 'countdown');
    assert.strictEqual(s2.phase, 'ready');
  });

  it('returned state has independent racers (deep copy)', () => {
    let s1 = createRaceState();
    s1 = enterRacing(s1);
    const s2 = stepRace(s1, 0.05, { accelerate: true });
    assert.notStrictEqual(s1.racers, s2.racers);
    assert.notStrictEqual(s1.racers[0], s2.racers[0]);
  });

  it('returned state has independent rankings and events', () => {
    let s1 = createRaceState();
    s1 = enterRacing(s1);
    const s2 = stepRace(s1, 0.05, { accelerate: true });
    assert.notStrictEqual(s1.rankings, s2.rankings);
    assert.notStrictEqual(s1.events, s2.events);
  });

  it('togglePause on ready state returns independent event copies (no-op clone)', () => {
    const s1 = createRaceState();
    s1.events = [{ type: 'test', value: 1 }];
    const s2 = togglePause(s1);
    assert.strictEqual(s1.phase, 'ready');
    assert.strictEqual(s2.phase, 'ready');
    assert.notStrictEqual(s1.events, s2.events);
    assert.notStrictEqual(s1.events[0], s2.events[0], 'event objects must be deep copies');
    assert.deepStrictEqual(s1.events, s2.events);
    s2.events[0].value = 99;
    assert.strictEqual(s1.events[0].value, 1, 'mutation should not leak');
  });

  it('mutating returned state does not affect input state (no stale refs)', () => {
    let s1 = createRaceState();
    const s2 = startRace(s1);
    s2.racers[0].x = 999;
    s2.config.playerAcceleration = 999;
    s2.events.push({ type: 'stale' });
    assert.notStrictEqual(s1.racers[0].x, 999);
    assert.notStrictEqual(s1.config.playerAcceleration, 999);
    assert.strictEqual(s1.events.length, 0);
  });
});

// ============================================================================
describe('Lifecycle — phases', () => {
  it('startRace transitions ready→countdown with event', () => {
    const s = startRace(createRaceState());
    assert.strictEqual(s.phase, 'countdown');
    assert.strictEqual(s.events[0].type, 'countdown-start');
  });

  it('startRace idempotent (no double transition)', () => {
    let s = startRace(createRaceState());
    const n = s.events.length;
    s = startRace(s);
    assert.strictEqual(s.events.length, n); // still countdown, no extra event
    assert.strictEqual(s.phase, 'countdown');
  });

  it('countdown decrements and transitions to racing', () => {
    const s = enterRacing(createRaceState());
    assert.strictEqual(s.phase, 'racing');
    assert.ok(s.events.some(e => e.type === 'race-start'));
    assert.ok(s.countdownRemainingMs <= 0);
  });

  it('countdown elapsedMs stays 0', () => {
    let s = startRace(createRaceState());
    assert.strictEqual(s.elapsedMs, 0);
    for (let i = 0; i < 60; i++) {
      s = stepRace(s, 0.05, {});
      if (s.phase === 'racing') break;
    }
    assert.strictEqual(s.elapsedMs, 0, 'elapsedMs should stay 0 during countdown');
  });

  it('stepRace freezes in ready/paused/finished phases', () => {
    let s1 = createRaceState();
    s1 = stepRace(s1, 1, { accelerate: true });
    assert.strictEqual(s1.phase, 'ready');

    let s2 = createRaceState();
    s2 = startRace(s2);
    s2 = togglePause(s2);
    const e2 = s2.elapsedMs;
    s2 = stepRace(s2, 1, { accelerate: true });
    assert.strictEqual(s2.elapsedMs, e2);

    const s3 = createRaceState();
    s3.phase = 'finished';
    s3.result = { timeMs: 1, position: 1, totalRacers: 6 };
    const e3 = s3.elapsedMs;
    const s3b = stepRace(s3, 1, { accelerate: true });
    assert.strictEqual(s3b.elapsedMs, e3);
  });

  it('togglePause pauses/resumes countdown', () => {
    let s = startRace(createRaceState());
    s = togglePause(s);
    assert.strictEqual(s.phase, 'paused');
    assert.strictEqual(s.resumePhase, 'countdown');
    s = togglePause(s);
    assert.strictEqual(s.phase, 'countdown');
    assert.strictEqual(s.resumePhase, null);
  });

  it('togglePause pauses/resumes racing', () => {
    let s = enterRacing(createRaceState());
    s = togglePause(s);
    assert.strictEqual(s.phase, 'paused');
    assert.strictEqual(s.resumePhase, 'racing');
    s = togglePause(s);
    assert.strictEqual(s.phase, 'racing');
  });

  it('togglePause no-op on ready/finished', () => {
    let s = createRaceState();
    s = togglePause(s);
    assert.strictEqual(s.phase, 'ready');
    let s2 = createRaceState();
    s2.phase = 'finished';
    s2 = togglePause(s2);
    assert.strictEqual(s2.phase, 'finished');
  });

  it('resetRace preserves seed and scalar config', () => {
    const s = createRaceState({ seed: 42, config: { playerAcceleration: 50 } });
    const seed = s.seed;
    let s2 = enterRacing(s);
    s2 = runSimSteps(s2, 100, 0.05, { accelerate: true });
    s2 = resetRace(s2);
    assert.strictEqual(s2.phase, 'ready');
    assert.strictEqual(s2.seed, seed);
    assert.strictEqual(s2.config.playerAcceleration, 50);
    assert.strictEqual(s2.elapsedMs, 0);
  });

  it('resetRace bidirectional arrays: mutate output→input unchanged, mutate input→output unchanged', () => {
    const sIn = createRaceState({ config: { playerAcceleration: 50 } });
    const inAiSpeedsOrig = [...sIn.config.aiSpeeds];
    const inAiLanesOrig = [...sIn.config.aiLaneOffsets];
    const defSpeedsOrig = [...DEFAULT_CONFIG.aiSpeeds];
    const defLanesOrig = [...DEFAULT_CONFIG.aiLaneOffsets];

    // Part A: Mutate output arrays → input unchanged
    let sOutA = resetRace(sIn);
    assert.notStrictEqual(sOutA.config.aiSpeeds, sIn.config.aiSpeeds, 'output aiSpeeds !== input');
    assert.notStrictEqual(sOutA.config.aiLaneOffsets, sIn.config.aiLaneOffsets, 'output aiLaneOffsets !== input');
    assert.notStrictEqual(sOutA.config.aiSpeeds, DEFAULT_CONFIG.aiSpeeds, 'output aiSpeeds !== DEFAULT');
    assert.notStrictEqual(sOutA.config.aiLaneOffsets, DEFAULT_CONFIG.aiLaneOffsets, 'output aiLaneOffsets !== DEFAULT');
    sOutA.config.aiSpeeds[0] = 99;
    sOutA.config.aiLaneOffsets[0] = 99;
    const aSpeedsRec = [...sOutA.config.aiSpeeds];
    const aLanesRec = [...sOutA.config.aiLaneOffsets];
    assert.deepStrictEqual([...sIn.config.aiSpeeds], inAiSpeedsOrig, 'input aiSpeeds unchanged after output mutation');
    assert.deepStrictEqual([...sIn.config.aiLaneOffsets], inAiLanesOrig, 'input aiLaneOffsets unchanged after output mutation');
    assert.deepStrictEqual([...DEFAULT_CONFIG.aiSpeeds], defSpeedsOrig, 'DEFAULT aiSpeeds unchanged after output mutation');
    assert.deepStrictEqual([...DEFAULT_CONFIG.aiLaneOffsets], defLanesOrig, 'DEFAULT aiLaneOffsets unchanged after output mutation');

    // Part B: Mutate input arrays → output unchanged (fresh reset)
    let sOutB = resetRace(sIn);
    const outBSpeeds = [...sOutB.config.aiSpeeds];
    const outBLanes = [...sOutB.config.aiLaneOffsets];
    sIn.config.aiSpeeds[0] = 99;
    sIn.config.aiLaneOffsets[0] = 99;
    assert.deepStrictEqual([...sOutA.config.aiSpeeds], aSpeedsRec, 'A aiSpeeds unchanged after input mutation');
    assert.deepStrictEqual([...sOutA.config.aiLaneOffsets], aLanesRec, 'A aiLaneOffsets unchanged after input mutation');
    assert.deepStrictEqual([...sOutB.config.aiSpeeds], outBSpeeds, 'B aiSpeeds unchanged after input mutation');
    assert.deepStrictEqual([...sOutB.config.aiLaneOffsets], outBLanes, 'B aiLaneOffsets unchanged after input mutation');
    assert.strictEqual(sOutB.config.playerAcceleration, 50, 'scalar 50 preserved');
  });

  it('resetRace returns independent racer arrays (identity check)', () => {
    const s = createRaceState();
    let s2 = enterRacing(s);
    const origRacers = s2.racers;
    const origConfig = s2.config;
    s2 = resetRace(s2);
    assert.notStrictEqual(s2.racers, origRacers, 'racers array must be new');
    assert.notStrictEqual(s2.config, origConfig, 'config must be new');
    assert.notStrictEqual(s2.config.aiSpeeds, origConfig.aiSpeeds, 'aiSpeeds array must be new');
    assert.notStrictEqual(s2.config.aiLaneOffsets, origConfig.aiLaneOffsets, 'aiLaneOffsets array must be new');
    assert.strictEqual(s2.racers.length, 6, 'still 6 racers');
  });

  it('resetRace mutation does not leak to original', () => {
    const s = createRaceState({ config: { playerAcceleration: 50 } });
    let s2 = enterRacing(s);
    const origSeed = s2.seed;
    s2 = resetRace(s2);
    s2.racers[0].x = 999;
    s2.config.playerAcceleration = 999;
    s2.config.aiSpeeds[0] = 999;
    // Re-reset from original — original must be unaffected
    const s3 = resetRace(s);
    assert.notStrictEqual(s3.racers[0].x, 999);
    assert.notStrictEqual(s3.config.playerAcceleration, 999);
    assert.strictEqual(s3.config.aiSpeeds[0], 31);
    assert.strictEqual(s3.seed, origSeed);
  });

  // --- resetRace: descriptor-based, setter-proof, NaN skipped ---
  it('resetRace: Object.prototype setters never called; scalar 50/99 preserved', () => {
    let configSetCalls = 0;
    let accelSetCalls = 0;
    try {
      Object.defineProperty(Object.prototype, 'config', {
        set(v) { configSetCalls++; },
        configurable: true,
        enumerable: false,
      });
      Object.defineProperty(Object.prototype, 'playerAcceleration', {
        set(v) { accelSetCalls++; },
        configurable: true,
        enumerable: false,
      });
      const s = createRaceState({ config: { playerAcceleration: 50, playerBrake: 99 } });
      let rs = enterRacing(s);
      rs = resetRace(rs);
      assert.strictEqual(rs.config.playerAcceleration, 50, 'scalar 50 preserved through reset');
      assert.strictEqual(rs.config.playerBrake, 99, 'scalar 99 preserved through reset');
    } finally {
      delete Object.prototype.config;
      delete Object.prototype.playerAcceleration;
      assert.strictEqual(configSetCalls, 0, 'Object.prototype.config setter never called');
      assert.strictEqual(accelSetCalls, 0, 'Object.prototype.playerAcceleration setter never called');
    }
  });

  it('resetRace: NaN config value skipped, defaults to 22', () => {
    const s = createRaceState({ config: { playerAcceleration: 50 } });
    let rs = enterRacing(s);
    // Mutate config to NaN after state creation (createRaceState rejects NaN)
    rs.config.playerAcceleration = NaN;
    rs = resetRace(rs);
    assert.strictEqual(rs.config.playerAcceleration, 22, 'NaN in state.config skipped, default 22 used');
    assert.strictEqual(rs.phase, 'ready');
    assert.strictEqual(rs.racers.length, 6);
  });



  it('resetRace: own accessor on config, distinct poisonedConfig ref, defaults used', () => {
    let getterCalls = 0;
    let setterCalls = 0;
    const s = createRaceState({ config: { playerAcceleration: 50 } });
    let racingState = enterRacing(s);
    const poisonedConfig = racingState.config;
    const originalDescriptor = Object.getOwnPropertyDescriptor(poisonedConfig, 'playerAcceleration');
    try {
      Object.defineProperty(poisonedConfig, 'playerAcceleration', {
        get() { getterCalls++; return 99; },
        set(v) { setterCalls++; },
        enumerable: true,
        configurable: true,
      });
      const resetState = resetRace(racingState);
      assert.strictEqual(resetState.config.playerAcceleration, 22, 'own accessor skipped, default 22 used');
    } finally {
      Object.defineProperty(poisonedConfig, 'playerAcceleration', originalDescriptor);
      assert.strictEqual(getterCalls, 0, 'getter never called');
      assert.strictEqual(setterCalls, 0, 'setter never called');
    }
  });

  it('resetRace: Object.prototype inherited accessor absent-own falls back to DEFAULT 32', () => {
    let getterCalls = 0;
    let setterCalls = 0;
    const s = createRaceState({ config: { playerAcceleration: 50, playerBrake: 99 } });
    let rs = enterRacing(s);
    // Delete own playerBrake so that only an inherited descriptor could supply it
    const hadOwn = delete rs.config.playerBrake;
    assert.strictEqual(hadOwn, true);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(rs.config, 'playerBrake'), false);
    try {
      Object.defineProperty(Object.prototype, 'playerBrake', {
        get() { getterCalls++; return 123; },
        set(v) { setterCalls++; },
        configurable: true,
        enumerable: false,
      });
      rs = resetRace(rs);
      assert.strictEqual(rs.config.playerAcceleration, 50, 'scalar 50 preserved');
      assert.strictEqual(Object.hasOwn(rs.config, 'playerBrake'), true, 'output config must own playerBrake');
      assert.strictEqual(rs.config.playerBrake, DEFAULT_CONFIG.playerBrake, 'absent-own brake falls back to DEFAULT 32');
      assert.strictEqual(rs.phase, 'ready');
    } finally {
      delete Object.prototype.playerBrake;
      assert.strictEqual(getterCalls, 0, 'getter never called');
      assert.strictEqual(setterCalls, 0, 'setter never called');
    }
  });

  it('malformed state throws', () => {
    assert.throws(() => startRace(null), TypeError);
    assert.throws(() => stepRace({}, 0.05, {}), TypeError);
  });

  // --- R04: 15-step rank continuity — exact player position sequence [2,2,2,2,2,3,4,4,4,4,4,4,5,6,6] ---
  it('15 active steps produce exact player-position sequence and monotonic progress', () => {
    const dt = 1 / 60;
    let s = enterRacing(createRaceState(), dt);
    const expectedPositions = [2, 2, 2, 2, 2, 3, 4, 4, 4, 4, 4, 4, 5, 6, 6];
    const playerSeq = [];
    for (let step = 0; step < 15; step++) {
      s = stepRace(s, dt, { accelerate: true });
      const playerPos = s.rankings.indexOf('player') + 1; // 1-based
      playerSeq.push(playerPos);
    }
    assert.deepStrictEqual(playerSeq, expectedPositions, 'player position sequence must match expected');
  });

  it('15 active steps: all racers lap0, progress monotonic, no wrap/drop, no lap event', () => {
    const dt = 1 / 60;
    let s = enterRacing(createRaceState(), dt);
    const prevProgress = new Map(s.racers.map(r => [r.id, r.progress]));
    const tol = 1e-9;
    for (let step = 0; step < 15; step++) {
      s = stepRace(s, dt, { accelerate: true });
      for (const r of s.racers) {
        assert.strictEqual(r.lap, 0, `${r.id} lap must stay 0 at step ${step}`);
        const prior = prevProgress.get(r.id);
        assert.ok(r.progress >= prior - tol, `${r.id} progress must not drop at step ${step} (${prior} → ${r.progress})`);
        assert.ok(r.progress <= r.lastProgress + 0.01, `${r.id} progress must not jump unreasonably at step ${step}`);
        prevProgress.set(r.id, r.progress);
      }
      assert.ok(!s.events.some(e => e.type === 'lap'), `no lap event at step ${step}`);
    }
  });

  it('15 active steps: rankings equal independent sort by lap+progress descending with ID tie', () => {
    const dt = 1 / 60;
    let s = enterRacing(createRaceState(), dt);
    for (let step = 0; step < 15; step++) {
      s = stepRace(s, dt, { accelerate: true });
      const expected = [...s.racers].sort((a, b) => {
        if (b.lap !== a.lap) return b.lap - a.lap;
        if (b.progress !== a.progress) return b.progress - a.progress;
        if (a.id < b.id) return -1;
        if (a.id > b.id) return 1;
        return 0;
      }).map(r => r.id);
      assert.deepStrictEqual(s.rankings, expected, `rankings must match independent sort at step ${step}`);
    }
  });

  // --- R04: 120 stationary steps — player stays last, no false first ---
  it('120 stationary steps: player position 6, every AI progress > player', () => {
    const dt = 1 / 60;
    let s = enterRacing(createRaceState(), dt);
    for (let step = 0; step < 120; step++) {
      s = stepRace(s, dt, {}); // stationary player, empty controls
    }
    const playerPos = s.rankings.indexOf('player') + 1;
    assert.strictEqual(playerPos, 6, 'stationary player must be position 6');
    const playerProgress = s.racers.find(r => r.id === 'player').progress;
    for (const r of s.racers) {
      if (r.id === 'player') continue;
      assert.ok(r.progress > playerProgress, `${r.id} progress ${r.progress} must exceed player ${playerProgress}`);
    }
  });

  it('120 stationary steps: player lap remains 0, no lap event for player', () => {
    const dt = 1 / 60;
    let s = enterRacing(createRaceState(), dt);
    for (let step = 0; step < 120; step++) {
      s = stepRace(s, dt, {});
    }
    const player = s.racers.find(r => r.id === 'player');
    assert.strictEqual(player.lap, 0, 'player lap must be 0 after 120 stationary steps');
    const playerLapEvents = s.events.filter(e => e.type === 'lap' && e.racerId === 'player');
    assert.strictEqual(playerLapEvents.length, 0, 'no lap events for player');
  });
});

// ============================================================================
describe('dt handling', () => {
  it('negative dt→zero', () => {
    let s = createRaceState();
    s = startRace(s);
    s = stepRace(s, 0.05, {});
    s = stepRace(s, 0.05, {});
    s = stepRace(s, 0.05, {}); // consume countdown into racing
    // now in racing or last countdown step
    if (s.phase === 'countdown') {
      while (s.phase !== 'racing') s = stepRace(s, 0.05, {});
    }
    const e = s.elapsedMs;
    s = stepRace(s, -1, { accelerate: true });
    assert.strictEqual(s.elapsedMs, e);
  });

  it('NaN/Infinity dt→zero', () => {
    let s = enterRacing(createRaceState());
    const e = s.elapsedMs;
    s = stepRace(s, NaN, {});
    assert.strictEqual(s.elapsedMs, e);
    s = stepRace(s, Infinity, {});
    assert.strictEqual(s.elapsedMs, e);
  });

  it('dt > maxDt clamped to DEFAULT_CONFIG.maxDt (0.05), not state.config', () => {
    let s = enterRacing(createRaceState());
    const e = s.elapsedMs;
    s = stepRace(s, 1.0, { accelerate: true });
    assert.strictEqual(s.elapsedMs, e + 50);
  });

  it('zero dt is valid no-op', () => {
    let s = enterRacing(createRaceState());
    const e = s.elapsedMs;
    s = stepRace(s, 0, { accelerate: true });
    assert.strictEqual(s.elapsedMs, e);
  });

  it('zero dt during countdown does not decrement', () => {
    let s = startRace(createRaceState());
    const cd = s.countdownRemainingMs;
    s = stepRace(s, 0, {});
    assert.strictEqual(s.countdownRemainingMs, cd);
  });
});

// ============================================================================
describe('Player physics', () => {
  it('accelerate increases speed', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    const spd = player.speed;
    s = stepRace(s, 0.5, { accelerate: true });
    assert.ok(s.racers[0].speed > spd);
  });

  it('brake decreases forward speed', () => {
    let s = enterRacing(createRaceState());
    for (let i = 0; i < 40; i++) s = stepRace(s, 0.05, { accelerate: true });
    const spd = s.racers[0].speed;
    assert.ok(spd > 5);
    s = stepRace(s, 0.2, { brake: true });
    assert.ok(s.racers[0].speed < spd);
  });

  it('speed capped at maxForwardSpeed', () => {
    let s = enterRacing(createRaceState());
    for (let i = 0; i < 1000; i++) s = stepRace(s, 0.05, { accelerate: true });
    assert.ok(s.racers[0].speed <= DEFAULT_CONFIG.maxForwardSpeed + 0.1);
  });

  it('speed capped at maxReverseSpeed', () => {
    let s = enterRacing(createRaceState());
    for (let i = 0; i < 1000; i++) s = stepRace(s, 0.05, { brake: true });
    assert.ok(s.racers[0].speed >= -DEFAULT_CONFIG.maxReverseSpeed - 0.1);
  });

  it('malformed controls inactive', () => {
    let s = enterRacing(createRaceState());
    const spd = s.racers[0].speed;
    s = stepRace(s, 0.1, { accelerate: 'yes' });
    assert.strictEqual(s.racers[0].speed, spd);
  });
});

// ============================================================================
describe('Terrain — off-road BEFORE displacement', () => {
  it('off-road caps speed, limits displacement', () => {
    let s = enterRacing(createRaceState());
    const wp0 = TRACK.waypoints[0];
    const wp1 = TRACK.waypoints[1];
    const tdx = wp1.x - wp0.x;
    const tdz = wp1.z - wp0.z;
    const tlen = Math.sqrt(tdx * tdx + tdz * tdz);
    const px = tdz / tlen;
    const pz = -tdx / tlen;
    const player = s.racers[0];
    // Place off-road but within barrierBound (roadWidth/2=8, barrierBound=10) to avoid barrier correction
    player.x = wp0.x + 9 * px;
    player.z = wp0.z + 9 * pz;
    player.speed = 100;
    player.lateralSpeed = 0;
    player.yaw = Math.atan2(tdx, tdz);
    const x0 = player.x;
    const z0 = player.z;
    s = stepRace(s, 0.05, {});
    // Forward-only displacement: speed capped at offRoadMaxSpeed(16) * dt(0.05) = 0.8
    const sinY = Math.sin(s.racers[0].yaw);
    const cosY = Math.cos(s.racers[0].yaw);
    const dx = s.racers[0].x - x0;
    const dz = s.racers[0].z - z0;
    const forwardDist = dx * sinY + dz * cosY; // project movement onto forward direction
    assert.ok(forwardDist <= DEFAULT_CONFIG.offRoadMaxSpeed * 0.05 + 0.1,
      `forward displacement ${forwardDist.toFixed(4)} exceeds off-road cap`);
    assert.ok(s.racers[0].speed <= DEFAULT_CONFIG.offRoadMaxSpeed + 0.1);
  });

  it('off-road drag reduces speed', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    player.speed = 38;
    // Place slightly off track
    const wp0 = TRACK.waypoints[0];
    const wp1 = TRACK.waypoints[1];
    const tdx = wp1.x - wp0.x;
    const tdz = wp1.z - wp0.z;
    const tlen = Math.sqrt(tdx * tdx + tdz * tdz);
    const px = tdz / tlen;
    const pz = -tdx / tlen;
    player.x = wp0.x + 9 * px;
    player.z = wp0.z + 9 * pz;
    const spd0 = player.speed;
    s = stepRace(s, 0.5, {});
    assert.ok(s.racers[0].speed < spd0, 'drag should reduce speed off-road');
  });
});

// ============================================================================
describe('Barrier — inward clamp and nonzero push', () => {
  it('barrier converts lateral velocity to inward push', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    // Place racer beyond barrier
    const wp0 = TRACK.waypoints[0];
    const wp1 = TRACK.waypoints[1];
    const tdx = wp1.x - wp0.x;
    const tdz = wp1.z - wp0.z;
    const tlen = Math.sqrt(tdx * tdx + tdz * tdz);
    const px = tdz / tlen;
    const pz = -tdx / tlen;
    const barrierBound = TRACK.roadWidth / 2 + TRACK.barrierMargin; // 10
    player.x = wp0.x + 15 * px;
    player.z = wp0.z + 15 * pz;
    player.lateralSpeed = 10; // outward
    player.speed = 0;
    s = stepRace(s, 0.05, {});
    // After barrier: lateralSpeed should be negative (inward) relative to offset sign
    // Since player is at positive lateral offset, lateralSpeed should be negative
    const proj = projectToTrack(s.racers[0].x, s.racers[0].z);
    const sign = proj.lateralOffset > 0 ? 1 : -1;
    assert.ok(sign * s.racers[0].lateralSpeed < 0,
      `lateralSpeed ${s.racers[0].lateralSpeed} should be inward (opposite sign of offset ${sign})`);
    assert.notStrictEqual(s.racers[0].lateralSpeed, 0, 'inward push should be nonzero');
  });
});

// ============================================================================
describe('Recovery — all numeric fields restored', () => {
  it('NaN position triggers full recovery of all numeric fields', () => {
    let s = enterRacing(createRaceState());
    s.racers[0].x = NaN;
    s.racers[0].yaw = NaN;
    s.racers[0].speed = Infinity;
    s.racers[0].steer = NaN;
    const recBefore = s.racers[0].recoveryCount;
    assert.doesNotThrow(() => { s = stepRace(s, 0.05, {}); });
    assert.ok(s.racers[0].recoveryCount > recBefore);
    assert.ok(Number.isFinite(s.racers[0].x));
    assert.ok(Number.isFinite(s.racers[0].z));
    assert.ok(Number.isFinite(s.racers[0].yaw));
    assert.ok(Number.isFinite(s.racers[0].speed));
    assert.ok(Number.isFinite(s.racers[0].lateralSpeed));
    assert.ok(Number.isFinite(s.racers[0].steer));
    assert.ok(Number.isFinite(s.racers[0].progress));
    assert.ok(Number.isFinite(s.racers[0].lastProgress));
  });

  it('NaN in lap, nextCheckpoint, recoveryCount, finishTimeMs triggers sanitization', () => {
    let s = enterRacing(createRaceState());
    s.racers[0].lap = NaN;
    s.racers[0].nextCheckpoint = NaN;
    s.racers[0].recoveryCount = -5;
    s.racers[0].finishTimeMs = NaN;
    s.racers[0].finishPosition = Infinity;
    const recBefore = s.racers[0].recoveryCount;
    s = stepRace(s, 0.05, {});
    assert.ok(s.racers[0].recoveryCount > recBefore);
    assert.ok(Number.isFinite(s.racers[0].lap));
    assert.ok(Number.isInteger(s.racers[0].lap));
    assert.ok(s.racers[0].lap >= 0);
    assert.ok(Number.isFinite(s.racers[0].nextCheckpoint));
    assert.ok(Number.isInteger(s.racers[0].nextCheckpoint));
    assert.ok(s.racers[0].nextCheckpoint >= 0 && s.racers[0].nextCheckpoint <= 4);
    assert.ok(Number.isFinite(s.racers[0].recoveryCount));
    assert.ok(s.racers[0].recoveryCount >= 0);
    assert.strictEqual(s.racers[0].finishTimeMs, null);
    assert.strictEqual(s.racers[0].finishPosition, null);
  });

  it('Infinity position triggers recovery', () => {
    let s = enterRacing(createRaceState());
    s.racers[0].x = Infinity;
    const recBefore = s.racers[0].recoveryCount;
    s = stepRace(s, 0.05, {});
    assert.ok(s.racers[0].recoveryCount > recBefore);
    assert.ok(Number.isFinite(s.racers[0].x));
  });

  it('far distance triggers recovery, zeros speed', () => {
    let s = enterRacing(createRaceState());
    s.racers[0].x = 0;
    s.racers[0].z = 500;
    s.racers[0].speed = 38;
    const recBefore = s.racers[0].recoveryCount;
    s = stepRace(s, 0.05, {});
    assert.ok(s.racers[0].recoveryCount > recBefore);
    assert.strictEqual(s.racers[0].speed, 0);
    assert.strictEqual(s.racers[0].lateralSpeed, 0);
  });

  it('recovery resets progression baseline (no gate credit)', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    player.nextCheckpoint = 0;
    player.progress = 0.25;
    player.lastProgress = 0.15;
    // Place far from track → recovery
    player.x = 500;
    player.z = 500;
    s = stepRace(s, 0.05, {});
    // nextCheckpoint should still be 0 (no gate credit)
    assert.strictEqual(s.racers[0].nextCheckpoint, 0);
  });

  // --- recovery table: all 13 validated numeric fields, first-step exact event/count, second-step none ---
  it('recovery table: all 13 fields, first-step exact event/count, second-step none', () => {
    // ai-1 grid position — deterministic
    let base = enterRacing(createRaceState());
    const ai1x = base.racers[1].x;
    const ai1z = base.racers[1].z;
    const projFromGrid = projectToTrack(ai1x, ai1z);
    const projFromZero = projectToTrack(0, 0);

    const tests = [
      { name: 'x',              set: r => { r.x = NaN; },                 proj: projFromZero, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'z',              set: r => { r.z = NaN; },                 proj: projFromZero, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'yaw',            set: r => { r.yaw = Infinity; },          proj: projFromGrid, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'speed',          set: r => { r.speed = Infinity; },        proj: projFromGrid, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'lateralSpeed',   set: r => { r.lateralSpeed = Infinity; }, proj: projFromGrid, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'steer',          set: r => { r.steer = Infinity; },        proj: projFromGrid, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'progress',       set: r => { r.progress = NaN; },          proj: projFromGrid, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'lastProgress',   set: r => { r.lastProgress = NaN; },      proj: projFromGrid, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'lap',            set: r => { r.lap = 1.5; },               proj: projFromGrid, lap: 1, cp: 0, ft: null, fp: null },
      { name: 'nextCheckpoint', set: r => { r.nextCheckpoint = -1; },     proj: projFromGrid, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'recoveryCount',  set: r => { r.recoveryCount = -5; },      proj: projFromGrid, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'finishTimeMs',   set: r => { r.finishTimeMs = -1; },       proj: projFromGrid, lap: 0, cp: 0, ft: null, fp: null },
      { name: 'finishPosition', set: r => { r.finishPosition = 99.5; },   proj: projFromGrid, lap: 0, cp: 0, ft: null, fp: null },
    ];

    for (const tc of tests) {
      let s = enterRacing(createRaceState());
      const prevRec = s.racers[1].recoveryCount;
      tc.set(s.racers[1]);

      // First step
      s = stepRace(s, 0.05, {});
      assert.deepStrictEqual(s.events, [{ type: 'recovered', racerId: 'ai-1', elapsedMs: 50 }], `${tc.name}: exact event`);
      const r1 = s.racers[1];
      assert.strictEqual(r1.recoveryCount, prevRec + 1, `${tc.name}: recoveryCount exact +1`);
      assert.strictEqual(r1.x, tc.proj.x, `${tc.name}: x exact`);
      assert.strictEqual(r1.z, tc.proj.z, `${tc.name}: z exact`);
      assert.strictEqual(r1.yaw, tc.proj.yaw, `${tc.name}: yaw exact`);
      assert.strictEqual(r1.speed, 0, `${tc.name}: speed zero`);
      assert.strictEqual(r1.lateralSpeed, 0, `${tc.name}: lateralSpeed zero`);
      assert.strictEqual(r1.steer, 0, `${tc.name}: steer zero`);
      assert.strictEqual(r1.progress, tc.proj.progress, `${tc.name}: progress exact`);
      assert.strictEqual(r1.lastProgress, tc.proj.progress, `${tc.name}: lastProgress exact`);
      assert.strictEqual(r1.lap, tc.lap, `${tc.name}: lap exact`);
      assert.strictEqual(r1.nextCheckpoint, tc.cp, `${tc.name}: nextCheckpoint exact`);
      assert.strictEqual(r1.offRoad, false, `${tc.name}: offRoad false`);
      assert.strictEqual(r1.finished, false, `${tc.name}: finished false`);
      assert.strictEqual(r1.finishTimeMs, tc.ft, `${tc.name}: finishTimeMs exact`);
      assert.strictEqual(r1.finishPosition, tc.fp, `${tc.name}: finishPosition exact`);

      // Second step: no repeat
      s = stepRace(s, 0.05, {});
      assert.deepStrictEqual(s.events, [], `${tc.name}: second step no event`);
      assert.strictEqual(s.racers[1].recoveryCount, prevRec + 1, `${tc.name}: count unchanged second step`);
    }
  });

  it('lap 1.5 triggers recovery, normalizes lap to 1', () => {
    let s = enterRacing(createRaceState());
    s.racers[0].lap = 1.5;
    const recBefore = s.racers[0].recoveryCount;
    s = stepRace(s, 0.05, {});
    assert.strictEqual(s.racers[0].recoveryCount, recBefore + 1);
    assert.strictEqual(s.racers[0].lap, 1, 'lap 1.5 truncated to 1');
    assert.ok(Number.isInteger(s.racers[0].lap));
  });

  it('recoveryCount -5 triggers recovery, normalizes to 1', () => {
    let s = enterRacing(createRaceState());
    s.racers[0].recoveryCount = -5;
    s = stepRace(s, 0.05, {});
    assert.strictEqual(s.racers[0].recoveryCount, 1, 'recoveryCount -5 → max(0,trunc(-5)=0)+1=1');
  });

  it('finishTimeMs -1 triggers recovery, nullified', () => {
    let s = enterRacing(createRaceState());
    s.racers[0].finishTimeMs = -1;
    const recBefore = s.racers[0].recoveryCount;
    s = stepRace(s, 0.05, {});
    assert.strictEqual(s.racers[0].finishTimeMs, null);
    assert.strictEqual(s.racers[0].recoveryCount, recBefore + 1);
  });

  it('finishPosition 99.5 triggers recovery, nullified', () => {
    let s = enterRacing(createRaceState());
    s.racers[0].finishPosition = 99.5;
    const recBefore = s.racers[0].recoveryCount;
    s = stepRace(s, 0.05, {});
    assert.strictEqual(s.racers[0].finishPosition, null);
    assert.strictEqual(s.racers[0].recoveryCount, recBefore + 1);
  });

  function assertFinishedAIRecoveredState(state, index, projection, expectedCount, expectedFinishTime, expectedFinishPosition) {
    const r = state.racers[index];
    assert.strictEqual(r.x, projection.x, `racer[${index}].x`);
    assert.strictEqual(r.z, projection.z, `racer[${index}].z`);
    assert.strictEqual(r.yaw, projection.yaw, `racer[${index}].yaw`);
    assert.strictEqual(r.progress, projection.progress, `racer[${index}].progress`);
    assert.strictEqual(r.lastProgress, projection.progress, `racer[${index}].lastProgress`);
    assert.strictEqual(r.speed, 0, `racer[${index}].speed`);
    assert.strictEqual(r.lateralSpeed, 0, `racer[${index}].lateralSpeed`);
    assert.strictEqual(r.steer, 0, `racer[${index}].steer`);
    assert.strictEqual(r.recoveryCount, expectedCount, `racer[${index}].recoveryCount`);
    assert.strictEqual(r.finished, true, `racer[${index}].finished`);
    assert.strictEqual(state.phase, 'racing', 'phase');
    assert.strictEqual(r.finishTimeMs, expectedFinishTime, `racer[${index}].finishTimeMs`);
    assert.strictEqual(r.finishPosition, expectedFinishPosition, `racer[${index}].finishPosition`);
  }

  // --- finished racer recovery: validates even after finish, uses AI, phase stays racing ---
  it('finished AI NaN finishTimeMs: exact event, count+1, nullified; second step none', () => {
    let s = enterRacing(createRaceState());
    const ai = s.racers[1]; // ai-1
    ai.finished = true;
    ai.finishTimeMs = NaN;
    ai.lap = 3;
    const recBefore = ai.recoveryCount;
    const expectedProj = projectToTrack(ai.x, ai.z);
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, [{ type: 'recovered', racerId: 'ai-1', elapsedMs: 50 }]);
    assertFinishedAIRecoveredState(s, 1, expectedProj, recBefore + 1, null, null);
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, []);
    assertFinishedAIRecoveredState(s, 1, expectedProj, recBefore + 1, null, null);
  });

  it('finished AI non-integer finishPosition: exact event, count+1, nullified→post-rank; second step none', () => {
    let s = enterRacing(createRaceState());
    const ai = s.racers[2]; // ai-2
    ai.finished = true;
    ai.finishTimeMs = 10000;
    ai.finishPosition = 1.5;
    ai.lap = 3;
    const recBefore = ai.recoveryCount;
    const expectedProj = projectToTrack(ai.x, ai.z);
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, [{ type: 'recovered', racerId: 'ai-2', elapsedMs: 50 }]);
    assertFinishedAIRecoveredState(s, 2, expectedProj, recBefore + 1, 10000, 1);
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, []);
    assertFinishedAIRecoveredState(s, 2, expectedProj, recBefore + 1, 10000, 1);
  });

  it('finished AI negative finishTimeMs: exact event, count+1, nullified; second step none', () => {
    let s = enterRacing(createRaceState());
    const ai = s.racers[3]; // ai-3
    ai.finished = true;
    ai.finishTimeMs = -100;
    ai.lap = 3;
    const recBefore = ai.recoveryCount;
    const expectedProj = projectToTrack(ai.x, ai.z);
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, [{ type: 'recovered', racerId: 'ai-3', elapsedMs: 50 }]);
    assertFinishedAIRecoveredState(s, 3, expectedProj, recBefore + 1, null, null);
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, []);
    assertFinishedAIRecoveredState(s, 3, expectedProj, recBefore + 1, null, null);
  });

  // --- local helper: full finite/integer/null assertions for recovered racer ---
  function assertCompleteFiniteRecovery(racer, expectedCount) {
    for (const key of ['x', 'z', 'yaw', 'speed', 'lateralSpeed', 'steer', 'progress', 'lastProgress', 'lap', 'nextCheckpoint', 'recoveryCount']) {
      assert.ok(Number.isFinite(racer[key]), `${key} must be finite`);
    }
    assert.ok(Number.isInteger(racer.lap) && racer.lap >= 0, `lap ${racer.lap} must be integer >=0`);
    assert.ok(Number.isInteger(racer.nextCheckpoint) && racer.nextCheckpoint >= 0 && racer.nextCheckpoint <= 4,
      `nextCheckpoint ${racer.nextCheckpoint} must be integer 0..4`);
    assert.ok(Number.isInteger(racer.recoveryCount) && racer.recoveryCount >= 0,
      `recoveryCount ${racer.recoveryCount} must be integer >=0`);
    assert.strictEqual(racer.recoveryCount, expectedCount, `recoveryCount exact ${expectedCount}`);
    assert.strictEqual(racer.finishTimeMs, null, 'finishTimeMs must be null');
    assert.strictEqual(racer.finishPosition, null, 'finishPosition must be null');
  }

  // --- extreme coordinate recovery: two-step, no physics, all fields finite, exact event ---
  it('racer at 1e200 recovers: exact event/count first, no repeat second', () => {
    let s = enterRacing(createRaceState());
    s.racers[0].x = 1e200;
    s.racers[0].z = 1e200;
    const recBefore = s.racers[0].recoveryCount;
    const exp = recBefore + 1;
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, [{ type: 'recovered', racerId: 'player', elapsedMs: 50 }]);
    assert.strictEqual(s.racers[0].recoveryCount, exp);
    assertCompleteFiniteRecovery(s.racers[0], exp);
    assert.strictEqual(s.racers[0].speed, 0);
    assert.strictEqual(s.racers[0].lateralSpeed, 0);
    assert.strictEqual(s.racers[0].steer, 0);
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, []);
    assert.strictEqual(s.racers[0].recoveryCount, exp);
    assertCompleteFiniteRecovery(s.racers[0], exp);
    assert.strictEqual(s.racers[0].speed, 0);
  });

  it('racer at +MAX/-MAX recovers: exact event/count first, no repeat second', () => {
    let s = enterRacing(createRaceState());
    s.racers[1].x = Number.MAX_VALUE;
    s.racers[1].z = -Number.MAX_VALUE;
    const recBefore = s.racers[1].recoveryCount;
    const exp = recBefore + 1;
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, [{ type: 'recovered', racerId: 'ai-1', elapsedMs: 50 }]);
    assert.strictEqual(s.racers[1].recoveryCount, exp);
    assertCompleteFiniteRecovery(s.racers[1], exp);
    assert.strictEqual(s.racers[1].speed, 0);
    assert.strictEqual(s.racers[1].lateralSpeed, 0);
    assert.strictEqual(s.racers[1].steer, 0);
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, []);
    assert.strictEqual(s.racers[1].recoveryCount, exp);
    assertCompleteFiniteRecovery(s.racers[1], exp);
  });

  it('racer at -MAX/+MAX recovers: exact event/count first, no repeat second', () => {
    let s = enterRacing(createRaceState());
    s.racers[2].x = -Number.MAX_VALUE;
    s.racers[2].z = Number.MAX_VALUE;
    const recBefore = s.racers[2].recoveryCount;
    const exp = recBefore + 1;
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, [{ type: 'recovered', racerId: 'ai-2', elapsedMs: 50 }]);
    assert.strictEqual(s.racers[2].recoveryCount, exp);
    assertCompleteFiniteRecovery(s.racers[2], exp);
    assert.strictEqual(s.racers[2].speed, 0);
    assert.strictEqual(s.racers[2].lateralSpeed, 0);
    assert.strictEqual(s.racers[2].steer, 0);
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, []);
    assert.strictEqual(s.racers[2].recoveryCount, exp);
    assertCompleteFiniteRecovery(s.racers[2], exp);
  });
});

// ============================================================================
describe('AI racers', () => {
  it('AI move meaningfully', () => {
    let s = enterRacing(createRaceState());
    const pos0 = s.racers.slice(1).map(r => ({ x: r.x, z: r.z }));
    s = runSimSteps(s, 300, 0.05);
    for (let i = 1; i < 6; i++) {
      const dx = s.racers[i].x - pos0[i - 1].x;
      const dz = s.racers[i].z - pos0[i - 1].z;
      assert.ok(Math.abs(dx) + Math.abs(dz) > 10, `AI ${s.racers[i].id} didn't move`);
    }
  });

  it('AI speeds differ', () => {
    let s = enterRacing(createRaceState());
    s = runSimSteps(s, 500, 0.05);
    const speeds = s.racers.slice(1).map(r => Math.round(r.speed));
    assert.ok(new Set(speeds).size >= 3, `AI speeds too similar: ${speeds}`);
  });

  it('AI deterministic', () => {
    let s1 = enterRacing(createRaceState());
    let s2 = enterRacing(createRaceState());
    s1 = runSimSteps(s1, 200, 0.05);
    s2 = runSimSteps(s2, 200, 0.05);
    for (let i = 0; i < 6; i++) {
      assert.strictEqual(s1.racers[i].x, s2.racers[i].x);
      assert.strictEqual(s1.racers[i].z, s2.racers[i].z);
      assert.strictEqual(s1.racers[i].speed, s2.racers[i].speed);
      assert.strictEqual(s1.racers[i].lap, s2.racers[i].lap);
    }
  });

  it('AI yaw change is bounded', () => {
    let s = enterRacing(createRaceState());
    const ai = s.racers[1];
    let prevYaw = ai.yaw;
    let maxDy = 0;
    for (let i = 0; i < 100; i++) {
      s = stepRace(s, 0.05, {});
      let dy = s.racers[1].yaw - prevYaw;
      if (dy > Math.PI) dy -= 2 * Math.PI;
      if (dy < -Math.PI) dy += 2 * Math.PI;
      maxDy = Math.max(maxDy, Math.abs(dy));
      prevYaw = s.racers[1].yaw;
    }
    assert.ok(maxDy < 0.5, `max yaw change ${maxDy.toFixed(4)} too large`);
  });

  it('AI displacement bounded by effective speed * dt', () => {
    let s = enterRacing(createRaceState());
    const ai = s.racers[1];
    const x0 = ai.x;
    const z0 = ai.z;
    const maxSpeed = DEFAULT_CONFIG.aiSpeeds[0]; // 31
    s = stepRace(s, 0.05, {});
    const dx = s.racers[1].x - x0;
    const dz = s.racers[1].z - z0;
    const dist = Math.sqrt(dx * dx + dz * dz);
    assert.ok(dist <= maxSpeed * 0.05 + 0.01,
      `AI displacement ${dist.toFixed(4)} exceeds max ${(maxSpeed * 0.05).toFixed(4)}`);
  });
});

// ============================================================================
describe('Gates — checkpoints and laps', () => {
  it('reverse gate: negative wrapped delta (-0.5,0), checkpoint/lap unchanged', () => {
    let s = enterRacing(createRaceState());
    const wp4 = TRACK.waypoints[4];  // later, progress ~0.498
    const wp3 = TRACK.waypoints[3];  // earlier, progress ~0.253
    const priorProj = projectToTrack(wp4.x, wp4.z);
    const currProj  = projectToTrack(wp3.x, wp3.z);

    // Teleport to wp3 position, anchor lastProgress at wp4
    s.racers[0].x = currProj.x;
    s.racers[0].z = currProj.z;
    s.racers[0].yaw = currProj.yaw;
    s.racers[0].progress = currProj.progress;
    s.racers[0].lastProgress = priorProj.progress;
    s.racers[0].speed = 0;
    s.racers[0].lateralSpeed = 0;
    s.racers[0].steer = 0;
    const cpBefore = s.racers[0].nextCheckpoint;
    const lapBefore = s.racers[0].lap;
    const lastP = s.racers[0].lastProgress;

    s = stepRace(s, 0.05, {});

    // Production-equivalent wrapped signed delta
    let d = s.racers[0].progress - lastP;
    if (d < -0.5) d += 1;
    if (d > 0.5) d -= 1;
    assert.ok(d > -0.5, `wrapped delta ${d} must be > -0.5`);
    assert.ok(d < 0, `wrapped delta ${d} must be < 0 (reverse)`);
    assert.strictEqual(s.racers[0].nextCheckpoint, cpBefore, 'nextCheckpoint unchanged');
    assert.strictEqual(s.racers[0].lap, lapBefore, 'lap unchanged');
  });

  it('delta > 0.18 grants no checkpoint', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    // Place racer at position with progress ~0.5
    // Use wp4(66,28) which is around mid-track
    const wp4 = TRACK.waypoints[4];
    const midProj = projectToTrack(wp4.x, wp4.z);
    player.x = midProj.x;
    player.z = midProj.z;
    player.yaw = midProj.yaw;
    player.speed = 0;
    // Set lastProgress to 0.0 → delta = midProj.progress - 0.0 > 0.18 (mid-track is ~0.5)
    player.lastProgress = 0.0;
    player.nextCheckpoint = 0;
    s = stepRace(s, 0.05, {});
    assert.strictEqual(s.racers[0].nextCheckpoint, 0, 'large jump should skip checkpoints');
  });

  it('cannot skip checkpoint order', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    // Place racer at position with progress ~0.5
    const wp4 = TRACK.waypoints[4];
    const midProj = projectToTrack(wp4.x, wp4.z);
    player.x = midProj.x;
    player.z = midProj.z;
    player.yaw = midProj.yaw;
    player.speed = 0;
    player.lastProgress = 0.0;
    player.nextCheckpoint = 1; // expecting CP1 at 0.45, but progress jumps from 0 to ~0.5
    s = stepRace(s, 0.05, {});
    assert.strictEqual(s.racers[0].nextCheckpoint, 1, 'jump should not grant CP1');
  });

  it('recovery grants no checkpoint', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    player.nextCheckpoint = 0;
    player.progress = 0.25;
    player.lastProgress = 0.15; // crossed 0.2
    // Place far from track
    player.x = 500;
    player.z = 500;
    s = stepRace(s, 0.05, {});
    assert.strictEqual(s.racers[0].nextCheckpoint, 0, 'recovery should not grant checkpoint');
  });

  it('crosses first checkpoint at progress 0.2 — exact nextCheckpoint === 1', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    // Place racer on segment 2 just before CP0 (progress 0.2)
    // Segment 2: wp2(68,-42) → wp3(78,-6), cumStart ~0.170, cumEnd ~0.253
    // CP0 at 0.2: t ≈ 0.36. Place at t=0.34 → progress ~0.198
    const segStart = TRACK.waypoints[2];
    const segEnd = TRACK.waypoints[3];
    const segDx = segEnd.x - segStart.x;
    const segDz = segEnd.z - segStart.z;
    const tNear = 0.34;
    const nearX = segStart.x + tNear * segDx;
    const nearZ = segStart.z + tNear * segDz;
    const ptProj = projectToTrack(nearX, nearZ);
    player.x = ptProj.x;
    player.z = ptProj.z;
    player.yaw = ptProj.yaw;
    player.progress = ptProj.progress;
    player.lastProgress = ptProj.progress;
    player.nextCheckpoint = 0;
    player.speed = 38;
    player.lateralSpeed = 0;
    // Accelerate to cross 0.2 — exact assertion, no disjunction
    for (let i = 0; i < 20; i++) {
      s = stepRace(s, 0.05, { accelerate: true });
      if (s.racers[0].nextCheckpoint === 1) break;
    }
    assert.strictEqual(s.racers[0].nextCheckpoint, 1,
      `should have crossed CP0: nextCP=${s.racers[0].nextCheckpoint} progress=${s.racers[0].progress.toFixed(4)} lap=${s.racers[0].lap}`);
  });

  it('reaching .95 sets nextCheckpoint to 4', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    // Place racer just before CP3 (0.95) on last segment
    const wp11 = TRACK.waypoints[11];
    const wp0 = TRACK.waypoints[0];
    const segDx = wp0.x - wp11.x;
    const segDz = wp0.z - wp11.z;
    const tBefore = 0.48; // progress ~0.949, just under 0.95
    const posX = wp11.x + tBefore * segDx;
    const posZ = wp11.z + tBefore * segDz;
    const beforeProj = projectToTrack(posX, posZ);
    player.x = beforeProj.x;
    player.z = beforeProj.z;
    player.yaw = beforeProj.yaw;
    player.nextCheckpoint = 3;
    player.lastProgress = beforeProj.progress; // anchor so delta is small
    player.speed = 38;
    player.lateralSpeed = 0;
    s = stepRace(s, 0.05, { accelerate: true });
    assert.strictEqual(s.racers[0].nextCheckpoint, 4,
      `should have crossed CP3: nextCP=${s.racers[0].nextCheckpoint} progress=${s.racers[0].progress.toFixed(4)}`);
  });

  it('valid wrap after all four checkpoints grants a lap', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    // Place racer at start of track (near wp0) with correct yaw
    const startProj = projectToTrack(0, -72);
    player.x = startProj.x;
    player.z = startProj.z;
    player.yaw = startProj.yaw;
    player.nextCheckpoint = 4;
    player.lap = 0;
    player.lastProgress = 0.96;
    player.speed = 38;
    s = stepRace(s, 0.05, { accelerate: true });
    assert.strictEqual(s.racers[0].lap, 1, 'should have completed a lap');
    assert.strictEqual(s.racers[0].nextCheckpoint, 0, 'nextCheckpoint should reset to 0');
  });

  it('same-step .95 + wrap may lap if delta <= 0.18', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    // Place racer at start of track with correct yaw; simulate scenario where
    // lastProgress is near end and next step wraps
    const startProj = projectToTrack(0, -72);
    player.x = startProj.x;
    player.z = startProj.z;
    player.yaw = startProj.yaw;
    player.nextCheckpoint = 4; // all CPs already crossed
    player.lap = 0;
    player.lastProgress = 0.94; // was near finish
    player.speed = 38;
    s = stepRace(s, 0.05, { accelerate: true });
    // rawDelta = progress - 0.94 + 1 ≈ 0.04+0.06 ≈ 0.1 <= 0.18
    // With all checkpoints crossed and wrap detected → lap
    assert.strictEqual(s.racers[0].lap, 1, 'wrap should grant lap');
    assert.strictEqual(s.racers[0].nextCheckpoint, 0, 'nextCheckpoint reset');
  });

  it('delta > maxProgressDelta prevents lap even if .95 appears crossed', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    // Place racer at segment 11 (~40% in), progress ~0.94 — just before CP3
    const segStart = TRACK.waypoints[11]; // wp11(-42,-58)
    const segEnd = TRACK.waypoints[0];    // wp0(0,-72)
    const segDx = segEnd.x - segStart.x;
    const segDz = segEnd.z - segStart.z;
    const tBefore = 0.38;
    const posX = segStart.x + tBefore * segDx;
    const posZ = segStart.z + tBefore * segDz;
    const beforeProj = projectToTrack(posX, posZ);
    // Run one step to anchor lastProgress at the before-progress position
    player.x = beforeProj.x;
    player.z = beforeProj.z;
    player.yaw = beforeProj.yaw;
    player.speed = 0;
    player.lateralSpeed = 0;
    player.nextCheckpoint = 3;
    player.lastProgress = beforeProj.progress;
    s = stepRace(s, 0.05, {});
    // lastProgress is now set
    assert.ok(s.racers[0].lastProgress > 0.9, 'racer should be near end of track');

    // Teleport racer far forward: place at wp2 position (progress ~0.17)
    const wp2 = TRACK.waypoints[2];
    const farProj = projectToTrack(wp2.x, wp2.z);
    s.racers[0].x = farProj.x;
    s.racers[0].z = farProj.z;
    s.racers[0].yaw = farProj.yaw;

    // Now stepRace: delta from lastProgress(~0.94) to progress(~0.17) = ~0.23 > 0.18
    s = stepRace(s, 0.05, {});
    // rawDelta > maxProgressDelta → no checkpoint, no lap
    assert.strictEqual(s.racers[0].lap, 0, 'large delta should not grant lap');
    assert.strictEqual(s.racers[0].nextCheckpoint, 3, 'large delta should not grant CP3');
  });

  it('gate uses DEFAULT_CONFIG.maxProgressDelta (0.18), ignores state.config.maxProgressDelta', () => {
    const s = createRaceState({ config: { maxProgressDelta: 1 } });
    assert.strictEqual(s.config.maxProgressDelta, 1);
    let rs = enterRacing(s);
    const player = rs.racers[0];
    // Place racer at progress ~0.7 position with matching x/z
    const wp8 = TRACK.waypoints[8];
    const wp8Proj = projectToTrack(wp8.x, wp8.z);
    player.x = wp8Proj.x;
    player.z = wp8Proj.z;
    player.yaw = wp8Proj.yaw;
    player.progress = wp8Proj.progress;
    player.lastProgress = 0.4; // anchor far behind actual position
    player.nextCheckpoint = 3;
    player.lap = 0;
    player.speed = 0;
    player.lateralSpeed = 0;
    rs = stepRace(rs, 0.05, {});
    // Post-move progress ~0.68; rawDelta 0.68-0.4=0.28 > DEFAULT_CONFIG.maxProgressDelta (0.18) → gate rejected even though config.maxProgressDelta=1
    assert.strictEqual(rs.racers[0].nextCheckpoint, 3, 'gate should use hard DEFAULT 0.18, not config 1');
  });

  it('hard gate: actual wrapped forward delta >.18 <=.5; nextCheckpoint exact unchanged', () => {
    let s = enterRacing(createRaceState());
    // Physical helper: set x/z/yaw/progress together via projection
    const wp2 = TRACK.waypoints[2];
    const wp2Proj = projectToTrack(wp2.x, wp2.z);
    s.racers[0].x = wp2Proj.x;
    s.racers[0].z = wp2Proj.z;
    s.racers[0].yaw = wp2Proj.yaw;
    s.racers[0].progress = wp2Proj.progress;
    s.racers[0].lastProgress = wp2Proj.progress;
    s.racers[0].nextCheckpoint = 0;
    s.racers[0].speed = 38;
    s.racers[0].lateralSpeed = 0;
    // Physical baseline: x/z/yaw must be finite and match projection
    assert.ok(Number.isFinite(s.racers[0].x) && Number.isFinite(s.racers[0].z) && Number.isFinite(s.racers[0].yaw),
      'baseline x/z/yaw must be finite');
    // Do one step then reacquire racer from fresh state
    s = stepRace(s, 0.05, { accelerate: true });
    const r1 = s.racers[0]; // reacquire after immutable loop
    // Small delta within 0.18
    const d1 = r1.progress - wp2Proj.progress + (r1.progress < wp2Proj.progress ? 1 : 0);
    assert.ok(d1 <= DEFAULT_CONFIG.maxProgressDelta,
      `rawDelta ${d1.toFixed(4)} should be <= ${DEFAULT_CONFIG.maxProgressDelta}`);
    // Force large teleport: wp8 ~progress 0.68
    const wp8 = TRACK.waypoints[8];
    const wp8Proj = projectToTrack(wp8.x, wp8.z);
    s.racers[0].x = wp8Proj.x;
    s.racers[0].z = wp8Proj.z;
    s.racers[0].yaw = wp8Proj.yaw;
    // Physical baseline after teleport
    assert.ok(Number.isFinite(s.racers[0].x) && Number.isFinite(s.racers[0].z) && Number.isFinite(s.racers[0].yaw),
      'teleport baseline x/z/yaw must be finite');
    const beforeLastProgress = s.racers[0].lastProgress;
    s = stepRace(s, 0.05, {});
    const r2 = s.racers[0]; // reacquire
    const actualWrappedDelta = r2.progress - beforeLastProgress + (r2.progress < beforeLastProgress ? 1 : 0);
    assert.ok(actualWrappedDelta > DEFAULT_CONFIG.maxProgressDelta,
      `wrapped delta ${actualWrappedDelta.toFixed(4)} must be > ${DEFAULT_CONFIG.maxProgressDelta}`);
    assert.ok(actualWrappedDelta <= 0.5,
      `wrapped delta ${actualWrappedDelta.toFixed(4)} must be <= 0.5`);
    // Exact assertion: nextCheckpoint unchanged, no OR
    assert.strictEqual(r2.nextCheckpoint, 0, 'nextCheckpoint must be exactly 0 after large jump');
    assert.strictEqual(r2.lap, 0, 'lap must be exactly 0 after large jump');
  });

  it('wrap without all four checkpoints grants no lap', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    const startProj = projectToTrack(0, -72);
    player.x = startProj.x;
    player.z = startProj.z;
    player.yaw = startProj.yaw;
    player.nextCheckpoint = 2; // only CP0 and CP1 crossed
    player.lap = 0;
    player.lastProgress = 0.96;
    player.speed = 38;
    s = stepRace(s, 0.05, { accelerate: true });
    assert.strictEqual(s.racers[0].lap, 0, 'wrap without all CPs should not grant lap');
  });

  it('cannot farm laps (max one per step)', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    const startProj = projectToTrack(0, -72);
    player.x = startProj.x;
    player.z = startProj.z;
    player.yaw = startProj.yaw;
    player.nextCheckpoint = 4;
    player.lap = 0;
    player.lastProgress = 0.96;
    player.speed = 38;
    s = stepRace(s, 0.05, { accelerate: true });
    assert.strictEqual(s.racers[0].lap, 1, 'should get exactly 1 lap');
  });

  it('exact third lap wrap triggers finish', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    const startProj = projectToTrack(0, -72);
    player.x = startProj.x;
    player.z = startProj.z;
    player.yaw = startProj.yaw;
    player.nextCheckpoint = 4;
    player.lap = 2; // about to complete lap 3
    player.lastProgress = 0.96;
    player.speed = 38;
    s = stepRace(s, 0.05, { accelerate: true });
    assert.strictEqual(s.racers[0].lap, 3);
    assert.strictEqual(s.racers[0].finished, true);
    assert.ok(s.racers[0].finishTimeMs !== null);
  });

  it('finish event emitted on player finish', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    player.nextCheckpoint = 4;
    player.lap = 2;
    // Position at start of track (progress ~0) with correct yaw
    const startProj = projectToTrack(0, -72);
    player.x = startProj.x;
    player.z = startProj.z;
    player.yaw = startProj.yaw;
    player.lastProgress = 0.96;
    player.speed = 38;
    player.lateralSpeed = 0;
    // Ensure player is ahead of AIs
    for (let i = 1; i < 6; i++) {
      s.racers[i].lap = 1;
      s.racers[i].progress = 0.5;
    }
    s = stepRace(s, 0.05, { accelerate: true });
    assert.strictEqual(s.phase, 'finished', 'player should finish');
    const fe = s.events.filter(e => e.type === 'finish');
    assert.strictEqual(fe.length, 1);
    assert.strictEqual(fe[0].racerId, 'player');
    assert.ok(s.result !== null);
    assert.strictEqual(s.result.totalRacers, 6);
    assert.strictEqual(s.result.position, 1);
  });

  it('AI pass checkpoints and complete laps', () => {
    let s = enterRacing(createRaceState());
    s = runSimSteps(s, 4000, 0.05);
    const laps = s.racers.slice(1).map(r => r.lap);
    assert.ok(laps.some(l => l > 0), `no AI completed lap: ${laps}`);
  });

  it('lap events emitted for AI lap completions', () => {
    let s = enterRacing(createRaceState());
    const allEvents = [];
    for (let i = 0; i < 4000; i++) {
      s = stepRace(s, 0.05, {});
      allEvents.push(...s.events);
    }
    const lapEvents = allEvents.filter(e => e.type === 'lap');
    assert.ok(lapEvents.length > 0, `Expected lap events from AI, got ${lapEvents.length}`);
  });
});

// ============================================================================
describe('Events', () => {
  it('countdown-start event on startRace', () => {
    const s = startRace(createRaceState());
    assert.deepStrictEqual(s.events.map(e => e.type), ['countdown-start']);
  });

  it('race-start event on countdown→racing transition', () => {
    let s = startRace(createRaceState());
    while (s.phase === 'countdown') s = stepRace(s, 0.05, {});
    assert.ok(s.events.some(e => e.type === 'race-start'));
  });

  it('events are current-step only, no accumulation — exact array check', () => {
    let s = enterRacing(createRaceState());
    s = stepRace(s, 0.05, { accelerate: true });
    assert.ok(Array.isArray(s.events), 'events array exists');
    // dt=0 no-op: events must be empty array (not stale from previous step)
    s = stepRace(s, 0, { accelerate: true });
    assert.deepStrictEqual(s.events, [], 'dt=0 no-op must yield empty events');
    // Regular step: events must be a new array (not === to previous)
    const s2 = stepRace(s, 0.05, { accelerate: true });
    assert.notStrictEqual(s2.events, s.events, 'events must be a new array each step');
  });

  it('dt=0 returns empty events in racing phase', () => {
    let s = enterRacing(createRaceState());
    s = stepRace(s, 0.05, { accelerate: true }); // generate some events
    const s2 = stepRace(s, 0, { accelerate: true });
    assert.deepStrictEqual(s2.events, [], 'dt=0 should produce empty events');
    assert.strictEqual(s2.elapsedMs, s.elapsedMs, 'elapsedMs unchanged');
  });

  it('intentional event on pure no-op dt=0 yields exact copied empty array', () => {
    let s = enterRacing(createRaceState());
    const sNoop = stepRace(s, 0, { accelerate: true });
    assert.deepStrictEqual(sNoop.events, [], 'no-op step events must be empty');
    assert.strictEqual(sNoop.elapsedMs, s.elapsedMs, 'elapsedMs unchanged on no-op');
  });

  it('offroad event: exact deepStrictEqual, no filter', () => {
    let s = enterRacing(createRaceState());
    const player = s.racers[0];
    const wp0 = TRACK.waypoints[0];
    const wp1 = TRACK.waypoints[1];
    const tdx = wp1.x - wp0.x;
    const tdz = wp1.z - wp0.z;
    const tlen = Math.sqrt(tdx * tdx + tdz * tdz);
    const tx = tdx / tlen;
    const tz = tdz / tlen;
    const px = tz;
    const pz = -tx;
    player.x = wp0.x + 7 * px;
    player.z = wp0.z + 7 * pz;
    player.yaw = Math.atan2(tx, tz);
    player.lateralSpeed = 40;
    player.speed = 0;
    player.steer = 0;
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.events, [{ type: 'offroad', racerId: 'player', elapsedMs: 50 }]);
    assert.strictEqual(s.racers[0].offRoad, true);
  });
});

// ============================================================================
describe('Finish ties — code-unit ID tiebreaker', () => {
  it('equal six finish times → exact rankings, result, ID-position', () => {
    let s = enterRacing(createRaceState());
    for (let i = 0; i < 6; i++) {
      s.racers[i].finished = true;
      s.racers[i].finishTimeMs = 10000;
      s.racers[i].lap = 3;
    }
    s = stepRace(s, 0.05, {});
    assert.deepStrictEqual(s.result, { timeMs: 10000, position: 6, totalRacers: 6 });
    assert.strictEqual(s.phase, 'finished');
    assert.deepStrictEqual(s.rankings, ['ai-1', 'ai-2', 'ai-3', 'ai-4', 'ai-5', 'player']);
    assert.deepStrictEqual(
      s.racers.map(r => [r.id, r.finishPosition]),
      [['player', 6], ['ai-1', 1], ['ai-2', 2], ['ai-3', 3], ['ai-4', 4], ['ai-5', 5]]
    );
  });

  it('Mixed-time: exact rankings, result, and racer finish entries', () => {
    let s = enterRacing(createRaceState());
    const times = [12000, 8000, 15000, 5000, 20000, 10000];
    for (let i = 0; i < 6; i++) {
      s.racers[i].finished = true;
      s.racers[i].finishTimeMs = times[i];
      s.racers[i].lap = 3;
    }
    s = stepRace(s, 0.05, {});
    const expectedIds = ['ai-3', 'ai-1', 'ai-5', 'player', 'ai-2', 'ai-4'];
    assert.deepStrictEqual(s.rankings, expectedIds, 'rankings exact by ascending finish time');
    assert.deepStrictEqual(s.result, { timeMs: 12000, position: 4, totalRacers: 6 });
    assert.deepStrictEqual(
      s.racers.map(r => [r.id, r.finishPosition]),
      [['player', 4], ['ai-1', 2], ['ai-2', 5], ['ai-3', 1], ['ai-4', 6], ['ai-5', 3]]
    );
    assert.strictEqual(s.phase, 'finished');
  });
});

// ============================================================================
describe('rankRacers', () => {
  it('returns new array, no mutation', () => {
    const racers = [
      { id: 'a', finished: false, lap: 1, progress: 0.5 },
      { id: 'b', finished: false, lap: 2, progress: 0.3 },
    ];
    const orig = [...racers];
    const result = rankRacers(racers);
    assert.notStrictEqual(result, racers);
    assert.deepStrictEqual(racers, orig);
  });

  it('finished sorted by finishTimeMs', () => {
    const racers = [
      { id: 'a', finished: true, finishTimeMs: 10000, lap: 3, progress: 1 },
      { id: 'b', finished: true, finishTimeMs: 5000, lap: 3, progress: 1 },
      { id: 'c', finished: false, lap: 2, progress: 0.5 },
    ];
    assert.deepStrictEqual(rankRacers(racers), ['b', 'a', 'c']);
  });

  it('unfinished sorted by lap desc then progress desc then ID', () => {
    const racers = [
      { id: 'z', finished: false, lap: 1, progress: 0.5 },
      { id: 'a', finished: false, lap: 2, progress: 0.1 },
      { id: 'b', finished: false, lap: 2, progress: 0.3 },
      { id: 'c', finished: false, lap: 1, progress: 0.9 },
    ];
    assert.deepStrictEqual(rankRacers(racers), ['b', 'a', 'c', 'z']);
  });

  it('ties broken by code-unit ID ascending', () => {
    const racers = [
      { id: 'b', finished: false, lap: 1, progress: 0.5 },
      { id: 'a', finished: false, lap: 1, progress: 0.5 },
    ];
    assert.deepStrictEqual(rankRacers(racers), ['a', 'b']);
  });

  it('finished ties with same finishTimeMs broken by code-unit ID', () => {
    const racers = [
      { id: 'z', finished: true, finishTimeMs: 10000, lap: 3, progress: 1 },
      { id: 'a', finished: true, finishTimeMs: 10000, lap: 3, progress: 1 },
      { id: 'm', finished: true, finishTimeMs: 10000, lap: 3, progress: 1 },
    ];
    assert.deepStrictEqual(rankRacers(racers), ['a', 'm', 'z']);
  });

  it('throws for invalid input', () => {
    assert.throws(() => rankRacers(null), TypeError);
    assert.throws(() => rankRacers([{ noId: true }]), TypeError);
  });

  it('empty array returns empty', () => {
    assert.deepStrictEqual(rankRacers([]), []);
  });
});

// ============================================================================
describe('formatRaceTime', () => {
  it('formats 0', () => assert.strictEqual(formatRaceTime(0), '0:00.000'));
  it('formats ms', () => assert.strictEqual(formatRaceTime(500), '0:00.500'));
  it('formats seconds', () => assert.strictEqual(formatRaceTime(5000), '0:05.000'));
  it('formats minutes', () => assert.strictEqual(formatRaceTime(125000), '2:05.000'));
  it('pads with zeros', () => {
    assert.strictEqual(formatRaceTime(61000), '1:01.000');
    assert.strictEqual(formatRaceTime(1001), '0:01.001');
  });
  it('negative→0:00.000', () => assert.strictEqual(formatRaceTime(-5000), '0:00.000'));
  it('NaN→0:00.000', () => assert.strictEqual(formatRaceTime(NaN), '0:00.000'));
  it('Infinity→0:00.000', () => assert.strictEqual(formatRaceTime(Infinity), '0:00.000'));
  it('non-number→0:00.000', () => assert.strictEqual(formatRaceTime('x'), '0:00.000'));
});

// ============================================================================
describe('Determinism and purity', () => {
  it('identical config + same steps → identical full state', () => {
    let s1 = createRaceState();
    let s2 = createRaceState();
    s1 = enterRacing(s1);
    s2 = enterRacing(s2);
    for (let i = 0; i < 100; i++) {
      const ctrl = { accelerate: i % 3 !== 0, left: i % 5 === 0 };
      s1 = stepRace(s1, 0.05, ctrl);
      s2 = stepRace(s2, 0.05, ctrl);
    }
    for (let i = 0; i < 6; i++) {
      assert.strictEqual(s1.racers[i].x, s2.racers[i].x);
      assert.strictEqual(s1.racers[i].z, s2.racers[i].z);
      assert.strictEqual(s1.racers[i].yaw, s2.racers[i].yaw);
      assert.strictEqual(s1.racers[i].speed, s2.racers[i].speed);
      assert.strictEqual(s1.racers[i].lap, s2.racers[i].lap);
    }
    assert.strictEqual(s1.elapsedMs, s2.elapsedMs);
    assert.strictEqual(s1.phase, s2.phase);
  });

  it('projectToTrack is pure', () => {
    assert.deepStrictEqual(projectToTrack(42, -30), projectToTrack(42, -30));
  });
});

// ============================================================================
describe('Simulation stress', () => {
  it('10+ simulated minutes stay finite', function () {
    let s = enterRacing(createRaceState());
    const steps = Math.ceil(600 / 0.05); // 12000 steps = 10 min
    for (let i = 0; i < steps; i++) {
      const ctrl = {
        accelerate: i % 4 !== 0,
        left: i % 7 === 0,
        right: i % 11 === 0,
        brake: i % 13 === 0,
      };
      s = stepRace(s, 0.05, ctrl);
      if (i % 2000 === 0) {
        for (const r of s.racers) {
          assert.ok(Number.isFinite(r.x));
          assert.ok(Number.isFinite(r.z));
          assert.ok(Number.isFinite(r.yaw));
          assert.ok(Number.isFinite(r.speed));
          assert.ok(Number.isFinite(r.progress));
        }
        assert.ok(Number.isFinite(s.elapsedMs));
      }
      if (s.phase === 'finished' && i > 2000) break;
    }
    for (const r of s.racers) {
      assert.ok(Number.isFinite(r.x));
      assert.ok(Number.isFinite(r.z));
    }
  });

  it('events stay per-step bounded', () => {
    let s = enterRacing(createRaceState());
    let maxEvents = 0;
    for (let i = 0; i < 3000; i++) {
      s = stepRace(s, 0.05, { accelerate: true });
      maxEvents = Math.max(maxEvents, s.events.length);
      if (s.phase === 'finished' && i > 1000) break;
    }
    assert.ok(maxEvents < 50, `maxEvents per step ${maxEvents}`);
  });
});

// ============================================================================
describe('Serialization', () => {
  it('state JSON serializable at any phase', () => {
    let s = createRaceState();
    JSON.parse(JSON.stringify(s));
    s = enterRacing(s);
    s = runSimSteps(s, 50, 0.05, { accelerate: true });
    JSON.parse(JSON.stringify(s));
  });

  it('config is serializable', () => {
    const s = createRaceState();
    const c = JSON.parse(JSON.stringify(s.config));
    assert.strictEqual(c.targetLaps, 3);
  });
});

// ============================================================================
describe('R06 — Player control playability', () => {
  // --- high-speed steering responsiveness ---
  it('high-speed sustained left steer: |wrapped yaw delta| >= 0.20 rad over 30 frames at 1/60', () => {
    const dt = 1 / 60;
    let s = enterRacing(createRaceState(), dt);
    for (let i = 0; i < 300; i++) s = stepRace(s, dt, { accelerate: true });
    const player = s.racers[0];
    // Place on segment 0 centreline with coherent projection
    const wp0 = TRACK.waypoints[0];
    const wp1 = TRACK.waypoints[1];
    const t = 0.1;
    const cx = wp0.x + t * (wp1.x - wp0.x);
    const cz = wp0.z + t * (wp1.z - wp0.z);
    const proj = projectToTrack(cx, cz);
    player.x = proj.x;
    player.z = proj.z;
    player.yaw = proj.yaw;
    player.speed = s.config.maxForwardSpeed;
    player.lateralSpeed = 0;
    player.steer = 0;
    player.progress = proj.progress;
    player.lastProgress = proj.progress;
    const yawStart = player.yaw;
    for (let i = 0; i < 30; i++) {
      s = stepRace(s, dt, { accelerate: true, left: true });
    }
    let dy = s.racers[0].yaw - yawStart;
    if (dy > Math.PI) dy -= 2 * Math.PI;
    else if (dy < -Math.PI) dy += 2 * Math.PI;
    assert.ok(dy < 0, 'left steer must yield negative yaw delta');
    assert.ok(Math.abs(dy) >= 0.20, `left yaw delta ${dy.toFixed(4)} must be >= 0.20 rad`);
    assert.ok(Number.isFinite(s.racers[0].speed), 'speed must be finite');
    assert.ok(s.racers[0].speed <= s.config.maxForwardSpeed + 0.1, 'speed bounded');
    assert.strictEqual(s.racers[0].recoveryCount, 0, 'no recovery');
  });

  it('high-speed sustained right steer: |wrapped yaw delta| >= 0.20 rad over 30 frames at 1/60', () => {
    const dt = 1 / 60;
    let s = enterRacing(createRaceState(), dt);
    for (let i = 0; i < 300; i++) s = stepRace(s, dt, { accelerate: true });
    const player = s.racers[0];
    const wp0 = TRACK.waypoints[0];
    const wp1 = TRACK.waypoints[1];
    const t = 0.1;
    const cx = wp0.x + t * (wp1.x - wp0.x);
    const cz = wp0.z + t * (wp1.z - wp0.z);
    const proj = projectToTrack(cx, cz);
    player.x = proj.x;
    player.z = proj.z;
    player.yaw = proj.yaw;
    player.speed = s.config.maxForwardSpeed;
    player.lateralSpeed = 0;
    player.steer = 0;
    player.progress = proj.progress;
    player.lastProgress = proj.progress;
    const yawStart = player.yaw;
    for (let i = 0; i < 30; i++) {
      s = stepRace(s, dt, { accelerate: true, right: true });
    }
    let dy = s.racers[0].yaw - yawStart;
    if (dy > Math.PI) dy -= 2 * Math.PI;
    else if (dy < -Math.PI) dy += 2 * Math.PI;
    assert.ok(dy > 0, 'right steer must yield positive yaw delta');
    assert.ok(Math.abs(dy) >= 0.20, `right yaw delta ${dy.toFixed(4)} must be >= 0.20 rad`);
    assert.ok(Number.isFinite(s.racers[0].speed), 'speed must be finite');
    assert.strictEqual(s.racers[0].recoveryCount, 0, 'no recovery');
  });

  it('left/right yaw deltas near-symmetric (ratio 0.85–1.18)', () => {
    const dt = 1 / 60;
    function measure(steerDir) {
      let s = enterRacing(createRaceState(), dt);
      for (let i = 0; i < 300; i++) s = stepRace(s, dt, { accelerate: true });
      const player = s.racers[0];
      const wp0 = TRACK.waypoints[0];
      const wp1 = TRACK.waypoints[1];
      const t = 0.1;
      const cx = wp0.x + t * (wp1.x - wp0.x);
      const cz = wp0.z + t * (wp1.z - wp0.z);
      const proj = projectToTrack(cx, cz);
      player.x = proj.x;
      player.z = proj.z;
      player.yaw = proj.yaw;
      player.speed = s.config.maxForwardSpeed;
      player.lateralSpeed = 0;
      player.steer = 0;
      player.progress = proj.progress;
      player.lastProgress = proj.progress;
      const yawStart = player.yaw;
      const ctrl = steerDir === 'left' ? { accelerate: true, left: true } : { accelerate: true, right: true };
      for (let i = 0; i < 30; i++) {
        s = stepRace(s, dt, ctrl);
      }
      let dy = s.racers[0].yaw - yawStart;
      if (dy > Math.PI) dy -= 2 * Math.PI;
      else if (dy < -Math.PI) dy += 2 * Math.PI;
      return Math.abs(dy);
    }
    const leftMag = measure('left');
    const rightMag = measure('right');
    const ratio = leftMag / rightMag;
    assert.ok(ratio > 0.85 && ratio < 1.18, `left/right ratio ${ratio.toFixed(4)} must be in (0.85, 1.18)`);
  });

  // --- shared setup helpers for R06 subtests ---
  function r06CenterProj() {
    const wp0 = TRACK.waypoints[0];
    const wp1 = TRACK.waypoints[1];
    const cx = wp0.x + 0.1 * (wp1.x - wp0.x);
    const cz = wp0.z + 0.1 * (wp1.z - wp0.z);
    return projectToTrack(cx, cz);
  }

  function r06PlaceOutward(player, latSign, speed) {
    const cp = r06CenterProj();
    const perpX = cp.tangentZ;
    const perpZ = -cp.tangentX;
    const barrierBound = TRACK.roadWidth / 2 + TRACK.barrierMargin;
    player.x = cp.x + latSign * (barrierBound + 0.1) * perpX;
    player.z = cp.z + latSign * (barrierBound + 0.1) * perpZ;
    player.yaw = Math.atan2(latSign * perpX, latSign * perpZ);
    player.speed = speed;
    player.lateralSpeed = 0;
    player.steer = 0;
    const sp = projectToTrack(player.x, player.z);
    player.progress = sp.progress;
    player.lastProgress = sp.progress;
  }

  function r06UnwrapDelta(curr, prev) {
    let d = curr - prev;
    if (d < -0.5) d += 1;
    if (d > 0.5) d -= 1;
    return d;
  }

  const R06_DT = 1 / 60;

  // --- guardrail escape (both sides) ---
  it('guardrail escape: both sides escape within 60 frames, no recovery', () => {
    const cp = r06CenterProj();
    const perpX = cp.tangentZ;
    const perpZ = -cp.tangentX;

    const sides = [
      { name: 'right', latSign: 1, steerKey: 'right' },
      { name: 'left', latSign: -1, steerKey: 'left' },
    ];

    for (const side of sides) {
      let s = enterRacing(createRaceState(), R06_DT);
      const player = s.racers[0];
      player.x = cp.x + side.latSign * 10 * perpX;
      player.z = cp.z + side.latSign * 10 * perpZ;
      player.yaw = Math.atan2(side.latSign * perpX, side.latSign * perpZ);
      player.speed = 16;
      player.lateralSpeed = 0;
      player.steer = 0;
      const startProj = projectToTrack(player.x, player.z);
      player.progress = startProj.progress;
      player.lastProgress = startProj.progress;
      const recBefore = player.recoveryCount;
      const startCp = player.nextCheckpoint;
      const startLap = player.lap;

      const ctrl = { accelerate: true, [side.steerKey]: true };
      let framesBeyond = 0;
      const eventsAfter = [];
      const maxDispBound = s.config.maxForwardSpeed * R06_DT + 0.1;
      for (let i = 0; i < 60; i++) {
        const px = s.racers[0].x;
        const pz = s.racers[0].z;
        s = stepRace(s, R06_DT, ctrl);
        const r = s.racers[0];
        const dx = r.x - px;
        const dz = r.z - pz;
        const stepDisp = Math.sqrt(dx * dx + dz * dz);
        assert.ok(stepDisp <= maxDispBound,
          `${side.name} frame ${i}: step displacement ${stepDisp.toExponential(4)} must be <= ${maxDispBound.toFixed(6)}`);
        const fp = projectToTrack(r.x, r.z);
        if (fp.distance >= 9.99) framesBeyond++;
        for (const key of ['x', 'z', 'yaw', 'speed', 'lateralSpeed', 'steer', 'progress', 'lastProgress']) {
          assert.ok(Number.isFinite(r[key]), `${side.name} frame ${i}: ${key} must be finite, got ${r[key]}`);
        }
        eventsAfter.push(...s.events.filter(e => e.racerId === 'player' && e.type === 'recovered'));
      }
      const finalPlayer = s.racers[0];
      const finalProj = projectToTrack(finalPlayer.x, finalPlayer.z);

      assert.ok(framesBeyond <= 2, `${side.name}: only ${framesBeyond} frames beyond 9.99, expected <= 2`);
      assert.strictEqual(finalProj.onRoad, true, `${side.name}: final must be onRoad`);
      assert.ok(finalProj.distance <= 8, `${side.name}: final distance ${finalProj.distance.toFixed(4)} must be <= 8`);
      const rawDelta = r06UnwrapDelta(finalPlayer.progress, startProj.progress);
      assert.ok(rawDelta > 0 && rawDelta <= 0.18, `${side.name}: progress delta ${rawDelta.toFixed(6)} must be >0 and <=0.18`);
      assert.strictEqual(finalPlayer.recoveryCount, recBefore, `${side.name}: recoveryCount unchanged`);
      assert.strictEqual(finalPlayer.lap, startLap, `${side.name}: lap unchanged`);
      assert.strictEqual(finalPlayer.nextCheckpoint, startCp, `${side.name}: nextCheckpoint unchanged`);
      assert.strictEqual(eventsAfter.length, 0, `${side.name}: no player recovered events`);
    }
  });

  // --- first-impact proof: outgoing→reflected ---
  it('first-impact proof: reflected heading inward, speed reduced, position at barrier bound', () => {
    const cp = r06CenterProj();
    const perpX = cp.tangentZ;
    const perpZ = -cp.tangentX;
    const barrierBound = TRACK.roadWidth / 2 + TRACK.barrierMargin;

    const sides = [
      { name: 'right', latSign: 1 },
      { name: 'left', latSign: -1 },
    ];

    for (const side of sides) {
      let s = enterRacing(createRaceState(), R06_DT);
      const player = s.racers[0];
      r06PlaceOutward(player, side.latSign, 16);

      s = stepRace(s, R06_DT, { accelerate: true });

      const r = s.racers[0];
      const finalProj = projectToTrack(r.x, r.z);
      assert.ok(finalProj.distance <= barrierBound + 0.01, `${side.name}: position at barrier bound, distance=${finalProj.distance.toFixed(4)}`);
      const outwardNX = side.latSign * perpX;
      const outwardNZ = side.latSign * perpZ;
      const rvx = r.speed * Math.sin(r.yaw);
      const rvz = r.speed * Math.cos(r.yaw);
      const dotInward = rvx * outwardNX + rvz * outwardNZ;
      assert.ok(dotInward < 0, `${side.name}: actual velocity must point inward, dot=${dotInward.toFixed(4)}`);
      assert.ok(r.speed > 0, `${side.name}: speed ${r.speed.toFixed(4)} must be > 0`);
      assert.ok(r.speed < 16, `${side.name}: speed ${r.speed.toFixed(4)} must be < 16`);
      assert.strictEqual(r.lateralSpeed, 0, `${side.name}: lateralSpeed cleared after bounce`);
      assert.strictEqual(r.recoveryCount, 0, `${side.name}: no recovery`);
    }
  });

  // --- post-bounce: control turns movement toward positive track tangent ---
  it('post-bounce control: second-step tangent alignment strictly exceeds first, both sides', () => {
    const cp = r06CenterProj();
    const perpX = cp.tangentZ;
    const perpZ = -cp.tangentX;

    const sides = [
      { name: 'right', latSign: 1, steerKey: 'right' },
      { name: 'left', latSign: -1, steerKey: 'left' },
    ];

    for (const side of sides) {
      let s = enterRacing(createRaceState(), R06_DT);
      const player = s.racers[0];
      r06PlaceOutward(player, side.latSign, 16);

      // First step: bounce occurs
      s = stepRace(s, R06_DT, { accelerate: true });
      const r1 = s.racers[0];
      const fp1 = projectToTrack(r1.x, r1.z);
      const vx1 = r1.speed * Math.sin(r1.yaw);
      const vz1 = r1.speed * Math.cos(r1.yaw);
      const mag1 = Math.sqrt(vx1 * vx1 + vz1 * vz1);
      assert.ok(mag1 > 0, `${side.name}: post-bounce speed must be > 0`);
      const nvx1 = vx1 / mag1;
      const nvz1 = vz1 / mag1;
      const dot1 = nvx1 * fp1.tangentX + nvz1 * fp1.tangentZ;

      // Second step with steer
      s = stepRace(s, R06_DT, { accelerate: true, [side.steerKey]: true });
      const r2 = s.racers[0];
      const fp2 = projectToTrack(r2.x, r2.z);
      const vx2 = r2.speed * Math.sin(r2.yaw);
      const vz2 = r2.speed * Math.cos(r2.yaw);
      const mag2 = Math.sqrt(vx2 * vx2 + vz2 * vz2);
      assert.ok(mag2 > 0, `${side.name}: second step speed must be > 0`);
      const nvx2 = vx2 / mag2;
      const nvz2 = vz2 / mag2;
      const dot2 = nvx2 * fp2.tangentX + nvz2 * fp2.tangentZ;

      assert.ok(dot2 > dot1,
        `${side.name}: second-step tangent alignment ${dot2.toFixed(6)} must exceed first ${dot1.toFixed(6)}`);
      assert.ok(dot2 > 0,
        `${side.name}: second-step alignment ${dot2.toFixed(6)} must be positive (toward tangent)`);
    }
  });

  // --- reverse-impact table ---
  it('reverse impact: negative signed speed gives actual outward velocity, reflects inward', () => {
    const cp = r06CenterProj();
    const perpX = cp.tangentZ;
    const perpZ = -cp.tangentX;
    const barrierBound = TRACK.roadWidth / 2 + TRACK.barrierMargin;

    const sides = [
      { name: 'right', latSign: 1 },
      { name: 'left', latSign: -1 },
    ];

    for (const side of sides) {
      let s = enterRacing(createRaceState(), R06_DT);
      const player = s.racers[0];
      // Place beyond barrier, heading INWARD but with NEGATIVE speed → actual movement outward
      const outwardNX = side.latSign * perpX;
      const outwardNZ = side.latSign * perpZ;
      // Inward direction (opposite outward)
      const inNX = -outwardNX;
      const inNZ = -outwardNZ;
      const inYaw = Math.atan2(inNX, inNZ);
      player.x = cp.x + side.latSign * (barrierBound + 0.1) * perpX;
      player.z = cp.z + side.latSign * (barrierBound + 0.1) * perpZ;
      player.yaw = inYaw;
      player.speed = -16; // negative speed → actual movement is outward
      player.lateralSpeed = 0;
      player.steer = 0;
      const sp = projectToTrack(player.x, player.z);
      player.progress = sp.progress;
      player.lastProgress = sp.progress;

      // Pre-impact: verify actual velocity is outward
      const preVx = player.speed * Math.sin(player.yaw);
      const preVz = player.speed * Math.cos(player.yaw);
      const preDot = preVx * outwardNX + preVz * outwardNZ;
      assert.ok(preDot > 1e-10, `${side.name}: pre-impact actual velocity must point outward`);

      s = stepRace(s, R06_DT, { accelerate: true });

      const r = s.racers[0];
      assert.ok(r.speed < 0, `${side.name}: speed ${r.speed.toFixed(4)} must be < 0`);
      assert.ok(Math.abs(r.speed) > 0 && Math.abs(r.speed) < 16,
        `${side.name}: |speed| ${Math.abs(r.speed).toFixed(4)} must be in (0,16)`);

      // Post-impact: actual velocity must point inward
      const rvx = r.speed * Math.sin(r.yaw);
      const rvz = r.speed * Math.cos(r.yaw);
      const dotVout = rvx * outwardNX + rvz * outwardNZ;
      assert.ok(dotVout < 0, `${side.name}: post-impact actual velocity dot outward < 0, got ${dotVout.toFixed(6)}`);

      // Kart heading unit vector is opposite actual movement unit vector (because speed < 0)
      const mvMag = Math.sqrt(rvx * rvx + rvz * rvz);
      const moveUX = rvx / mvMag;
      const moveUZ = rvz / mvMag;
      const headUX = Math.sin(r.yaw);
      const headUZ = Math.cos(r.yaw);
      const headingDotMov = headUX * moveUX + headUZ * moveUZ;
      assert.ok(headingDotMov < -0.99, `${side.name}: heading unit vector opposite movement, dot=${headingDotMov.toFixed(4)}`);

      for (const key of ['x', 'z', 'yaw', 'speed', 'lateralSpeed', 'steer', 'progress']) {
        assert.ok(Number.isFinite(r[key]), `${side.name}: ${key} finite`);
      }
      assert.strictEqual(r.recoveryCount, 0, `${side.name}: no recovery`);
    }
  });

  // --- non-moving paths retain impulse ---
  it('non-moving paths: stationary/tangent/inward retain inward lateral impulse', () => {
    const cp = r06CenterProj();
    const perpX = cp.tangentZ;
    const perpZ = -cp.tangentX;
    const barrierBound = TRACK.roadWidth / 2 + TRACK.barrierMargin;
    const outwardNX = 1 * perpX; // positive-lateral outward normal (right side)
    const outwardNZ = 1 * perpZ;
    const sign = 1; // positive lateral

    const cases = [
      { name: 'stationary-outward', speed: 0, seedLat: 0, seedYaw: Math.atan2(outwardNX, outwardNZ) },
      { name: 'moving-inward', speed: 8, seedLat: 0, seedYaw: Math.atan2(-outwardNX, -outwardNZ) },
      { name: 'tangent', speed: 8, seedLat: 0, seedYaw: cp.yaw },
      { name: 'outward-lateral', speed: 0, seedLat: 10, seedYaw: Math.atan2(outwardNX, outwardNZ) },
    ];

    for (const tc of cases) {
      let s = enterRacing(createRaceState(), R06_DT);
      const player = s.racers[0];
      player.x = cp.x + sign * (barrierBound + 2) * perpX;
      player.z = cp.z + sign * (barrierBound + 2) * perpZ;
      player.yaw = tc.seedYaw;
      player.speed = tc.speed;
      player.lateralSpeed = tc.seedLat;
      player.steer = 0;
      const sp = projectToTrack(player.x, player.z);
      player.progress = sp.progress;
      player.lastProgress = sp.progress;

      s = stepRace(s, R06_DT, {});

      const r = s.racers[0];
      const fp = projectToTrack(r.x, r.z);
      assert.ok(fp.distance <= barrierBound + 0.5, `${tc.name}: position bounded, dist=${fp.distance.toFixed(4)}`);
      const signedLat = sign * r.lateralSpeed;
      assert.ok(signedLat < 0, `${tc.name}: signed lateralSpeed ${r.lateralSpeed.toFixed(4)} must point inward (negative for positive lateral)`);
      assert.ok(Math.abs(r.lateralSpeed) > 0, `${tc.name}: lateralSpeed nonzero impulse`);
      // speed and yaw unchanged for non-bouncing cases
      assert.ok(Number.isFinite(r.x) && Number.isFinite(r.z) && Number.isFinite(r.yaw),
        `${tc.name}: position/yaw finite`);
      assert.strictEqual(r.recoveryCount, 0, `${tc.name}: no recovery`);
    }
  });

  // --- epsilon guard: speed exactly 5e-11 bypasses bounce, gets inward impulse ---
  it('epsilon guard: speed exactly 5e-11 outward bypasses bounce, receives inward lateral impulse', () => {
    const cp = r06CenterProj();
    const perpX = cp.tangentZ;
    const perpZ = -cp.tangentX;
    const barrierBound = TRACK.roadWidth / 2 + TRACK.barrierMargin;

    const sides = [
      { name: 'right', latSign: 1 },
      { name: 'left', latSign: -1 },
    ];

    for (const side of sides) {
      const s = createRaceState({ config: { linearDrag: 0, offRoadDrag: 0 } });
      let rs = enterRacing(s, R06_DT);
      const player = rs.racers[0];
      const outwardNX = side.latSign * perpX;
      const outwardNZ = side.latSign * perpZ;
      player.x = cp.x + side.latSign * (barrierBound + 0.1) * perpX;
      player.z = cp.z + side.latSign * (barrierBound + 0.1) * perpZ;
      player.yaw = Math.atan2(outwardNX, outwardNZ);
      player.speed = 5e-11;
      player.lateralSpeed = 0;
      player.steer = 0;
      const sp = projectToTrack(player.x, player.z);
      player.progress = sp.progress;
      player.lastProgress = sp.progress;
      const recBefore = player.recoveryCount;

      rs = stepRace(rs, R06_DT, {});

      const r = rs.racers[0];
      assert.ok(r.speed > 0, `${side.name}: speed ${r.speed.toExponential(4)} must be > 0 after epsilon step`);
      assert.ok(r.speed <= 1e-10, `${side.name}: speed ${r.speed.toExponential(4)} must be <= 1e-10`);
      const signedLat = side.latSign * r.lateralSpeed;
      assert.ok(signedLat < 0, `${side.name}: signed lateralSpeed ${r.lateralSpeed.toExponential(4)} must be inward`);
      assert.ok(Math.abs(r.lateralSpeed) > 0, `${side.name}: lateralSpeed must be nonzero`);
      const fp = projectToTrack(r.x, r.z);
      assert.ok(fp.distance <= barrierBound + 0.5, `${side.name}: position bounded, dist=${fp.distance.toFixed(4)}`);
      assert.strictEqual(r.recoveryCount, recBefore, `${side.name}: recoveryCount unchanged`);
      for (const key of ['x', 'z', 'yaw', 'speed', 'lateralSpeed', 'steer', 'progress']) {
        assert.ok(Number.isFinite(r[key]), `${side.name}: ${key} finite`);
      }
    }
  });

  // --- restitution table ---
  // Deterministic runner returning observable scalar state after one step
  function r06RunRestitution(eOverride, preSpeed = 16) {
    const configOverrides = {};
    if (eOverride !== undefined) configOverrides.barrierRestitution = eOverride;
    const s = Object.keys(configOverrides).length > 0
      ? createRaceState({ config: configOverrides })
      : createRaceState();
    let rs = enterRacing(s, R06_DT);
    const player = rs.racers[0];
    const cp = r06CenterProj();
    const perpX = cp.tangentZ;
    const perpZ = -cp.tangentX;
    r06PlaceOutward(player, 1, preSpeed); // right side, speed 16 outward
    rs = stepRace(rs, R06_DT, { accelerate: true });
    const r = rs.racers[0];
    const outwardNX = 1 * perpX;
    const outwardNZ = 1 * perpZ;
    const vx = r.speed * Math.sin(r.yaw);
    const vz = r.speed * Math.cos(r.yaw);
    const dotVout = vx * outwardNX + vz * outwardNZ;
    return { x: r.x, z: r.z, yaw: r.yaw, speed: r.speed, lateralSpeed: r.lateralSpeed, dotVout };
  }

  it('restitution table: clamp, e0-fallback, e1-preserve, default .2', () => {
    const cp = r06CenterProj();
    const perpX = cp.tangentZ;
    const perpZ = -cp.tangentX;
    const barrierBound = TRACK.roadWidth / 2 + TRACK.barrierMargin;
    const preSpeed = 16;

    // Public no-barrier control to observe effective preimpact magnitude for e1
    const e1EffectiveMag = (() => {
      const ctrlS = createRaceState({ config: { barrierRestitution: 1 } });
      let ctrlRs = enterRacing(ctrlS, R06_DT);
      const ctrlP = ctrlRs.racers[0];
      ctrlP.x = cp.x + 1 * 9 * perpX;
      ctrlP.z = cp.z + 1 * 9 * perpZ;
      ctrlP.yaw = Math.atan2(1 * perpX, 1 * perpZ);
      ctrlP.speed = 16;
      ctrlP.lateralSpeed = 0;
      ctrlP.steer = 0;
      const spCtrl = projectToTrack(ctrlP.x, ctrlP.z);
      ctrlP.progress = spCtrl.progress;
      ctrlP.lastProgress = spCtrl.progress;
      const recBefore = ctrlP.recoveryCount;
      ctrlRs = stepRace(ctrlRs, R06_DT, { accelerate: true });
      const ctrlR = ctrlRs.racers[0];
      const ctrlProj = projectToTrack(ctrlR.x, ctrlR.z);
      assert.ok(ctrlProj.distance < barrierBound,
        `e1 control: remains strictly within barrier, dist=${ctrlProj.distance.toFixed(4)}`);
      const outwardNX = 1 * perpX;
      const outwardNZ = 1 * perpZ;
      const cvx = ctrlR.speed * Math.sin(ctrlR.yaw);
      const cvz = ctrlR.speed * Math.cos(ctrlR.yaw);
      const dotOut = cvx * outwardNX + cvz * outwardNZ;
      assert.ok(dotOut > 0, `e1 control: actual velocity outward, dot=${dotOut.toFixed(6)}`);
      for (const key of ['x', 'z', 'yaw', 'speed', 'lateralSpeed', 'progress']) {
        assert.ok(Number.isFinite(ctrlR[key]), `e1 control: ${key} finite`);
      }
      assert.strictEqual(ctrlR.recoveryCount, recBefore, 'e1 control: recoveryCount unchanged');
      assert.ok(!ctrlRs.events.some(e => e.type === 'recovered' && e.racerId === 'player'),
        'e1 control: no recovered event');
      return Math.sqrt(cvx * cvx + cvz * cvz);
    })();

    const cases = [
      { name: 'e-default.2', eOverride: 0.2, expectBounce: true },
      { name: 'e-0', eOverride: 0, expectBounce: false },
      { name: 'e-1', eOverride: 1, expectBounce: true },
      { name: 'e-below0', eOverride: -0.5, expectBounce: false },
      { name: 'e-above1', eOverride: 2.5, expectBounce: true },
    ];

    for (const tc of cases) {
      const s = createRaceState({ config: { barrierRestitution: tc.eOverride } });
      let rs = enterRacing(s, R06_DT);
      const player = rs.racers[0];
      r06PlaceOutward(player, 1, preSpeed); // right side, speed 16 outward

      rs = stepRace(rs, R06_DT, { accelerate: true });
      const r = rs.racers[0];
      const outwardNX = 1 * perpX;
      const outwardNZ = 1 * perpZ;

      if (tc.expectBounce) {
        assert.ok(r.speed > 0, `${tc.name}: speed ${r.speed.toFixed(4)} must be > 0`);
        assert.ok(r.speed < preSpeed, `${tc.name}: speed reduced, ${r.speed.toFixed(4)} < ${preSpeed}`);
        const rvx = r.speed * Math.sin(r.yaw);
        const rvz = r.speed * Math.cos(r.yaw);
        const dotInward = rvx * outwardNX + rvz * outwardNZ;
        assert.ok(dotInward < 0, `${tc.name}: velocity must point inward, dot=${dotInward.toFixed(6)}`);
        assert.strictEqual(r.lateralSpeed, 0, `${tc.name}: lateralSpeed cleared`);

        // e1-specific: reflected magnitude > 0 <= effective preimpact magnitude from no-barrier control
        if (tc.eOverride === 1) {
          const rvxR = r.speed * Math.sin(r.yaw);
          const rvzR = r.speed * Math.cos(r.yaw);
          const refMag = Math.sqrt(rvxR * rvxR + rvzR * rvzR);
          assert.ok(refMag > 0, `${tc.name}: reflected magnitude must be > 0`);
          assert.ok(refMag <= e1EffectiveMag, `${tc.name}: reflected ${refMag.toFixed(6)} <= effective preimpact ${e1EffectiveMag.toFixed(6)}`);
          const dotRef = rvxR * outwardNX + rvzR * outwardNZ;
          assert.ok(dotRef < 0, `${tc.name}: reflected velocity dot outward < 0`);
        }
      } else {
        // e0 fallback: speed exactly 0, yaw exactly projected, lateralSpeed exactly -0.5
        assert.strictEqual(r.speed, 0, `${tc.name}: speed must be exactly 0, got ${r.speed}`);
        assert.strictEqual(r.yaw, projectToTrack(r.x, r.z).yaw, `${tc.name}: yaw must match projection`);
        assert.strictEqual(r.lateralSpeed, -0.5, `${tc.name}: lateralSpeed must be exactly -0.5`);
      }
      assert.strictEqual(r.recoveryCount, 0, `${tc.name}: no recovery`);
      for (const key of ['x', 'z', 'yaw', 'speed', 'lateralSpeed', 'steer', 'progress']) {
        assert.ok(Number.isFinite(r[key]), `${tc.name}: ${key} finite`);
      }
      const fp = projectToTrack(r.x, r.z);
      assert.ok(fp.distance <= barrierBound + 0.5, `${tc.name}: position bounded`);
    }
  });

  // --- restitution pair equivalence: default .2 vs explicit .2; -2 vs 0 (clamp); 2 vs 1 (clamp) ---
  it('restitution pairs: default≡.2, -2≡0, 2≡1 with strict numeric equality', () => {
    const pairs = [
      { name: 'default-vs-.2', a: undefined, b: 0.2 },
      { name: '-2-vs-0', a: -2, b: 0 },
      { name: '2-vs-1', a: 2, b: 1 },
    ];

    for (const pair of pairs) {
      const resA = r06RunRestitution(pair.a);
      const resB = r06RunRestitution(pair.b);
      const keys = ['x', 'z', 'yaw', 'speed', 'lateralSpeed', 'dotVout'];
      for (const key of keys) {
        assert.strictEqual(resA[key], resB[key],
          `${pair.name}: ${key} must be identical, got ${resA[key]} vs ${resB[key]}`);
      }
    }
  });
});

// ============================================================================
describe('Exports', () => {
  it('all required exports exist and are correct types', () => {
    assert.strictEqual(typeof TRACK, 'object');
    assert.strictEqual(typeof DEFAULT_CONFIG, 'object');
    assert.strictEqual(typeof createRaceState, 'function');
    assert.strictEqual(typeof startRace, 'function');
    assert.strictEqual(typeof stepRace, 'function');
    assert.strictEqual(typeof togglePause, 'function');
    assert.strictEqual(typeof resetRace, 'function');
    assert.strictEqual(typeof projectToTrack, 'function');
    assert.strictEqual(typeof rankRacers, 'function');
    assert.strictEqual(typeof formatRaceTime, 'function');
  });
});
