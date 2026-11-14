import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

/**
 * 21 Hand Landmark indices defined by MediaPipe
 */
export const HAND_LANDMARKS = Object.freeze({
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_FINGER_MCP: 5,
  INDEX_FINGER_PIP: 6,
  INDEX_FINGER_DIP: 7,
  INDEX_FINGER_TIP: 8,
  MIDDLE_FINGER_MCP: 9,
  MIDDLE_FINGER_PIP: 10,
  MIDDLE_FINGER_DIP: 11,
  MIDDLE_FINGER_TIP: 12,
  RING_FINGER_MCP: 13,
  RING_FINGER_PIP: 14,
  RING_FINGER_DIP: 15,
  RING_FINGER_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
});

/**
 * Landmark connection pairs for rendering bones / skeleton
 */
export const HAND_CONNECTIONS = HandLandmarker.HAND_CONNECTIONS;

/**
 * Palm landmark indices defined by MediaPipe
 */
export const PALM_LANDMARKS = Object.freeze({
  WRIST: 0,
  THUMB_CMC: 1,
  INDEX_FINGER_MCP: 5,
  MIDDLE_FINGER_MCP: 9,
  RING_FINGER_MCP: 13,
  PINKY_MCP: 17,
});

export const PALM_LANDMARK_INDICES = Object.freeze([
  0,  // WRIST
  1,  // THUMB_CMC
  5,  // INDEX_FINGER_MCP
  9,  // MIDDLE_FINGER_MCP
  13, // RING_FINGER_MCP
  17, // PINKY_MCP
]);

/**
 * Palm boundary connections for forming the palm polygon and skeleton
 */
export const PALM_CONNECTIONS = Object.freeze([
  [0, 1],   // WRIST -> THUMB_CMC
  [1, 5],   // THUMB_CMC -> INDEX_FINGER_MCP
  [5, 9],   // INDEX_FINGER_MCP -> MIDDLE_FINGER_MCP
  [9, 13],  // MIDDLE_FINGER_MCP -> RING_FINGER_MCP
  [13, 17], // RING_FINGER_MCP -> PINKY_MCP
  [17, 0],  // PINKY_MCP -> WRIST
  [0, 9],   // WRIST -> MIDDLE_FINGER_MCP (central axis)
]);

/**
 * Convenient wrapper around MediaPipe HandLandmarker.
 * Handles model loading, webcam capture, video streaming loop, result formatting,
 * and automatic distance & height estimation of the hand in the camera stream.
 */
export class HandDetector {
  /**
   * @param {Object} [options]
   * @param {number} [options.numHands=1] Maximum number of hands to detect
   * @param {'VIDEO'|'IMAGE'} [options.runningMode='VIDEO'] Detection mode
   * @param {number} [options.minHandDetectionConfidence=0.5] Minimum detection confidence
   * @param {number} [options.minHandPresenceConfidence=0.5] Minimum presence confidence
   * @param {number} [options.minTrackingConfidence=0.5] Minimum tracking confidence
   * @param {'GPU'|'CPU'} [options.delegate='GPU'] Hardware accelerator delegate
   * @param {number} [options.cameraFov=60] Vertical camera field-of-view in degrees
   * @param {number} [options.palmReferenceSize=0.10] Physical palm span in meters (~10cm from wrist to middle knuckle)
   * @param {number} [options.distanceSmoothingAlpha=0.35] Exponential smoothing factor for distance (0-1)
   * @param {number} [options.heightSmoothingAlpha=0.35] Exponential smoothing factor for vertical height (0-1)
   * @param {number} [options.directionSmoothingAlpha=0.35] Exponential smoothing factor for palm direction (0-1)
   * @param {string} [options.wasmLoaderPath] Custom wasm loader path
   * @param {string} [options.modelAssetPath] Custom hand landmarker task model path
   */
  constructor(options = {}) {
    this.options = {
      numHands: 1,
      runningMode: 'VIDEO',
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
      delegate: 'GPU',
      cameraFov: 60,
      palmReferenceSize: 0.10,
      distanceSmoothingAlpha: 0.35,
      heightSmoothingAlpha: 0.35,
      directionSmoothingAlpha: 0.35,
      wasmLoaderPath: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm',
      modelAssetPath:
        'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
      ...options,
    };

    this.landmarker = null;
    this.isInitialized = false;
    this.isStreaming = false;

    this.videoElement = null;
    this.mediaStream = null;
    this._animationFrameId = null;
    this._lastVideoTime = -1;
    this._resultCallbacks = new Set();
    this._smoothedDistances = new Map();
    this._smoothedHeights = new Map();
    this._smoothedDirections = new Map();
  }

  /**
   * Initialize MediaPipe HandLandmarker.
   * Automatically attempts GPU acceleration with graceful fallback to CPU.
   * @returns {Promise<HandDetector>} Returns this instance for convenient chaining
   */
  async initialize() {
    if (this.isInitialized) {
      return this;
    }

    const vision = await FilesetResolver.forVisionTasks(this.options.wasmLoaderPath);

    const createOptions = (delegate) => ({
      baseOptions: {
        modelAssetPath: this.options.modelAssetPath,
        delegate,
      },
      runningMode: this.options.runningMode,
      numHands: this.options.numHands,
      minHandDetectionConfidence: this.options.minHandDetectionConfidence,
      minHandPresenceConfidence: this.options.minHandPresenceConfidence,
      minTrackingConfidence: this.options.minTrackingConfidence,
    });

    try {
      this.landmarker = await HandLandmarker.createFromOptions(
        vision,
        createOptions(this.options.delegate)
      );
    } catch (err) {
      if (this.options.delegate === 'GPU') {
        console.warn('GPU acceleration failed for HandLandmarker, falling back to CPU:', err);
        this.landmarker = await HandLandmarker.createFromOptions(
          vision,
          createOptions('CPU')
        );
      } else {
        throw err;
      }
    }

    this.isInitialized = true;
    return this;
  }

  /**
   * Set running mode ('VIDEO' or 'IMAGE').
   * @param {'VIDEO'|'IMAGE'} mode
   */
  async setRunningMode(mode) {
    if (!this.landmarker) {
      this.options.runningMode = mode;
      return;
    }
    await this.landmarker.setOptions({ runningMode: mode });
    this.options.runningMode = mode;
  }

  /**
   * Detect hands in a single static image or canvas.
   * @param {HTMLImageElement|HTMLCanvasElement|ImageData} imageElement
   * @returns {Object} Formatted detection result
   */
  detect(imageElement) {
    if (!this.landmarker) {
      throw new Error('HandDetector is not initialized. Call initialize() first.');
    }
    const rawResult = this.landmarker.detect(imageElement);
    return this._formatResult(rawResult, imageElement);
  }

  /**
   * Detect hands in a video frame at a given timestamp.
   * @param {HTMLVideoElement} videoElement
   * @param {number} [timestamp=performance.now()]
   * @returns {Object} Formatted detection result
   */
  detectForVideo(videoElement, timestamp = performance.now()) {
    if (!this.landmarker) {
      throw new Error('HandDetector is not initialized. Call initialize() first.');
    }
    const rawResult = this.landmarker.detectForVideo(videoElement, timestamp);
    return this._formatResult(rawResult, videoElement);
  }

  /**
   * Estimate the hand's distance from the camera in real-world metric units.
   * Uses the pinhole camera perspective model on the rigid anatomical palm span
   * (WRIST to MIDDLE_FINGER_MCP).
   *
   * @param {Array<{x: number, y: number, z: number}>} landmarks Normalized 21 landmarks
   * @param {number} [aspectRatio=16/9] Camera aspect ratio (width / height)
   * @param {string|number} [handKey=null] Key for exponential smoothing (e.g. 'Left', 'Right', or index)
   * @returns {{ meters: number, centimeters: number, rawMeters: number, normalized: number }}
   */
  estimateDistance(landmarks, aspectRatio = 16 / 9, handKey = null) {
    if (!landmarks || landmarks.length <= HAND_LANDMARKS.MIDDLE_FINGER_MCP) {
      return { meters: 0, centimeters: 0, rawMeters: 0, normalized: 0 };
    }

    const wrist = landmarks[HAND_LANDMARKS.WRIST];
    const middleMcp = landmarks[HAND_LANDMARKS.MIDDLE_FINGER_MCP];

    // Scale horizontal delta by aspect ratio to compute Euclidean distance in normalized vertical height units
    const dx = (middleMcp.x - wrist.x) * aspectRatio;
    const dy = middleMcp.y - wrist.y;
    const palmSpanNorm = Math.sqrt(dx * dx + dy * dy);

    if (palmSpanNorm < 0.001) {
      return { meters: 0, centimeters: 0, rawMeters: 0, normalized: 0 };
    }

    // Normalized focal length fn = 1 / (2 * tan(fov / 2))
    const fovRad = (this.options.cameraFov * Math.PI) / 180;
    const fNorm = 1 / (2 * Math.tan(fovRad / 2));

    const rawMeters = (fNorm * this.options.palmReferenceSize) / palmSpanNorm;

    // Apply exponential smoothing to eliminate frame-to-frame landmark jitter
    let smoothedMeters = rawMeters;
    if (handKey !== null && this.options.distanceSmoothingAlpha < 1.0) {
      const prev = this._smoothedDistances.get(handKey);
      if (prev !== undefined) {
        smoothedMeters =
          prev * (1 - this.options.distanceSmoothingAlpha) +
          rawMeters * this.options.distanceSmoothingAlpha;
      }
      this._smoothedDistances.set(handKey, smoothedMeters);
    }

    // Normalized depth factor: maps ~0.2m (close = 0.0) to ~1.2m (arm's length = 1.0)
    const normalized = Math.min(Math.max((smoothedMeters - 0.2) / (1.2 - 0.2), 0), 1);

    return {
      meters: Math.round(smoothedMeters * 100) / 100,
      centimeters: Math.round(smoothedMeters * 100),
      rawMeters: Math.round(rawMeters * 100) / 100,
      normalized: Math.round(normalized * 100) / 100,
    };
  }

  /**
   * Estimate the hand's vertical position and bounding height in the camera stream.
   * Provides both normalized screen coordinates and real-world vertical elevation in meters.
   *
   * @param {Array<{x: number, y: number, z: number}>} landmarks Normalized 21 landmarks
   * @param {number} distanceMeters Estimated distance from camera in meters
   * @param {number} [videoHeight=720] Height of the camera stream in pixels
   * @param {string|number} [handKey=null] Key for exponential smoothing
   * @returns {{
   *   y: number,
   *   yNormalized: number,
   *   meters: number,
   *   centimeters: number,
   *   sizeNormalized: number,
   *   sizePixels: number
   * }}
   */
  estimateHeight(landmarks, distanceMeters, videoHeight = 720, handKey = null) {
    if (!landmarks || landmarks.length === 0) {
      return {
        y: 0.5,
        yNormalized: 0,
        meters: 0,
        centimeters: 0,
        sizeNormalized: 0,
        sizePixels: 0,
      };
    }

    // Calculate palm vertical center from WRIST, INDEX_MCP, and PINKY_MCP
    const wrist = landmarks[HAND_LANDMARKS.WRIST];
    const indexMcp = landmarks[HAND_LANDMARKS.INDEX_FINGER_MCP];
    const pinkyMcp = landmarks[HAND_LANDMARKS.PINKY_MCP];
    const rawYCenter = (wrist.y + indexMcp.y + pinkyMcp.y) / 3;

    // Compute bounding box vertical span in the camera stream
    let minY = 1;
    let maxY = 0;
    for (let i = 0; i < landmarks.length; i++) {
      const y = landmarks[i].y;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const sizeNormalized = Math.max(0, maxY - minY);
    const sizePixels = Math.round(sizeNormalized * videoHeight);

    // Apply smoothing to vertical center
    let smoothedY = rawYCenter;
    if (handKey !== null && this.options.heightSmoothingAlpha < 1.0) {
      const prev = this._smoothedHeights.get(handKey);
      if (prev !== undefined) {
        smoothedY =
          prev * (1 - this.options.heightSmoothingAlpha) +
          rawYCenter * this.options.heightSmoothingAlpha;
      }
      this._smoothedHeights.set(handKey, smoothedY);
    }

    // Normalized coordinate where center = 0, top of camera = +1, bottom of camera = -1
    const yNormalized = (0.5 - smoothedY) * 2;

    // Real-world metric elevation in meters relative to camera center (+ is above camera, - is below)
    const fovRad = (this.options.cameraFov * Math.PI) / 180;
    const fNorm = 1 / (2 * Math.tan(fovRad / 2));
    const elevationMeters = distanceMeters > 0 ? ((0.5 - smoothedY) * distanceMeters) / fNorm : 0;

    return {
      y: Math.round(smoothedY * 1000) / 1000,
      yNormalized: Math.round(yNormalized * 1000) / 1000,
      meters: Math.round(elevationMeters * 100) / 100,
      centimeters: Math.round(elevationMeters * 100),
      sizeNormalized: Math.round(sizeNormalized * 1000) / 1000,
      sizePixels,
    };
  }

  /**
   * Estimate the palm's 3D pointing direction, normal facing direction,
   * orientation angles (pitch, yaw, roll), and palm center.
   *
   * @param {Array<{x: number, y: number, z: number}>} landmarks Normalized 21 landmarks
   * @param {Array<{x: number, y: number, z: number}>} [worldLandmarks=[]] Metric 3D landmarks
   * @param {string} [handedness='Right'] 'Left' or 'Right'
   * @param {string|number} [handKey=null] Key for exponential smoothing
   * @returns {{
   *   pointing: { x: number, y: number, z: number, direction: string },
   *   normal: { x: number, y: number, z: number, facing: string },
   *   lateral: { x: number, y: number, z: number },
   *   center: { x: number, y: number, z: number },
   *   euler: { pitch: number, yaw: number, roll: number },
   *   pointingDirection: string,
   *   facing: string
   * }}
   */
  estimatePalmDirection(landmarks, worldLandmarks = [], handedness = 'Right', handKey = null) {
    if (!landmarks || landmarks.length < 18) {
      return {
        pointing: { x: 0, y: 1, z: 0, direction: 'Up' },
        normal: { x: 0, y: 0, z: 1, facing: 'Facing Camera' },
        lateral: { x: 1, y: 0, z: 0 },
        center: { x: 0, y: 0, z: 0 },
        euler: { pitch: 90, yaw: 0, roll: 0 },
        pointingDirection: 'Up',
        facing: 'Facing Camera',
      };
    }

    // Prefer metric 3D worldLandmarks for true scale proportions, fallback to normalized landmarks
    const pts = worldLandmarks && worldLandmarks.length === 21 ? worldLandmarks : landmarks;

    // Transform into camera view space:
    // In mirrored webcam view, x is flipped (-x), y is inverted (-y so UP is positive), z is inverted (-z so closer is +z)
    const toViewSpace = (pt) => ({
      x: -pt.x,
      y: -pt.y,
      z: -pt.z,
    });

    const pWrist = toViewSpace(pts[PALM_LANDMARKS.WRIST]);
    const pThumb = toViewSpace(pts[PALM_LANDMARKS.THUMB_CMC]);
    const pIndex = toViewSpace(pts[PALM_LANDMARKS.INDEX_FINGER_MCP]);
    const pMiddle = toViewSpace(pts[PALM_LANDMARKS.MIDDLE_FINGER_MCP]);
    const pRing = toViewSpace(pts[PALM_LANDMARKS.RING_FINGER_MCP]);
    const pPinky = toViewSpace(pts[PALM_LANDMARKS.PINKY_MCP]);

    // Palm centroid
    const palmPts = [pWrist, pThumb, pIndex, pMiddle, pRing, pPinky];
    const center = palmPts.reduce(
      (acc, p) => ({ x: acc.x + p.x / 6, y: acc.y + p.y / 6, z: acc.z + p.z / 6 }),
      { x: 0, y: 0, z: 0 }
    );

    // Knuckles center (index, middle, ring, pinky MCPs)
    const knucklesCenter = {
      x: (pIndex.x + pMiddle.x + pRing.x + pPinky.x) / 4,
      y: (pIndex.y + pMiddle.y + pRing.y + pPinky.y) / 4,
      z: (pIndex.z + pMiddle.z + pRing.z + pPinky.z) / 4,
    };

    // Pointing vector: from wrist towards knuckles
    const rawUx = knucklesCenter.x - pWrist.x;
    const rawUy = knucklesCenter.y - pWrist.y;
    const rawUz = knucklesCenter.z - pWrist.z;
    const uLen = Math.hypot(rawUx, rawUy, rawUz) || 1;
    const uUnit = { x: rawUx / uLen, y: rawUy / uLen, z: rawUz / uLen };

    // Lateral vector: across the palm (Pinky MCP to Index MCP)
    const rawVx = pIndex.x - pPinky.x;
    const rawVy = pIndex.y - pPinky.y;
    const rawVz = pIndex.z - pPinky.z;
    const vLen = Math.hypot(rawVx, rawVy, rawVz) || 1;
    const vUnit = { x: rawVx / vLen, y: rawVy / vLen, z: rawVz / vLen };

    // Normal vector perpendicular to palm:
    // In mirrored video, for a Right hand, u x v points outward from the palm face.
    // For a Left hand, v x u points outward from the palm face.
    const isLeft = String(handedness).toLowerCase().includes('left');
    let rawNx, rawNy, rawNz;
    if (isLeft) {
      rawNx = vUnit.y * uUnit.z - vUnit.z * uUnit.y;
      rawNy = vUnit.z * uUnit.x - vUnit.x * uUnit.z;
      rawNz = vUnit.x * uUnit.y - vUnit.y * uUnit.x;
    } else {
      rawNx = uUnit.y * vUnit.z - uUnit.z * vUnit.y;
      rawNy = uUnit.z * vUnit.x - uUnit.x * vUnit.z;
      rawNz = uUnit.x * vUnit.y - uUnit.y * vUnit.x;
    }
    const nLen = Math.hypot(rawNx, rawNy, rawNz) || 1;
    const nUnit = { x: rawNx / nLen, y: rawNy / nLen, z: rawNz / nLen };

    // Re-orthogonalized lateral vector: n x u
    const orthoVx = nUnit.y * uUnit.z - nUnit.z * uUnit.y;
    const orthoVy = nUnit.z * uUnit.x - nUnit.x * uUnit.z;
    const orthoVz = nUnit.x * uUnit.y - nUnit.y * uUnit.x;

    // Apply exponential smoothing
    let smoothedU = { ...uUnit };
    let smoothedN = { ...nUnit };
    let smoothedC = { ...center };

    if (handKey !== null && this.options.directionSmoothingAlpha < 1.0) {
      const prev = this._smoothedDirections.get(handKey);
      if (prev) {
        const alpha = this.options.directionSmoothingAlpha;
        const inv = 1 - alpha;

        const ux = prev.u.x * inv + uUnit.x * alpha;
        const uy = prev.u.y * inv + uUnit.y * alpha;
        const uz = prev.u.z * inv + uUnit.z * alpha;
        const suLen = Math.hypot(ux, uy, uz) || 1;
        smoothedU = { x: ux / suLen, y: uy / suLen, z: uz / suLen };

        const nx = prev.n.x * inv + nUnit.x * alpha;
        const ny = prev.n.y * inv + nUnit.y * alpha;
        const nz = prev.n.z * inv + nUnit.z * alpha;
        const snLen = Math.hypot(nx, ny, nz) || 1;
        smoothedN = { x: nx / snLen, y: ny / snLen, z: nz / snLen };

        smoothedC = {
          x: prev.c.x * inv + center.x * alpha,
          y: prev.c.y * inv + center.y * alpha,
          z: prev.c.z * inv + center.z * alpha,
        };
      }
      this._smoothedDirections.set(handKey, { u: smoothedU, n: smoothedN, c: smoothedC });
    }

    // Determine primary pointing direction
    let pointingDirection = 'Up';
    const absUx = Math.abs(smoothedU.x);
    const absUy = Math.abs(smoothedU.y);
    const absUz = Math.abs(smoothedU.z);

    if (absUy >= absUx && absUy >= absUz) {
      pointingDirection = smoothedU.y >= 0 ? 'Up' : 'Down';
    } else if (absUx >= absUy && absUx >= absUz) {
      pointingDirection = smoothedU.x >= 0 ? 'Right' : 'Left';
    } else {
      pointingDirection = smoothedU.z >= 0 ? 'Towards Camera' : 'Away from Camera';
    }

    // Determine primary facing direction
    let facing = 'Facing Camera';
    const absNx = Math.abs(smoothedN.x);
    const absNy = Math.abs(smoothedN.y);
    const absNz = Math.abs(smoothedN.z);

    if (absNz >= absNx && absNz >= absNy) {
      facing = smoothedN.z >= 0 ? 'Facing Camera' : 'Facing Away';
    } else if (absNx >= absNy && absNx >= absNz) {
      facing = smoothedN.x >= 0 ? 'Facing Right' : 'Facing Left';
    } else {
      facing = smoothedN.y >= 0 ? 'Facing Up' : 'Facing Down';
    }

    // Euler angles (pitch, yaw, roll)
    const pitch = Math.round(Math.asin(Math.max(-1, Math.min(1, smoothedU.y))) * (180 / Math.PI));
    const yaw = Math.round(Math.atan2(smoothedU.x, smoothedU.z) * (180 / Math.PI));
    const roll = Math.round(Math.atan2(smoothedN.x, smoothedN.y) * (180 / Math.PI));

    return {
      pointing: {
        x: Math.round(smoothedU.x * 1000) / 1000,
        y: Math.round(smoothedU.y * 1000) / 1000,
        z: Math.round(smoothedU.z * 1000) / 1000,
        direction: pointingDirection,
      },
      normal: {
        x: Math.round(smoothedN.x * 1000) / 1000,
        y: Math.round(smoothedN.y * 1000) / 1000,
        z: Math.round(smoothedN.z * 1000) / 1000,
        facing,
      },
      lateral: {
        x: Math.round(orthoVx * 1000) / 1000,
        y: Math.round(orthoVy * 1000) / 1000,
        z: Math.round(orthoVz * 1000) / 1000,
      },
      center: {
        x: Math.round(smoothedC.x * 1000) / 1000,
        y: Math.round(smoothedC.y * 1000) / 1000,
        z: Math.round(smoothedC.z * 1000) / 1000,
      },
      euler: { pitch, yaw, roll },
      pointingDirection,
      facing,
    };
  }

  /**
   * Start webcam streaming and automatic detection loop.
   * @param {Object} [config]
   * @param {HTMLVideoElement} [config.videoElement] Optional video element to use. Created automatically if omitted.
   * @param {MediaStreamConstraints} [config.constraints] getUserMedia constraints
   * @param {Function} [config.onResults] Callback receiving detection results
   * @returns {Promise<HTMLVideoElement>} The video element being used
   */
  async startWebcam({ videoElement = null, constraints = null, onResults = null } = {}) {
    if (!this.isInitialized) {
      await this.initialize();
    }

    if (this.options.runningMode !== 'VIDEO') {
      await this.setRunningMode('VIDEO');
    }

    if (onResults) {
      this.onResults(onResults);
    }

    if (!videoElement) {
      this.videoElement = document.createElement('video');
      this.videoElement.setAttribute('autoplay', '');
      this.videoElement.setAttribute('playsinline', '');
      this.videoElement.muted = true;
      this.videoElement.style.display = 'none';
      document.body.appendChild(this.videoElement);
    } else {
      this.videoElement = videoElement;
    }

    const defaultConstraints = {
      video: {
        facingMode: 'user',
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    };

    this.mediaStream = await navigator.mediaDevices.getUserMedia(
      constraints || defaultConstraints
    );
    this.videoElement.srcObject = this.mediaStream;

    await new Promise((resolve) => {
      this.videoElement.onloadedmetadata = () => {
        this.videoElement.play().then(resolve);
      };
    });

    this.isStreaming = true;
    this._startDetectionLoop();

    return this.videoElement;
  }

  /**
   * Stop webcam streaming and detection loop.
   */
  stopWebcam() {
    this.isStreaming = false;

    if (this._animationFrameId) {
      cancelAnimationFrame(this._animationFrameId);
      this._animationFrameId = null;
    }

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }

    if (this.videoElement) {
      this.videoElement.srcObject = null;
      if (this.videoElement.parentNode && this.videoElement.style.display === 'none') {
        this.videoElement.parentNode.removeChild(this.videoElement);
      }
      this.videoElement = null;
    }

    this._smoothedDistances.clear();
    this._smoothedHeights.clear();
    this._smoothedDirections.clear();
  }

  /**
   * Register a callback for detection results.
   * @param {Function} callback
   * @returns {Function} Unsubscribe function
   */
  onResults(callback) {
    this._resultCallbacks.add(callback);
    return () => this._resultCallbacks.delete(callback);
  }

  /**
   * Internal detection loop running on animation frames.
   * @private
   */
  _startDetectionLoop() {
    const loop = () => {
      if (!this.isStreaming || !this.videoElement) return;

      if (
        this.videoElement.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        this.videoElement.currentTime !== this._lastVideoTime
      ) {
        this._lastVideoTime = this.videoElement.currentTime;
        const result = this.detectForVideo(this.videoElement, performance.now());
        for (const callback of this._resultCallbacks) {
          callback(result);
        }
      }

      this._animationFrameId = requestAnimationFrame(loop);
    };

    this._animationFrameId = requestAnimationFrame(loop);
  }

  /**
   * Transforms raw MediaPipe results into a clean, developer-friendly structure
   * including palm direction, facing orientation, distance, and height estimation.
   * @private
   */
  _formatResult(rawResult, sourceElement = null) {
    const element = sourceElement || this.videoElement;
    const width = element?.videoWidth || element?.width || 1280;
    const height = element?.videoHeight || element?.height || 720;
    const aspectRatio = width / (height || 1);

    const hands = (rawResult.landmarks || []).map((landmarks, index) => {
      const handednessCategory = rawResult.handednesses?.[index]?.[0];
      const handedness = handednessCategory?.categoryName || 'Unknown';
      const distance = this.estimateDistance(landmarks, aspectRatio, handedness || index);
      const heightData = this.estimateHeight(
        landmarks,
        distance.meters,
        height,
        handedness || index
      );

      const worldLandmarks = rawResult.worldLandmarks?.[index] || [];
      const palm = this.estimatePalmDirection(
        landmarks,
        worldLandmarks,
        handedness,
        handedness || index
      );

      const palmLandmarks = PALM_LANDMARK_INDICES.map((lmIdx) => ({
        index: lmIdx,
        ...(landmarks[lmIdx] || { x: 0, y: 0, z: 0 }),
      }));

      return {
        index,
        handedness,
        score: handednessCategory?.score ?? 0,
        distance, // { meters, centimeters, rawMeters, normalized }
        height: heightData, // { y, yNormalized, meters, centimeters, sizeNormalized, sizePixels }
        palm, // { pointing, normal, lateral, center, euler, pointingDirection, facing }
        palmLandmarks, // Only the 6 palm landmarks (WRIST, THUMB_CMC, INDEX_MCP, MIDDLE_MCP, RING_MCP, PINKY_MCP)
        landmarks, // Normalized coords: x, y, z
        worldLandmarks, // Metric 3D coords in meters
      };
    });

    return {
      hands,
      hasHands: hands.length > 0,
      raw: rawResult,
    };
  }

  /**
   * Release resources and stop any active streams.
   */
  dispose() {
    this.stopWebcam();
    this._resultCallbacks.clear();
    this._smoothedDistances.clear();
    this._smoothedHeights.clear();
    this._smoothedDirections.clear();
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
    this.isInitialized = false;
  }
}
