// kart-visuals.mjs — A07-kart-visuals atom
// Reusable detailed six-kart visual fleet with bounded pose animation.
// Single export: createKartFleet(racers)
import * as THREE from 'three';

// --- constants ---

const GROUND_Y = 0;
const WHEEL_RADIUS = 0.22;
const MAX_STEER_ANGLE = 0.5;          // ~28.6°
const MAX_LEAN_ANGLE = 0.12;          // ~6.9°
const LEAN_FACTOR = 0.01;
const MAX_DT = 0.1;
const PLAYER_BODY_COLOR = '#FFBF00';  // amber
const REQUIRED_COUNT = 6;

// --- helpers ---

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function isHexColorString(c) {
  if (typeof c !== 'string') return false;
  return /^#[0-9a-fA-F]{3}$/.test(c) || /^#[0-9a-fA-F]{6}$/.test(c);
}

// --- main factory ---

export function createKartFleet(racers) {
  // ======== 1. Validate racers ========
  if (!Array.isArray(racers) || racers.length !== REQUIRED_COUNT) {
    throw new TypeError('racers must be an array of exactly 6');
  }

  const seenIds = new Set();
  let playerCount = 0;

  for (let i = 0; i < REQUIRED_COUNT; i++) {
    const r = racers[i];
    if (!r || typeof r !== 'object') {
      throw new TypeError(`racers[${i}] must be a non-null object`);
    }
    if (typeof r.id !== 'string' || r.id.trim().length === 0) {
      throw new TypeError(`racers[${i}].id must be a nonempty string`);
    }
    if (seenIds.has(r.id)) {
      throw new Error(`Duplicate racer id: ${r.id}`);
    }
    seenIds.add(r.id);

    if (r.isPlayer === true) playerCount++;

    // Validate color: must be nonempty hex string accepted by THREE.Color
    if (!isHexColorString(r.color)) {
      throw new TypeError(`racers[${i}].color must be a valid nonempty hex color string (e.g. "#FF4444")`);
    }

    // Validate pose fields
    if (!Number.isFinite(r.x))    throw new TypeError(`racers[${i}].x must be finite`);
    if (!Number.isFinite(r.z))    throw new TypeError(`racers[${i}].z must be finite`);
    if (!Number.isFinite(r.yaw))  throw new TypeError(`racers[${i}].yaw must be finite`);
    if (!Number.isFinite(r.speed))throw new TypeError(`racers[${i}].speed must be finite`);
    if (!Number.isFinite(r.steer))throw new TypeError(`racers[${i}].steer must be finite`);
  }

  if (playerCount !== 1) {
    throw new Error(`Exactly one player racer required (isPlayer===true), found ${playerCount}`);
  }

  // ======== 2. Resource tracking ========
  const ownedGeometries = new Set();
  const ownedMaterials = new Set();

  function trackGeom(g) { ownedGeometries.add(g); return g; }
  function trackMat(m)  { ownedMaterials.add(m); return m; }

  // ======== 3. Shared geometries ========
  const chassisGeom       = trackGeom(new THREE.BoxGeometry(0.9, 0.28, 1.6));
  const noseGeom          = trackGeom(new THREE.BoxGeometry(0.7, 0.18, 0.35));
  const sidePodGeom       = trackGeom(new THREE.BoxGeometry(0.12, 0.2, 1.2));
  const bumperGeom        = trackGeom(new THREE.BoxGeometry(0.75, 0.12, 0.12));
  const seatGeom          = trackGeom(new THREE.BoxGeometry(0.5, 0.1, 0.45));
  const seatBackGeom      = trackGeom(new THREE.BoxGeometry(0.5, 0.4, 0.08));
  const steeringColGeom   = trackGeom(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 8));
  const steeringWheelGeom = trackGeom(new THREE.TorusGeometry(0.1, 0.02, 8, 12));
  const torsoGeom         = trackGeom(new THREE.BoxGeometry(0.3, 0.35, 0.22));
  const headGeom          = trackGeom(new THREE.SphereGeometry(0.1, 8, 6));
  const helmetGeom        = trackGeom(new THREE.SphereGeometry(0.12, 8, 6));
  const engineGeom        = trackGeom(new THREE.BoxGeometry(0.5, 0.25, 0.35));
  const exhaustGeom       = trackGeom(new THREE.CylinderGeometry(0.04, 0.05, 0.25, 8));
  const axleGeom          = trackGeom(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 8));
  const wheelGeom         = trackGeom(new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.16, 16));

  // ======== 4. Shared neutral/accent materials ========
  const wheelMat     = trackMat(new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.8,  metalness: 0.2 }));
  const axleMat      = trackMat(new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.6,  metalness: 0.5 }));
  const seatMat      = trackMat(new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9,  metalness: 0.1 }));
  const exhaustMat   = trackMat(new THREE.MeshStandardMaterial({ color: 0x666666, roughness: 0.4,  metalness: 0.7 }));
  const engineMat    = trackMat(new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.5,  metalness: 0.6 }));
  const columnMat    = trackMat(new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.3,  metalness: 0.8 }));
  const torsoMat     = trackMat(new THREE.MeshStandardMaterial({ color: 0xcc3333, roughness: 0.7,  metalness: 0.1 }));
  const headMat      = trackMat(new THREE.MeshStandardMaterial({ color: 0xffcc99, roughness: 0.8,  metalness: 0.05 }));
  const helmetMat    = trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5,  metalness: 0.2 }));

  // ======== 5. Build fleet ========
  const fleetGroup = new THREE.Group();
  fleetGroup.name = 'kartFleet';

  const kartMap   = new Map();   // id → kart root Group
  const pivotMap  = new Map();   // id → { fl, fr }
  const wheelMap  = new Map();   // id → { fl, fr, rl, rr }
  const bodyMap   = new Map();   // id → bodyGroup
  const idList    = [];          // original id order for ownership checks

  for (let i = 0; i < REQUIRED_COUNT; i++) {
    const racer     = racers[i];
    const isPlayer  = racer.isPlayer === true;
    const bodyHex   = isPlayer ? PLAYER_BODY_COLOR : racer.color;

    // Per-kart body materials
    const bodyColor = new THREE.Color(bodyHex);
    const bodyMat   = trackMat(new THREE.MeshStandardMaterial({ color: bodyColor,                       roughness: 0.35, metalness: 0.15 }));
    const accentMat = trackMat(new THREE.MeshStandardMaterial({ color: bodyColor.clone().multiplyScalar(0.55), roughness: 0.40, metalness: 0.20 }));

    // --- kart root ---
    const kartRoot = new THREE.Group();
    kartRoot.name = `kart-${racer.id}`;
    kartRoot.position.set(racer.x, GROUND_Y, racer.z);
    kartRoot.rotation.y = racer.yaw;

    // --- body group (receives lean) ---
    const bodyGroup = new THREE.Group();
    bodyGroup.name = `body-${racer.id}`;

    // Chassis
    const chassis = new THREE.Mesh(chassisGeom, bodyMat);
    chassis.name = 'chassis';
    chassis.position.set(0, 0.44, 0);
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    bodyGroup.add(chassis);

    // Nose
    const nose = new THREE.Mesh(noseGeom, bodyMat);
    nose.name = 'nose';
    nose.position.set(0, 0.33, 0.94);
    nose.castShadow = true;
    bodyGroup.add(nose);

    // Side pods
    const sidePodL = new THREE.Mesh(sidePodGeom, accentMat);
    sidePodL.name = 'sidePodL';
    sidePodL.position.set(-0.50, 0.36, 0.1);
    sidePodL.castShadow = true;
    bodyGroup.add(sidePodL);

    const sidePodR = new THREE.Mesh(sidePodGeom, accentMat);
    sidePodR.name = 'sidePodR';
    sidePodR.position.set(0.50, 0.36, 0.1);
    sidePodR.castShadow = true;
    bodyGroup.add(sidePodR);

    // Front bumper
    const frontBumper = new THREE.Mesh(bumperGeom, accentMat);
    frontBumper.name = 'frontBumper';
    frontBumper.position.set(0, 0.28, 1.10);
    frontBumper.castShadow = true;
    bodyGroup.add(frontBumper);

    // Rear bumper
    const rearBumper = new THREE.Mesh(bumperGeom, accentMat);
    rearBumper.name = 'rearBumper';
    rearBumper.position.set(0, 0.28, -1.10);
    rearBumper.castShadow = true;
    bodyGroup.add(rearBumper);

    // Seat
    const seat = new THREE.Mesh(seatGeom, seatMat);
    seat.name = 'seat';
    seat.position.set(0, 0.66, -0.15);
    seat.castShadow = true;
    bodyGroup.add(seat);

    // Seat back
    const seatBack = new THREE.Mesh(seatBackGeom, seatMat);
    seatBack.name = 'seatBack';
    seatBack.position.set(0, 0.90, -0.35);
    seatBack.castShadow = true;
    bodyGroup.add(seatBack);

    // Steering column
    const steeringCol = new THREE.Mesh(steeringColGeom, columnMat);
    steeringCol.name = 'steeringColumn';
    steeringCol.position.set(0, 0.70, 0.35);
    steeringCol.castShadow = true;
    bodyGroup.add(steeringCol);

    // Steering wheel
    const steeringWheel = new THREE.Mesh(steeringWheelGeom, columnMat);
    steeringWheel.name = 'steeringWheel';
    steeringWheel.position.set(0, 0.92, 0.35);
    steeringWheel.rotation.x = Math.PI / 2;
    steeringWheel.castShadow = true;
    bodyGroup.add(steeringWheel);

    // Driver torso
    const driverTorso = new THREE.Mesh(torsoGeom, torsoMat);
    driverTorso.name = 'driverTorso';
    driverTorso.position.set(0, 0.95, -0.08);
    driverTorso.castShadow = true;
    bodyGroup.add(driverTorso);

    // Driver head
    const driverHead = new THREE.Mesh(headGeom, headMat);
    driverHead.name = 'driverHead';
    driverHead.position.set(0, 1.22, -0.06);
    driverHead.castShadow = true;
    bodyGroup.add(driverHead);

    // Helmet
    const helmet = new THREE.Mesh(helmetGeom, helmetMat);
    helmet.name = 'helmet';
    helmet.position.set(0, 1.28, -0.06);
    helmet.castShadow = true;
    bodyGroup.add(helmet);

    // Engine block
    const engineBlock = new THREE.Mesh(engineGeom, engineMat);
    engineBlock.name = 'engineBlock';
    engineBlock.position.set(0, 0.52, -0.75);
    engineBlock.castShadow = true;
    bodyGroup.add(engineBlock);

    // Exhaust pipes (two)
    const exhaustL = new THREE.Mesh(exhaustGeom, exhaustMat);
    exhaustL.name = 'exhaustL';
    exhaustL.position.set(-0.15, 0.32, -0.95);
    exhaustL.castShadow = true;
    bodyGroup.add(exhaustL);

    const exhaustR = new THREE.Mesh(exhaustGeom, exhaustMat);
    exhaustR.name = 'exhaustR';
    exhaustR.position.set(0.15, 0.32, -0.95);
    exhaustR.castShadow = true;
    bodyGroup.add(exhaustR);

    // --- Axles (on kartRoot, do not lean) ---
    const rearAxle = new THREE.Mesh(axleGeom, axleMat);
    rearAxle.name = 'rearAxle';
    rearAxle.position.set(0, 0.22, -0.55);
    rearAxle.rotation.z = Math.PI / 2;
    rearAxle.castShadow = true;
    kartRoot.add(rearAxle);

    const frontAxle = new THREE.Mesh(axleGeom, axleMat);
    frontAxle.name = 'frontAxle';
    frontAxle.position.set(0, 0.22, 0.55);
    frontAxle.rotation.z = Math.PI / 2;
    frontAxle.castShadow = true;
    kartRoot.add(frontAxle);

    // --- Front wheel steering pivots ---
    const flPivot = new THREE.Group();
    flPivot.name = `flPivot-${racer.id}`;
    flPivot.position.set(-0.45, 0.22, 0.55);

    const frPivot = new THREE.Group();
    frPivot.name = `frPivot-${racer.id}`;
    frPivot.position.set(0.45, 0.22, 0.55);

    // --- Front wheel mounts (rotation.z=-PI/2 maps cylinder Y → kart local X) ---
    const flMount = new THREE.Group();
    flMount.name = 'flMount';
    flMount.rotation.z = -Math.PI / 2;
    flPivot.add(flMount);

    const frMount = new THREE.Group();
    frMount.name = 'frMount';
    frMount.rotation.z = -Math.PI / 2;
    frPivot.add(frMount);

    // Front-left wheel (identity orientation under mount)
    const flWheel = new THREE.Mesh(wheelGeom, wheelMat);
    flWheel.name = 'flWheel';
    flWheel.castShadow = true;
    flWheel.receiveShadow = true;
    flMount.add(flWheel);

    // Front-right wheel
    const frWheel = new THREE.Mesh(wheelGeom, wheelMat);
    frWheel.name = 'frWheel';
    frWheel.castShadow = true;
    frWheel.receiveShadow = true;
    frMount.add(frWheel);

    // --- Rear wheel mounts ---
    const rlMount = new THREE.Group();
    rlMount.name = 'rlMount';
    rlMount.position.set(-0.45, 0.22, -0.55);
    rlMount.rotation.z = -Math.PI / 2;
    kartRoot.add(rlMount);

    const rrMount = new THREE.Group();
    rrMount.name = 'rrMount';
    rrMount.position.set(0.45, 0.22, -0.55);
    rrMount.rotation.z = -Math.PI / 2;
    kartRoot.add(rrMount);

    // Rear-left wheel (identity orientation under mount)
    const rlWheel = new THREE.Mesh(wheelGeom, wheelMat);
    rlWheel.name = 'rlWheel';
    rlWheel.castShadow = true;
    rlWheel.receiveShadow = true;
    rlMount.add(rlWheel);

    // Rear-right wheel
    const rrWheel = new THREE.Mesh(wheelGeom, wheelMat);
    rrWheel.name = 'rrWheel';
    rrWheel.castShadow = true;
    rrWheel.receiveShadow = true;
    rrMount.add(rrWheel);

    // --- Assemble ---
    kartRoot.add(bodyGroup);
    kartRoot.add(flPivot);
    kartRoot.add(frPivot);
    fleetGroup.add(kartRoot);

    // --- Store records ---
    kartMap.set(racer.id, kartRoot);
    pivotMap.set(racer.id, { fl: flPivot, fr: frPivot });
    wheelMap.set(racer.id, { fl: flWheel, fr: frWheel, rl: rlWheel, rr: rrWheel });
    bodyMap.set(racer.id, bodyGroup);
    idList.push(racer.id);
  }

  // ======== 6. Lifecycle ========
  let disposed = false;

  // --- update ---
  function update(nextRacers, frameSeconds) {
    if (disposed) {
      throw new Error('Cannot call update after dispose');
    }

    // Validate frameSeconds
    if (typeof frameSeconds !== 'number' || !Number.isFinite(frameSeconds)) {
      throw new TypeError('frameSeconds must be a finite number');
    }
    const dt = frameSeconds < 0 ? 0 : (frameSeconds > MAX_DT ? MAX_DT : frameSeconds);

    // Validate nextRacers
    if (!Array.isArray(nextRacers) || nextRacers.length !== REQUIRED_COUNT) {
      throw new TypeError('nextRacers must be an array of exactly 6');
    }

    // --- First validation pass: fields ---
    for (let i = 0; i < REQUIRED_COUNT; i++) {
      const r = nextRacers[i];
      if (!r || typeof r !== 'object') {
        throw new TypeError(`nextRacers[${i}] must be a non-null object`);
      }
      if (typeof r.id !== 'string' || r.id.trim().length === 0) {
        throw new TypeError(`nextRacers[${i}].id must be a nonempty string`);
      }
      if (!Number.isFinite(r.x))    throw new TypeError(`nextRacers[${i}].x must be finite`);
      if (!Number.isFinite(r.z))    throw new TypeError(`nextRacers[${i}].z must be finite`);
      if (!Number.isFinite(r.yaw))  throw new TypeError(`nextRacers[${i}].yaw must be finite`);
      if (!Number.isFinite(r.speed))throw new TypeError(`nextRacers[${i}].speed must be finite`);
      if (!Number.isFinite(r.steer))throw new TypeError(`nextRacers[${i}].steer must be finite`);
    }

    // --- Duplicate check (nested loops, no Set allocation) ---
    for (let i = 0; i < REQUIRED_COUNT - 1; i++) {
      for (let j = i + 1; j < REQUIRED_COUNT; j++) {
        if (nextRacers[i].id === nextRacers[j].id) {
          throw new Error(`Duplicate racer id in update: ${nextRacers[i].id}`);
        }
      }
    }

    // --- Verify all original IDs present ---
    for (let i = 0; i < REQUIRED_COUNT; i++) {
      let found = false;
      for (let j = 0; j < REQUIRED_COUNT; j++) {
        if (idList[i] === nextRacers[j].id) { found = true; break; }
      }
      if (!found) {
        throw new Error(`Missing racer id in update: ${idList[i]}`);
      }
    }

    // --- Application pass ---
    for (let i = 0; i < REQUIRED_COUNT; i++) {
      const r      = nextRacers[i];
      const root   = kartMap.get(r.id);
      const pivots = pivotMap.get(r.id);
      const wheels = wheelMap.get(r.id);
      const bodyG  = bodyMap.get(r.id);

      // Position & orientation
      root.position.set(r.x, GROUND_Y, r.z);
      root.rotation.y = r.yaw;

      // Steering (always applied — absolute angle)
      const steer = clamp(r.steer, -1, 1);
      const steerAngle = steer * MAX_STEER_ANGLE;
      pivots.fl.rotation.y = steerAngle;
      pivots.fr.rotation.y = steerAngle;

      if (dt > 0) {
        // Wheel spin: accumulate rotation.y (correct local axis after cylinder orientation)
        const spinDelta = r.speed * dt / WHEEL_RADIUS;
        wheels.fl.rotation.y += spinDelta;
        wheels.fr.rotation.y += spinDelta;
        wheels.rl.rotation.y += spinDelta;
        wheels.rr.rotation.y += spinDelta;

        // Body lean
        const rawLean = steer * r.speed * LEAN_FACTOR;
        bodyG.rotation.z = clamp(rawLean, -MAX_LEAN_ANGLE, MAX_LEAN_ANGLE);
      } else {
        // dt=0: no spin accumulation, no lean
        bodyG.rotation.z = 0;
      }
    }
  }

  // --- dispose (idempotent) ---
  function dispose() {
    if (disposed) return;   // already disposed — no-op
    disposed = true;

    for (const g of ownedGeometries) {
      g.dispose();
    }
    ownedGeometries.clear();

    for (const m of ownedMaterials) {
      m.dispose();
    }
    ownedMaterials.clear();

    // Detach fleet group from scene if still attached
    if (fleetGroup.parent) {
      fleetGroup.parent.remove(fleetGroup);
    }
  }

  return { group: fleetGroup, update, dispose };
}
