import type { WorkerReliefPart, WorkerReliefRequest, WorkerReliefResponse } from './types';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

self.onmessage = (event: MessageEvent<WorkerReliefRequest>) => {
  try {
    const {
      rgba,
      width,
      height,
      depth,
      reliefHeight,
      threshold,
      invert,
      solidBase,
    } = event.data;

    const pixels = new Uint8ClampedArray(rgba);
    const cols = Math.max(4, width);
    const rows = Math.max(4, height);
    const count = cols * rows;

    const progress = (stage: string, percent: number) => {
      const msg: WorkerReliefResponse = { type: 'progress', stage, percent };
      self.postMessage(msg);
    };

    progress('Menganalisis kontur & luminansi gambar', 15);

    const heights = new Float32Array(count);
    const alphas = new Float32Array(count);
    const rArr = new Float32Array(count);
    const gArr = new Float32Array(count);
    const bArr = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const idx = i * 4;
      const r = pixels[idx] / 255;
      const g = pixels[idx + 1] / 255;
      const b = pixels[idx + 2] / 255;
      const a = pixels[idx + 3] / 255;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      let h = invert ? 1 - luma : luma;
      h *= a;
      if (a < 0.05 || h < threshold) {
        h = 0;
      }
      heights[i] = h;
      alphas[i] = a;
      rArr[i] = r;
      gArr[i] = g;
      bArr[i] = b;
    }

    // Light 3x3 box blur for smoother bevelled relief normals
    const smoothH = new Float32Array(count);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        let sum = 0;
        let weight = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = clamp(y + dy, 0, rows - 1);
          for (let dx = -1; dx <= 1; dx++) {
            const nx = clamp(x + dx, 0, cols - 1);
            const w = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
            sum += heights[ny * cols + nx] * w;
            weight += w;
          }
        }
        smoothH[y * cols + x] = sum / weight;
      }
    }

    progress('Membangun jaring vertex 3D', 48);

    const aspect = cols / rows;
    const worldW = aspect >= 1 ? 3.2 : 3.2 * aspect;
    const worldH = aspect >= 1 ? 3.2 / aspect : 3.2;
    const halfW = worldW * 0.5;
    const halfH = worldH * 0.5;
    const frontZBase = depth * 0.35;

    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);

    for (let y = 0; y < rows; y++) {
      const v = y / (rows - 1);
      const py = halfH - v * worldH;
      for (let x = 0; x < cols; x++) {
        const u = x / (cols - 1);
        const px = -halfW + u * worldW;
        const i = y * cols + x;
        const pz = frontZBase + smoothH[i] * reliefHeight;

        positions[i * 3] = px;
        positions[i * 3 + 1] = py;
        positions[i * 3 + 2] = pz;

        // Blend dark/transparent regions gracefully into slate tone
        const boost = alphas[i] > 0.1 ? 1 : 0.25;
        colors[i * 3] = clamp(rArr[i] * boost, 0.08, 1);
        colors[i * 3 + 1] = clamp(gArr[i] * boost, 0.09, 1);
        colors[i * 3 + 2] = clamp(bArr[i] * boost, 0.11, 1);

        uvs[i * 2] = u;
        uvs[i * 2 + 1] = 1 - v;
      }
    }

    const triList: number[] = [];
    for (let y = 0; y < rows - 1; y++) {
      for (let x = 0; x < cols - 1; x++) {
        const a = y * cols + x;
        const b = a + 1;
        const c = (y + 1) * cols + x;
        const d = c + 1;
        triList.push(a, c, b);
        triList.push(b, c, d);
      }
    }

    progress('Menghitung normal permukaan', 76);

    const normals = new Float32Array(count * 3);
    const dxStep = worldW / (cols - 1);
    const dyStep = worldH / (rows - 1);
    for (let y = 0; y < rows; y++) {
      const y0 = Math.max(0, y - 1);
      const y1 = Math.min(rows - 1, y + 1);
      for (let x = 0; x < cols; x++) {
        const x0 = Math.max(0, x - 1);
        const x1 = Math.min(cols - 1, x + 1);
        const hL = smoothH[y * cols + x0] * reliefHeight;
        const hR = smoothH[y * cols + x1] * reliefHeight;
        const hU = smoothH[y0 * cols + x] * reliefHeight;
        const hD = smoothH[y1 * cols + x] * reliefHeight;
        let nx = (hL - hR) / (2 * dxStep);
        let ny = (hD - hU) / (2 * dyStep);
        let nz = 1;
        const len = Math.hypot(nx, ny, nz) || 1;
        const i = (y * cols + x) * 3;
        normals[i] = nx / len;
        normals[i + 1] = ny / len;
        normals[i + 2] = nz / len;
      }
    }

    const reliefIndices = new Uint32Array(triList);

    let basePart: WorkerReliefPart | null = null;
    let totalVerts = count;
    let totalTris = reliefIndices.length / 3;

    if (solidBase) {
      // Build a separate beveled back-plate slab so Explode view cleanly separates Relief vs Base!
      const backZ = -depth * 0.5;
      const plateZ = frontZBase - 0.02;
      const bx = halfW;
      const by = halfH;

      // 6 faces * 4 verts = 24 vertices for crisp flat shading
      const bp = new Float32Array([
        // Front face (+Z)
        -bx, -by, plateZ,  bx, -by, plateZ,  bx,  by, plateZ, -bx,  by, plateZ,
        // Back face (-Z)
         bx, -by, backZ,  -bx, -by, backZ,  -bx,  by, backZ,   bx,  by, backZ,
        // Top (+Y)
        -bx,  by, plateZ,  bx,  by, plateZ,  bx,  by, backZ,  -bx,  by, backZ,
        // Bottom (-Y)
        -bx, -by, backZ,   bx, -by, backZ,   bx, -by, plateZ, -bx, -by, plateZ,
        // Right (+X)
         bx, -by, plateZ,  bx, -by, backZ,   bx,  by, backZ,   bx,  by, plateZ,
        // Left (-X)
        -bx, -by, backZ,  -bx, -by, plateZ, -bx,  by, plateZ, -bx,  by, backZ,
      ]);

      const bn = new Float32Array([
        0, 0, 1,  0, 0, 1,  0, 0, 1,  0, 0, 1,
        0, 0,-1,  0, 0,-1,  0, 0,-1,  0, 0,-1,
        0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0,
        0,-1, 0,  0,-1, 0,  0,-1, 0,  0,-1, 0,
        1, 0, 0,  1, 0, 0,  1, 0, 0,  1, 0, 0,
       -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0,
      ]);

      const buv = new Float32Array(24 * 2);
      const bc = new Float32Array(24 * 3);
      for (let i = 0; i < 24; i++) {
        bc[i * 3] = 0.2;
        bc[i * 3 + 1] = 0.23;
        bc[i * 3 + 2] = 0.28;
      }
      const bi = new Uint32Array([
         0, 1, 2,  0, 2, 3,
         4, 5, 6,  4, 6, 7,
         8, 9,10,  8,10,11,
        12,13,14, 12,14,15,
        16,17,18, 16,18,19,
        20,21,22, 20,22,23,
      ]);

      basePart = {
        positions: bp.buffer,
        normals: bn.buffer,
        colors: bc.buffer,
        uvs: buv.buffer,
        indices: bi.buffer,
      };
      totalVerts += 24;
      totalTris += 12;
    }

    progress('Menyusun mesh final', 96);

    const transfers: Transferable[] = [
      positions.buffer,
      normals.buffer,
      colors.buffer,
      uvs.buffer,
      reliefIndices.buffer,
    ];
    if (basePart) {
      transfers.push(
        basePart.positions,
        basePart.normals,
        basePart.colors,
        basePart.uvs,
        basePart.indices,
      );
    }

    const doneMsg: WorkerReliefResponse = {
      type: 'done',
      relief: {
        positions: positions.buffer,
        normals: normals.buffer,
        colors: colors.buffer,
        uvs: uvs.buffer,
        indices: reliefIndices.buffer,
      },
      base: basePart,
      vertexCount: totalVerts,
      triangleCount: totalTris,
    };

    (self as unknown as Worker).postMessage(doneMsg, transfers);
  } catch (err) {
    const msg: WorkerReliefResponse = {
      type: 'error',
      message: err instanceof Error ? err.message : 'Gagal memproses gambar di worker.',
    };
    self.postMessage(msg);
  }
};
