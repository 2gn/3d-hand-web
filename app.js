import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { HAND_CONNECTIONS } from './handDetector.js';

/**
 * Three.js 3D Hand Visualization Application.
 * Encapsulates the entire Three.js scene, camera, renderer, controls,
 * world initialization, animation loop, and 3D hand landmarks tracking.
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
    this.ambientLight = null;
    this.directionalLight = null;

    // Animation state
    this._animationFrameId = null;
    this.isRunning = false;

    // Hand styling colors: [Left: sky blue, Right: purple]
    this.handColors = [0x38bdf8, 0xa855f7];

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
   * Initialize the 3D world: lighting, environment, grid, and hand meshes.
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
    this.scene.add(this.directionalLight);

    // Ground grid helper
    this.gridHelper = new THREE.GridHelper(10, 10, 0x4f46e5, 0x2e2e38);
    this.scene.add(this.gridHelper);

    // Instantiate 3D hand skeletons (supports up to 2 hands)
    this.handMeshes = this.handColors.map((color) => this._createHandMeshGroup(color));
  }

  /**
   * Create a 3D hand mesh group containing 21 joint spheres and bone lines.
   * @param {number} color Hex color code
   * @returns {{ group: THREE.Group, joints: THREE.Mesh[], bones: THREE.Line[] }}
   * @private
   */
  _createHandMeshGroup(color) {
    const group = new THREE.Group();
    group.visible = false;

    // Joint spheres (21 landmarks)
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

    // Bones / skeleton connection lines
    const boneMat = new THREE.LineBasicMaterial({
      color,
      linewidth: 2,
      transparent: true,
      opacity: 0.8,
    });

    const bones = HAND_CONNECTIONS.map(() => {
      const geom = new THREE.BufferGeometry();
      const positions = new Float32Array(6);
      geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const line = new THREE.Line(geom, boneMat);
      group.add(line);
      return line;
    });

    this.scene.add(group);
    return { group, joints, bones };
  }

  /**
   * Update 3D hand skeletons using detection results from HandDetector.
   * Applies 3D metric landmarks and camera distance along the Z-axis.
   * @param {Object} detectionResult Result from HandDetector
   */
  updateHands(detectionResult) {
    const hands = detectionResult?.hands || [];

    for (let i = 0; i < this.handMeshes.length; i++) {
      const meshGroup = this.handMeshes[i];
      const hand = hands[i];

      if (!hand) {
        meshGroup.group.visible = false;
        continue;
      }

      meshGroup.group.visible = true;

      // Use worldLandmarks (metric coordinates in meters), fallback to normalized landmarks
      const landmarks = hand.worldLandmarks?.length === 21 ? hand.worldLandmarks : hand.landmarks;
      const scale = 10;

      // Map distance from camera (in meters) to Three.js scene depth
      const zDepth = -(hand.distance.meters - 0.5) * 3.0;
      // Map physical vertical elevation from camera (in meters) to Three.js scene height
      const yElevation = 1.0 + (hand.height?.meters || 0) * 2.5;
      const baseOffset = new THREE.Vector3(i === 0 ? -0.4 : 0.4, yElevation, zDepth);

      // Update joint positions
      landmarks.forEach((lm, index) => {
        meshGroup.joints[index].position.set(
          -lm.x * scale + baseOffset.x,
          -lm.y * scale + baseOffset.y,
          -lm.z * scale + baseOffset.z
        );
      });

      // Update bone lines
      HAND_CONNECTIONS.forEach((conn, index) => {
        const p1 = meshGroup.joints[conn.start].position;
        const p2 = meshGroup.joints[conn.end].position;

        const posAttr = meshGroup.bones[index].geometry.attributes.position;
        posAttr.setXYZ(0, p1.x, p1.y, p1.z);
        posAttr.setXYZ(1, p2.x, p2.y, p2.z);
        posAttr.needsUpdate = true;
      });
    }
  }

  /**
   * Hide all 3D hands (e.g. when tracking stops).
   */
  clearHands() {
    this.handMeshes.forEach((meshGroup) => {
      meshGroup.group.visible = false;
    });
  }

  /**
   * Frame update logic: updates controls, animations, and dynamic state.
   * Separated from the rendering pass.
   * @param {number} deltaTime Time elapsed since previous frame in seconds
   */
  update(deltaTime) {
    if (this.controls) {
      this.controls.update();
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
