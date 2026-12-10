import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import {
  PALM_LANDMARK_INDICES,
  estimateDistance,
  estimateHeight,
  estimatePalmDirection,
  estimateGrip,
} from './palmGeometry.js';

// Polyfill dynamic import for MediaPipe Tasks in ES Module Web Workers.
// In a module worker, importScripts() throws TypeError, causing MediaPipe's WASM loader
// to check `let e = self.import; e ? await e(...) : await import(...)`.
// Because vision_wasm_internal.js defines `var ModuleFactory` without an ES6 export,
// native import() does not bind it to `self`. This polyfill evaluates the loader script
// and explicitly assigns `self.ModuleFactory`.
if (typeof self.importScripts === 'function') {
  try {
    self.importScripts = () => {
      throw new TypeError('importScripts is disabled in module workers');
    };
  } catch (_) {}
}

self.import = async (url) => {
  const res = await fetch(url);
  const code = await res.text();
  const fn = new Function(
    code + '\n; self.ModuleFactory = ModuleFactory; globalThis.ModuleFactory = ModuleFactory;'
  );
  fn();
  return { default: self.ModuleFactory, ModuleFactory: self.ModuleFactory };
};

let landmarker = null;
const smoothedDistances = new Map();
const smoothedHeights = new Map();
const smoothedDirections = new Map();
const smoothedGrips = new Map();

self.onmessage = async (e) => {
  const { type, payload } = e.data || {};

  if (type === 'INIT') {
    try {
      const { wasmLoaderPath, modelAssetPath, numHands = 1, delegate = 'GPU' } = payload || {};
      const vision = await FilesetResolver.forVisionTasks(wasmLoaderPath);

      const createOptions = (d) => ({
        baseOptions: {
          modelAssetPath,
          delegate: d,
        },
        runningMode: 'VIDEO',
        numHands,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });

      try {
        landmarker = await HandLandmarker.createFromOptions(vision, createOptions(delegate));
      } catch (err) {
        if (delegate === 'GPU') {
          console.warn('Worker GPU acceleration failed, falling back to CPU:', err);
          landmarker = await HandLandmarker.createFromOptions(vision, createOptions('CPU'));
        } else {
          throw err;
        }
      }

      self.postMessage({ type: 'INIT_SUCCESS' });
    } catch (err) {
      self.postMessage({ type: 'INIT_ERROR', error: err?.message || String(err) });
    }
  } else if (type === 'DETECT') {
    const {
      imageBitmap,
      timestamp,
      width = 1280,
      height = 720,
      cameraFov = 60,
      palmReferenceSize = 0.1,
      distanceAlpha = 0.35,
      heightAlpha = 0.35,
      directionAlpha = 0.35,
    } = payload || {};

    if (!landmarker) {
      if (imageBitmap && typeof imageBitmap.close === 'function') {
        imageBitmap.close();
      }
      self.postMessage({ type: 'DETECT_ERROR', error: 'HandLandmarker is not initialized in worker' });
      return;
    }

    try {
      const rawResult = landmarker.detectForVideo(imageBitmap, timestamp);
      imageBitmap.close();

      const aspectRatio = width / (height || 1);
      const hands = (rawResult.landmarks || []).map((landmarks, index) => {
        const handednessCategory = rawResult.handednesses?.[index]?.[0];
        const handedness = handednessCategory?.categoryName || 'Unknown';
        const handKey = handedness || index;
        const worldLandmarks = rawResult.worldLandmarks?.[index] || [];

        const distance = estimateDistance(
          landmarks,
          aspectRatio,
          cameraFov,
          palmReferenceSize,
          distanceAlpha,
          smoothedDistances,
          handKey,
          worldLandmarks
        );

        const heightData = estimateHeight(
          landmarks,
          distance.meters,
          height,
          cameraFov,
          heightAlpha,
          smoothedHeights,
          handKey
        );

        const palm = estimatePalmDirection(
          landmarks,
          worldLandmarks,
          handedness,
          directionAlpha,
          smoothedDirections,
          handKey
        );

        const grip = estimateGrip(
          landmarks,
          worldLandmarks,
          smoothedGrips,
          handKey,
          { timestamp }
        );

        const palmLandmarks = PALM_LANDMARK_INDICES.map((lmIdx) => ({
          index: lmIdx,
          ...(landmarks[lmIdx] || { x: 0, y: 0, z: 0 }),
        }));

        return {
          index,
          handedness,
          score: handednessCategory?.score ?? 0,
          distance,
          height: heightData,
          palm,
          grip,
          palmLandmarks,
          landmarks,
          worldLandmarks,
        };
      });

      self.postMessage({
        type: 'RESULTS',
        result: {
          hands,
          hasHands: hands.length > 0,
        },
        timestamp,
      });
    } catch (err) {
      if (imageBitmap && typeof imageBitmap.close === 'function') {
        imageBitmap.close();
      }
      self.postMessage({ type: 'DETECT_ERROR', error: err?.message || String(err), timestamp });
    }
  } else if (type === 'RESET_SMOOTHING') {
    smoothedDistances.clear();
    smoothedHeights.clear();
    smoothedDirections.clear();
    smoothedGrips.clear();
  } else if (type === 'DISPOSE') {
    smoothedDistances.clear();
    smoothedHeights.clear();
    smoothedDirections.clear();
    smoothedGrips.clear();
    if (landmarker) {
      landmarker.close();
      landmarker = null;
    }
  }
};
