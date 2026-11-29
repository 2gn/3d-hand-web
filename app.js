import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { HAND_CONNECTIONS, HAND_LANDMARKS } from './handDetector.js';
import { HandExtrapolator } from './handExtrapolator.js';
import { InteractiveCube } from './interactiveCube.js';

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

    // World entities
    this.handMeshes = [];
    this.gridHelper = null;
    this.floor = null;
    this.cube = null;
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

    // Interactive Cube with gravity and grabbing physics
    this.cube = new InteractiveCube({
      scene: this.scene,
      size: 0.35,
      spawnPos: new THREE.Vector3(0, 1.2, 0),
      gravity: -9.8,
    });

    // Instantiate 3D hand skeletons (supports up to 2 hands)
    this.handMeshes = this.handColors.map((color) => this._createHandMeshGroup(color));
  }

  /**
   * Create a 3D hand mesh group containing 21 joint spheres and bone connection lines.
   * @param {number} color Hex color code
   * @returns {Object}
   * @private
   */
  _createHandMeshGroup(color) {
    const group = new THREE.Group();
    group.visible = false;

    // Joint spheres (21 hand landmarks)
    const sphereGeo = new THREE.SphereGeometry(0.025, 16, 16);
    const sphereMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.3,
      metalness: 0.4,
    });

    const joints = [];
    for (let i = 0; i < 21; i++) {
      const joint = new THREE.Mesh(sphereGeo, sphereMat);
      joint.castShadow = true;
      group.add(joint);
      joints.push(joint);
    }

    // Bones / skeleton connection lines (21 connections)
    const boneMat = new THREE.LineBasicMaterial({
      color,
      linewidth: 2,
      transparent: true,
      opacity: 0.8,
    });

    const bones = HAND_CONNECTIONS.map(() => {
      const geom = new THREE.BufferGeometry();
      const positions = new Float32Array(6); // 2 vertices * 3 coords
      geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const line = new THREE.Line(geom, boneMat);
      group.add(line);
      return line;
    });

    const extrapolator = new HandExtrapolator({ landmarkCount: 21 });

    this.scene.add(group);
    return {
      group,
      joints,
      bones,
      extrapolator,
      baseColor: color,
      isGripped: false,
      _grabBaseY: null,
      _grabInputY: null,
      _releaseOffsetY: 0,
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
        const activeColor = isGripped ? 0xf43f5e : meshGroup.baseColor;
        meshGroup.joints.forEach((joint) => {
          joint.material.color.setHex(activeColor);
          if (isGripped) {
            joint.material.emissive.setHex(0xf43f5e);
            joint.material.emissiveIntensity = 0.4;
          } else {
            joint.material.emissive.setHex(0x000000);
            joint.material.emissiveIntensity = 0.0;
          }
        });
        meshGroup.bones.forEach((bone) => {
          bone.material.color.setHex(activeColor);
        });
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

      // Check if this hand is currently holding the heavy cube
      const isHoldingCube = Boolean(
        this.cube &&
        this.cube.isGrabbed &&
        (this.cube.grabbedByHand === meshGroup || this.cube.grabbedByHand === null)
      );

      // Vertical elevation relative to camera center (in meters)
      const deltaY = hand.height?.meters || 0;
      const rawY = 1.0 + this.offsets.y + deltaY * 2.5 * this.multipliers.y;

      let yElevation = rawY;
      if (isHoldingCube) {
        if (meshGroup._grabBaseY === null) {
          // Initialize grab reference position to avoid any sudden vertical jump
          meshGroup._grabBaseY = rawY;
          meshGroup._grabInputY = rawY;
          meshGroup._releaseOffsetY = 0;
        }
        // Heavy cube effect: hand movement along the Y axis is multiplied by 0.8
        const heavyFactor = this.cube.heavyMultiplierY ?? 0.8;
        const movementFromGrab = rawY - meshGroup._grabInputY;
        yElevation = meshGroup._grabBaseY + movementFromGrab * heavyFactor;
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

      // Compute 3D target positions for all 21 landmarks
      // When flipZ is enabled: flip hand facing direction along Z so palm points into the scene
      const hand3DPositions = landmarks.map((lm) => {
        const xLocal = -lm.x * scale;
        const yLocal = -lm.y * scale;
        const zLocal = this.flipZ ? lm.z * scale : -lm.z * scale;
        return new THREE.Vector3(
          xLocal + baseOffset.x,
          yLocal + baseOffset.y,
          zLocal + baseOffset.z
        );
      });

      meshGroup.extrapolator.onInference(hand3DPositions, now);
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
      if (meshGroup.isGripped) {
        meshGroup.isGripped = false;
        meshGroup.joints.forEach((joint) => {
          joint.material.color.setHex(meshGroup.baseColor);
          joint.material.emissive.setHex(0x000000);
          joint.material.emissiveIntensity = 0.0;
        });
        meshGroup.bones.forEach((bone) => {
          bone.material.color.setHex(meshGroup.baseColor);
        });
      }
    });

    // Release cube if it was held by a cleared hand
    if (this.cube && this.cube.isGrabbed) {
      this.cube.release();
    }
  }

  /**
   * Reset the interactive cube to its spawn position.
   */
  resetCube() {
    if (this.cube) {
      this.cube.reset();
    }
  }

  /**
   * Frame update logic: updates controls, animations, and dynamic state.
   * Runs on every Three.js render frame (60+ FPS) to perform damped extrapolation
   * between the ~30 FPS webcam inference updates for all 21 landmarks and bones,
   * and steps the interactive cube physics and grabbing simulation.
   * @param {number} deltaTime Time elapsed since previous frame in seconds
   */
  update(deltaTime) {
    if (this.controls) {
      this.controls.update();
    }

    const now = performance.now();
    for (let i = 0; i < this.handMeshes.length; i++) {
      const meshGroup = this.handMeshes[i];
      meshGroup.extrapolator.update(deltaTime, now, meshGroup, HAND_CONNECTIONS);
    }

    // Update cube physics & hand grab/release interactions
    if (this.cube) {
      this.cube.update(deltaTime, this.handMeshes);

      // Determine human-readable cube state
      const state = this.cube.isGrabbed
        ? 'Grabbed (Heavy 0.8x Y)'
        : this.cube.isHovered
        ? 'Ready'
        : this.cube.position.y > this.cube.floorY + this.cube.halfSize + 0.05
        ? 'In Air'
        : 'Rest';

      if (state !== this._lastCubeState) {
        this._lastCubeState = state;
        for (const cb of this._cubeStateCallbacks) {
          cb(state);
        }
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

    if (this.cube) {
      this.cube.dispose();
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
