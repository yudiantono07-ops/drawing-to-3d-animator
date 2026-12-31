import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  evaluateExplodeFactor,
  sampleCameraKeyframes,
  type AnimationConfig,
  type CameraPreset,
  type LightingPreset,
  type MaterialFinish,
  type ViewportSettings,
} from '../engine/animationTypes';
import {
  detectVideoMimeType,
  exportGroupToGlb,
  triggerBlobDownload,
  type SupportedVideoFormat,
} from '../engine/exportService';
import type { HighlightTarget } from '../pipeline/breakdownTypes';

export interface Viewport3DHandle {
  setCameraPreset: (preset: CameraPreset) => void;
  resetCamera: () => void;
  captureCameraState: () => { position: [number, number, number]; target: [number, number, number] };
  jumpToCameraState: (position: [number, number, number], target: [number, number, number]) => void;
  captureSnapshotPng: (fileNameBase: string) => Promise<void>;
  exportGlb: (
    includeAnimation: boolean,
    fileNameBase: string,
  ) => Promise<{ byteLength: number; fileName: string; hasAnimation: boolean }>;
  recordVideo: (options: {
    preferredFormat: 'auto' | 'webm' | 'mp4';
    fps: number;
    fileNameBase: string;
    onProgress: (percent: number, label: string) => void;
  }) => Promise<{ fileName: string; format: SupportedVideoFormat; byteLength: number }>;
}

interface Viewport3DProps {
  modelGroup: THREE.Group | null;
  viewportSettings: ViewportSettings;
  animationConfig: AnimationConfig;
  isPlaying: boolean;
  currentTime: number;
  highlightTarget?: HighlightTarget | null;
  onTimeChange: (time: number) => void;
  onPlaybackEnd?: () => void;
  ref?: React.Ref<Viewport3DHandle>;
}

const _camTargetPos = new THREE.Vector3();
const _camTargetLook = new THREE.Vector3();
const _tmpVec = new THREE.Vector3();

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getLightingPalette(preset: LightingPreset) {
  switch (preset) {
    case 'dramatic':
      return {
        bg: 0x090b0f,
        hemiSky: 0x7b96b8,
        hemiGround: 0x16181f,
        hemiInt: 0.45,
        keyColor: 0xfff0d8,
        keyPos: [6, 7, 4] as [number, number, number],
        rimColor: 0x60a5fa,
        rimInt: 1.45,
        gridMain: 0x2a3342,
        gridSub: 0x171d26,
      };
    case 'technical':
      return {
        bg: 0x181c24,
        hemiSky: 0xdbeafe,
        hemiGround: 0x334155,
        hemiInt: 0.95,
        keyColor: 0xffffff,
        keyPos: [4, 8, 6] as [number, number, number],
        rimColor: 0x94a3b8,
        rimInt: 0.85,
        gridMain: 0x3f4c63,
        gridSub: 0x252d3a,
      };
    case 'warm':
      return {
        bg: 0x141210,
        hemiSky: 0xfde68a,
        hemiGround: 0x29221d,
        hemiInt: 0.65,
        keyColor: 0xffd7a1,
        keyPos: [5.5, 6.2, 5.5] as [number, number, number],
        rimColor: 0xf59e0b,
        rimInt: 0.95,
        gridMain: 0x3d352e,
        gridSub: 0x241f1b,
      };
    case 'studio':
    default:
      return {
        bg: 0x0f1218,
        hemiSky: 0xcbd5e1,
        hemiGround: 0x1e2430,
        hemiInt: 0.8,
        keyColor: 0xfff5e6,
        keyPos: [5, 7.5, 6] as [number, number, number],
        rimColor: 0x93c5fd,
        rimInt: 1.0,
        gridMain: 0x334155,
        gridSub: 0x1e2633,
      };
  }
}

function applyMaterialFinish(group: THREE.Group, finish: MaterialFinish, wireframe: boolean) {
  group.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    if (child.userData.isLabelPlate) return;
    const mat = child.material;
    if (!(mat instanceof THREE.MeshStandardMaterial)) return;

    const origColor = (child.userData.origColor as string) || '#94a3b8';
    const useVC = Boolean(child.userData.useVertexColors);
    const origRough = typeof child.userData.origRoughness === 'number' ? child.userData.origRoughness : 0.45;
    const origMetal = typeof child.userData.origMetalness === 'number' ? child.userData.origMetalness : 0.25;

    if (finish === 'original') {
      mat.vertexColors = useVC;
      mat.color.set(useVC ? '#ffffff' : origColor);
      mat.roughness = origRough;
      mat.metalness = origMetal;
      mat.transparent = false;
      mat.opacity = 1;
    } else if (finish === 'aluminum') {
      mat.vertexColors = false;
      mat.color.set('#cfd6df');
      mat.roughness = 0.22;
      mat.metalness = 0.92;
      mat.transparent = false;
      mat.opacity = 1;
    } else if (finish === 'matte') {
      mat.vertexColors = false;
      mat.color.set('#d8dee9');
      mat.roughness = 0.82;
      mat.metalness = 0.05;
      mat.transparent = false;
      mat.opacity = 1;
    } else if (finish === 'copper') {
      mat.vertexColors = false;
      mat.color.set('#c87e55');
      mat.roughness = 0.28;
      mat.metalness = 0.88;
      mat.transparent = false;
      mat.opacity = 1;
    } else if (finish === 'frosted') {
      mat.vertexColors = false;
      mat.color.set('#bfdbfe');
      mat.roughness = 0.3;
      mat.metalness = 0.05;
      mat.transparent = true;
      mat.opacity = 0.58;
    }

    mat.wireframe = wireframe;
    mat.needsUpdate = true;
  });
}

function applyAnimationAtTime(
  pivot: THREE.Group,
  model: THREE.Group | null,
  anim: AnimationConfig,
  t: number,
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  allowCameraDrive: boolean,
  highlight: HighlightTarget | null = null,
  materialFinish: MaterialFinish = 'original',
) {
  const duration = Math.max(0.5, anim.duration);
  const normT = ((t % duration) + duration) % duration / duration;
  const effectiveNorm = t >= duration && !anim.loop ? 1 : normT;
  const phase = effectiveNorm * Math.PI * 2;

  const mx = anim.moveX.enabled ? Math.sin(phase * anim.moveX.frequency) * anim.moveX.amplitude : 0;
  const my = anim.moveY.enabled ? Math.sin(phase * anim.moveY.frequency) * anim.moveY.amplitude : 0;
  const mz = anim.moveZ.enabled ? Math.sin(phase * anim.moveZ.frequency) * anim.moveZ.amplitude : 0;
  pivot.position.set(mx, my, mz);

  const turntableY = anim.turntableEnabled ? effectiveNorm * Math.PI * 2 * anim.turntableRevolutions : 0;
  const rx = anim.rotX.enabled
    ? THREE.MathUtils.degToRad(Math.sin(phase * anim.rotX.frequency) * anim.rotX.amplitude)
    : 0;
  const ry =
    turntableY +
    (anim.rotY.enabled
      ? THREE.MathUtils.degToRad(Math.sin(phase * anim.rotY.frequency) * anim.rotY.amplitude)
      : 0);
  const rz = anim.rotZ.enabled
    ? THREE.MathUtils.degToRad(Math.sin(phase * anim.rotZ.frequency) * anim.rotZ.amplitude)
    : 0;
  pivot.rotation.order = 'YXZ';
  pivot.rotation.set(rx, ry, rz);

  if (model) {
    const explodeFactor = evaluateExplodeFactor(effectiveNorm, anim.explodeEnabled, anim.explodeAmount);
    const isHarness = Boolean(model.userData.isHarness);
    let maxConnIdx = 0;
    if (isHarness) {
      model.traverse((child) => {
        if (typeof child.userData.connectorIndex === 'number') {
          maxConnIdx = Math.max(maxConnIdx, child.userData.connectorIndex + 1);
        }
      });
    }
    const activeConnFloat = effectiveNorm * Math.max(1, maxConnIdx);

    model.traverse((child) => {
      if (
        child instanceof THREE.Mesh &&
        child.userData.basePosition instanceof THREE.Vector3 &&
        child.userData.explodeDir instanceof THREE.Vector3
      ) {
        _tmpVec.copy(child.userData.explodeDir as THREE.Vector3).multiplyScalar(explodeFactor);
        child.position.copy(child.userData.basePosition as THREE.Vector3).add(_tmpVec);
      }

      if (!isHarness) return;

      const role = child.userData.harnessRole as string | undefined;
      if (anim.wireRoutingEnabled && child instanceof THREE.Mesh) {
        const rs = typeof child.userData.revealStart === 'number' ? child.userData.revealStart : 0;
        const re = typeof child.userData.revealEnd === 'number' ? child.userData.revealEnd : 1;
        const span = Math.max(0.01, re - rs);
        const localT = THREE.MathUtils.clamp((effectiveNorm - rs) / span, 0, 1);

        if ((role === 'trunk' || role === 'branch') && typeof child.userData.totalIndices === 'number') {
          const total = child.userData.totalIndices as number;
          const count = Math.floor((total * localT) / 3) * 3;
          child.geometry.setDrawRange(0, count);
          child.visible = count > 0;
        } else if (role === 'taping' || role === 'connector' || role === 'connectorLabel') {
          child.visible = localT > 0.05;
        }
      } else if (child instanceof THREE.Mesh) {
        if ((role === 'trunk' || role === 'branch') && typeof child.userData.totalIndices === 'number') {
          child.geometry.setDrawRange(0, Infinity);
        }
        child.visible = true;
      }

      // Sequential Connector Highlight pulse + two-way BOM row selection highlight
      const hlConnSet =
        highlight && highlight.connectors.length > 0
          ? new Set(highlight.connectors.map((c) => c.trim().toUpperCase()))
          : null;
      const hlBranchSet =
        highlight && highlight.branchIds.length > 0
          ? new Set(highlight.branchIds.map((b) => b.trim().toUpperCase()))
          : null;
      const hlMatSet =
        highlight && highlight.materialTargetIds.length > 0
          ? new Set(highlight.materialTargetIds.map((m) => m.trim().toUpperCase()))
          : null;
      const hasHighlight = Boolean(hlConnSet || hlBranchSet || hlMatSet);

      const meshPartId = String(child.userData.partId || '').toUpperCase();
      const meshConnCode = String(child.userData.connectorCode || '').toUpperCase();

      const isConnectorMatch = Boolean(hlConnSet && meshConnCode && hlConnSet.has(meshConnCode));
      const isBranchMatch = Boolean(
        (hlBranchSet && meshPartId && hlBranchSet.has(meshPartId)) ||
          (hlConnSet && meshConnCode && hlConnSet.has(meshConnCode)),
      );
      const isMaterialMatch = Boolean(hlMatSet && meshPartId && hlMatSet.has(meshPartId));

      if (child instanceof THREE.Mesh && !child.userData.isLabelPlate) {
        const mat = child.material;
        if (mat instanceof THREE.MeshStandardMaterial) {
          const isFrosted = materialFinish === 'frosted';
          if (hasHighlight) {
            const matched =
              (role === 'connector' && isConnectorMatch) ||
              ((role === 'branch' || role === 'trunk') && isBranchMatch) ||
              (role === 'taping' && (isMaterialMatch || isBranchMatch));
            if (matched) {
              mat.transparent = isFrosted;
              mat.opacity = isFrosted ? 0.72 : 1;
              if (role === 'connector') {
                mat.emissive.setHex(0xf59e0b);
                mat.emissiveIntensity = 1.65;
              } else if (role === 'taping') {
                mat.emissive.setHex(0xf59e0b);
                mat.emissiveIntensity = 1.1;
              } else {
                mat.emissive.setHex(0x3b82f6);
                mat.emissiveIntensity = 0.85;
              }
            } else {
              mat.transparent = true;
              mat.opacity = isFrosted ? 0.16 : 0.24;
              mat.emissiveIntensity = 0;
            }
          } else {
            mat.transparent = isFrosted;
            mat.opacity = isFrosted ? 0.58 : 1;
            if (role === 'connector') {
              if (anim.connectorHighlightEnabled && typeof child.userData.connectorIndex === 'number') {
                const idx = child.userData.connectorIndex as number;
                const dist = Math.abs(activeConnFloat - (idx + 0.5));
                const pulse = THREE.MathUtils.clamp(1 - dist * 1.4, 0, 1);
                mat.emissive.setHex(0x3b82f6);
                mat.emissiveIntensity = pulse * 1.85;
              } else {
                mat.emissiveIntensity = 0;
              }
            } else {
              mat.emissiveIntensity = 0;
            }
          }
        }
      }

      if (role === 'connectorGroup') {
        if (hasHighlight && isConnectorMatch) {
          child.scale.setScalar(1.18);
        } else if (
          !hasHighlight &&
          anim.connectorHighlightEnabled &&
          typeof child.userData.connectorIndex === 'number'
        ) {
          const idx = child.userData.connectorIndex as number;
          const dist = Math.abs(activeConnFloat - (idx + 0.5));
          const pulse = THREE.MathUtils.clamp(1 - dist * 1.4, 0, 1);
          child.scale.setScalar(1 + pulse * 0.16);
        } else {
          child.scale.setScalar(1);
        }
      }
    });
  }

  if (allowCameraDrive) {
    const isHarness = Boolean(model?.userData?.isHarness);
    const followPts = model?.userData?.cameraFollowPoints as Array<[number, number, number]> | undefined;

    if (anim.cameraFollowEnabled && isHarness && followPts && followPts.length >= 2) {
      const idxF = effectiveNorm * (followPts.length - 1);
      const i0 = Math.min(followPts.length - 2, Math.floor(idxF));
      const frac = idxF - i0;
      const a = followPts[i0];
      const b = followPts[i0 + 1];
      const tx = a[0] + (b[0] - a[0]) * frac;
      const ty = a[1] + (b[1] - a[1]) * frac;
      const tz = a[2] + (b[2] - a[2]) * frac;
      camera.position.set(tx + 1.2, ty + 1.8, tz + 3.6);
      controls.target.set(tx, ty, tz);
      controls.update();
    } else if (anim.useCameraKeyframes && anim.cameraKeyframes.length > 0) {
      const sampled = sampleCameraKeyframes(anim.cameraKeyframes, t);
      if (sampled) {
        camera.position.set(sampled.position[0], sampled.position[1], sampled.position[2]);
        controls.target.set(sampled.target[0], sampled.target[1], sampled.target[2]);
        controls.update();
      }
    }
  }
}

export function Viewport3D({
  modelGroup,
  viewportSettings,
  animationConfig,
  isPlaying,
  currentTime,
  highlightTarget = null,
  onTimeChange,
  onPlaybackEnd,
  ref,
}: Viewport3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [contextLost, setContextLost] = useState(false);

  const settingsRef = useRef(viewportSettings);
  const animRef = useRef(animationConfig);
  const isPlayingRef = useRef(isPlaying);
  const timeRef = useRef(currentTime);
  const modelRef = useRef<THREE.Group | null>(modelGroup);
  const highlightRef = useRef<HighlightTarget | null>(highlightTarget);
  const onTimeChangeRef = useRef(onTimeChange);
  const onPlaybackEndRef = useRef(onPlaybackEnd);

  settingsRef.current = viewportSettings;
  animRef.current = animationConfig;
  isPlayingRef.current = isPlaying;
  modelRef.current = modelGroup;
  highlightRef.current = highlightTarget;
  onTimeChangeRef.current = onTimeChange;
  onPlaybackEndRef.current = onPlaybackEnd;

  const sceneApiRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    pivot: THREE.Group;
    grid: THREE.GridHelper;
    axes: THREE.AxesHelper;
    hemi: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
    requestRender: () => void;
    transitionTo: (pos: [number, number, number], target: [number, number, number]) => void;
    isSoftwareGl: boolean;
    recording: boolean;
    setRecording: (v: boolean) => void;
    updateGrid: (preset: LightingPreset) => void;
  } | null>(null);

  // Sync external currentTime changes when paused/scrubbed
  useEffect(() => {
    timeRef.current = currentTime;
    const api = sceneApiRef.current;
    if (!api) return;
    if (!isPlayingRef.current && !api.recording) {
      applyAnimationAtTime(
        api.pivot,
        modelRef.current,
        animRef.current,
        currentTime,
        api.camera,
        api.controls,
        false,
        highlightRef.current,
        settingsRef.current.materialFinish,
      );
      api.requestRender();
    }
  }, [currentTime]);

  // Mount Three.js scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = settingsRef.current.autoExposure;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    const initialPal = getLightingPalette(settingsRef.current.lightingPreset);
    scene.background = new THREE.Color(initialPal.bg);
    scene.fog = new THREE.Fog(initialPal.bg, 14, 34);

    // Zero-dependency procedural studio environment reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    camera.position.set(4.4, 3.2, 5.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxDistance = 24;
    controls.minDistance = 1.4;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.set(0, 1.35, 0);
    controls.update();

    // 3-point studio lighting rig
    const hemi = new THREE.HemisphereLight(initialPal.hemiSky, initialPal.hemiGround, initialPal.hemiInt);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(initialPal.keyColor, settingsRef.current.keyLightIntensity);
    keyLight.position.set(...initialPal.keyPos);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 24;
    keyLight.shadow.camera.left = -5;
    keyLight.shadow.camera.right = 5;
    keyLight.shadow.camera.top = 5;
    keyLight.shadow.camera.bottom = -5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(initialPal.rimColor, initialPal.rimInt);
    rimLight.position.set(-5, 4, -5);
    scene.add(rimLight);

    // Subtle ground receiver & soft contact shadow plane
    const shadowPlaneGeo = new THREE.PlaneGeometry(6.4, 6.4);
    shadowPlaneGeo.rotateX(-Math.PI / 2);
    const contactTex = createContactShadowTexture();
    const contactMat = new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const contactPlane = new THREE.Mesh(shadowPlaneGeo, contactMat);
    contactPlane.position.y = -0.015;
    scene.add(contactPlane);

    const floorGeo = new THREE.PlaneGeometry(48, 48);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.25 });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.y = -0.005;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    let grid = new THREE.GridHelper(18, 18, initialPal.gridMain, initialPal.gridSub);
    grid.position.y = -0.025;
    grid.visible = settingsRef.current.showGrid;
    scene.add(grid);

    const axes = new THREE.AxesHelper(2.5);
    axes.visible = settingsRef.current.showAxes;
    scene.add(axes);

    const pivot = new THREE.Group();
    pivot.name = 'AnimationPivot';
    scene.add(pivot);

    if (modelRef.current) {
      pivot.add(modelRef.current);
      applyMaterialFinish(
        modelRef.current,
        settingsRef.current.materialFinish,
        settingsRef.current.showWireframe,
      );
    }

    renderer.setSize(width, height, false);
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let transitioning = false;
    let lastTimestamp = performance.now();
    let lastUiSync = 0;
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const scheduleNextFrame = (fn: () => void) => {
      if (isSoftwareGl) {
        afterDraw(fn);
      } else {
        frameId = requestAnimationFrame(fn);
      }
    };

    const renderFrame = (now: number) => {
      if (disposed) return;
      renderDirty = false;
      const dt = Math.min(0.1, Math.max(0.001, (now - lastTimestamp) / 1000));
      lastTimestamp = now;

      if (transitioning) {
        const lambda = 7.5;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camTargetPos.x, lambda, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camTargetPos.y, lambda, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camTargetPos.z, lambda, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _camTargetLook.x, lambda, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _camTargetLook.y, lambda, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _camTargetLook.z, lambda, dt);
        if (
          camera.position.distanceTo(_camTargetPos) < 0.015 &&
          controls.target.distanceTo(_camTargetLook) < 0.015
        ) {
          camera.position.copy(_camTargetPos);
          controls.target.copy(_camTargetLook);
          transitioning = false;
        }
      }

      if (isPlayingRef.current || api.recording) {
        const anim = animRef.current;
        const duration = Math.max(0.5, anim.duration);
        let nextT = timeRef.current + dt;
        if (nextT >= duration) {
          if (anim.loop && !api.recording) {
            nextT = nextT % duration;
          } else {
            nextT = duration;
            if (!api.recording) {
              isPlayingRef.current = false;
              onPlaybackEndRef.current?.();
            }
          }
        }
        timeRef.current = nextT;
        applyAnimationAtTime(
          pivot,
          modelRef.current,
          anim,
          nextT,
          camera,
          controls,
          !transitioning,
          highlightRef.current,
          settingsRef.current.materialFinish,
        );
        if (now - lastUiSync > 50 || !isPlayingRef.current) {
          lastUiSync = now;
          onTimeChangeRef.current(nextT);
        }
      }

      controls.update();
      renderer.render(scene, camera);

      const finish = () => {
        renderBusy = false;
        if (disposed) return;
        if (isPlayingRef.current || api.recording || transitioning || renderDirty) {
          renderBusy = true;
          scheduleNextFrame(() => renderFrame(performance.now()));
        }
      };

      if (isSoftwareGl && !isPlayingRef.current && !api.recording) {
        afterDraw(finish);
      } else if (isSoftwareGl) {
        afterDraw(finish);
      } else {
        finish();
      }
    };

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      lastTimestamp = performance.now();
      frameId = requestAnimationFrame((now) => renderFrame(now));
    };

    const updateGrid = (preset: LightingPreset) => {
      const pal = getLightingPalette(preset);
      scene.remove(grid);
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      grid = new THREE.GridHelper(18, 18, pal.gridMain, pal.gridSub);
      grid.position.y = -0.025;
      grid.visible = settingsRef.current.showGrid;
      scene.add(grid);
      api.grid = grid;
    };

    const api = {
      renderer,
      scene,
      camera,
      controls,
      pivot,
      grid,
      axes,
      hemi,
      keyLight,
      rimLight,
      requestRender,
      transitionTo: (pos: [number, number, number], target: [number, number, number]) => {
        _camTargetPos.set(pos[0], pos[1], pos[2]);
        _camTargetLook.set(target[0], target[1], target[2]);
        transitioning = true;
        requestRender();
      },
      isSoftwareGl,
      recording: false,
      setRecording: (v: boolean) => {
        api.recording = v;
        if (v) requestRender();
      },
      updateGrid,
    };

    sceneApiRef.current = api;

    controls.addEventListener('change', () => {
      if (!isPlayingRef.current && !api.recording) requestRender();
    });
    controls.addEventListener('start', () => {
      transitioning = false;
    });

    const ro = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      requestRender();
    });
    ro.observe(container);

    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      shadowPlaneGeo.dispose();
      contactTex.dispose();
      contactMat.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneApiRef.current = null;
    };
  }, []);

  // Swap model group cleanly when pipeline produces a new 3D asset
  useEffect(() => {
    const api = sceneApiRef.current;
    if (!api) return;
    while (api.pivot.children.length > 0) {
      api.pivot.remove(api.pivot.children[0]);
    }
    if (modelGroup) {
      api.pivot.add(modelGroup);
      applyMaterialFinish(
        modelGroup,
        settingsRef.current.materialFinish,
        settingsRef.current.showWireframe,
      );
      applyAnimationAtTime(
        api.pivot,
        modelGroup,
        animRef.current,
        timeRef.current,
        api.camera,
        api.controls,
        false,
        highlightRef.current,
        settingsRef.current.materialFinish,
      );
    }
    api.requestRender();
  }, [modelGroup]);

  // Apply viewport settings changes (lighting, grid, wireframe, finish, axes)
  useEffect(() => {
    const api = sceneApiRef.current;
    if (!api) return;
    const pal = getLightingPalette(viewportSettings.lightingPreset);
    api.scene.background = new THREE.Color(pal.bg);
    api.scene.fog = new THREE.Fog(pal.bg, 14, 34);
    api.hemi.color.setHex(pal.hemiSky);
    api.hemi.groundColor.setHex(pal.hemiGround);
    api.hemi.intensity = pal.hemiInt;
    api.keyLight.color.setHex(pal.keyColor);
    api.keyLight.position.set(...pal.keyPos);
    api.keyLight.intensity = viewportSettings.keyLightIntensity;
    api.rimLight.color.setHex(pal.rimColor);
    api.rimLight.intensity = pal.rimInt;
    api.renderer.toneMappingExposure = viewportSettings.autoExposure;

    api.updateGrid(viewportSettings.lightingPreset);
    api.grid.visible = viewportSettings.showGrid;
    api.axes.visible = viewportSettings.showAxes;

    if (modelRef.current) {
      applyMaterialFinish(
        modelRef.current,
        viewportSettings.materialFinish,
        viewportSettings.showWireframe,
      );
      applyAnimationAtTime(
        api.pivot,
        modelRef.current,
        animRef.current,
        timeRef.current,
        api.camera,
        api.controls,
        false,
        highlightRef.current,
        viewportSettings.materialFinish,
      );
    }
    api.requestRender();
  }, [viewportSettings]);

  // Trigger animation loop whenever isPlaying toggles
  useEffect(() => {
    const api = sceneApiRef.current;
    if (!api) return;
    if (isPlaying) {
      api.requestRender();
    } else {
      applyAnimationAtTime(
        api.pivot,
        modelRef.current,
        animRef.current,
        timeRef.current,
        api.camera,
        api.controls,
        false,
        highlightRef.current,
        settingsRef.current.materialFinish,
      );
      api.requestRender();
    }
  }, [isPlaying]);

  // Re-evaluate pose immediately when animation presets or BOM highlight change
  useEffect(() => {
    const api = sceneApiRef.current;
    if (!api || isPlaying) return;
    applyAnimationAtTime(
      api.pivot,
      modelRef.current,
      animationConfig,
      timeRef.current,
      api.camera,
      api.controls,
      false,
      highlightTarget,
      settingsRef.current.materialFinish,
    );
    api.requestRender();
  }, [animationConfig, isPlaying, highlightTarget]);

  useImperativeHandle(ref, () => ({
    setCameraPreset(preset: CameraPreset) {
      const api = sceneApiRef.current;
      if (!api) return;
      const target: [number, number, number] = [0, 1.35, 0];
      switch (preset) {
        case 'front':
          api.transitionTo([0, 1.45, 6.2], target);
          break;
        case 'top':
          api.transitionTo([0, 6.8, 0.2], target);
          break;
        case 'side':
          api.transitionTo([6.2, 1.45, 0], target);
          break;
        case 'iso':
        default:
          api.transitionTo([4.4, 3.2, 5.2], target);
          break;
      }
    },
    resetCamera() {
      sceneApiRef.current?.transitionTo([4.4, 3.2, 5.2], [0, 1.35, 0]);
    },
    captureCameraState() {
      const api = sceneApiRef.current;
      if (!api) {
        return { position: [4.4, 3.2, 5.2], target: [0, 1.35, 0] };
      }
      const p = api.camera.position;
      const t = api.controls.target;
      return {
        position: [Number(p.x.toFixed(2)), Number(p.y.toFixed(2)), Number(p.z.toFixed(2))],
        target: [Number(t.x.toFixed(2)), Number(t.y.toFixed(2)), Number(t.z.toFixed(2))],
      };
    },
    jumpToCameraState(pos, target) {
      sceneApiRef.current?.transitionTo(pos, target);
    },
    async captureSnapshotPng(fileNameBase: string) {
      const api = sceneApiRef.current;
      if (!api) throw new Error('Viewport belum siap.');
      api.renderer.render(api.scene, api.camera);
      const blob = await new Promise<Blob | null>((resolve) =>
        api.renderer.domElement.toBlob(resolve, 'image/png'),
      );
      if (!blob) throw new Error('Gagal membuat tangkapan gambar PNG.');
      const safe = fileNameBase.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'snapshot';
      triggerBlobDownload(blob, `${safe}.png`);
    },
    async exportGlb(includeAnimation: boolean, fileNameBase: string) {
      const model = modelRef.current;
      if (!model) throw new Error('Belum ada model 3D untuk diekspor.');
      return exportGroupToGlb(model, animRef.current, includeAnimation, fileNameBase);
    },
    async recordVideo({ preferredFormat, fps, fileNameBase, onProgress }) {
      const api = sceneApiRef.current;
      if (!api) throw new Error('Viewport belum siap.');
      if (typeof api.renderer.domElement.captureStream !== 'function') {
        throw new Error('Browser ini tidak mendukung perekaman kanvas (captureStream).');
      }
      if (typeof MediaRecorder === 'undefined') {
        throw new Error('Browser ini tidak mendukung MediaRecorder.');
      }

      const format = detectVideoMimeType(preferredFormat);
      const durationSec = Math.max(1, animRef.current.duration);
      const safeBase =
        fileNameBase.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'animasi_3d';
      const fileName = `${safeBase}.${format.extension}`;

      const stream = api.renderer.domElement.captureStream(fps);
      const chunks: BlobPart[] = [];
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, {
          mimeType: format.mimeType,
          videoBitsPerSecond: 6_000_000,
        });
      } catch {
        recorder = new MediaRecorder(stream);
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: format.mimeType }));
        recorder.onerror = () => reject(new Error('Terjadi kesalahan saat merekam video.'));
      });

      const prevTime = timeRef.current;
      timeRef.current = 0;
      onTimeChangeRef.current(0);
      applyAnimationAtTime(
        api.pivot,
        modelRef.current,
        animRef.current,
        0,
        api.camera,
        api.controls,
        true,
        null,
        settingsRef.current.materialFinish,
      );
      api.renderer.render(api.scene, api.camera);

      recorder.start(100);
      api.setRecording(true);
      onProgress(0, `Merekam ${format.label}...`);

      await new Promise<void>((resolve) => {
        const poll = window.setInterval(() => {
          const pct = Math.min(100, Math.round((timeRef.current / durationSec) * 100));
          onProgress(pct, `Merekam ${format.label} (${pct}%)`);
          if (timeRef.current >= durationSec - 0.02) {
            window.clearInterval(poll);
            resolve();
          }
        }, 80);
      });

      api.setRecording(false);
      recorder.stop();
      stream.getTracks().forEach((tr) => tr.stop());
      const blob = await donePromise;
      triggerBlobDownload(blob, fileName);

      timeRef.current = prevTime;
      onTimeChangeRef.current(prevTime);
      applyAnimationAtTime(
        api.pivot,
        modelRef.current,
        animRef.current,
        prevTime,
        api.camera,
        api.controls,
        false,
        highlightRef.current,
        settingsRef.current.materialFinish,
      );
      api.requestRender();

      return { fileName, format, byteLength: blob.size };
    },
  }));

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0F1218]">
      <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
      {contextLost && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#0E1116]/90 text-center">
          <div className="max-w-sm space-y-2 px-6 py-4">
            <p className="text-sm font-semibold text-white">Konteks WebGL terhenti</p>
            <p className="text-xs text-slate-400">
              Browser menghentikan sementara akselerasi grafis. Muat ulang halaman jika viewport tidak pulih.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
