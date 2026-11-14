import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PALM_LANDMARK_INDICES } from './handDetector.js';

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
    this.ambientLight = null;
    this.directionalLight = null;

    // Animation state
    this._animationFrameId = null;
    this.isRunning = false;

    // Palm styling colors: [Left: sky blue, Right: purple]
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
    this.scene.add(this.directionalLight);

    // Ground grid helper
    this.gridHelper = new THREE.GridHelper(10, 10, 0x4f46e5, 0x2e2e38);
    this.scene.add(this.gridHelper);

    // Instantiate 3D palm meshes & direction indicators (supports up to 2 hands)
    this.handMeshes = this.handColors.map((color) => this._createPalmMeshGroup(color));
  }

  /**
   * Create a 3D palm mesh group containing palm joints, palm surface,
   * pointing direction arrow, and normal facing arrow.
   * @param {number} color Hex color code
   * @returns {Object}
   * @private
   */
  _createPalmMeshGroup(color) {
    const group = new THREE.Group();
    group.visible = false;

    // Palm landmark joint spheres (6 palm anchors)
    const sphereGeo = new THREE.SphereGeometry(0.022, 16, 16);
    const sphereMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.3,
      metalness: 0.4,
    });

    const palmJoints = PALM_LANDMARK_INDICES.map(() => {
      const joint = new THREE.Mesh(sphereGeo, sphereMat);
      joint.castShadow = true;
      group.add(joint);
      return joint;
    });

    // Center anchor sphere
    const centerGeo = new THREE.SphereGeometry(0.032, 16, 16);
    const centerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.2,
      metalness: 0.8,
      emissive: color,
      emissiveIntensity: 0.5,
    });
    const centerJoint = new THREE.Mesh(centerGeo, centerMat);
    group.add(centerJoint);

    // Palm perimeter outline
    const perimeterMat = new THREE.LineBasicMaterial({
      color,
      linewidth: 3,
      transparent: true,
      opacity: 0.9,
    });
    const perimeterGeom = new THREE.BufferGeometry();
    const perimeterPositions = new Float32Array(7 * 3); // 6 vertices + loop back to start
    perimeterGeom.setAttribute('position', new THREE.BufferAttribute(perimeterPositions, 3));
    const perimeterLine = new THREE.Line(perimeterGeom, perimeterMat);
    group.add(perimeterLine);

    // Semi-transparent palm plane/face mesh (triangle fan from center to 6 boundary edges)
    const palmMeshGeom = new THREE.BufferGeometry();
    const meshPositions = new Float32Array(18 * 3); // 6 triangles * 3 vertices * 3 coords
    palmMeshGeom.setAttribute('position', new THREE.BufferAttribute(meshPositions, 3));
    const palmMeshMat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.3,
      metalness: 0.2,
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
    });
    const palmMesh = new THREE.Mesh(palmMeshGeom, palmMeshMat);
    group.add(palmMesh);

    // Primary pointing direction arrow (wrist to knuckles direction)
    const pointingArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 0),
      0.55,
      0x06b6d4, // Vibrant Cyan
      0.13,
      0.08
    );
    group.add(pointingArrow);

    // Palm normal arrow (facing direction perpendicular to palm surface)
    const normalArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, 0),
      0.4,
      0xf43f5e, // Vibrant Rose
      0.10,
      0.06
    );
    group.add(normalArrow);

    this.scene.add(group);
    return {
      group,
      palmJoints,
      centerJoint,
      perimeterLine,
      palmMesh,
      pointingArrow,
      normalArrow,
    };
  }

  /**
   * Update 3D palms and direction arrows using detection results from HandDetector.
   * @param {Object} detectionResult Result from HandDetector
   */
  updateHands(detectionResult) {
    const hands = detectionResult?.hands || [];

    for (let i = 0; i < this.handMeshes.length; i++) {
      const meshGroup = this.handMeshes[i];
      const hand = hands[i];

      if (!hand || !hand.palm) {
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
      const xOffset = hands.length === 1 ? 0 : (i === 0 ? -0.4 : 0.4);
      const baseOffset = new THREE.Vector3(xOffset, yElevation, zDepth);

      // Compute 3D positions for the 6 palm landmarks
      const palm3DPositions = PALM_LANDMARK_INDICES.map((lmIdx) => {
        const lm = landmarks[lmIdx];
        return new THREE.Vector3(
          -lm.x * scale + baseOffset.x,
          -lm.y * scale + baseOffset.y,
          -lm.z * scale + baseOffset.z
        );
      });

      // Update the 6 joint spheres
      palm3DPositions.forEach((pos, idx) => {
        meshGroup.palmJoints[idx].position.copy(pos);
      });

      // Compute palm centroid in Three.js world coordinates
      const centerPos = new THREE.Vector3(0, 0, 0);
      palm3DPositions.forEach((pos) => centerPos.add(pos));
      centerPos.divideScalar(palm3DPositions.length);
      meshGroup.centerJoint.position.copy(centerPos);

      // Update perimeter line (7 points: 0,1,2,3,4,5, and back to 0)
      const perimAttr = meshGroup.perimeterLine.geometry.attributes.position;
      for (let k = 0; k < 6; k++) {
        perimAttr.setXYZ(k, palm3DPositions[k].x, palm3DPositions[k].y, palm3DPositions[k].z);
      }
      perimAttr.setXYZ(6, palm3DPositions[0].x, palm3DPositions[0].y, palm3DPositions[0].z);
      perimAttr.needsUpdate = true;

      // Update palm surface triangles (6 triangles from centerPos to each edge)
      const meshAttr = meshGroup.palmMesh.geometry.attributes.position;
      let vertexIdx = 0;
      for (let k = 0; k < 6; k++) {
        const nextK = (k + 1) % 6;
        // Vertex 1: Center
        meshAttr.setXYZ(vertexIdx++, centerPos.x, centerPos.y, centerPos.z);
        // Vertex 2: P_k
        meshAttr.setXYZ(vertexIdx++, palm3DPositions[k].x, palm3DPositions[k].y, palm3DPositions[k].z);
        // Vertex 3: P_next
        meshAttr.setXYZ(vertexIdx++, palm3DPositions[nextK].x, palm3DPositions[nextK].y, palm3DPositions[nextK].z);
      }
      meshAttr.needsUpdate = true;
      meshGroup.palmMesh.geometry.computeVertexNormals();

      // Update direction arrows
      const pointingDir = new THREE.Vector3(
        hand.palm.pointing.x,
        hand.palm.pointing.y,
        hand.palm.pointing.z
      ).normalize();

      const normalDir = new THREE.Vector3(
        hand.palm.normal.x,
        hand.palm.normal.y,
        hand.palm.normal.z
      ).normalize();

      meshGroup.pointingArrow.position.copy(centerPos);
      meshGroup.pointingArrow.setDirection(pointingDir);

      meshGroup.normalArrow.position.copy(centerPos);
      meshGroup.normalArrow.setDirection(normalDir);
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
