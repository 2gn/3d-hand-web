import {
  HAND_LANDMARKS,
  TRACKED_HAND_LANDMARK_INDICES,
  HAND_CONNECTIONS,
  PALM_LANDMARKS,
  PALM_LANDMARK_INDICES,
  PALM_CONNECTIONS,
  estimateDistance,
  estimateHeight,
  estimatePalmDirection,
  estimateGrip,
} from './palmGeometry.js';

export {
  HAND_LANDMARKS,
  TRACKED_HAND_LANDMARK_INDICES,
  HAND_CONNECTIONS,
  PALM_LANDMARKS,
  PALM_LANDMARK_INDICES,
  PALM_CONNECTIONS,
  estimateDistance,
  estimateHeight,
  estimatePalmDirection,
  estimateGrip,
};

/**
 * High-performance, multi-threaded Hand & Palm Detector.
 * Executes all MediaPipe ML inference, coordinate post-processing, and 3D palm math
 * inside a dedicated background Web Worker, keeping the main thread (Three.js rendering)
 * completely unblocked and stutter-free.
 */
export class HandDetector {
  /**
   * @param {Object} [options]
   * @param {number} [options.numHands=1] Maximum number of hands to detect
   * @param {'VIDEO'|'IMAGE'} [options.runningMode='VIDEO'] Detection mode
   * @param {'GPU'|'CPU'} [options.delegate='GPU'] Hardware accelerator delegate
   * @param {number} [options.cameraFov=60] Vertical camera field-of-view in degrees
   * @param {number} [options.palmReferenceSize=0.10] Physical palm span in meters
   * @param {number} [options.distanceSmoothingAlpha=0.35] Distance smoothing factor (0-1)
   * @param {number} [options.heightSmoothingAlpha=0.35] Height smoothing factor (0-1)
   * @param {number} [options.directionSmoothingAlpha=0.35] Direction smoothing factor (0-1)
   * @param {string} [options.wasmLoaderPath] Custom wasm loader path
   * @param {string} [options.modelAssetPath] Custom hand landmarker task model path
   */
  constructor(options = {}) {
    this.options = {
      numHands: 1,
      runningMode: 'VIDEO',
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

    this.worker = null;
    this.isInitialized = false;
    this.isStreaming = false;

    this.videoElement = null;
    this.mediaStream = null;
    this._animationFrameId = null;
    this._lastVideoTime = -1;
    this._isWorkerBusy = false;
    this._resultCallbacks = new Set();
  }

  /**
   * Initialize MediaPipe HandLandmarker in the background Web Worker thread.
   * @returns {Promise<HandDetector>}
   */
  async initialize() {
    if (this.isInitialized) {
      return this;
    }

    // Spawn dedicated background Web Worker
    this.worker = new Worker(new URL('./detector.worker.js', import.meta.url), {
      type: 'module',
    });

    // Wire up worker messaging
    await new Promise((resolve, reject) => {
      const handleInitMessage = (e) => {
        const { type, error } = e.data || {};
        if (type === 'INIT_SUCCESS') {
          this.worker.removeEventListener('message', handleInitMessage);
          this._setupWorkerMessagePipeline();
          this.isInitialized = true;
          resolve(this);
        } else if (type === 'INIT_ERROR') {
          this.worker.removeEventListener('message', handleInitMessage);
          reject(new Error(error || 'Worker initialization failed'));
        }
      };

      this.worker.addEventListener('message', handleInitMessage);

      this.worker.postMessage({
        type: 'INIT',
        payload: {
          wasmLoaderPath: this.options.wasmLoaderPath,
          modelAssetPath: this.options.modelAssetPath,
          numHands: this.options.numHands,
          delegate: this.options.delegate,
        },
      });
    });

    return this;
  }

  /**
   * Set up result listener on the worker.
   * @private
   */
  _setupWorkerMessagePipeline() {
    this.worker.onmessage = (e) => {
      const { type, result } = e.data || {};
      if (type === 'RESULTS') {
        this._isWorkerBusy = false;
        for (const cb of this._resultCallbacks) {
          cb(result);
        }
      } else if (type === 'DETECT_ERROR') {
        this._isWorkerBusy = false;
      }
    };
  }

  /**
   * Start webcam streaming and automatic off-thread detection loop.
   * @param {Object} [config]
   * @param {HTMLVideoElement} [config.videoElement]
   * @param {MediaStreamConstraints} [config.constraints]
   * @param {Function} [config.onResults]
   * @returns {Promise<HTMLVideoElement>}
   */
  async startWebcam({ videoElement = null, constraints = null, onResults = null } = {}) {
    if (!this.isInitialized) {
      await this.initialize();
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
    this._isWorkerBusy = false;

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

    if (this.worker) {
      this.worker.postMessage({ type: 'RESET_SMOOTHING' });
    }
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
   * Frame capture loop on main thread:
   * Grabs frames without blocking and transfers them to the worker thread via ImageBitmap.
   * Backpressure check ensures frames are never queued if worker is processing.
   * @private
   */
  _startDetectionLoop() {
    const loop = async () => {
      if (!this.isStreaming || !this.videoElement) return;

      if (
        !this._isWorkerBusy &&
        this.videoElement.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        this.videoElement.currentTime !== this._lastVideoTime
      ) {
        this._lastVideoTime = this.videoElement.currentTime;
        this._isWorkerBusy = true;

        try {
          const imageBitmap = await createImageBitmap(this.videoElement);
          this.worker.postMessage(
            {
              type: 'DETECT',
              payload: {
                imageBitmap,
                timestamp: performance.now(),
                width: this.videoElement.videoWidth || 1280,
                height: this.videoElement.videoHeight || 720,
                cameraFov: this.options.cameraFov,
                palmReferenceSize: this.options.palmReferenceSize,
                distanceAlpha: this.options.distanceSmoothingAlpha,
                heightAlpha: this.options.heightSmoothingAlpha,
                directionAlpha: this.options.directionSmoothingAlpha,
              },
            },
            [imageBitmap]
          );
        } catch (err) {
          this._isWorkerBusy = false;
        }
      }

      this._animationFrameId = requestAnimationFrame(loop);
    };

    this._animationFrameId = requestAnimationFrame(loop);
  }

  /**
   * Release resources and terminate worker.
   */
  dispose() {
    this.stopWebcam();
    this._resultCallbacks.clear();
    if (this.worker) {
      this.worker.postMessage({ type: 'DISPOSE' });
      this.worker.terminate();
      this.worker = null;
    }
    this.isInitialized = false;
  }
}
