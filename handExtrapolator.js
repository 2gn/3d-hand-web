import * as THREE from 'three';
import { HAND_CONNECTIONS } from './palmGeometry.js';

/**
 * HandExtrapolator provides real-time damped dead-reckoning extrapolation
 * for all 21 hand landmarks and skeleton bones between camera inference frames.
 *
 * Between ~30 FPS webcam inference ticks, Three.js renders at 60Hz/120Hz/144Hz.
 * This class projects velocity forward, applies exponential damping, and
 * smoothly converges toward new inference targets on every render frame.
 */
export class HandExtrapolator {
  /**
   * @param {Object} [options]
   * @param {number} [options.landmarkCount=21] Number of landmarks to extrapolate
   * @param {number} [options.convergenceRate=24.0] Soft convergence rate to target (1/s)
   * @param {number} [options.dampingRate=14.0] Exponential velocity damping rate (1/s)
   * @param {number} [options.maxSpeed=18.0] Max landmark speed clamping (units/s)
   * @param {number} [options.timeoutMs=350] Inactivity timeout before hiding (ms)
   */
  constructor(options = {}) {
    this.landmarkCount = options.landmarkCount ?? 21;
    this.convergenceRate = options.convergenceRate ?? 24.0;
    this.dampingRate = options.dampingRate ?? 14.0;
    this.maxSpeed = options.maxSpeed ?? 18.0;
    this.timeoutMs = options.timeoutMs ?? 350;

    this.active = false;
    this.lastInferenceTime = 0;

    // 21 hand landmark positions & velocities
    this.currentPositions = Array.from({ length: this.landmarkCount }, () => new THREE.Vector3());
    this.targetPositions = Array.from({ length: this.landmarkCount }, () => new THREE.Vector3());
    this.velocities = Array.from({ length: this.landmarkCount }, () => new THREE.Vector3());
  }

  /**
   * Reset extrapolation state and velocities.
   */
  reset() {
    this.active = false;
    this.lastInferenceTime = 0;
    for (let i = 0; i < this.landmarkCount; i++) {
      this.velocities[i].set(0, 0, 0);
    }
  }

  /**
   * Called when new inference targets arrive from the background worker (~30 FPS).
   * @param {THREE.Vector3[]} newTargetPositions Array of 21 target landmark positions
   * @param {number} [timestamp=performance.now()] Arrival timestamp
   */
  onInference(newTargetPositions, timestamp = performance.now()) {
    const isFirstFrame = !this.active || (timestamp - this.lastInferenceTime > this.timeoutMs);
    const dtInference = isFirstFrame ? 0 : Math.max(0.005, (timestamp - this.lastInferenceTime) / 1000);

    this.active = true;
    this.lastInferenceTime = timestamp;

    const count = Math.min(newTargetPositions.length, this.landmarkCount);
    for (let i = 0; i < count; i++) {
      const target = newTargetPositions[i];
      if (!target) continue;
      if (isFirstFrame) {
        // Snap immediately on first frame / tracking recovery
        this.currentPositions[i].copy(target);
        this.velocities[i].set(0, 0, 0);
      } else {
        // Estimate velocity based on displacement from current extrapolated position to new target
        const vEst = target.clone().sub(this.currentPositions[i]).divideScalar(dtInference);
        const speed = vEst.length();
        if (speed > this.maxSpeed) {
          vEst.multiplyScalar(this.maxSpeed / speed);
        }
        this.velocities[i].copy(vEst);
      }
      this.targetPositions[i].copy(target);
    }
  }

  /**
   * Called on every Three.js render frame in the animation loop (60+ FPS).
   * Steps dead reckoning, dampens velocity, converges softly to target, and updates mesh geometry.
   * @param {number} deltaTime Frame time delta in seconds
   * @param {number} timestamp Current performance.now() timestamp
   * @param {Object} meshGroup Hand mesh group containing 21 joint meshes and bone lines
   * @param {Array<{start: number, end: number}>} [connections=HAND_CONNECTIONS] Bone connections
   */
  update(deltaTime, timestamp, meshGroup, connections = HAND_CONNECTIONS) {
    if (!this.active) {
      if (meshGroup.group.visible) {
        meshGroup.group.visible = false;
      }
      return;
    }

    // Hand lost or worker paused
    if (timestamp - this.lastInferenceTime > this.timeoutMs) {
      this.active = false;
      meshGroup.group.visible = false;
      return;
    }

    meshGroup.group.visible = true;

    // Guard dt against background tabs or extreme frame spikes
    const dt = Math.min(Math.max(deltaTime, 0.0001), 0.05);

    // Exponential decay coefficients
    const convAlpha = 1 - Math.exp(-this.convergenceRate * dt);
    const dampFactor = Math.exp(-this.dampingRate * dt);

    // 1. Extrapolate, converge, and damp all 21 hand landmarks
    for (let i = 0; i < this.landmarkCount; i++) {
      const pos = this.currentPositions[i];
      const vel = this.velocities[i];
      const target = this.targetPositions[i];

      // Dead reckoning step: P += v * dt
      pos.addScaledVector(vel, dt);

      // Soft convergence step: P += (P_target - P) * convAlpha
      pos.lerp(target, convAlpha);

      // Exponential velocity damping: v *= exp(-lambda * dt)
      vel.multiplyScalar(dampFactor);

      // Update circle or joint sphere
      if (meshGroup.circle && i === 0) {
        meshGroup.circle.position.copy(pos);
      }
      if (meshGroup.joints && meshGroup.joints[i]) {
        meshGroup.joints[i].position.copy(pos);
      }
    }

    // 2. Update bone lines
    if (meshGroup.bones && connections) {
      for (let k = 0; k < connections.length; k++) {
        const conn = connections[k];
        const p1 = this.currentPositions[conn.start];
        const p2 = this.currentPositions[conn.end];
        if (meshGroup.bones[k]) {
          const posAttr = meshGroup.bones[k].geometry.attributes.position;
          posAttr.setXYZ(0, p1.x, p1.y, p1.z);
          posAttr.setXYZ(1, p2.x, p2.y, p2.z);
          posAttr.needsUpdate = true;
        }
      }
    }
  }
}

export const PalmExtrapolator = HandExtrapolator;
