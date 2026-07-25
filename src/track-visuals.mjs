// track-visuals.mjs — A06-track-visuals atom
// Procedural 3D closed racing circuit from TRACK waypoints.
// Three.js 0.185.1. No kart/camera/renderer. Deterministic, bounded, disposable.

import * as THREE from 'three';
import { TRACK } from './game-core.mjs';

// ---------------------------------------------------------------------------
// validation
// ---------------------------------------------------------------------------

function validateTRACK() {
  const wp = TRACK.waypoints;
  if (!Array.isArray(wp) || wp.length < 3) {
    throw new Error('TRACK.waypoints must be an array with at least 3 entries');
  }
  for (let i = 0; i < wp.length; i++) {
    const w = wp[i];
    if (typeof w.x !== 'number' || !Number.isFinite(w.x) ||
        typeof w.z !== 'number' || !Number.isFinite(w.z)) {
      throw new Error(`TRACK.waypoints[${i}] must have finite numeric x and z`);
    }
  }
  if (typeof TRACK.roadWidth !== 'number' || !Number.isFinite(TRACK.roadWidth) || TRACK.roadWidth <= 0) {
    throw new Error('TRACK.roadWidth must be a finite positive number');
  }
  const cp = TRACK.checkpointProgress;
  if (!Array.isArray(cp)) {
    throw new Error('TRACK.checkpointProgress must be an array');
  }
  for (let i = 0; i < cp.length; i++) {
    if (typeof cp[i] !== 'number' || !Number.isFinite(cp[i])) {
      throw new Error(`TRACK.checkpointProgress[${i}] must be a finite number`);
    }
  }
}

// ---------------------------------------------------------------------------
// geometry helpers
// ---------------------------------------------------------------------------

/** Compute a right-side join normal at each waypoint by averaging
 *  incoming/outgoing segment normals. Robust against near-opposite tangents. */
function computeJoinNormals(waypoints) {
  const n = waypoints.length;
  const normals = [];
  for (let i = 0; i < n; i++) {
    const prev = waypoints[(i - 1 + n) % n];
    const curr = waypoints[i];
    const next = waypoints[(i + 1) % n];

    const inDx = curr.x - prev.x;
    const inDz = curr.z - prev.z;
    const inLen = Math.sqrt(inDx * inDx + inDz * inDz) || 1;
    const outDx = next.x - curr.x;
    const outDz = next.z - curr.z;
    const outLen = Math.sqrt(outDx * outDx + outDz * outDz) || 1;

    // right normals: (dz, -dx)
    const inRx  =  inDz / inLen;
    const inRz  = -inDx / inLen;
    const outRx =  outDz / outLen;
    const outRz = -outDx / outLen;

    let rx = inRx + outRx;
    let rz = inRz + outRz;
    const rLen = Math.sqrt(rx * rx + rz * rz);

    if (rLen < 1e-9) {
      // tangents nearly opposite → fallback to either segment normal
      rx = inRx;
      rz = inRz;
    } else {
      rx /= rLen;
      rz /= rLen;
    }
    normals.push({ x: rx, z: rz });
  }
  return normals;
}

/**
 * Build a ribbon BufferGeometry along the closed waypoint loop.
 * @param {Array} waypoints  array of {x,z}
 * @param {Array} joinNormals  per-waypoint right-side normals {x,z}
 * @param {number} y  constant Y elevation
 * @param {number} halfNeg  negative edge offset from centre line (≤0)
 * @param {number} halfPos  positive edge offset from centre line (≥0)
 * @returns {THREE.BufferGeometry}
 */
function buildRibbonGeometry(waypoints, joinNormals, y, halfNeg, halfPos) {
  const n = waypoints.length;
  const positions = [];
  const indices = [];

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const p0 = waypoints[i];
    const p1 = waypoints[j];
    const n0 = joinNormals[i];
    const n1 = joinNormals[j];

    const base = i * 4;
    // v0  left start   = centre + halfNeg * normal0
    positions.push(p0.x + halfNeg * n0.x, y, p0.z + halfNeg * n0.z);
    // v1  right start  = centre + halfPos * normal0
    positions.push(p0.x + halfPos * n0.x, y, p0.z + halfPos * n0.z);
    // v2  left end     = centre + halfNeg * normal1
    positions.push(p1.x + halfNeg * n1.x, y, p1.z + halfNeg * n1.z);
    // v3  right end    = centre + halfPos * normal1
    positions.push(p1.x + halfPos * n1.x, y, p1.z + halfPos * n1.z);

    // triangles with +Y upward winding  (v0,v2,v1) (v2,v3,v1)
    indices.push(base, base + 2, base + 1);
    indices.push(base + 2, base + 3, base + 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  return geom;
}

// ---------------------------------------------------------------------------
// segment-length helper (public version – does not use private core data)
// ---------------------------------------------------------------------------

function computeSegmentLengths(waypoints) {
  const n = waypoints.length;
  const segs = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = waypoints[j].x - waypoints[i].x;
    const dz = waypoints[j].z - waypoints[i].z;
    const len = Math.sqrt(dx * dx + dz * dz);
    segs.push({ len, startCum: total });
    total += len;
  }
  return { segs, totalLen: total };
}

/** Progress [0,1) → position + tangent + segmentIndex.  */
function progressToPosTan(progress, waypoints, segData) {
  let p = progress % 1;
  if (p < 0) p += 1;
  const n = waypoints.length;
  for (let i = 0; i < n; i++) {
    const s = segData.segs[i];
    const startFrac = s.startCum / segData.totalLen;
    const endFrac = (s.startCum + s.len) / segData.totalLen;
    if (p >= startFrac && p < endFrac) {
      const t = (p - startFrac) / ((endFrac - startFrac) || 1);
      const j = (i + 1) % n;
      const dx = waypoints[j].x - waypoints[i].x;
      const dz = waypoints[j].z - waypoints[i].z;
      const invLen = 1 / (s.len || 1);
      return {
        x: waypoints[i].x + t * dx,
        z: waypoints[i].z + t * dz,
        tangentX: dx * invLen,
        tangentZ: dz * invLen,
        segmentIndex: i,
        t,
      };
    }
  }
  // fallback at last vertex
  const last = waypoints[n - 1];
  const dx0 = waypoints[0].x - last.x;
  const dz0 = waypoints[0].z - last.z;
  const len0 = Math.sqrt(dx0 * dx0 + dz0 * dz0) || 1;
  return { x: last.x, z: last.z, tangentX: dx0 / len0, tangentZ: dz0 / len0, segmentIndex: n - 1, t: 1 };
}

// ---------------------------------------------------------------------------
// main factory
// ---------------------------------------------------------------------------

export function createTrackVisuals() {
  // ----- validate ----------------------------------------------------------
  validateTRACK();

  const waypoints = TRACK.waypoints;
  const roadWidth = TRACK.roadWidth;
  const barrierMargin = TRACK.barrierMargin;
  const checkpoints = TRACK.checkpointProgress;
  const n = waypoints.length;

  const joinNormals = computeJoinNormals(waypoints);
  const segData = computeSegmentLengths(waypoints);

  // --- disposal registry ---
  const allGeometries = new Set();
  const allMaterials = new Set();
  const allInstancedMeshes = new Set();
  let disposed = false;

  // reusable scratch objects
  const _pos   = new THREE.Vector3();
  const _quat  = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _m4    = new THREE.Matrix4();

  // -----------------------------------------------------------------------
  // root group
  // -----------------------------------------------------------------------
  const group = new THREE.Group();
  group.name = 'trackVisuals';

  // Helper to register a newly-created geometry/material for disposal.
  function register(geometry, material) {
    if (geometry) allGeometries.add(geometry);
    if (material) {
      const mats = Array.isArray(material) ? material : [material];
      for (const m of mats) allMaterials.add(m);
    }
  }

  function createInstancedMesh(geometry, material, count) {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    allInstancedMeshes.add(mesh);
    return mesh;
  }

  try {
    // =====================================================================
    // terrain — large green horizontal plane
    // =====================================================================
    {
      const geom = new THREE.PlaneGeometry(500, 500);
      const mat  = new THREE.MeshStandardMaterial({ color: 0x3a7d2c, roughness: 0.95 });
      register(geom, mat);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = 'terrain';
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    // =====================================================================
    // road — closed ribbon at slight Y elevation
    // =====================================================================
    const roadY = 0.05;
    const roadGeom = buildRibbonGeometry(waypoints, joinNormals, roadY,
                                          -roadWidth / 2, roadWidth / 2);
    const roadMat   = new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.65 });
    register(roadGeom, roadMat);
    const road = new THREE.Mesh(roadGeom, roadMat);
    road.name = 'road';
    road.receiveShadow = true;
    group.add(road);

    // =====================================================================
    // shoulders — lighter ribbons outside road edges
    // =====================================================================
    const shoulderWidth = barrierMargin;                                 // 2
    const shoulderY = 0.03;
    const shoulderMat = new THREE.MeshStandardMaterial({ color: 0xb0b0b0, roughness: 0.85 });
    register(null, shoulderMat);

    const leftShoulderGeom = buildRibbonGeometry(waypoints, joinNormals, shoulderY,
                                                  -roadWidth / 2 - shoulderWidth,
                                                  -roadWidth / 2);
    register(leftShoulderGeom);
    const leftShoulder = new THREE.Mesh(leftShoulderGeom, shoulderMat);
    leftShoulder.name = 'leftShoulder';
    leftShoulder.receiveShadow = true;
    group.add(leftShoulder);

    const rightShoulderGeom = buildRibbonGeometry(waypoints, joinNormals, shoulderY,
                                                    roadWidth / 2,
                                                    roadWidth / 2 + shoulderWidth);
    register(rightShoulderGeom);
    const rightShoulder = new THREE.Mesh(rightShoulderGeom, shoulderMat);
    rightShoulder.name = 'rightShoulder';
    rightShoulder.receiveShadow = true;
    group.add(rightShoulder);

    // =====================================================================
    // curbs — alternating red/white blocks on both sides
    // =====================================================================
    const CURBS_PER_SEG = 4;
    const totalCurbs = CURBS_PER_SEG * n * 2;               // both sides
    const redCount   = Math.ceil(totalCurbs / 2);
    const whiteCount = Math.floor(totalCurbs / 2);

    const curbGeom = new THREE.BoxGeometry(1, 1, 1);
    const redCurbMat   = new THREE.MeshStandardMaterial({ color: 0xee3333, roughness: 0.35 });
    const whiteCurbMat = new THREE.MeshStandardMaterial({ color: 0xfdfdfd, roughness: 0.35 });
    register(curbGeom, redCurbMat);
    register(null, whiteCurbMat);

    const redCurbs   = createInstancedMesh(curbGeom, redCurbMat, redCount);
    const whiteCurbs = createInstancedMesh(curbGeom, whiteCurbMat, whiteCount);
    redCurbs.name   = 'redCurbs';
    whiteCurbs.name = 'whiteCurbs';
    redCurbs.castShadow   = true;
    whiteCurbs.castShadow = true;

    const curbLateral = 0.4;
    const curbHeight  = 0.18;
    const curbY = roadY + curbHeight / 2;
    let redIdx = 0;
    let whiteIdx = 0;

    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p0 = waypoints[i];
      const p1 = waypoints[j];
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const segLen = Math.sqrt(dx * dx + dz * dz) || 1;
      const yaw = Math.atan2(dx, dz);
      const longScale = (segLen / CURBS_PER_SEG) * 0.85;
      const n0 = joinNormals[i];
      const n1 = joinNormals[j];

      for (let k = 0; k < CURBS_PER_SEG; k++) {
        const t = (k + 0.5) / CURBS_PER_SEG;    // centre of sub-segment
        const cx = p0.x + t * dx;
        const cz = p0.z + t * dz;
        // interpolate join normal
        let nnx = n0.x + t * (n1.x - n0.x);
        let nnz = n0.z + t * (n1.z - n0.z);
        const nnLen = Math.sqrt(nnx * nnx + nnz * nnz) || 1;
        nnx /= nnLen;
        nnz /= nnLen;

        _quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        _scale.set(curbLateral, curbHeight, longScale);

        const parity = (i * CURBS_PER_SEG + k) % 2;

        // left curb
        _pos.set(cx - (roadWidth / 2) * nnx, curbY, cz - (roadWidth / 2) * nnz);
        _m4.compose(_pos, _quat, _scale);
        if (parity === 0) {
          redCurbs.setMatrixAt(redIdx++, _m4);
        } else {
          whiteCurbs.setMatrixAt(whiteIdx++, _m4);
        }

        // right curb — same parity as left
        _pos.set(cx + (roadWidth / 2) * nnx, curbY, cz + (roadWidth / 2) * nnz);
        _m4.compose(_pos, _quat, _scale);
        if (parity === 0) {
          redCurbs.setMatrixAt(redIdx++, _m4);
        } else {
          whiteCurbs.setMatrixAt(whiteIdx++, _m4);
        }
      }
    }
    redCurbs.instanceMatrix.needsUpdate   = true;
    whiteCurbs.instanceMatrix.needsUpdate = true;
    group.add(redCurbs);
    group.add(whiteCurbs);

    // =====================================================================
    // start / finish stripe — checker blocks at waypoint 0 tangent
    // =====================================================================
    {
      const wp0 = waypoints[0];
      const wp1 = waypoints[1];
      const tdx = wp1.x - wp0.x;
      const tdz = wp1.z - wp0.z;
      const tLen = Math.sqrt(tdx * tdx + tdz * tdz) || 1;
      const tx = tdx / tLen;
      const tz = tdz / tLen;
      const rnx = tz;          // right normal
      const rnz = -tx;
      const sfYaw = Math.atan2(tx, tz);

      const numRows = 8;
      const rowW = roadWidth / numRows;
      const blockH = 0.04;
      const blockD = 0.7;

      for (let r = 0; r < numRows; r++) {
        const offset = -roadWidth / 2 + (r + 0.5) * rowW;
        const color = r % 2 === 0 ? 0x111111 : 0xffffff;
        const sfGeom = new THREE.BoxGeometry(rowW * 0.88, blockH, blockD);
        const sfMat  = new THREE.MeshStandardMaterial({ color, roughness: 0.3 });
        register(sfGeom, sfMat);
        const block = new THREE.Mesh(sfGeom, sfMat);
        block.name = `startFinish_r${r}`;
        block.position.set(wp0.x + offset * rnx, 0.07, wp0.z + offset * rnz);
        block.rotation.y = sfYaw;
        block.receiveShadow = true;
        group.add(block);
      }
    }

    // =====================================================================
    // guardrail posts
    // =====================================================================
    const POST_HEIGHT = 0.9;
    const POST_RADIUS = 0.06;
    const guardrailOffset = roadWidth / 2 + barrierMargin;     // 10

    // collect post positions — waypoints and midpoints, both sides
    const leftPosts  = [];
    const rightPosts = [];
    for (let i = 0; i < n; i++) {
      const wp = waypoints[i];
      const jn = joinNormals[i];

      // waypoint post
      leftPosts.push({
        x: wp.x - guardrailOffset * jn.x, z: wp.z - guardrailOffset * jn.z,
      });
      rightPosts.push({
        x: wp.x + guardrailOffset * jn.x, z: wp.z + guardrailOffset * jn.z,
      });

      // midpoint post
      const j = (i + 1) % n;
      const midX = (wp.x + waypoints[j].x) / 2;
      const midZ = (wp.z + waypoints[j].z) / 2;
      let mnx = jn.x + joinNormals[j].x;
      let mnz = jn.z + joinNormals[j].z;
      const mnLen = Math.sqrt(mnx * mnx + mnz * mnz) || 1;
      mnx /= mnLen;
      mnz /= mnLen;
      leftPosts.push({
        x: midX - guardrailOffset * mnx, z: midZ - guardrailOffset * mnz,
      });
      rightPosts.push({
        x: midX + guardrailOffset * mnx, z: midZ + guardrailOffset * mnz,
      });
    }

    const totalPosts = leftPosts.length + rightPosts.length;
    const postGeom = new THREE.CylinderGeometry(POST_RADIUS, POST_RADIUS, POST_HEIGHT, 6);
    const postMat  = new THREE.MeshStandardMaterial({ color: 0x777777, roughness: 0.4, metalness: 0.75 });
    register(postGeom, postMat);
    const postsInstanced = createInstancedMesh(postGeom, postMat, totalPosts);
    postsInstanced.name = 'guardrailPosts';
    postsInstanced.castShadow = true;

    let postIdx = 0;
    _quat.identity();
    _scale.set(1, 1, 1);
    for (const posList of [leftPosts, rightPosts]) {
      for (const pp of posList) {
        _pos.set(pp.x, POST_HEIGHT / 2, pp.z);
        _m4.compose(_pos, _quat, _scale);
        postsInstanced.setMatrixAt(postIdx++, _m4);
      }
    }
    postsInstanced.instanceMatrix.needsUpdate = true;
    group.add(postsInstanced);

    // =====================================================================
    // guardrail beams
    // =====================================================================
    const BEAM_HEIGHT = 0.12;
    const BEAM_WIDTH  = 0.07;
    const beamGeom = new THREE.BoxGeometry(BEAM_WIDTH, BEAM_HEIGHT, 1);
    const beamMat  = new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.35, metalness: 0.8 });
    register(beamGeom, beamMat);

    const totalBeams = leftPosts.length + rightPosts.length;
    const beamsInstanced = createInstancedMesh(beamGeom, beamMat, totalBeams);
    beamsInstanced.name = 'guardrailBeams';
    beamsInstanced.castShadow = true;

    let beamIdx = 0;
    for (const posList of [leftPosts, rightPosts]) {
      const m = posList.length;
      for (let i = 0; i < m; i++) {
        const a = posList[i];
        const b = posList[(i + 1) % m];
        const bdx = b.x - a.x;
        const bdz = b.z - a.z;
        const bLen = Math.sqrt(bdx * bdx + bdz * bdz) || 1;
        const byaw = Math.atan2(bdx, bdz);
        _pos.set((a.x + b.x) / 2, POST_HEIGHT * 0.7, (a.z + b.z) / 2);
        _quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), byaw);
        _scale.set(1, 1, bLen);
        _m4.compose(_pos, _quat, _scale);
        beamsInstanced.setMatrixAt(beamIdx++, _m4);
      }
    }
    beamsInstanced.instanceMatrix.needsUpdate = true;
    group.add(beamsInstanced);

    // =====================================================================
    // directional arrow markers
    // =====================================================================
    {
      const arrowGeom = new THREE.ConeGeometry(0.55, 1.1, 4, 1);
      const arrowMat  = new THREE.MeshStandardMaterial({
        color: 0xffdd00, roughness: 0.3, emissive: 0x332200,
      });
      register(arrowGeom, arrowMat);
      const arrowsInstanced = createInstancedMesh(arrowGeom, arrowMat, n);
      arrowsInstanced.name = 'directionArrows';

      const tiltQuat = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0), Math.PI / 2,
      );

      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const p0 = waypoints[i];
        const p1 = waypoints[j];
        const midX = (p0.x + p1.x) / 2;
        const midZ = (p0.z + p1.z) / 2;
        const dx = p1.x - p0.x;
        const dz = p1.z - p0.z;
        const yaw = Math.atan2(dx, dz);

        _pos.set(midX, 0.22, midZ);
        _quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw).multiply(tiltQuat);
        _scale.set(1, 1, 1);
        _m4.compose(_pos, _quat, _scale);
        arrowsInstanced.setMatrixAt(i, _m4);
      }
      arrowsInstanced.instanceMatrix.needsUpdate = true;
      group.add(arrowsInstanced);
    }

    // =====================================================================
    // scenery — trees (trunk + crown), rocks, banners
    // =====================================================================
    const SCENERY_CLEARANCE = 6;
    const treeOffset = guardrailOffset + SCENERY_CLEARANCE;      // 16

    // -- trees --------------------------------------------------------
    const numTrees = n * 2;                                      // 24
    const trunkGeom = new THREE.CylinderGeometry(0.2, 0.35, 3, 6);
    const trunkMat  = new THREE.MeshStandardMaterial({ color: 0x8B4513, roughness: 0.8 });
    register(trunkGeom, trunkMat);
    const trunks = createInstancedMesh(trunkGeom, trunkMat, numTrees);
    trunks.name = 'treeTrunks';
    trunks.castShadow = true;

    const crownGeom = new THREE.ConeGeometry(1.5, 4, 8);
    const crownMat  = new THREE.MeshStandardMaterial({ color: 0x2d5a1e, roughness: 0.7 });
    register(crownGeom, crownMat);
    const crowns = createInstancedMesh(crownGeom, crownMat, numTrees);
    crowns.name = 'treeCrowns';
    crowns.castShadow = true;

    let treeIdx = 0;
    _quat.identity();
    for (let i = 0; i < n; i++) {
      const wp = waypoints[i];
      const jn = joinNormals[i];

      for (let side = -1; side <= 1; side += 2) {
        // deterministic positional variation
        const angle = i * 1.256 + side * 0.7;
        const tx = wp.x + side * treeOffset * jn.x + Math.cos(angle) * 2.5;
        const tz = wp.z + side * treeOffset * jn.z + Math.sin(angle) * 2.5;
        const trunkScale = 0.75 + (i % 3) * 0.12;

        _pos.set(tx, 1.5, tz);
        _scale.set(trunkScale, 1, trunkScale);
        _m4.compose(_pos, _quat, _scale);
        trunks.setMatrixAt(treeIdx, _m4);

        _pos.set(tx, 5, tz);
        const crownScale = 0.85 + (i % 4) * 0.08;
        _scale.set(crownScale, 1, crownScale);
        _m4.compose(_pos, _quat, _scale);
        crowns.setMatrixAt(treeIdx, _m4);

        treeIdx++;
      }
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    group.add(trunks);
    group.add(crowns);

    // -- rocks --------------------------------------------------------
    const numRocks = n * 2;                                      // 24
    const rockGeom = new THREE.IcosahedronGeometry(0.8, 1);
    const rockMat  = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.9 });
    register(rockGeom, rockMat);
    const rocks = createInstancedMesh(rockGeom, rockMat, numRocks);
    rocks.name = 'rocks';
    rocks.castShadow = true;
    rocks.receiveShadow = true;

    let rockIdx = 0;
    for (let i = 0; i < n; i++) {
      const wp = waypoints[i];
      const jn = joinNormals[i];
      for (let side = -1; side <= 1; side += 2) {
        const rOffset = treeOffset + 3 + (i % 3) * 1.5;
        const rx = wp.x + side * rOffset * jn.x + Math.cos(i * 2.1 + side) * 2;
        const rz = wp.z + side * rOffset * jn.z + Math.sin(i * 2.1 + side) * 2;
        _pos.set(rx, 0.4, rz);
        _quat.setFromEuler(new THREE.Euler(i * 0.7, i * 1.4, side * 0.5));
        _scale.set(
          0.6 + (i % 4) * 0.2,
          0.5 + ((i + 1) % 3) * 0.2,
          0.7 + ((i + 2) % 3) * 0.15,
        );
        _m4.compose(_pos, _quat, _scale);
        rocks.setMatrixAt(rockIdx++, _m4);
      }
    }
    rocks.instanceMatrix.needsUpdate = true;
    group.add(rocks);

    // -- banners at checkpoint positions -------------------------------
    const bannerGeom = new THREE.BoxGeometry(0.12, 2.2, 3);
    const bannerMat  = new THREE.MeshStandardMaterial({
      color: 0xff6600, roughness: 0.45, emissive: 0x220000,
    });
    register(bannerGeom, bannerMat);

    const numBanners = checkpoints.length * 2;                   // 8
    const banners = createInstancedMesh(bannerGeom, bannerMat, numBanners);
    banners.name = 'banners';
    banners.castShadow = true;

    let bannerIdx = 0;
    for (const cp of checkpoints) {
      const pt = progressToPosTan(cp, waypoints, segData);
      // join normal at that position (interpolate between segment ends)
      const s0 = joinNormals[pt.segmentIndex];
      const s1 = joinNormals[(pt.segmentIndex + 1) % n];
      const bnx = s0.x + pt.t * (s1.x - s0.x);
      const bnz = s0.z + pt.t * (s1.z - s0.z);
      const bnLen = Math.sqrt(bnx * bnx + bnz * bnz) || 1;
      const bnxn = bnx / bnLen;
      const bnzn = bnz / bnLen;
      const byaw = Math.atan2(pt.tangentX, pt.tangentZ);

      for (let side = -1; side <= 1; side += 2) {
        const bannerOffset = roadWidth / 2 + barrierMargin + 2;  // 12
        _pos.set(
          pt.x + side * bannerOffset * bnxn,
          1.1,
          pt.z + side * bannerOffset * bnzn,
        );
        _quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), byaw);
        _scale.set(1, 1, 1);
        _m4.compose(_pos, _quat, _scale);
        banners.setMatrixAt(bannerIdx++, _m4);
      }
    }
    banners.instanceMatrix.needsUpdate = true;
    group.add(banners);

    // =====================================================================
    // dispose — idempotent, unique resource disposal
    // =====================================================================
    function dispose() {
      if (disposed) return;
      disposed = true;

      // Dispose every InstancedMesh exactly once
      for (const im of allInstancedMeshes) {
        im.dispose();
      }
      allInstancedMeshes.clear();

      // Dispose remaining unique geometries and materials
      for (const g of allGeometries) g.dispose();
      for (const m of allMaterials) m.dispose();
      allGeometries.clear();
      allMaterials.clear();
    }

    // seal the returned object shape
    return Object.freeze({ group, dispose });

  } catch (err) {
    // best-effort cleanup of already-created resources before rethrow
    for (const im of allInstancedMeshes) {
      try { im.dispose(); } catch (_) { /* ignore */ }
    }
    for (const g of allGeometries) {
      try { g.dispose(); } catch (_) { /* ignore */ }
    }
    for (const m of allMaterials) {
      try { m.dispose(); } catch (_) { /* ignore */ }
    }
    throw err;
  }
}
