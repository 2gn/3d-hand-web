import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { HAND_LANDMARKS } from './handDetector.js';

const CIRCLE_RADIUS = 0.14;
const CIRCLE_MIN_TUBE = 0.008;
const CIRCLE_MAX_TUBE = 0.045;
const CIRCLE_RADIAL_SEGMENTS = 16;
const CIRCLE_TUBULAR_SEGMENTS = 48;
const MIN_PINCH_RATIO = 0.15;
const MAX_PINCH_RATIO = 1.35;
const CIRCLE_FORWARD = new THREE.Vector3(0, 0, 1);
const _tmpPalmNormal = new THREE.Vector3();
import { HandExtrapolator } from './handExtrapolator.js';
import { InteractiveCube } from './interactiveCube.js';
import spongeTextureUrl from './resources/images/sponge.jpg';
import woodTextureUrl from './resources/images/wood.jpg';
import metalTextureUrl from './resources/images/metal.png';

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
   */
  constructor(container = document.getElementById('canvas-container')) {
    this.container = container;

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
    this.ambientLight = null;
    this.directionalLight = null;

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

    this._onResize = this._onResize.bind(this);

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

    // Instantiate 3D hand skeletons (supports up to 2 hands)
    this.handMeshes = this.handColors.map((color) => this._createHandMeshGroup(color));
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

    const circleGeo = new THREE.TorusGeometry(
      CIRCLE_RADIUS,
      CIRCLE_MIN_TUBE,
      CIRCLE_RADIAL_SEGMENTS,
      CIRCLE_TUBULAR_SEGMENTS
    );
    const circleMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.3,
      metalness: 0.4,
    });
    const circle = new THREE.Mesh(circleGeo, circleMat);
    circle.castShadow = true;
    group.add(circle);

    const extrapolator = new HandExtrapolator({ landmarkCount: 1 });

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
      targetTubeRadius: CIRCLE_MIN_TUBE,
      currentTubeRadius: CIRCLE_MIN_TUBE,
      _lastBuiltTubeRadius: CIRCLE_MIN_TUBE,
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

      // Use worldLandmarks (metric coordinates in meters), fallback to normalized landmarks
      const landmarks = hand.worldLandmarks?.length === 21 ? hand.worldLandmarks : hand.landmarks;
      const scale = 10;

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
      const rawY = 1.0 + this.offsets.y + deltaY * 2.5 * this.multipliers.y;

      let yElevation = rawY;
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

      // Depth distance relative to 0.5m baseline (in meters)
      let deltaZ = -(hand.distance?.meters ? hand.distance.meters - 0.5 : 0);
      if (this.flipZ) {
        deltaZ = -deltaZ;
      }
      const zDepth = 0.0 + this.offsets.z + deltaZ * 3.0 * this.multipliers.z;

      const baseOffset = new THREE.Vector3(xOffset, yElevation, zDepth);

      // Compute 3D target position for the hand circle (midpoint of thumb tip & index tip)
      const thumbTip = landmarks[HAND_LANDMARKS.THUMB_TIP];
      const indexTip = landmarks[HAND_LANDMARKS.INDEX_FINGER_TIP];
      const midX = (thumbTip.x + indexTip.x) * 0.5;
      const midY = (thumbTip.y + indexTip.y) * 0.5;
      const midZ = ((thumbTip.z || 0) + (indexTip.z || 0)) * 0.5;
      const circlePos = new THREE.Vector3(
        -midX * scale + baseOffset.x,
        -midY * scale + baseOffset.y,
        (this.flipZ ? midZ * scale : -midZ * scale) + baseOffset.z
      );

      // Map normalized thumb-to-index distance ratio to circle thickness (tube radius)
      const ratio = hand.grip?.ratio ?? 0.8;
      const t = Math.max(
        0,
        Math.min(1, (ratio - MIN_PINCH_RATIO) / (MAX_PINCH_RATIO - MIN_PINCH_RATIO))
      );
      meshGroup.targetTubeRadius = CIRCLE_MIN_TUBE + t * (CIRCLE_MAX_TUBE - CIRCLE_MIN_TUBE);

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
      meshGroup.targetTubeRadius = CIRCLE_MIN_TUBE;
      meshGroup.currentTubeRadius = CIRCLE_MIN_TUBE;
      meshGroup.targetQuaternion.identity();
      if (meshGroup.circle) {
        meshGroup.circle.quaternion.identity();
      }
      if (meshGroup.isGripped) {
        meshGroup.isGripped = false;
        meshGroup._visualState = 'default';
        if (meshGroup.circle) {
          meshGroup.circle.material.color.setHex(meshGroup.baseColor);
          meshGroup.circle.material.emissive.setHex(0x000000);
          meshGroup.circle.material.emissiveIntensity = 0.0;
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
    this.cubes.forEach((cube) => cube.reset());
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
    const emissiveColor =
      nextState === 'gripped'
        ? 0xf43f5e
        : nextState === 'grabbable'
        ? 0x22c55e
        : 0x000000;
    const emissiveIntensity =
      nextState === 'gripped' ? 0.4 : nextState === 'grabbable' ? 0.3 : 0.0;

    if (meshGroup.circle) {
      meshGroup.circle.material.color.setHex(activeColor);
      meshGroup.circle.material.emissive.setHex(emissiveColor);
      meshGroup.circle.material.emissiveIntensity = emissiveIntensity;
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
        meshGroup.currentTubeRadius +=
          (meshGroup.targetTubeRadius - meshGroup.currentTubeRadius) * thicknessAlpha;
        if (Math.abs(meshGroup.currentTubeRadius - meshGroup._lastBuiltTubeRadius) > 0.0005) {
          meshGroup.circle.geometry.dispose();
          meshGroup.circle.geometry = new THREE.TorusGeometry(
            CIRCLE_RADIUS,
            meshGroup.currentTubeRadius,
            CIRCLE_RADIAL_SEGMENTS,
            CIRCLE_TUBULAR_SEGMENTS
          );
          meshGroup._lastBuiltTubeRadius = meshGroup.currentTubeRadius;
        }
      }
    }

    // Step Rapier 3D physics simulation
    if (this.physicsWorld) {
      this.physicsWorld.step();
    }

    // Update all 3 interactive cubes & hand grab/release interactions
    for (let c = 0; c < this.cubes.length; c++) {
      this.cubes[c].update(deltaTime, this.handMeshes);
    }

    // Update hand colors based on grip and grabbable proximity
    for (let i = 0; i < this.handMeshes.length; i++) {
      const meshGroup = this.handMeshes[i];
      meshGroup.canGrab =
        !meshGroup.grabbedObject &&
        this.cubes.some((cube) => cube.isHandInGrabRange(meshGroup));
      this._updateHandVisuals(meshGroup);
    }

    // Determine aggregate human-readable cube state
    const grabbedCube = this.cubes.find((c) => c.isGrabbed);
    const hoveredCube = this.cubes.find((c) => c.isHovered);

    let state = 'Free';
    if (grabbedCube) {
      this.cube = grabbedCube;
      state = `Grabbed (${grabbedCube.name} ${grabbedCube.yMultiplier}x Y)`;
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
   * Set motion multiplier for a specific axis ('x' | 'y' | 'z').
   * @param {'x'|'y'|'z'} axis
   * @param {number} value
   */
  setMovementMultiplier(axis, value) {
    if (axis in this.multipliers) {
      this.multipliers[axis] = Math.max(0.1, Math.min(10.0, parseFloat(value) || 1.0));
    }
  }

  /**
   * Set multiple movement multipliers.
   * @param {{x?: number, y?: number, z?: number}} multipliers
   */
  setMovementMultipliers(multipliers = {}) {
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
    if (axis in this.offsets) {
      this.offsets[axis] = Math.max(-5.0, Math.min(5.0, parseFloat(value) || 0.0));
    }
  }

  /**
   * Set baseline position offsets for multiple axes.
   * @param {{x?: number, y?: number, z?: number}} offsets
   */
  setHandOffsets(offsets = {}) {
    if (offsets.x !== undefined) this.setHandOffset('x', offsets.x);
    if (offsets.y !== undefined) this.setHandOffset('y', offsets.y);
    if (offsets.z !== undefined) this.setHandOffset('z', offsets.z);
  }

  /**
   * Set whether Z-axis motion and hand direction are flipped.
   * @param {boolean} flip
   */
  setFlipZ(flip) {
    this.flipZ = Boolean(flip);
  }

  /**
   * Set grab stickiness (grace frames before releasing on un-grab).
   * @param {number} frames Number of frames (0 = immediate release / no stickiness)
   */
  setStickiness(frames) {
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
  }

  /**
   * Clean up resources and event listeners.
   */
  dispose() {
    this.stop();
    window.removeEventListener('resize', this._onResize);

    if (this.cubes) {
      this.cubes.forEach((cube) => cube.dispose());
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
