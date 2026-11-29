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
 * Full 21 hand landmark bone connections defined by MediaPipe
 */
export const HAND_CONNECTIONS = Object.freeze([
  { start: 0, end: 1 },
  { start: 1, end: 2 },
  { start: 2, end: 3 },
  { start: 3, end: 4 },
  { start: 0, end: 5 },
  { start: 5, end: 6 },
  { start: 6, end: 7 },
  { start: 7, end: 8 },
  { start: 5, end: 9 },
  { start: 9, end: 10 },
  { start: 10, end: 11 },
  { start: 11, end: 12 },
  { start: 9, end: 13 },
  { start: 13, end: 14 },
  { start: 14, end: 15 },
  { start: 15, end: 16 },
  { start: 13, end: 17 },
  { start: 0, end: 17 },
  { start: 17, end: 18 },
  { start: 18, end: 19 },
  { start: 19, end: 20 },
]);

/**
 * Estimate the hand's distance from the camera in real-world metric units.
 * Uses the 2D projected pixel distance between wrist (0) and middle finger MCP (9),
 * and compensates for foreshortening when the hand is tilted (pitch/yaw) using 3D worldLandmarks.
 *
 * @param {Array<Object>} landmarks 21 normalized landmarks (x, y, z in [0, 1])
 * @param {number} [aspectRatio=16/9] Camera video aspect ratio (width / height)
 * @param {number} [cameraFov=60] Vertical camera field-of-view in degrees
 * @param {number} [palmReferenceSize=0.10] Physical palm span in meters (distance between wrist & middle MCP)
 * @param {number} [distanceAlpha=0.35] Exponential smoothing factor (0-1)
 * @param {Map} [smoothedDistances=null] Map holding previous smoothed distance per hand
 * @param {string|number} [handKey=null] Key identifying the hand
 * @param {Array<Object>} [worldLandmarks=null] 21 3D world landmarks in real-world metric units (meters)
 * @returns {Object}
 */
export function estimateDistance(
  landmarks,
  aspectRatio = 16 / 9,
  cameraFov = 60,
  palmReferenceSize = 0.10,
  distanceAlpha = 0.35,
  smoothedDistances = null,
  handKey = null,
  worldLandmarks = null
) {
  if (!landmarks || landmarks.length <= HAND_LANDMARKS.MIDDLE_FINGER_MCP) {
    return { meters: 0, centimeters: 0, rawMeters: 0, normalized: 0, cosTheta: 1.0, tiltCompensation: 1.0 };
  }

  const wrist = landmarks[HAND_LANDMARKS.WRIST];
  const middleMcp = landmarks[HAND_LANDMARKS.MIDDLE_FINGER_MCP];

  // 2D projected distance between wrist (0) and middle MCP (9), corrected for aspect ratio
  const dx = (middleMcp.x - wrist.x) * aspectRatio;
  const dy = middleMcp.y - wrist.y;
  let palmSpanNorm = Math.sqrt(dx * dx + dy * dy);

  if (palmSpanNorm < 0.001) {
    return { meters: 0, centimeters: 0, rawMeters: 0, normalized: 0, cosTheta: 1.0, tiltCompensation: 1.0 };
  }

  // -------------------------------------------------------------
  // Foreshortening / Tilt Compensation using 3D worldLandmarks
  // -------------------------------------------------------------
  let cosTheta = 1.0;
  let tiltCorrection = 1.0;

  if (worldLandmarks && worldLandmarks.length >= 18) {
    const wWrist = worldLandmarks[HAND_LANDMARKS.WRIST];
    const wMiddle = worldLandmarks[HAND_LANDMARKS.MIDDLE_FINGER_MCP];
    const wIndex = worldLandmarks[HAND_LANDMARKS.INDEX_FINGER_MCP];
    const wPinky = worldLandmarks[HAND_LANDMARKS.PINKY_MCP];

    if (wWrist && wMiddle && wIndex && wPinky) {
      // 1. Exact foreshortening factor of the 0-9 line segment in 3D:
      // Vector from wrist (0) to middle MCP (9)
      const wdx = wMiddle.x - wWrist.x;
      const wdy = wMiddle.y - wWrist.y;
      const wdz = wMiddle.z - wWrist.z;
      const wLen3D = Math.hypot(wdx, wdy, wdz);
      const wLen2D = Math.hypot(wdx, wdy);

      // Line foreshortening ratio: projected length / true length (<= 1.0)
      const lineForeshortening = wLen3D > 0.001 ? wLen2D / wLen3D : 1.0;

      // 2. Palm normal vector from triangle (0 -> 5 and 0 -> 17)
      const v1x = wIndex.x - wWrist.x;
      const v1y = wIndex.y - wWrist.y;
      const v1z = wIndex.z - wWrist.z;

      const v2x = wPinky.x - wWrist.x;
      const v2y = wPinky.y - wWrist.y;
      const v2z = wPinky.z - wWrist.z;

      // Cross product v1 x v2 gives palm surface normal
      const nx = v1y * v2z - v1z * v2y;
      const ny = v1z * v2x - v1x * v2z;
      const nz = v1x * v2y - v1y * v2x;
      const nLen = Math.hypot(nx, ny, nz);
      cosTheta = nLen > 0.0001 ? Math.abs(nz / nLen) : 1.0;

      // The line foreshortening factor measures how much the 0-9 segment shrinks due to tilt.
      // Clamp to [0.45, 1.0] to prevent extreme division spikes at steep angles (> 63 degrees).
      const effectiveForeshortening = Math.min(1.0, Math.max(0.45, lineForeshortening));
      tiltCorrection = 1.0 / effectiveForeshortening;

      // Correct the 2D observed palm span back to frontal view equivalent
      palmSpanNorm = palmSpanNorm * tiltCorrection;
    }
  }

  // Perspective projection pinhole camera model:
  // Z = (focalLength_norm * realWorldSpan) / observed_span_norm
  const fovRad = (cameraFov * Math.PI) / 180;
  const fNorm = 1 / (2 * Math.tan(fovRad / 2));
  const rawMeters = (fNorm * palmReferenceSize) / palmSpanNorm;

  let smoothedMeters = rawMeters;
  if (smoothedDistances && handKey !== null && distanceAlpha < 1.0) {
    const prev = smoothedDistances.get(handKey);
    if (prev !== undefined) {
      smoothedMeters = prev * (1 - distanceAlpha) + rawMeters * distanceAlpha;
    }
    smoothedDistances.set(handKey, smoothedMeters);
  }

  const normalized = Math.min(Math.max((smoothedMeters - 0.2) / (1.2 - 0.2), 0), 1);

  return {
    meters: Math.round(smoothedMeters * 100) / 100,
    centimeters: Math.round(smoothedMeters * 100),
    rawMeters: Math.round(rawMeters * 100) / 100,
    normalized: Math.round(normalized * 100) / 100,
    cosTheta: Math.round(cosTheta * 100) / 100,
    tiltCompensation: Math.round(tiltCorrection * 100) / 100,
  };
}

/**
 * Estimate the hand's vertical position and bounding height in the camera stream.
 */
export function estimateHeight(
  landmarks,
  distanceMeters,
  videoHeight = 720,
  cameraFov = 60,
  heightAlpha = 0.35,
  smoothedHeights = null,
  handKey = null
) {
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

  const wrist = landmarks[HAND_LANDMARKS.WRIST];
  const indexMcp = landmarks[HAND_LANDMARKS.INDEX_FINGER_MCP];
  const pinkyMcp = landmarks[HAND_LANDMARKS.PINKY_MCP];
  const rawYCenter = (wrist.y + indexMcp.y + pinkyMcp.y) / 3;

  let minY = 1;
  let maxY = 0;
  for (let i = 0; i < landmarks.length; i++) {
    const y = landmarks[i].y;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const sizeNormalized = Math.max(0, maxY - minY);
  const sizePixels = Math.round(sizeNormalized * videoHeight);

  let smoothedY = rawYCenter;
  if (smoothedHeights && handKey !== null && heightAlpha < 1.0) {
    const prev = smoothedHeights.get(handKey);
    if (prev !== undefined) {
      smoothedY = prev * (1 - heightAlpha) + rawYCenter * heightAlpha;
    }
    smoothedHeights.set(handKey, smoothedY);
  }

  const yNormalized = (0.5 - smoothedY) * 2;
  const fovRad = (cameraFov * Math.PI) / 180;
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
 */
export function estimatePalmDirection(
  landmarks,
  worldLandmarks = [],
  handedness = 'Right',
  directionAlpha = 0.35,
  smoothedDirections = null,
  handKey = null
) {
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

  const pts = worldLandmarks && worldLandmarks.length === 21 ? worldLandmarks : landmarks;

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

  const palmPts = [pWrist, pThumb, pIndex, pMiddle, pRing, pPinky];
  const center = palmPts.reduce(
    (acc, p) => ({ x: acc.x + p.x / 6, y: acc.y + p.y / 6, z: acc.z + p.z / 6 }),
    { x: 0, y: 0, z: 0 }
  );

  const knucklesCenter = {
    x: (pIndex.x + pMiddle.x + pRing.x + pPinky.x) / 4,
    y: (pIndex.y + pMiddle.y + pRing.y + pPinky.y) / 4,
    z: (pIndex.z + pMiddle.z + pRing.z + pPinky.z) / 4,
  };

  const rawUx = knucklesCenter.x - pWrist.x;
  const rawUy = knucklesCenter.y - pWrist.y;
  const rawUz = knucklesCenter.z - pWrist.z;
  const uLen = Math.hypot(rawUx, rawUy, rawUz) || 1;
  const uUnit = { x: rawUx / uLen, y: rawUy / uLen, z: rawUz / uLen };

  const rawVx = pIndex.x - pPinky.x;
  const rawVy = pIndex.y - pPinky.y;
  const rawVz = pIndex.z - pPinky.z;
  const vLen = Math.hypot(rawVx, rawVy, rawVz) || 1;
  const vUnit = { x: rawVx / vLen, y: rawVy / vLen, z: rawVz / vLen };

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

  const orthoVx = nUnit.y * uUnit.z - nUnit.z * uUnit.y;
  const orthoVy = nUnit.z * uUnit.x - nUnit.x * uUnit.z;
  const orthoVz = nUnit.x * uUnit.y - nUnit.y * uUnit.x;

  let smoothedU = { ...uUnit };
  let smoothedN = { ...nUnit };
  let smoothedC = { ...center };

  if (smoothedDirections && handKey !== null && directionAlpha < 1.0) {
    const prev = smoothedDirections.get(handKey);
    if (prev) {
      const inv = 1 - directionAlpha;

      const ux = prev.u.x * inv + uUnit.x * directionAlpha;
      const uy = prev.u.y * inv + uUnit.y * directionAlpha;
      const uz = prev.u.z * inv + uUnit.z * directionAlpha;
      const suLen = Math.hypot(ux, uy, uz) || 1;
      smoothedU = { x: ux / suLen, y: uy / suLen, z: uz / suLen };

      const nx = prev.n.x * inv + nUnit.x * directionAlpha;
      const ny = prev.n.y * inv + nUnit.y * directionAlpha;
      const nz = prev.n.z * inv + nUnit.z * directionAlpha;
      const snLen = Math.hypot(nx, ny, nz) || 1;
      smoothedN = { x: nx / snLen, y: ny / snLen, z: nz / snLen };

      smoothedC = {
        x: prev.c.x * inv + center.x * directionAlpha,
        y: prev.c.y * inv + center.y * directionAlpha,
        z: prev.c.z * inv + center.z * directionAlpha,
      };
    }
    smoothedDirections.set(handKey, { u: smoothedU, n: smoothedN, c: smoothedC });
  }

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
 * Detect whether the hand is gripped (closed fist / clutching) using the ratio of
 * Fingertip-to-Wrist distance vs. Knuckle-to-Wrist (MCP-to-Wrist) distance.
 *
 * For an open hand, fingertips extend outward so Fingertip-to-Wrist distance is roughly
 * 1.8x to 2.2x the Knuckle-to-Wrist distance (Ratio ~ 1.8 - 2.2).
 *
 * For a gripped hand / closed fist, fingers curl into the palm so fingertips are at or
 * closer to the wrist than the knuckles are (Ratio <= 1.0 - 1.15).
 *
 * @param {Array<{x: number, y: number, z?: number}>} landmarks Normalized landmarks
 * @param {Array<{x: number, y: number, z?: number}>} [worldLandmarks] Metric 3D landmarks
 * @param {Map} [smoothedGrips] State cache for exponential smoothing and hysteresis
 * @param {string|number} [handKey] Hand identity key
 * @param {Object} [options]
 * @param {number} [options.gripThreshold=1.15] Trigger ratio threshold to enter gripped state
 * @param {number} [options.releaseThreshold=1.25] Release ratio threshold to exit gripped state
 * @param {number} [options.gripSmoothingAlpha=0.35] Exponential smoothing alpha (0-1)
 * @returns {{
 *   isGripped: boolean,
 *   state: 'Gripped'|'Open',
 *   ratio: number,
 *   rawRatio: number,
 *   score: number,
 *   curledCount: number,
 *   fingers: Object
 * }}
 */
export function estimateGrip(
  landmarks,
  worldLandmarks = null,
  smoothedGrips = null,
  handKey = null,
  options = {}
) {
  const {
    gripThreshold = 1.15,
    releaseThreshold = 1.25,
    gripSmoothingAlpha = 0.35,
  } = options;

  const pts = worldLandmarks && worldLandmarks.length === 21 ? worldLandmarks : landmarks;
  if (!pts || pts.length < 21) {
    return {
      isGripped: false,
      state: 'Unknown',
      ratio: 0,
      rawRatio: 0,
      score: 0,
      curledCount: 0,
      fingers: {},
    };
  }

  const wrist = pts[HAND_LANDMARKS.WRIST];
  const dist3D = (a, b) => {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const dz = (a.z || 0) - (b.z || 0);
    return Math.hypot(dx, dy, dz);
  };

  // 5 finger knuckle (MCP) and fingertip (TIP) landmark definitions
  const fingerDefs = [
    { name: 'thumb', knuckleIdx: HAND_LANDMARKS.THUMB_MCP, tipIdx: HAND_LANDMARKS.THUMB_TIP },
    { name: 'index', knuckleIdx: HAND_LANDMARKS.INDEX_FINGER_MCP, tipIdx: HAND_LANDMARKS.INDEX_FINGER_TIP },
    { name: 'middle', knuckleIdx: HAND_LANDMARKS.MIDDLE_FINGER_MCP, tipIdx: HAND_LANDMARKS.MIDDLE_FINGER_TIP },
    { name: 'ring', knuckleIdx: HAND_LANDMARKS.RING_FINGER_MCP, tipIdx: HAND_LANDMARKS.RING_FINGER_TIP },
    { name: 'pinky', knuckleIdx: HAND_LANDMARKS.PINKY_MCP, tipIdx: HAND_LANDMARKS.PINKY_TIP },
  ];

  const fingers = {};
  let sumFourFingers = 0;
  let curledCount = 0;

  for (const finger of fingerDefs) {
    const knuckle = pts[finger.knuckleIdx];
    const tip = pts[finger.tipIdx];

    const dKnuckle = dist3D(wrist, knuckle);
    const dTip = dist3D(wrist, tip);
    const ratio = dTip / Math.max(dKnuckle, 0.0001);

    const isCurled = ratio < gripThreshold;
    if (finger.name !== 'thumb') {
      sumFourFingers += ratio;
      if (isCurled) curledCount++;
    }

    fingers[finger.name] = {
      tipToWrist: Math.round(dTip * 1000) / 1000,
      knuckleToWrist: Math.round(dKnuckle * 1000) / 1000,
      ratio: Math.round(ratio * 100) / 100,
      isCurled,
    };
  }

  // Mean distance ratio of the 4 primary fingers (Index, Middle, Ring, Pinky)
  const rawAvgRatio = sumFourFingers / 4;
  let smoothedAvgRatio = rawAvgRatio;
  let wasGripped = false;

  if (smoothedGrips && handKey !== null) {
    const prev = smoothedGrips.get(handKey);
    if (prev !== undefined) {
      smoothedAvgRatio = prev.smoothedRatio * (1 - gripSmoothingAlpha) + rawAvgRatio * gripSmoothingAlpha;
      wasGripped = prev.isGripped;
    }
  }

  // Hysteresis debouncing to eliminate flickering around the threshold
  let isGripped = false;
  if (wasGripped) {
    // Remain gripped until fingers open up beyond release threshold
    isGripped = smoothedAvgRatio <= releaseThreshold && curledCount >= 2;
  } else {
    // Enter gripped state when curled fingers or ratio drops below grip threshold
    isGripped = smoothedAvgRatio <= gripThreshold || (curledCount >= 3 && smoothedAvgRatio <= releaseThreshold);
  }

  if (smoothedGrips && handKey !== null) {
    smoothedGrips.set(handKey, {
      smoothedRatio: smoothedAvgRatio,
      isGripped,
    });
  }

  // Grip tightness score from 0.0 (fully extended) to 1.0 (clenched fist)
  const score = Math.max(0, Math.min(1, (1.85 - smoothedAvgRatio) / (1.85 - 1.05)));

  return {
    isGripped,
    state: isGripped ? 'Gripped' : 'Open',
    ratio: Math.round(smoothedAvgRatio * 100) / 100,
    rawRatio: Math.round(rawAvgRatio * 100) / 100,
    score: Math.round(score * 100) / 100,
    curledCount,
    fingers,
  };
}
