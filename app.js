import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import RAPIER from '@dimforge/rapier3d-compat';

const CIRCLE_MIN_RADIUS = 0.14;
const CIRCLE_MAX_RADIUS = 0.28;
const CIRCLE_MIN_THICKNESS = 0.012;
const CIRCLE_MAX_THICKNESS = 0.08;
const CIRCLE_SEGMENTS = 48;
const MIN_PINCH_RATIO = 0.15;
const MAX_PINCH_RATIO = 1.35;
const CIRCLE_FORWARD = new THREE.Vector3(0, 0, 1);
const _tmpPalmNormal = new THREE.Vector3();
const _tmpClampRel = new THREE.Vector3();

/**
 * Adjustable physical & scene-scale configuration for Experiment Mode.
 * Target height represents 25cm (±2cm tolerance) scaled to match the Three.js scene.
 */
export const EXPERIMENT_CONFIG = {
  cubeSize: 0.24,
  leftX: -0.35,
  rightX: 0.35,
  spawnZ: 0.0,
  tableY: 0.0,
  handBaselineY: 0.42,
  targetHeightCm: 25,
  toleranceCm: 2,
  sceneUnitsPerCm: 0.018, // 25cm -> 0.45 units above table, ±2cm -> ±0.036 units
  get targetHeightAboveTable() {
    return this.targetHeightCm * this.sceneUnitsPerCm;
  },
  get targetTolerance() {
    return this.toleranceCm * this.sceneUnitsPerCm;
  },
  grabRadius: 0.32,
};

import { HandExtrapolator } from './handExtrapolator.js';
import { InteractiveCube } from './interactiveCube.js';
import { InteractiveSwitchBoard } from './interactiveSwitches.js';
import spongeTextureUrl from './resources/images/sponge.jpg';
import woodTextureUrl from './resources/images/wood.jpg';
import metalTextureUrl from './resources/images/metal.png';

export const MOBILE_BREAKPOINT_PX = 768;

/**
 * Determine initial layout mode from the viewport width.
 * @returns {'mobile'|'desktop'}
 */
export function detectLayoutMode() {
  if (typeof window === 'undefined') return 'desktop';
  return window.innerWidth <= MOBILE_BREAKPOINT_PX ? 'mobile' : 'desktop';
}

// Initialize Rapier WebAssembly physics engine
await RAPIER.init();

/**
 * Three.js 3D Hand/Palm Visualization Application.
 * Encapsulates the Three.js scene, camera, renderer, controls,
 * world initialization, animation loop, and 3D palm direction tracking.
 */
export class App {
  /**
   * @param {HTMLElement} [container=document.getElementById('canvas-container')]
   * @param {Object} [options]
   * @param {'sandbox'|'experiment'} [options.mode='sandbox']
   * @param {'mobile'|'desktop'} [options.layoutMode]
   */
  constructor(container = document.getElementById('canvas-container'), options = {}) {
    this.container = container;
    this.mode = options.mode === 'experiment' ? 'experiment' : 'sandbox';
    this.layoutMode =
      options.layoutMode === 'mobile' || options.layoutMode === 'desktop'
        ? options.layoutMode
        : detectLayoutMode();

    // Core Three.js components
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.clock = new THREE.Clock();

    // Rapier Physics World
    this.physicsWorld = null;
    this.floorCollider = null;

    // World entities
    this.handMeshes = [];
    this.gridHelper = null;
    this.floor = null;
    this.cube = null;
    this.cubes = [];
    this.leftCube = null;
    this.rightCube = null;
    this.switchBoard = null;
    this._raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2();
    this._roomLightOn = true;
    this.experimentVisuals = [];
    this.experimentPairs = [];
    this.ambientLight = null;
    this.directionalLight = null;

    // Web Audio API confirmation beep state
    this._audioCtx = null;
    this._lastBeepTime = 0;

    // Animation state
    this._animationFrameId = null;
    this.isRunning = false;

    // Render FPS metrics
    this.renderFps = 0;
    this._renderFrameCount = 0;
    this._lastFpsTime = performance.now();
    this._fpsCallbacks = new Set();

    // Cube state listeners
    this._cubeStateCallbacks = new Set();
    this._lastCubeState = '';

    // Palm styling colors: [Left: sky blue, Right: purple]
    this.handColors = [0x38bdf8, 0xa855f7];

    // Hand movement sensitivity multipliers
    this.multipliers = {
      x: 1.0,
      y: 1.0,
      z: 1.0,
    };

    // Grab stickiness (grace frames after un-grab detected)
    this.stickiness = 8;

    // Hand position baseline offsets (in world units/meters)
    this.offsets = {
      x: 0.0,
      y: 0.0,
      z: 0.0,
    };

    // Flag to flip Z-axis motion and hand direction (without moving camera)
    this.flipZ = false;

    // Lock calibration settings while an experiment is actively running
    this.settingsLocked = false;

    this._onResize = this._onResize.bind(this);
    this._onPointerDown = this._onPointerDown.bind(this);

    this.init();
  }

  /**
   * Initialize Three.js infrastructure, world content, and start animation.
   */
  init() {
    this._initScene();
    this._initCamera();
    this._initRenderer();
    this._initControls();
    this._initEvents();

    // Separated world setup
    this.initWorld();

    // Start the animation loop
    this.start();
  }

  /**
   * Set up base scene graph.
   * @private
   */
  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x18181f);
  }

  /**
   * Set up perspective camera.
   * @private
   */
  _initCamera() {
    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );
    this.camera.position.set(0, 1.5, 3);
  }

  /**
   * Set up WebGL renderer with anti-aliasing and shadows.
   * @private
   */
  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.container.appendChild(this.renderer.domElement);
  }

  /**
   * Set up orbit controls.
   * @private
   */
  _initControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 1, 0);
  }

  /**
   * Register window events.
   * @private
   */
  _initEvents() {
    window.addEventListener('resize', this._onResize);
    if (this.renderer?.domElement) {
      this.renderer.domElement.addEventListener('pointerdown', this._onPointerDown);
    }
  }

  /**
   * Initialize the 3D world: lighting, environment, grid, and palm meshes.
   * Separated from the core renderer setup.
   */
  initWorld() {
    // Ambient light
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.9);
    this.scene.add(this.ambientLight);

    // Directional light with shadow support
    this.directionalLight = new THREE.DirectionalLight(0xffffff, 1.5);
    this.directionalLight.position.set(5, 10, 7);
    this.directionalLight.castShadow = true;
    this.directionalLight.shadow.mapSize.width = 1024;
    this.directionalLight.shadow.mapSize.height = 1024;
    this.directionalLight.shadow.camera.near = 0.5;
    this.directionalLight.shadow.camera.far = 25;
    this.directionalLight.shadow.camera.left = -4;
    this.directionalLight.shadow.camera.right = 4;
    this.directionalLight.shadow.camera.top = 4;
    this.directionalLight.shadow.camera.bottom = -4;
    this.directionalLight.shadow.bias = -0.0005;
    this.scene.add(this.directionalLight);

    // Ground grid helper
    this.gridHelper = new THREE.GridHelper(10, 10, 0x4f46e5, 0x2e2e38);
    this.scene.add(this.gridHelper);

    // Transparent shadow-receiving floor plane
    const floorGeo = new THREE.PlaneGeometry(12, 12);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.35 });
    this.floor = new THREE.Mesh(floorGeo, floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = 0;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    // Initialize Rapier 3D Physics World with standard gravity (-9.81 m/s²)
    this.physicsWorld = new RAPIER.World({ x: 0.0, y: -9.81, z: 0.0 });

    // Static Floor Collider (top surface matches floor at y = 0.0)
    const floorColliderDesc = RAPIER.ColliderDesc.cuboid(6.0, 0.1, 6.0)
      .setTranslation(0.0, -0.1, 0.0)
      .setFriction(0.8)
      .setRestitution(0.3);
    this.floorCollider = this.physicsWorld.createCollider(floorColliderDesc);

    // Arena Boundary Wall Colliders (prevent cubes from flying into the void)
    const arenaSize = 6.0;
    const wallHeight = 5.0;
    const wallThick = 0.2;

    this.physicsWorld.createCollider(
      RAPIER.ColliderDesc.cuboid(arenaSize, wallHeight, wallThick)
        .setTranslation(0.0, wallHeight, -arenaSize)
        .setRestitution(0.3)
    );
    this.physicsWorld.createCollider(
      RAPIER.ColliderDesc.cuboid(arenaSize, wallHeight, wallThick)
        .setTranslation(0.0, wallHeight, arenaSize)
        .setRestitution(0.3)
    );
    this.physicsWorld.createCollider(
      RAPIER.ColliderDesc.cuboid(wallThick, wallHeight, arenaSize)
        .setTranslation(-arenaSize, wallHeight, 0.0)
        .setRestitution(0.3)
    );
    this.physicsWorld.createCollider(
      RAPIER.ColliderDesc.cuboid(wallThick, wallHeight, arenaSize)
        .setTranslation(arenaSize, wallHeight, 0.0)
        .setRestitution(0.3)
    );

    // Instantiate 3D hand skeletons (supports up to 2 hands)
    this.handMeshes = this.handColors.map((color) => this._createHandMeshGroup(color));

    // Build mode-specific cubes & visual guides
    this._setupModeWorld();
  }

  /**
   * Switch between 'sandbox' and 'experiment' modes cleanly.
   * @param {'sandbox'|'experiment'} mode
   */
  setMode(mode) {
    const nextMode = mode === 'experiment' ? 'experiment' : 'sandbox';
    if (this.mode === nextMode) return;

    this.clearHands();
    this.settingsLocked = false;
    this.mode = nextMode;

    for (let i = 0; i < this.handMeshes.length; i++) {
      this.handMeshes[i].extrapolator.setCdScalingEnabled(this.mode === 'experiment');
    }

    this._disposeModeEntities();
    this._setupModeWorld();
  }

  /**
   * Switch between 'mobile' (3 vertical switches) and 'desktop' (3 physics cubes) layouts.
   * @param {'mobile'|'desktop'} layoutMode
   */
  setLayoutMode(layoutMode) {
    const nextLayout = layoutMode === 'mobile' ? 'mobile' : 'desktop';
    if (this.layoutMode === nextLayout) return;

    this.layoutMode = nextLayout;
    if (this.mode === 'sandbox') {
      this.clearHands();
      this._disposeModeEntities();
      this._setupModeWorld();
      this._lastCubeState = 'Ready';
      for (const cb of this._cubeStateCallbacks) {
        cb('Ready');
      }
    }
  }

  /**
   * Dispose cubes and mode-specific Three.js visual guides.
   * @private
   */
  _disposeModeEntities() {
    if (this.cubes) {
      this.cubes.forEach((cube) => cube.dispose());
    }
    this.cubes = [];
    this.cube = null;
    this.leftCube = null;
    this.rightCube = null;

    if (this.switchBoard) {
      this.switchBoard.dispose();
      this.switchBoard = null;
    }

    if (this.experimentVisuals) {
      this.experimentVisuals.forEach((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) obj.material.dispose();
        if (this.scene) this.scene.remove(obj);
      });
    }
    this.experimentVisuals = [];
    this.experimentPairs = [];
  }

  /**
   * Frame camera cleanly for the vertical 3-switch panel on both mobile portrait and desktop.
   * @private
   */
  _frameSandboxCamera() {
    if (!this.camera || !this.controls) return;
    const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    // Pull back slightly on narrow portrait screens so all 3 switches fit comfortably
    const distZ = aspect < 0.75 ? 4.9 : aspect < 1.0 ? 4.1 : 3.5;
    this.camera.position.set(0, 0.02, distZ);
    this.controls.target.set(0, -0.02, 0);
    this.controls.update();
  }

  /**
   * Build cubes, switch board, camera framing, and guides for the active mode.
   * @private
   */
  _setupModeWorld() {
    if (this.mode === 'experiment') {
      this._setupExperimentEntities();
    } else {
      this._setupSandboxEntities();
    }
  }

  /**
   * Set up the sandbox demo according to the active screen-size layout mode.
   * @private
   */
  _setupSandboxEntities() {
    if (this.layoutMode === 'mobile') {
      this._setupMobileSwitchDemo();
    } else {
      this._setupDesktopCubeDemo();
    }
  }

  /**
   * Restore default lighting, background, and floor visibility for cube worlds.
   * @private
   */
  _restoreDefaultEnvironment() {
    if (this.gridHelper) this.gridHelper.visible = true;
    if (this.floor) this.floor.visible = true;
    if (this.ambientLight) this.ambientLight.intensity = 0.9;
    if (this.directionalLight) this.directionalLight.intensity = 1.5;
    if (this.scene?.background && this.scene.background.isColor) {
      this.scene.background.setHex(0x18181f);
    }
  }

  /**
   * Set up the 3-cube Sandbox world (desktop layout).
   * @private
   */
  _setupDesktopCubeDemo() {
    this._restoreDefaultEnvironment();

    if (this.camera && this.controls) {
      this.camera.position.set(0, 1.5, 3);
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    }

    // Interactive Cubes: Light (left), Normal (center), Heavy (right) side-by-side
    this.lightCube = new InteractiveCube({
      scene: this.scene,
      world: this.physicsWorld,
      RAPIER,
      id: 'light',
      name: 'Light Cube',
      weightType: 'light',
      spawnPos: new THREE.Vector3(-0.65, 1.2, 0),
      ungrabGraceFrames: this.stickiness,
      texture: spongeTextureUrl,
    });

    this.normalCube = new InteractiveCube({
      scene: this.scene,
      world: this.physicsWorld,
      RAPIER,
      id: 'normal',
      name: 'Normal Cube',
      weightType: 'normal',
      spawnPos: new THREE.Vector3(0.0, 1.2, 0),
      ungrabGraceFrames: this.stickiness,
      texture: woodTextureUrl,
    });

    this.heavyCube = new InteractiveCube({
      scene: this.scene,
      world: this.physicsWorld,
      RAPIER,
      id: 'heavy',
      name: 'Heavy Cube',
      weightType: 'heavy',
      spawnPos: new THREE.Vector3(0.65, 1.2, 0),
      ungrabGraceFrames: this.stickiness,
      texture: metalTextureUrl,
    });

    this.cubes = [this.lightCube, this.normalCube, this.heavyCube];
    this.cube = this.normalCube;
  }

  /**
   * Set up the 3 vertically stacked virtual switch demo (mobile layout).
   * @private
   */
  _setupMobileSwitchDemo() {
    this._frameSandboxCamera();

    if (this.gridHelper) this.gridHelper.visible = false;
    if (this.floor) this.floor.visible = false;

    this._roomLightOn = true;
    this.switchBoard = new InteractiveSwitchBoard({
      scene: this.scene,
      audioContextProvider: () => this._getAudioContext(),
      onLightChange: (isOn) => {
        this._roomLightOn = Boolean(isOn);
      },
      onStateChange: (stateText) => {
        if (stateText !== this._lastCubeState) {
          this._lastCubeState = stateText;
          for (const cb of this._cubeStateCallbacks) {
            cb(stateText);
          }
        }
      },
    });
  }

  /**
   * Set up the 2-cube Pseudo-Haptics Experiment world with table,
   * target height markers, and ground depth projection guides.
   * @private
   */
  _setupExperimentEntities() {
    this._restoreDefaultEnvironment();
    if (this.camera && this.controls) {
      this.camera.position.set(0, 0.95, 2.0);
      this.controls.target.set(0, 0.28, 0);
      this.controls.update();
    }

    const cfg = EXPERIMENT_CONFIG;
    const halfSize = cfg.cubeSize / 2;
    const spawnY = cfg.tableY + halfSize;
    const targetY = cfg.tableY + cfg.targetHeightAboveTable;

    // Visual tabletop surface at y = tableY
    const tableGeo = new THREE.BoxGeometry(2.2, 0.04, 1.2);
    const tableMat = new THREE.MeshStandardMaterial({
      color: 0x262630,
      roughness: 0.85,
      metalness: 0.08,
    });
    const tableMesh = new THREE.Mesh(tableGeo, tableMat);
    tableMesh.position.set(0, cfg.tableY - 0.02, 0);
    tableMesh.receiveShadow = true;
    this.scene.add(tableMesh);
    this.experimentVisuals.push(tableMesh);

    const commonCubeOpts = {
      scene: this.scene,
      world: this.physicsWorld,
      RAPIER,
      weightType: 'experiment',
      size: cfg.cubeSize,
      grabRadius: cfg.grabRadius,
      floorY: cfg.tableY,
      ungrabGraceFrames: this.stickiness,
      disableTumble: true,
      lockRotation: true,
      releaseVelScale: 0.25,
      maxThrowSpeed: 1.2,
      cdRatio: 1.0,
    };

    this.leftCube = new InteractiveCube({
      ...commonCubeOpts,
      id: 'left',
      name: 'Left Cube',
      spawnPos: new THREE.Vector3(cfg.leftX, spawnY, cfg.spawnZ),
    });

    this.rightCube = new InteractiveCube({
      ...commonCubeOpts,
      id: 'right',
      name: 'Right Cube',
      spawnPos: new THREE.Vector3(cfg.rightX, spawnY, cfg.spawnZ),
    });

    this.cubes = [this.leftCube, this.rightCube];
    this.cube = this.leftCube;

    // Create Target Height Marker & Ground Projection Guide for Left and Right cubes
    const specs = [
      { cube: this.leftCube, x: cfg.leftX },
      { cube: this.rightCube, x: cfg.rightX },
    ];

    this.experimentPairs = specs.map(({ cube, x }) => {
      // 1. Target height ring (semi-transparent horizontal ring at 25cm scaled height)
      const markerGeo = new THREE.RingGeometry(0.13, 0.175, 48);
      const markerMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const targetMarker = new THREE.Mesh(markerGeo, markerMat);
      targetMarker.rotation.x = -Math.PI / 2;
      targetMarker.position.set(x, targetY, cfg.spawnZ);
      this.scene.add(targetMarker);
      this.experimentVisuals.push(targetMarker);

      // Crisp wireframe/outline ring around target marker
      const outlineGeo = new THREE.RingGeometry(0.175, 0.184, 48);
      const outlineMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const targetOutline = new THREE.Mesh(outlineGeo, outlineMat);
      targetOutline.rotation.x = -Math.PI / 2;
      targetOutline.position.set(x, targetY, cfg.spawnZ);
      this.scene.add(targetOutline);
      this.experimentVisuals.push(targetOutline);

      // 2. Static footprint reference circle on table directly under target marker
      const baseFootprintGeo = new THREE.RingGeometry(halfSize * 1.12, halfSize * 1.24, 36);
      const baseFootprintMat = new THREE.MeshBasicMaterial({
        color: 0x52525b,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const baseFootprint = new THREE.Mesh(baseFootprintGeo, baseFootprintMat);
      baseFootprint.rotation.x = -Math.PI / 2;
      baseFootprint.position.set(x, cfg.tableY + 0.002, cfg.spawnZ);
      this.scene.add(baseFootprint);
      this.experimentVisuals.push(baseFootprint);

      // 3. Dynamic ground projection shadow/circle directly underneath the cube
      const groundDiscGeo = new THREE.CircleGeometry(halfSize * 0.95, 32);
      const groundDiscMat = new THREE.MeshBasicMaterial({
        color: 0x09090b,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const groundDisc = new THREE.Mesh(groundDiscGeo, groundDiscMat);
      groundDisc.rotation.x = -Math.PI / 2;
      groundDisc.position.set(x, cfg.tableY + 0.003, cfg.spawnZ);
      this.scene.add(groundDisc);
      this.experimentVisuals.push(groundDisc);

      const groundRingGeo = new THREE.RingGeometry(halfSize * 0.95, halfSize * 1.08, 32);
      const groundRingMat = new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const groundRing = new THREE.Mesh(groundRingGeo, groundRingMat);
      groundRing.rotation.x = -Math.PI / 2;
      groundRing.position.set(x, cfg.tableY + 0.004, cfg.spawnZ);
      this.scene.add(groundRing);
      this.experimentVisuals.push(groundRing);

      return {
        cube,
        targetY,
        targetMarker,
        targetOutline,
        groundDisc,
        groundRing,
        wasReached: false,
      };
    });
  }

  /**
   * Configure experiment cube C/D ratios and colors, then reset cubes to initial positions.
   * @param {Object} config
   * @param {number} config.leftCdRatio
   * @param {number} config.rightCdRatio
   * @param {number} config.leftColor
   * @param {number} config.rightColor
   * @param {number|null} [config.leftEdgeColor]
   * @param {number|null} [config.rightEdgeColor]
   */
  configureExperimentCubes({
    leftCdRatio = 1.0,
    rightCdRatio = 1.0,
    leftColor = 0x808080,
    rightColor = 0x808080,
    leftEdgeColor = null,
    rightEdgeColor = null,
  } = {}) {
    if (this.mode !== 'experiment') return;

    this.clearHands();

    if (this.leftCube) {
      this.leftCube.setCdRatio(leftCdRatio);
      this.leftCube.setColor(leftColor, leftEdgeColor);
      this.leftCube.reset();
    }
    if (this.rightCube) {
      this.rightCube.setCdRatio(rightCdRatio);
      this.rightCube.setColor(rightColor, rightEdgeColor);
      this.rightCube.reset();
    }
    this.resetTargetMarkers();
  }

  /**
   * Reset target height marker states (e.g., on trial reset).
   */
  resetTargetMarkers() {
    for (let i = 0; i < this.experimentPairs.length; i++) {
      const pair = this.experimentPairs[i];
      pair.wasReached = false;
      pair.targetMarker.material.color.setHex(0x38bdf8);
      pair.targetMarker.material.opacity = 0.35;
      pair.targetOutline.material.color.setHex(0x38bdf8);
      pair.groundRing.material.color.setHex(0x94a3b8);
    }
  }

  /**
   * Unlock/resume Web Audio API context on user gesture.
   */
  unlockAudio() {
    try {
      if (!this._audioCtx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this._audioCtx = new AudioCtx();
        }
      }
      if (this._audioCtx && this._audioCtx.state === 'suspended') {
        this._audioCtx.resume().catch(() => {});
      }
    } catch (_) {}
  }

  _getAudioContext() {
    this.unlockAudio();
    if (!this._audioCtx || this._audioCtx.state !== 'running') return null;
    return this._audioCtx;
  }

  /**
   * Handle mouse/touch tap on the 3D switches in sandbox mode.
   * @param {PointerEvent} event
   * @private
   */
  _onPointerDown(event) {
    this.unlockAudio();
    if (this.mode !== 'sandbox' || !this.switchBoard || !this.camera || !this.renderer) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    this._pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this._pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    this._raycaster.setFromCamera(this._pointerNdc, this.camera);
    const hits = this._raycaster.intersectObjects(this.switchBoard.hitMeshes, false);
    if (hits.length > 0) {
      const switchId = hits[0].object?.userData?.switchId;
      if (switchId) {
        this.switchBoard.triggerSwitch(switchId);
      }
    }
  }

  /**
   * Play a short confirmation beep when a cube reaches the target height marker.
   * @param {number} [now=performance.now()]
   * @private
   */
  _playTargetBeep(now = performance.now()) {
    if (now - this._lastBeepTime < 250) return;
    this._lastBeepTime = now;

    this.unlockAudio();
    if (!this._audioCtx || this._audioCtx.state !== 'running') return;

    try {
      const ctx = this._audioCtx;
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, t);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.12, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.13);
    } catch (_) {}
  }

  /**
   * Create a 3D hand mesh group represented by a simple circle whose thickness
   * reflects the distance between the index finger and thumb.
   * @param {number} color Hex color code
   * @returns {Object}
   * @private
   */
  _createHandMeshGroup(color) {
    const group = new THREE.Group();
    group.visible = false;

    const circleGeo = new THREE.RingGeometry(
      CIRCLE_MIN_RADIUS - CIRCLE_MIN_THICKNESS * 0.5,
      CIRCLE_MIN_RADIUS + CIRCLE_MIN_THICKNESS * 0.5,
      CIRCLE_SEGMENTS
    );
    const circleMat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
    });
    const circle = new THREE.Mesh(circleGeo, circleMat);
    circle.castShadow = false;
    circle.receiveShadow = false;
    group.add(circle);

    const extrapolator = new HandExtrapolator({
      landmarkCount: 1,
      cdScalingEnabled: this.mode === 'experiment',
    });

    this.scene.add(group);
    return {
      group,
      circle,
      extrapolator,
      baseColor: color,
      isGripped: false,
      canGrab: false,
      _visualState: 'default',
      grabbedObject: null,
      _grabBaseY: null,
      _grabInputY: null,
      _releaseOffsetY: 0,
      targetRadius: CIRCLE_MIN_RADIUS,
      currentRadius: CIRCLE_MIN_RADIUS,
      _lastBuiltRadius: CIRCLE_MIN_RADIUS,
      targetThickness: CIRCLE_MIN_THICKNESS,
      currentThickness: CIRCLE_MIN_THICKNESS,
      _lastBuiltThickness: CIRCLE_MIN_THICKNESS,
      targetQuaternion: new THREE.Quaternion(),
    };
  }

  /**
   * Update 3D hand skeletons using detection results from HandDetector.
   * Feeds the newest 21 inference landmarks into the damped extrapolator
   * and updates grip visual cues.
   * @param {Object} detectionResult Result from HandDetector
   */
  updateHands(detectionResult) {
    const hands = detectionResult?.hands || [];
    const now = performance.now();

    for (let i = 0; i < this.handMeshes.length; i++) {
      const meshGroup = this.handMeshes[i];
      const hand = hands[i];

      if (!hand || !hand.landmarks || hand.landmarks.length < 21) {
        meshGroup.extrapolator.reset();
        meshGroup.group.visible = false;
        continue;
      }

      // 3D Visual feedback when gripped
      const isGripped = Boolean(hand.grip?.isGripped);
      if (meshGroup.isGripped !== isGripped) {
        meshGroup.isGripped = isGripped;
        this._updateHandVisuals(meshGroup);
      }

      // Horizontal motion across camera stream (normalized 0..1, mirrored)
      let deltaX = 0;
      if (hand.landmarks && hand.landmarks.length >= 10) {
        const palmX = (hand.landmarks[0].x + hand.landmarks[9].x) * 0.5;
        // Mirrored webcam: when moving hand to user's right, raw palmX decreases towards 0
        deltaX = (0.5 - palmX) * 2.0;
      }
      const xAnchor = hands.length === 1 ? 0 : (i === 0 ? -0.4 : 0.4);
      const xOffset = xAnchor + this.offsets.x + deltaX * 1.8 * this.multipliers.x;

      // Check which cube (if any) this hand is currently holding
      const holdingCube = meshGroup.grabbedObject;

      // Vertical elevation relative to camera center (in meters)
      const deltaY = hand.height?.meters || 0;
      const baseY = this.mode === 'experiment' ? EXPERIMENT_CONFIG.handBaselineY : 1.0;
      const rawY = baseY + this.offsets.y + deltaY * 2.5 * this.multipliers.y;

      let yElevation = rawY;
      if (this.mode !== 'experiment') {
        if (holdingCube && holdingCube.isGrabbed) {
          if (meshGroup._grabBaseY === null) {
            // Initialize grab reference position to avoid any sudden vertical jump
            meshGroup._grabBaseY = rawY;
            meshGroup._grabInputY = rawY;
            meshGroup._releaseOffsetY = 0;
          }
          // Cube weight Y-multiplier: Light (1.2x), Normal (1.0x), Heavy (0.8x)
          const weightFactor = holdingCube.yMultiplier ?? 1.0;
          const movementFromGrab = rawY - meshGroup._grabInputY;
          yElevation = meshGroup._grabBaseY + movementFromGrab * weightFactor;
          meshGroup._releaseOffsetY = yElevation - rawY;
        } else {
          meshGroup._grabBaseY = null;
          meshGroup._grabInputY = null;
          if (meshGroup._releaseOffsetY) {
            meshGroup._releaseOffsetY *= 0.85;
            if (Math.abs(meshGroup._releaseOffsetY) < 0.001) {
              meshGroup._releaseOffsetY = 0;
            }
            yElevation = rawY + meshGroup._releaseOffsetY;
          }
        }
      }

      // Depth distance relative to 0.5m baseline (in meters)
      let deltaZ = -(hand.distance?.meters ? hand.distance.meters - 0.5 : 0);
      if (this.flipZ) {
        deltaZ = -deltaZ;
      }
      const zDepth = 0.0 + this.offsets.z + deltaZ * 3.0 * this.multipliers.z;

      const circlePos = new THREE.Vector3(xOffset, yElevation, zDepth);

      // Map normalized thumb-to-index distance ratio to flat ring size and thickness
      const ratio = hand.grip?.ratio ?? 0.8;
      const t = Math.max(
        0,
        Math.min(1, (ratio - MIN_PINCH_RATIO) / (MAX_PINCH_RATIO - MIN_PINCH_RATIO))
      );
      let targetRadius =
        CIRCLE_MIN_RADIUS + t * (CIRCLE_MAX_RADIUS - CIRCLE_MIN_RADIUS);
      if (this.mode === 'experiment' && holdingCube && holdingCube.isGrabbed) {
        // Prevent ring from collapsing inside the cube mesh while holding
        targetRadius = Math.max(targetRadius, holdingCube.halfSize * 1.18);
      }
      meshGroup.targetRadius = targetRadius;
      meshGroup.targetThickness =
        CIRCLE_MIN_THICKNESS + t * (CIRCLE_MAX_THICKNESS - CIRCLE_MIN_THICKNESS);

      // Orient the ring so its plane is parallel to the palm (align local +Z to palm normal)
      const palmNormal = hand.palm?.normal;
      if (palmNormal) {
        _tmpPalmNormal.set(
          palmNormal.x,
          palmNormal.y,
          this.flipZ ? -palmNormal.z : palmNormal.z
        );
        if (_tmpPalmNormal.lengthSq() > 0.0001) {
          _tmpPalmNormal.normalize();
          meshGroup.targetQuaternion.setFromUnitVectors(CIRCLE_FORWARD, _tmpPalmNormal);
        }
      }

      meshGroup.extrapolator.onInference([circlePos], now);
    }
  }

  /**
   * Hide all 3D hands (e.g. when tracking stops).
   */
  clearHands() {
    this.handMeshes.forEach((meshGroup) => {
      meshGroup.extrapolator.reset();
      meshGroup.group.visible = false;
      meshGroup._grabBaseY = null;
      meshGroup._grabInputY = null;
      meshGroup._releaseOffsetY = 0;
      meshGroup.grabbedObject = null;
      meshGroup.targetRadius = CIRCLE_MIN_RADIUS;
      meshGroup.currentRadius = CIRCLE_MIN_RADIUS;
      meshGroup.targetThickness = CIRCLE_MIN_THICKNESS;
      meshGroup.currentThickness = CIRCLE_MIN_THICKNESS;
      meshGroup.targetQuaternion.identity();
      if (meshGroup.circle) {
        meshGroup.circle.quaternion.identity();
      }
      if (meshGroup.isGripped) {
        meshGroup.isGripped = false;
        meshGroup._visualState = 'default';
        if (meshGroup.circle) {
          meshGroup.circle.material.color.setHex(meshGroup.baseColor);
        }
      }
    });

    // Release all cubes held by cleared hands
    this.cubes.forEach((cube) => {
      if (cube.isGrabbed) {
        cube.release();
      }
    });
  }

  /**
   * Reset all interactive cubes to their spawn positions.
   */
  resetCubes() {
    if (this.switchBoard) {
      this.switchBoard.reset();
    }
    this.cubes.forEach((cube) => cube.reset());
    if (this.mode === 'experiment') {
      this.resetTargetMarkers();
    }
  }

  /**
   * Reset interactive cubes (alias for resetCubes).
   */
  resetCube() {
    this.resetCubes();
  }

  /**
   * Update hand joint and bone colors based on grip and grabbable cube proximity.
   * @param {Object} meshGroup Hand mesh group
   * @private
   */
  _updateHandVisuals(meshGroup) {
    const nextState = meshGroup.isGripped
      ? 'gripped'
      : meshGroup.canGrab
      ? 'grabbable'
      : 'default';
    if (meshGroup._visualState === nextState) return;
    meshGroup._visualState = nextState;

    const activeColor =
      nextState === 'gripped'
        ? 0xf43f5e
        : nextState === 'grabbable'
        ? 0x22c55e
        : meshGroup.baseColor;

    if (meshGroup.circle) {
      meshGroup.circle.material.color.setHex(activeColor);
    }
  }

  /**
   * Frame update logic: updates controls, animations, and dynamic state.
   * Runs on every Three.js render frame (60+ FPS) to perform damped extrapolation
   * between the ~30 FPS webcam inference updates for all 21 landmarks and bones,
   * and steps the interactive cubes' physics and grabbing simulation.
   * @param {number} deltaTime Time elapsed since previous frame in seconds
   */
  update(deltaTime) {
    if (this.controls) {
      this.controls.update();
    }

    const now = performance.now();
    const dt = Math.min(Math.max(deltaTime, 0.0001), 0.05);
    const thicknessAlpha = 1 - Math.exp(-18 * dt);

    for (let i = 0; i < this.handMeshes.length; i++) {
      const meshGroup = this.handMeshes[i];
      meshGroup.extrapolator.update(deltaTime, now, meshGroup, null);
      if (meshGroup.circle && meshGroup.group.visible) {
        meshGroup.circle.quaternion.slerp(meshGroup.targetQuaternion, thicknessAlpha);
        meshGroup.currentRadius +=
          (meshGroup.targetRadius - meshGroup.currentRadius) * thicknessAlpha;
        meshGroup.currentThickness +=
          (meshGroup.targetThickness - meshGroup.currentThickness) * thicknessAlpha;
        if (
          Math.abs(meshGroup.currentRadius - meshGroup._lastBuiltRadius) > 0.0005 ||
          Math.abs(meshGroup.currentThickness - meshGroup._lastBuiltThickness) > 0.0005
        ) {
          meshGroup.circle.geometry.dispose();
          meshGroup.circle.geometry = new THREE.RingGeometry(
            meshGroup.currentRadius - meshGroup.currentThickness * 0.5,
            meshGroup.currentRadius + meshGroup.currentThickness * 0.5,
            CIRCLE_SEGMENTS
          );
          meshGroup._lastBuiltRadius = meshGroup.currentRadius;
          meshGroup._lastBuiltThickness = meshGroup.currentThickness;
        }
      }
    }

    // Update sandbox switch board & room illumination toggle
    if (this.mode === 'sandbox' && this.switchBoard) {
      this.switchBoard.update(deltaTime, this.handMeshes);
      const lightAlpha = 1 - Math.exp(-8 * dt);
      if (this.directionalLight) {
        const targetDir = this._roomLightOn ? 1.35 : 0.22;
        this.directionalLight.intensity += (targetDir - this.directionalLight.intensity) * lightAlpha;
      }
      if (this.ambientLight) {
        const targetAmb = this._roomLightOn ? 0.72 : 0.16;
        this.ambientLight.intensity += (targetAmb - this.ambientLight.intensity) * lightAlpha;
      }
      if (this.scene?.background && this.scene.background.isColor) {
        const targetHex = this._roomLightOn ? 0x1e222a : 0x0b0c10;
        const targetColor = new THREE.Color(targetHex);
        this.scene.background.lerp(targetColor, lightAlpha);
      }
      for (let i = 0; i < this.handMeshes.length; i++) {
        this._updateHandVisuals(this.handMeshes[i]);
      }
      return;
    }

    // Step Rapier 3D physics simulation
    if (this.physicsWorld) {
      this.physicsWorld.step();
    }

    // Update all interactive cubes & hand grab/release interactions
    for (let c = 0; c < this.cubes.length; c++) {
      this.cubes[c].update(deltaTime, this.handMeshes);
    }

    // Sync C/D ratio state, finger-penetration clamping, and hand colors
    for (let i = 0; i < this.handMeshes.length; i++) {
      const meshGroup = this.handMeshes[i];
      if (this.mode === 'experiment') {
        meshGroup.extrapolator.setGrabState(
          Boolean(meshGroup.grabbedObject),
          meshGroup.grabbedObject?.cdRatio ?? 1.0
        );
        this._clampHandToGrabbedCubeSurface(meshGroup);
      }
      meshGroup.canGrab =
        !meshGroup.grabbedObject &&
        this.cubes.some((cube) => cube.isHandInGrabRange(meshGroup));
      this._updateHandVisuals(meshGroup);
    }

    // Update target height markers & ground depth projection guides in experiment mode
    if (this.mode === 'experiment') {
      this._updateTargetMarkersAndDepthGuides(now);
    }

    // Determine aggregate human-readable cube state
    const grabbedCube = this.cubes.find((c) => c.isGrabbed);
    const hoveredCube = this.cubes.find((c) => c.isHovered);

    let state = 'Free';
    if (grabbedCube) {
      this.cube = grabbedCube;
      state =
        this.mode === 'experiment'
          ? `Grabbed (${grabbedCube.name} λ=${grabbedCube.cdRatio})`
          : `Grabbed (${grabbedCube.name} ${grabbedCube.yMultiplier}x Y)`;
    } else if (hoveredCube) {
      this.cube = hoveredCube;
      state = `Ready (${hoveredCube.name})`;
    } else {
      const anyInAir = this.cubes.some(
        (c) => c.position.y > c.floorY + c.halfSize + 0.05
      );
      state = anyInAir ? 'In Air' : 'Free';
    }

    if (state !== this._lastCubeState) {
      this._lastCubeState = state;
      for (const cb of this._cubeStateCallbacks) {
        cb(state);
      }
    }
  }

  /**
   * Prevent the visual hand ring from penetrating inside the held cube mesh
   * by clamping its display position to at least the cube's surface boundary.
   * @param {Object} meshGroup
   * @private
   */
  _clampHandToGrabbedCubeSurface(meshGroup) {
    const cube = meshGroup.grabbedObject;
    if (!cube || !cube.isGrabbed || !meshGroup.circle || !meshGroup.group.visible) {
      return;
    }

    const surfaceMargin = cube.halfSize + 0.015;
    _tmpClampRel.copy(meshGroup.circle.position).sub(cube.position);

    const ax = Math.abs(_tmpClampRel.x);
    const ay = Math.abs(_tmpClampRel.y);
    const az = Math.abs(_tmpClampRel.z);

    if (ax < surfaceMargin && ay < surfaceMargin && az < surfaceMargin) {
      if (_tmpClampRel.lengthSq() < 1e-6) {
        _tmpClampRel.set(0, 0, surfaceMargin);
      } else if (az >= ax && az >= ay) {
        _tmpClampRel.z = Math.sign(_tmpClampRel.z || 1) * surfaceMargin;
      } else if (ax >= ay && ax >= az) {
        _tmpClampRel.x = Math.sign(_tmpClampRel.x || 1) * surfaceMargin;
      } else {
        _tmpClampRel.y = Math.sign(_tmpClampRel.y || 1) * surfaceMargin;
      }
      meshGroup.circle.position.copy(cube.position).add(_tmpClampRel);
    }
  }

  /**
   * Update target height markers (green + beep on target reach)
   * and ground projection circles underneath each cube.
   * @param {number} now
   * @private
   */
  _updateTargetMarkersAndDepthGuides(now) {
    const cfg = EXPERIMENT_CONFIG;
    const tol = cfg.targetTolerance;

    for (let i = 0; i < this.experimentPairs.length; i++) {
      const pair = this.experimentPairs[i];
      const { cube, targetY, targetMarker, targetOutline, groundDisc, groundRing } = pair;
      if (!cube) continue;

      // Keep depth projection directly beneath cube on the tabletop
      groundDisc.position.set(cube.position.x, cfg.tableY + 0.003, cube.position.z);
      groundRing.position.set(cube.position.x, cfg.tableY + 0.004, cube.position.z);

      const isReached = Math.abs(cube.position.y - targetY) <= tol;
      if (isReached !== pair.wasReached) {
        if (isReached) {
          targetMarker.material.color.setHex(0x22c55e);
          targetMarker.material.opacity = 0.72;
          targetOutline.material.color.setHex(0x22c55e);
          groundRing.material.color.setHex(0x22c55e);
          this._playTargetBeep(now);
        } else {
          targetMarker.material.color.setHex(0x38bdf8);
          targetMarker.material.opacity = 0.35;
          targetOutline.material.color.setHex(0x38bdf8);
          groundRing.material.color.setHex(0x94a3b8);
        }
        pair.wasReached = isReached;
      }
    }
  }

  /**
   * Render the Three.js scene with the active camera.
   */
  render() {
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Main animation loop step.
   * @private
   */
  _animate() {
    if (!this.isRunning) return;

    this._animationFrameId = requestAnimationFrame(() => this._animate());

    const deltaTime = this.clock.getDelta();
    this.update(deltaTime);
    this.render();

    // Track render FPS
    this._renderFrameCount++;
    const now = performance.now();
    const elapsed = now - this._lastFpsTime;
    if (elapsed >= 500) {
      this.renderFps = Math.round((this._renderFrameCount * 1000) / elapsed);
      this._renderFrameCount = 0;
      this._lastFpsTime = now;
      for (const cb of this._fpsCallbacks) {
        cb(this.renderFps);
      }
    }
  }

  /**
   * Register a callback for render FPS updates.
   * @param {Function} callback
   * @returns {Function} Unsubscribe function
   */
  onRenderFps(callback) {
    this._fpsCallbacks.add(callback);
    return () => this._fpsCallbacks.delete(callback);
  }

  /**
   * Register a callback for cube state updates ('Rest' | 'In Air' | 'Ready' | 'Grabbed').
   * @param {Function} callback
   * @returns {Function} Unsubscribe function
   */
  onCubeState(callback) {
    this._cubeStateCallbacks.add(callback);
    return () => this._cubeStateCallbacks.delete(callback);
  }

  /**
   * Lock or unlock calibration settings (multipliers, offsets, flipZ, stickiness).
   * @param {boolean} locked
   */
  setSettingsLocked(locked) {
    this.settingsLocked = Boolean(locked);
  }

  /**
   * Set motion multiplier for a specific axis ('x' | 'y' | 'z').
   * @param {'x'|'y'|'z'} axis
   * @param {number} value
   */
  setMovementMultiplier(axis, value) {
    if (this.settingsLocked) return;
    if (axis in this.multipliers) {
      this.multipliers[axis] = Math.max(0.1, Math.min(10.0, parseFloat(value) || 1.0));
    }
  }

  /**
   * Set multiple movement multipliers.
   * @param {{x?: number, y?: number, z?: number}} multipliers
   */
  setMovementMultipliers(multipliers = {}) {
    if (this.settingsLocked) return;
    if (multipliers.x !== undefined) this.setMovementMultiplier('x', multipliers.x);
    if (multipliers.y !== undefined) this.setMovementMultiplier('y', multipliers.y);
    if (multipliers.z !== undefined) this.setMovementMultiplier('z', multipliers.z);
  }

  /**
   * Set baseline position offset for a specific axis ('x' | 'y' | 'z') in meters.
   * @param {'x'|'y'|'z'} axis
   * @param {number} value
   */
  setHandOffset(axis, value) {
    if (this.settingsLocked) return;
    if (axis in this.offsets) {
      this.offsets[axis] = Math.max(-5.0, Math.min(5.0, parseFloat(value) || 0.0));
    }
  }

  /**
   * Set baseline position offsets for multiple axes.
   * @param {{x?: number, y?: number, z?: number}} offsets
   */
  setHandOffsets(offsets = {}) {
    if (this.settingsLocked) return;
    if (offsets.x !== undefined) this.setHandOffset('x', offsets.x);
    if (offsets.y !== undefined) this.setHandOffset('y', offsets.y);
    if (offsets.z !== undefined) this.setHandOffset('z', offsets.z);
  }

  /**
   * Set whether Z-axis motion and hand direction are flipped.
   * @param {boolean} flip
   */
  setFlipZ(flip) {
    if (this.settingsLocked) return;
    this.flipZ = Boolean(flip);
  }

  /**
   * Set grab stickiness (grace frames before releasing on un-grab).
   * @param {number} frames Number of frames (0 = immediate release / no stickiness)
   */
  setStickiness(frames) {
    if (this.settingsLocked) return;
    this.stickiness = Math.max(0, Math.round(Number(frames) || 0));
    if (this.cubes) {
      for (let i = 0; i < this.cubes.length; i++) {
        this.cubes[i].setUngrabGraceFrames(this.stickiness);
      }
    }
  }

  /**
   * Get current stickiness in frames.
   * @returns {number}
   */
  getStickiness() {
    return this.stickiness;
  }

  /**
   * Start or resume the animation loop.
   */
  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.clock.start();
    this._animate();
  }

  /**
   * Pause the animation loop.
   */
  stop() {
    this.isRunning = false;
    if (this._animationFrameId) {
      cancelAnimationFrame(this._animationFrameId);
      this._animationFrameId = null;
    }
  }

  /**
   * Handle browser viewport resizing.
   * @private
   */
  _onResize() {
    if (!this.camera || !this.renderer) return;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    if (this.mode === 'sandbox' && this.switchBoard) {
      this._frameSandboxCamera();
    }
  }

  /**
   * Clean up resources and event listeners.
   */
  dispose() {
    this.stop();
    window.removeEventListener('resize', this._onResize);
    if (this.renderer?.domElement) {
      this.renderer.domElement.removeEventListener('pointerdown', this._onPointerDown);
    }

    this._disposeModeEntities();

    if (this._audioCtx) {
      this._audioCtx.close().catch(() => {});
      this._audioCtx = null;
    }

    if (this.physicsWorld) {
      this.physicsWorld.free();
      this.physicsWorld = null;
    }

    if (this.floor) {
      this.floor.geometry.dispose();
      this.floor.material.dispose();
      this.scene.remove(this.floor);
    }

    if (this.controls) {
      this.controls.dispose();
    }

    if (this.renderer) {
      this.renderer.dispose();
      if (this.renderer.domElement.parentNode) {
        this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
      }
    }
  }
}
