import * as THREE from 'three';
import type { GeneratedPartMeta, PipelineResult, DrawingInput } from './types';
import type { HarnessSpec } from './harnessTypes';

const DEFAULT_TRUNK_COLORS = ['#1E293B', '#334155', '#2563EB', '#0F766E'];
const DEFAULT_BRANCH_COLORS = [
  '#3B82F6', // blue
  '#F59E0B', // amber
  '#10B981', // emerald
  '#EF4444', // red
  '#8B5CF6', // violet
  '#06B6D4', // cyan
  '#EAB308', // yellow
  '#EC4899', // pink
];

function createConnectorLabelTexture(code: string, label: string): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#3B82F6';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = 'bold 48px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(code.slice(0, 10), w / 2, 50);

  ctx.fillStyle = '#93C5FD';
  ctx.font = '600 22px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(label.slice(0, 18), w / 2, 92);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createCorrugatedBumpTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  for (let x = 0; x < size; x++) {
    const wave = Math.sin((x / size) * Math.PI * 16) * 0.5 + 0.5;
    const v = Math.round(90 + wave * 155);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, 0, 1, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 1);
  return tex;
}

function resolveColor(hint: string | undefined, fallback: string): string {
  if (!hint) return fallback;
  const lower = hint.trim().toLowerCase();
  const map: Record<string, string> = {
    black: '#2A313D',
    hitam: '#2A313D',
    red: '#EF4444',
    merah: '#EF4444',
    blue: '#3B82F6',
    biru: '#3B82F6',
    yellow: '#EAB308',
    kuning: '#EAB308',
    green: '#10B981',
    hijau: '#10B981',
    orange: '#F59E0B',
    oranye: '#F59E0B',
    white: '#CBD5E1',
    putih: '#CBD5E1',
    gray: '#64748B',
    grey: '#64748B',
    abu: '#64748B',
    purple: '#8B5CF6',
    ungu: '#8B5CF6',
    cyan: '#06B6D4',
    pink: '#EC4899',
    brown: '#B45309',
    coklat: '#B45309',
  };
  if (map[lower]) return map[lower];
  if (/^#[0-9a-f]{3,8}$/i.test(lower)) return hint.trim();
  return fallback;
}

function buildConnectorBlock(
  code: string,
  label: string,
  position: THREE.Vector3,
  direction: THREE.Vector3,
  accentHex: string,
  connectorIndex: number,
  revealAt: number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `Connector_${code.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  group.position.copy(position);

  // Align +Z of connector along outgoing wire direction
  const dir = direction.clone().normalize();
  if (dir.lengthSq() > 0.001) {
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    group.quaternion.copy(quat);
  }

  // Primary housing body
  const housingGeo = new THREE.BoxGeometry(0.28, 0.18, 0.34);
  const housingMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#252B36'),
    roughness: 0.45,
    metalness: 0.25,
    emissive: new THREE.Color('#000000'),
    emissiveIntensity: 0,
  });
  const housing = new THREE.Mesh(housingGeo, housingMat);
  housing.name = `${group.name}_Housing`;
  housing.castShadow = true;
  housing.receiveShadow = true;
  housing.userData = {
    origColor: '#252B36',
    origRoughness: 0.45,
    origMetalness: 0.25,
    basePosition: housing.position.clone(),
    explodeDir: new THREE.Vector3(0, 0, 0),
    harnessRole: 'connector',
    connectorCode: code,
    connectorIndex,
    revealStart: revealAt,
    revealEnd: Math.min(1, revealAt + 0.08),
  };
  group.add(housing);

  // Locking clip latch tab
  const latchGeo = new THREE.BoxGeometry(0.12, 0.05, 0.16);
  const latchMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(accentHex),
    roughness: 0.32,
    metalness: 0.45,
    emissive: new THREE.Color('#000000'),
    emissiveIntensity: 0,
  });
  const latch = new THREE.Mesh(latchGeo, latchMat);
  latch.name = `${group.name}_Latch`;
  latch.position.set(0, 0.115, -0.02);
  latch.castShadow = true;
  latch.userData = {
    origColor: accentHex,
    origRoughness: 0.32,
    origMetalness: 0.45,
    basePosition: latch.position.clone(),
    explodeDir: new THREE.Vector3(0, 0.18, 0),
    harnessRole: 'connector',
    connectorCode: code,
    connectorIndex,
    revealStart: revealAt,
    revealEnd: Math.min(1, revealAt + 0.08),
  };
  group.add(latch);

  // Boot collar connecting bundle to housing
  const bootGeo = new THREE.CylinderGeometry(0.068, 0.09, 0.14, 14);
  bootGeo.rotateX(Math.PI / 2);
  const bootMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#1A2029'),
    roughness: 0.72,
    metalness: 0.1,
  });
  const boot = new THREE.Mesh(bootGeo, bootMat);
  boot.name = `${group.name}_Boot`;
  boot.position.set(0, 0, -0.22);
  boot.userData = {
    origColor: '#1A2029',
    origRoughness: 0.72,
    origMetalness: 0.1,
    basePosition: boot.position.clone(),
    explodeDir: new THREE.Vector3(0, 0, -0.2),
    harnessRole: 'connector',
    connectorCode: code,
    connectorIndex,
    revealStart: revealAt,
    revealEnd: Math.min(1, revealAt + 0.08),
  };
  group.add(boot);

  // Crisp top label plate
  const labelTex = createConnectorLabelTexture(code, label);
  const labelGeo = new THREE.PlaneGeometry(0.48, 0.24);
  const labelMat = new THREE.MeshBasicMaterial({
    map: labelTex,
    side: THREE.DoubleSide,
    transparent: false,
  });
  const labelPlate = new THREE.Mesh(labelGeo, labelMat);
  labelPlate.name = `${group.name}_Label`;
  labelPlate.position.set(0, 0.28, 0);
  labelPlate.userData = {
    origColor: '#ffffff',
    isLabelPlate: true,
    basePosition: labelPlate.position.clone(),
    explodeDir: new THREE.Vector3(0, 0.35, 0),
    harnessRole: 'connectorLabel',
    connectorIndex,
    revealStart: revealAt,
    revealEnd: Math.min(1, revealAt + 0.08),
  };
  group.add(labelPlate);

  group.userData = {
    harnessRole: 'connectorGroup',
    connectorCode: code,
    connectorIndex,
    basePosition: group.position.clone(),
    explodeDir: dir.clone().multiplyScalar(0.65),
  };

  return group;
}

/**
 * Builds a structured 3D Wire Harness assembly in Three.js using
 * CatmullRomCurve3 + TubeGeometry, taping/corrugated rings, and labeled connector blocks.
 */
export function buildHarness3DModel(
  spec: HarnessSpec,
  input: DrawingInput,
  depthScale = 1,
): PipelineResult {
  const root = new THREE.Group();
  root.name = 'WireHarnessRoot';

  const trunkAssembly = new THREE.Group();
  trunkAssembly.name = 'TrunkAssembly';
  const branchAssembly = new THREE.Group();
  branchAssembly.name = 'BranchAssembly';
  const tapingAssembly = new THREE.Group();
  tapingAssembly.name = 'TapingAssembly';
  const connectorAssembly = new THREE.Group();
  connectorAssembly.name = 'ConnectorAssembly';

  root.add(trunkAssembly, branchAssembly, tapingAssembly, connectorAssembly);

  const corrugatedBump = createCorrugatedBumpTexture();
  const radiusMultiplier = THREE.MathUtils.clamp(0.75 + depthScale * 0.55, 0.7, 1.8);

  const trunkSegs =
    spec.trunkSegments.length > 0
      ? spec.trunkSegments
      : [{ id: 'T1', label: 'Trunk Utama', lengthMm: 500, colorHint: '#334155' }];

  const totalLengthMm = trunkSegs.reduce((sum, s) => sum + Math.max(40, s.lengthMm), 0);
  const worldSpanX = 4.2;
  const startX = -worldSpanX * 0.5;
  const trunkY = 1.25;
  const mmToWorld = worldSpanX / Math.max(100, totalLengthMm);

  const nodePositions = new Map<string, THREE.Vector3>();
  const parts: GeneratedPartMeta[] = [];
  const cameraFollowPoints: Array<[number, number, number]> = [];
  let vertexCount = 0;
  let triangleCount = 0;

  let cursorX = startX;
  const node0 = new THREE.Vector3(cursorX, trunkY, 0);
  nodePositions.set('N0', node0);
  nodePositions.set('START', node0);

  trunkSegs.forEach((seg, idx) => {
    const segLenWorld = Math.max(0.4, seg.lengthMm * mmToWorld);
    const nextX = cursorX + segLenWorld;
    const midX = (cursorX + nextX) * 0.5;
    const midZ = Math.sin(idx * 1.15) * 0.22;
    const endZ = Math.sin((idx + 1) * 0.85) * 0.1;

    const p0 = new THREE.Vector3(cursorX, trunkY, idx === 0 ? 0 : Math.sin(idx * 0.85) * 0.1);
    const p1 = new THREE.Vector3(midX, trunkY + (idx % 2 === 0 ? 0.04 : -0.03), midZ);
    const p2 = new THREE.Vector3(nextX, trunkY, endZ);

    const curve = new THREE.CatmullRomCurve3([p0, p1, p2]);
    const baseRadius = seg.bundleRadius ?? Math.min(0.11, 0.068 + (trunkSegs.length - idx) * 0.008);
    const radius = baseRadius * radiusMultiplier;
    const tubeGeo = new THREE.TubeGeometry(curve, 32, radius, 14, false);
    const totalIndices = tubeGeo.index ? tubeGeo.index.count : tubeGeo.attributes.position.count;

    const colorHex = resolveColor(
      seg.colorHint,
      DEFAULT_TRUNK_COLORS[idx % DEFAULT_TRUNK_COLORS.length],
    );
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      roughness: 0.52,
      metalness: 0.18,
      bumpMap: corrugatedBump,
      bumpScale: 0.014,
    });

    const mesh = new THREE.Mesh(tubeGeo, mat);
    mesh.name = `Trunk_${seg.id}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const revealStart = (idx / trunkSegs.length) * 0.45;
    const revealEnd = ((idx + 1) / trunkSegs.length) * 0.45;

    mesh.userData = {
      partId: seg.id,
      layerIndex: idx,
      origColor: colorHex,
      origRoughness: 0.52,
      origMetalness: 0.18,
      basePosition: mesh.position.clone(),
      explodeDir: new THREE.Vector3(0, 0.08 * (idx - trunkSegs.length / 2), 0),
      harnessRole: 'trunk',
      revealStart,
      revealEnd,
      totalIndices,
    };

    trunkAssembly.add(mesh);
    parts.push({
      id: seg.id,
      name: seg.label,
      layerIndex: idx,
      color: colorHex,
      explodeDir: [0, 0.08, 0],
    });

    vertexCount += tubeGeo.attributes.position.count;
    triangleCount += tubeGeo.index ? tubeGeo.index.count / 3 : tubeGeo.attributes.position.count / 3;

    // Register node aliases so external extractors can reference T1, N1, etc.
    nodePositions.set(seg.id, p2.clone());
    nodePositions.set(`N${idx + 1}`, p2.clone());
    nodePositions.set(`${seg.id}_END`, p2.clone());
    if (idx === 0) nodePositions.set(`${seg.id}_START`, p0.clone());

    // Sample corrugated taping collar bands along trunk ends
    const collarCount = Math.max(1, Math.min(3, Math.round(seg.lengthMm / 240)));
    for (let c = 0; c < collarCount; c++) {
      const u = (c + 0.5) / collarCount;
      const pt = curve.getPointAt(u);
      const tan = curve.getTangentAt(u).normalize();
      const ringGeo = new THREE.CylinderGeometry(radius * 1.18, radius * 1.18, 0.055, 16);
      const ringMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#111827'),
        roughness: 0.85,
        metalness: 0.08,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.name = `TrunkTape_${seg.id}_${c + 1}`;
      ring.position.copy(pt);
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan);
      ring.castShadow = true;
      ring.userData = {
        partId: seg.id,
        origColor: '#111827',
        origRoughness: 0.85,
        origMetalness: 0.08,
        basePosition: ring.position.clone(),
        explodeDir: new THREE.Vector3(0, 0.3, 0),
        harnessRole: 'taping',
        revealStart: revealStart + u * (revealEnd - revealStart),
        revealEnd: Math.min(1, revealStart + u * (revealEnd - revealStart) + 0.04),
      };
      tapingAssembly.add(ring);
      vertexCount += ringGeo.attributes.position.count;
      triangleCount += ringGeo.index ? ringGeo.index.count / 3 : ringGeo.attributes.position.count / 3;
    }

    cameraFollowPoints.push([p0.x, p0.y, p0.z]);
    if (idx === trunkSegs.length - 1) {
      cameraFollowPoints.push([p2.x, p2.y, p2.z]);
      nodePositions.set('END', p2.clone());
    }

    cursorX = nextX;
  });

  // Lookup connectors by code for matching branch endpoints
  const connectorByCode = new Map(spec.connectors.map((c) => [c.code, c]));
  const placedConnectorCodes = new Set<string>();

  const branchCount = Math.max(1, spec.branches.length);
  spec.branches.forEach((br, idx) => {
    // Resolve start position from nodeId or evenly distribute along trunk span
    let origin = nodePositions.get(br.fromNodeId);
    if (!origin) {
      const frac = branchCount === 1 ? 0.5 : idx / (branchCount - 1);
      origin = new THREE.Vector3(
        THREE.MathUtils.lerp(startX + 0.3, startX + worldSpanX - 0.3, frac),
        trunkY,
        0,
      );
    }

    const angleRad = THREE.MathUtils.degToRad(br.angleDeg || (idx % 2 === 0 ? 45 : -45));
    const branchLenWorld = THREE.MathUtils.clamp(br.lengthMm * mmToWorld * 1.15, 0.65, 1.85);

    const connInfo = br.connectorCode ? connectorByCode.get(br.connectorCode) : undefined;
    // Spread branches gracefully in 3D space (Z & Y offsets) so nothing overlaps
    const sideDirZ =
      connInfo?.side === 'top'
        ? 0.25
        : connInfo?.side === 'bottom'
          ? -0.25
          : idx % 2 === 0
            ? 1
            : -1;
    const yOffset = Math.sin(angleRad) * branchLenWorld * 0.52;
    const zOffset = Math.cos(angleRad * 0.6) * branchLenWorld * 0.65 * sideDirZ;
    const xDrift = Math.cos(angleRad) * branchLenWorld * 0.36 * (connInfo?.side === 'left' ? -1 : 1);

    const endPt = new THREE.Vector3(
      origin.x + xDrift,
      Math.max(0.28, origin.y + yOffset),
      origin.z + zOffset,
    );
    const ctrl1 = origin
      .clone()
      .lerp(endPt, 0.35)
      .add(new THREE.Vector3(xDrift * 0.2, yOffset * 0.15, zOffset * 0.1));
    const ctrl2 = origin
      .clone()
      .lerp(endPt, 0.72)
      .add(new THREE.Vector3(0, yOffset * 0.08, zOffset * 0.08));

    const curve = new THREE.CatmullRomCurve3([origin.clone(), ctrl1, ctrl2, endPt]);
    const radius = (br.bundleRadius ?? 0.042) * radiusMultiplier;
    const tubeGeo = new THREE.TubeGeometry(curve, 28, radius, 12, false);
    const totalIndices = tubeGeo.index ? tubeGeo.index.count : tubeGeo.attributes.position.count;

    const colorHex = resolveColor(
      br.colorHint,
      DEFAULT_BRANCH_COLORS[idx % DEFAULT_BRANCH_COLORS.length],
    );
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      roughness: 0.38,
      metalness: 0.22,
    });

    const mesh = new THREE.Mesh(tubeGeo, mat);
    mesh.name = `Branch_${br.id}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const revealStart = 0.35 + (idx / branchCount) * 0.4;
    const revealEnd = Math.min(0.92, revealStart + 0.18);

    const explodeVec = endPt.clone().sub(origin).normalize().multiplyScalar(0.85);
    mesh.userData = {
      partId: br.id,
      connectorCode: br.connectorCode || br.toNodeId || '',
      layerIndex: trunkSegs.length + idx,
      origColor: colorHex,
      origRoughness: 0.38,
      origMetalness: 0.22,
      basePosition: mesh.position.clone(),
      explodeDir: explodeVec,
      harnessRole: 'branch',
      revealStart,
      revealEnd,
      totalIndices,
    };

    branchAssembly.add(mesh);
    parts.push({
      id: br.id,
      name: `${br.id}${br.connectorCode ? ` → ${br.connectorCode}` : ''}`,
      layerIndex: trunkSegs.length + idx,
      color: colorHex,
      explodeDir: [explodeVec.x, explodeVec.y, explodeVec.z],
    });

    vertexCount += tubeGeo.attributes.position.count;
    triangleCount += tubeGeo.index ? tubeGeo.index.count / 3 : tubeGeo.attributes.position.count / 3;

    // Taping / corrugated ring bands along branch at tapingMarkersMm
    const markers = Array.isArray(br.tapingMarkersMm) ? br.tapingMarkersMm : [];
    markers.forEach((mm, mIdx) => {
      const u = THREE.MathUtils.clamp(mm / Math.max(1, br.lengthMm), 0.12, 0.88);
      const pt = curve.getPointAt(u);
      const tan = curve.getTangentAt(u).normalize();
      const ringGeo = new THREE.TorusGeometry(radius * 1.24, radius * 0.32, 8, 16);
      const ringMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#0F172A'),
        roughness: 0.78,
        metalness: 0.12,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.name = `TapeRing_${br.id}_${mIdx + 1}`;
      ring.position.copy(pt);
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tan);
      ring.castShadow = true;
      ring.userData = {
        partId: br.id,
        origColor: '#0F172A',
        origRoughness: 0.78,
        origMetalness: 0.12,
        basePosition: ring.position.clone(),
        explodeDir: explodeVec.clone().multiplyScalar(1.15),
        harnessRole: 'taping',
        revealStart: revealStart + u * (revealEnd - revealStart),
        revealEnd: Math.min(1, revealStart + u * (revealEnd - revealStart) + 0.05),
      };
      tapingAssembly.add(ring);
      vertexCount += ringGeo.attributes.position.count;
      triangleCount += ringGeo.index ? ringGeo.index.count / 3 : ringGeo.attributes.position.count / 3;
    });

    // Connector block at branch tip
    const code = br.connectorCode || br.toNodeId || `CN-${idx + 1}`;
    const label = connInfo?.label || `Konektor ${code}`;
    const endTangent = curve.getTangentAt(1);
    const connGroup = buildConnectorBlock(
      code,
      label,
      endPt,
      endTangent,
      colorHex,
      idx,
      Math.min(0.92, revealEnd),
    );
    connectorAssembly.add(connGroup);
    placedConnectorCodes.add(code);
  });

  // Ensure any standalone main-end connectors in spec.connectors are also placed
  spec.connectors.forEach((conn, idx) => {
    if (placedConnectorCodes.has(conn.code)) return;
    const isLeft = conn.side === 'left';
    const pos = isLeft ? nodePositions.get('START')! : nodePositions.get('END')!;
    const dir = new THREE.Vector3(isLeft ? -1 : 1, 0, 0);
    const connGroup = buildConnectorBlock(
      conn.code,
      conn.label,
      pos.clone().add(dir.clone().multiplyScalar(0.18)),
      dir,
      isLeft ? '#3B82F6' : '#10B981',
      spec.branches.length + idx,
      isLeft ? 0.02 : 0.45,
    );
    connectorAssembly.add(connGroup);
  });

  // Store camera follow curve waypoints cleanly on root userData
  root.userData = {
    isHarness: true,
    harnessSpec: spec,
    cameraFollowPoints,
  };

  return {
    group: root,
    parts,
    sourceName: input.fileName,
    format: input.format,
    adapterId: spec.extractionMode === 'external_api' ? 'harness-api' : 'harness-heuristic',
    adapterName:
      spec.extractionMode === 'external_api'
        ? 'Wire Harness Extractor API'
        : 'Wire Harness Heuristic 3D',
    vertexCount,
    triangleCount: Math.round(triangleCount),
    warnings: spec.message ? [spec.message] : [],
  };
}
