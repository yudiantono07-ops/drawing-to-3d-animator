import * as THREE from 'three';
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import { defaultDxfAdapter } from './dxfAdapter';
import type {
  DrawingInput,
  DrawingTo3DPipelineService,
  GeneratedPartMeta,
  PipelineOptions,
  PipelineProgress,
  PipelineResult,
} from './types';

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function normalizeColor(raw: THREE.Color | string | undefined, fallback: string): string {
  if (!raw) return fallback;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'none') return fallback;
    return trimmed;
  }
  return `#${raw.getHexString()}`;
}

/**
 * Local async SVG/DXF extrusion pipeline.
 * Yields between vector paths so the main UI thread stays responsive on complex drawings.
 */
export class LocalSvgExtrudeService implements DrawingTo3DPipelineService {
  readonly id = 'local-svg-extrude';
  readonly name = 'Local Vector Extrude (SVG / DXF)';
  readonly description = 'Mengekstrusi path SVG dan entitas DXF menjadi mesh 3D multi-lapis dengan bevel.';
  readonly supportedFormats = ['svg', 'dxf'] as const;
  readonly executionMode = 'async-local' as const;

  canHandle(input: DrawingInput): boolean {
    return input.format === 'svg' || input.format === 'dxf';
  }

  async generate(
    input: DrawingInput,
    options: PipelineOptions,
    onProgress?: (progress: PipelineProgress) => void,
    signal?: AbortSignal,
  ): Promise<PipelineResult> {
    const warnings: string[] = [];
    let svgText = input.textContent ?? '';

    if (input.format === 'dxf') {
      onProgress?.({ stage: 'Mengurai entitas CAD DXF melalui adapter', percent: 15 });
      const dxfResult = defaultDxfAdapter.parse(svgText);
      warnings.push(...dxfResult.warnings);
      svgText = dxfResult.svgMarkup;
      if (dxfResult.entities.length === 0) {
        throw new Error(
          dxfResult.warnings[0] || 'Tidak ditemukan geometri yang dapat diekstrusi pada file DXF.',
        );
      }
      await yieldFrame();
    }

    if (!svgText.trim()) {
      throw new Error('Konten SVG kosong.');
    }

    if (signal?.aborted) throw new Error('Proses dibatalkan.');

    onProgress?.({ stage: 'Mengurai kontur vektor & lubang', percent: 30 });
    const loader = new SVGLoader();
    const svgData = loader.parse(svgText);
    const paths = svgData.paths;

    if (!paths || paths.length === 0) {
      throw new Error('Tidak ada path vektor yang valid di dalam gambar.');
    }

    const rawGroup = new THREE.Group();
    rawGroup.name = 'DrawingModelRoot';

    // Measure SVG bounds in SVG units first so depth/bevel scale harmoniously
    const svgMeasureBox = new THREE.Box2();
    for (const p of paths) {
      for (const sp of p.subPaths) {
        const pts = sp.getPoints(16);
        for (const pt of pts) {
          svgMeasureBox.expandByPoint(pt);
        }
      }
    }
    const svgSize = new THREE.Vector2();
    svgMeasureBox.getSize(svgSize);
    const maxSpan = Math.max(svgSize.x, svgSize.y, 1);
    const worldScale = 3.2 / maxSpan;

    // Convert user depth/bevel (world units) back into SVG local units before scaling
    const baseDepthSvg = Math.max(0.05, options.depth) / worldScale;
    const bevelSvg = Math.max(0, options.bevelSize) / worldScale;

    const parts: GeneratedPartMeta[] = [];
    let vertexCount = 0;
    let triangleCount = 0;

    // Process each path into its own distinct sub-layer mesh for crisp Explode animations
    const total = paths.length;
    for (let pathIdx = 0; pathIdx < total; pathIdx++) {
      if (signal?.aborted) throw new Error('Proses dibatalkan.');

      const path = paths[pathIdx];
      const userData = path.userData as
        | { style?: Record<string, string | number | undefined>; node?: { id?: string } }
        | undefined;
      const userStyle = userData?.style ?? {};
      const fillOpacity = userStyle.fillOpacity !== undefined ? Number(userStyle.fillOpacity) : 1;
      const strokeOpacity =
        userStyle.strokeOpacity !== undefined ? Number(userStyle.strokeOpacity) : 1;
      const hasFill = userStyle.fill !== 'none' && fillOpacity > 0;
      const hasStroke =
        typeof userStyle.stroke === 'string' && userStyle.stroke !== 'none' && strokeOpacity > 0;

      const nodeId = userData?.node?.id || `Lapisan ${pathIdx + 1}`;
      // Subtle stepped depth per layer so overlapping SVG art has physical relief
      const layerDepthSvg = baseDepthSvg * (0.72 + (pathIdx % 4) * 0.14);

      if (hasFill) {
        const shapes = SVGLoader.createShapes(path);
        const colorHex = normalizeColor(path.color, '#60A5FA');
        for (let sIdx = 0; sIdx < shapes.length; sIdx++) {
          const shape = shapes[sIdx];
          const geom = new THREE.ExtrudeGeometry(shape, {
            depth: layerDepthSvg,
            bevelEnabled: bevelSvg > 0.0001,
            bevelThickness: bevelSvg * 0.65,
            bevelSize: bevelSvg * 0.45,
            bevelSegments: 2,
            curveSegments: 16,
          });
          // Flip Y to match Three.js right-handed upright space
          geom.scale(worldScale, -worldScale, worldScale);
          // Re-orient winding after negative Y scale by flipping indices / normals cleanly
          if (geom.index) {
            const arr = geom.index.array;
            for (let k = 0; k < arr.length; k += 3) {
              const tmp = arr[k + 1];
              arr[k + 1] = arr[k + 2];
              arr[k + 2] = tmp;
            }
            geom.index.needsUpdate = true;
          } else {
            const pos = geom.attributes.position;
            const uv = geom.attributes.uv;
            for (let k = 0; k < pos.count; k += 3) {
              for (let c = 0; c < 3; c++) {
                const v1 = pos.array[(k + 1) * 3 + c];
                pos.array[(k + 1) * 3 + c] = pos.array[(k + 2) * 3 + c];
                pos.array[(k + 2) * 3 + c] = v1;
              }
              if (uv) {
                for (let c = 0; c < 2; c++) {
                  const u1 = uv.array[(k + 1) * 2 + c];
                  uv.array[(k + 1) * 2 + c] = uv.array[(k + 2) * 2 + c];
                  uv.array[(k + 2) * 2 + c] = u1;
                }
              }
            }
            pos.needsUpdate = true;
            if (uv) uv.needsUpdate = true;
          }
          geom.computeVertexNormals();

          // Slight Z offset per layer prevents coplanar Z-fighting
          const zOffset = (pathIdx - (total - 1) * 0.5) * (options.depth * 0.08);
          geom.translate(0, 0, zOffset);

          // Vary roughness/metalness subtly by layer index for architectural richness
          const isAccent = pathIdx % 3 === 0;
          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(colorHex),
            roughness: isAccent ? 0.28 : 0.52,
            metalness: isAccent ? 0.65 : 0.22,
            side: THREE.DoubleSide,
          });

          const mesh = new THREE.Mesh(geom, mat);
          mesh.name = `${nodeId}_${sIdx + 1}`;
          mesh.castShadow = true;
          mesh.receiveShadow = true;

          const partMeta: GeneratedPartMeta = {
            id: `part_${pathIdx}_${sIdx}`,
            name: mesh.name,
            layerIndex: pathIdx,
            color: colorHex,
            explodeDir: [0, 0, 0],
          };

          mesh.userData = {
            partId: partMeta.id,
            layerIndex: pathIdx,
            origColor: colorHex,
            origRoughness: mat.roughness,
            origMetalness: mat.metalness,
            origOpacity: 1,
            basePosition: mesh.position.clone(),
            explodeDir: new THREE.Vector3(0, 0, 1),
          };

          rawGroup.add(mesh);
          parts.push(partMeta);

          const vCount = geom.attributes.position.count;
          vertexCount += vCount;
          triangleCount += geom.index ? geom.index.count / 3 : vCount / 3;
        }
      }

      if (hasStroke) {
        const strokeColor = normalizeColor(
          typeof userStyle.stroke === 'string' ? userStyle.stroke : undefined,
          '#CBD5E1',
        );
        const strokeWidthSvg = Math.max(0.8, Number(userStyle.strokeWidth) || 2);
        const strokeStyle = SVGLoader.getStrokeStyle(
          strokeWidthSvg,
          strokeColor,
          String(userStyle.strokeLineJoin || 'round'),
          String(userStyle.strokeLineCap || 'round'),
          4,
        );

        for (let spIdx = 0; spIdx < path.subPaths.length; spIdx++) {
          const subPath = path.subPaths[spIdx];
          const points = subPath.getPoints(16);
          if (points.length < 2) continue;
          const strokeGeom = SVGLoader.pointsToStroke(points, strokeStyle);
          if (!strokeGeom) continue;

          // Extrude ribbon slightly into Z so strokes read as crisp CAD rails
          strokeGeom.scale(worldScale, -worldScale, worldScale);
          const zShift = (pathIdx - (total - 1) * 0.5) * (options.depth * 0.08) + options.depth * 0.42;
          strokeGeom.translate(0, 0, zShift);
          strokeGeom.computeVertexNormals();

          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(strokeColor),
            roughness: 0.35,
            metalness: 0.5,
            side: THREE.DoubleSide,
          });

          const mesh = new THREE.Mesh(strokeGeom, mat);
          mesh.name = `${nodeId}_stroke_${spIdx + 1}`;
          mesh.castShadow = true;
          mesh.receiveShadow = true;

          const partMeta: GeneratedPartMeta = {
            id: `stroke_${pathIdx}_${spIdx}`,
            name: mesh.name,
            layerIndex: pathIdx,
            color: strokeColor,
            explodeDir: [0, 0, 1],
          };

          mesh.userData = {
            partId: partMeta.id,
            layerIndex: pathIdx,
            origColor: strokeColor,
            origRoughness: mat.roughness,
            origMetalness: mat.metalness,
            origOpacity: 1,
            basePosition: mesh.position.clone(),
            explodeDir: new THREE.Vector3(0, 0, 1),
          };

          rawGroup.add(mesh);
          parts.push(partMeta);

          const vCount = strokeGeom.attributes.position.count;
          vertexCount += vCount;
          triangleCount += strokeGeom.index ? strokeGeom.index.count / 3 : vCount / 3;
        }
      }

      if (pathIdx % 3 === 0 || pathIdx === total - 1) {
        onProgress?.({
          stage: `Mengekstrusi komponen vektor (${pathIdx + 1}/${total})`,
          percent: Math.round(35 + ((pathIdx + 1) / total) * 55),
        });
        await yieldFrame();
      }
    }

    if (rawGroup.children.length === 0) {
      throw new Error('Tidak ada bentuk 3D yang berhasil dihasilkan dari gambar ini.');
    }

    // Center X/Z and place bottom flush on Y = 0
    rawGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rawGroup);
    const center = box.getCenter(new THREE.Vector3());
    const minY = box.min.y;

    // Shift child geometries so every mesh pivots cleanly around the centered model
    const offset = new THREE.Vector3(-center.x, -minY, -center.z);
    const groupCenter = new THREE.Vector3(0, (box.max.y - minY) * 0.5, 0);

    rawGroup.children.forEach((child, idx) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.translate(offset.x, offset.y, offset.z);
        child.geometry.computeBoundingBox();
        child.geometry.computeBoundingSphere();

        const partBox = child.geometry.boundingBox!;
        const partCenter = partBox.getCenter(new THREE.Vector3());
        const radial = partCenter.clone().sub(groupCenter);
        const layerNorm = total > 1 ? idx / Math.max(1, rawGroup.children.length - 1) - 0.5 : 0;

        // Combine radial separation + axial Z depth separation for compelling Explode motion
        const dir = new THREE.Vector3(
          radial.x * 0.65,
          radial.y * 0.45,
          layerNorm * 2.4 * options.explodeSpacing + radial.z * 0.4,
        );
        if (dir.lengthSq() < 0.05) {
          dir.set(0, 0, layerNorm >= 0 ? 1 : -1);
        }
        child.userData.basePosition = child.position.clone();
        child.userData.explodeDir = dir;

        if (parts[idx]) {
          parts[idx].explodeDir = [dir.x, dir.y, dir.z];
        }
      }
    });

    onProgress?.({ stage: 'Selesai menyiapkan model 3D', percent: 100 });

    return {
      group: rawGroup,
      parts,
      sourceName: input.fileName,
      format: input.format,
      adapterId: this.id,
      adapterName: this.name,
      vertexCount,
      triangleCount: Math.round(triangleCount),
      warnings,
    };
  }
}
