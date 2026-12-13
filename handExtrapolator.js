import * as THREE from 'three';
import { HAND_CONNECTIONS } from './palmGeometry.js';

const ZERO_VECTOR = new THREE.Vector3(0, 0, 0);

/**
 * HandExtrapolator provides real-time damped dead-reckoning extrapolation
 * for all 21 hand landmarks and skeleton bones between camera inference frames.
 *
 * Between ~30 FPS webcam inference ticks, Three.js renders at 60Hz/120Hz/144Hz.
 * This class projects velocity forward, applies exponential damping, and
 * smoothly converges toward new inference targets on every render frame.
 *
 * Also supports anisotropic 3D Control-to-Display (C/D) ratio scaling while
 * grabbing an object and smooth linear offset reset upon release.
 */
export class HandExtrapolator {
  /**
   * @param {Object} [options]
   * @param {number} [options.landmarkCount=21] Number of landmarks to extrapolate
   * @param {number} [options.convergenceRate=24.0] Soft convergence rate to target (1/s)
   * @param {number} [options.dampingRate=14.0] Exponential velocity damping rate (1/s)
   * @param {number} [options.maxSpeed=18.0] Max landmark speed clamping (units/s)
   * @param {number} [options.timeoutMs=350] Inactivity timeout before hiding (ms)
   * @param {boolean} [options.cdScalingEnabled=false] Enable 3D C/D ratio scaling & offset reset
   * @param {number} [options.offsetResetDuration=0.28] Duration (s) to lerp offset back to zero (~17 frames @ 60Hz)
   */
  constructor(options = {}) {
    this.landmarkCount = options.landmarkCount ?? 21;
    this.convergenceRate = options.convergenceRate ?? 24.0;
    this.dampingRate = options.dampingRate ?? 14.0;
    this.maxSpeed = options.maxSpeed ?? 18.0;
    this.timeoutMs = options.timeoutMs ?? 350;

    this.active = false;
    this.lastInferenceTime = 0;

    // Extrapolated control (real-hand) positions & visual display positions
    this.controlPositions = Array.from({ length: this.landmarkCount }, () => new THREE.Vector3());
    this.currentPositions = Array.from({ length: this.landmarkCount }, () => new THREE.Vector3());
    this.targetPositions = Array.from({ length: this.landmarkCount }, () => new THREE.Vector3());
    this.velocities = Array.from({ length: this.landmarkCount }, () => new THREE.Vector3());

    // C/D ratio & offset state
    this.cdScalingEnabled = Boolean(options.cdScalingEnabled ?? false);
    this.isGrabbing = false;
    this.cdRatio = 1.0;
    this.offset = new THREE.Vector3();
    this.releaseStartOffset = new THREE.Vector3();
    this.isResettingOffset = false;
    this.offsetResetElapsed = 0;
    this.offsetResetDuration = options.offsetResetDuration ?? 0.28;
    this._prevControlPos = new THREE.Vector3();
    this._hasPrevControlPos = false;
    this._tmpDeltaControl = new THREE.Vector3();
  }

  /**
   * Enable or disable 3D C/D scaling mode.
   * @param {boolean} enabled
   */
  setCdScalingEnabled(enabled) {
    this.cdScalingEnabled = Boolean(enabled);
    if (!this.cdScalingEnabled) {
      this.isGrabbing = false;
      this.cdRatio = 1.0;
      this.offset.set(0, 0, 0);
      this.isResettingOffset = false;
      this.offsetResetElapsed = 0;
    }
  }

  /**
   * Update grab state and active C/D ratio (lambda).
   * Transitions from grabbing=true to grabbing=false trigger a smooth linear offset reset.
   * @param {boolean} isGrabbing
   * @param {number} [cdRatio=1.0]
   */
  setGrabState(isGrabbing, cdRatio = 1.0) {
    const nextGrabbing = Boolean(isGrabbing);
    if (nextGrabbing) {
      this.isGrabbing = true;
      this.cdRatio = Number.isFinite(cdRatio) ? cdRatio : 1.0;
      this.isResettingOffset = false;
    } else {
      if (this.isGrabbing) {
        this.isGrabbing = false;
        this.cdRatio = 1.0;
        if (this.offset.lengthSq() > 1e-8) {
          this.releaseStartOffset.copy(this.offset);
          this.offsetResetElapsed = 0;
          this.isResettingOffset = true;
        } else {
          this.offset.set(0, 0, 0);
          this.isResettingOffset = false;
        }
      }
    }
  }

  /**
   * Reset extrapolation state, velocities, and accumulated C/D offset.
   */
  reset() {
    this.active = false;
    this.lastInferenceTime = 0;
    this.isGrabbing = false;
    this.cdRatio = 1.0;
    this.offset.set(0, 0, 0);
    this.releaseStartOffset.set(0, 0, 0);
    this.isResettingOffset = false;
    this.offsetResetElapsed = 0;
    this._hasPrevControlPos = false;
    for (let i = 0; i < this.landmarkCount; i++) {
      this.velocities[i].set(0, 0, 0);
    }
  }

  /**
   * Called when new inference targets arrive from the background worker (~30 FPS).
   * @param {THREE.Vector3[]} newTargetPositions Array of target control positions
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
        this.controlPositions[i].copy(target);
        this.currentPositions[i].copy(target).add(this.offset);
        this.velocities[i].set(0, 0, 0);
        if (i === 0) {
          this._prevControlPos.copy(target);
          this._hasPrevControlPos = true;
        }
      } else {
        // Estimate velocity based on displacement from extrapolated control position to new target
        const vEst = target.clone().sub(this.controlPositions[i]).divideScalar(dtInference);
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
   * Steps dead reckoning, dampens velocity, converges softly to target,
   * applies C/D ratio offset during grab (or smooth reset on release), and updates mesh geometry.
   * @param {number} deltaTime Frame time delta in seconds
   * @param {number} timestamp Current performance.now() timestamp
   * @param {Object} meshGroup Hand mesh group containing joint meshes and bone lines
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
      this.reset();
      meshGroup.group.visible = false;
      return;
    }

    meshGroup.group.visible = true;

    // Guard dt against background tabs or extreme frame spikes
    const dt = Math.min(Math.max(deltaTime, 0.0001), 0.05);

    // Exponential decay coefficients
    const convAlpha = 1 - Math.exp(-this.convergenceRate * dt);
    const dampFactor = Math.exp(-this.dampingRate * dt);

    // 1. Extrapolate, converge, and damp all control landmark positions
    for (let i = 0; i < this.landmarkCount; i++) {
      const ctrlPos = this.controlPositions[i];
      const vel = this.velocities[i];
      const target = this.targetPositions[i];

      // Dead reckoning step: P += v * dt
      ctrlPos.addScaledVector(vel, dt);

      // Soft convergence step: P += (P_target - P) * convAlpha
      ctrlPos.lerp(target, convAlpha);

      // Exponential velocity damping: v *= exp(-dampingRate * dt)
      vel.multiplyScalar(dampFactor);
    }

    // 2. Apply anisotropic C/D ratio scaling to offset while grabbing, or lerp offset to zero on release
    if (this.cdScalingEnabled && this.landmarkCount > 0) {
      const primaryCtrl = this.controlPositions[0];
      if (!this._hasPrevControlPos) {
        this._prevControlPos.copy(primaryCtrl);
        this._hasPrevControlPos = true;
      }

      this._tmpDeltaControl.copy(primaryCtrl).sub(this._prevControlPos);
      this._prevControlPos.copy(primaryCtrl);

      if (this.isGrabbing) {
        const lambda = this.cdRatio;
        const scaleY = lambda;
        const scaleXZ = 1 + (lambda - 1) * 0.65;

        const dxDisp = this._tmpDeltaControl.x * scaleXZ;
        const dyDisp = this._tmpDeltaControl.y * scaleY;
        const dzDisp = this._tmpDeltaControl.z * scaleXZ;

        this.offset.x += dxDisp - this._tmpDeltaControl.x;
        this.offset.y += dyDisp - this._tmpDeltaControl.y;
        this.offset.z += dzDisp - this._tmpDeltaControl.z;
      } else if (this.isResettingOffset) {
        this.offsetResetElapsed += dt;
        const t = Math.min(1, this.offsetResetElapsed / Math.max(this.offsetResetDuration, 0.01));
        this.offset.lerpVectors(this.releaseStartOffset, ZERO_VECTOR, t);
        if (t >= 1) {
          this.offset.set(0, 0, 0);
          this.isResettingOffset = false;
        }
      }
    }

    // 3. Compute final display positions and update circle / joint meshes
    for (let i = 0; i < this.landmarkCount; i++) {
      const pos = this.currentPositions[i];
      pos.copy(this.controlPositions[i]);
      if (this.cdScalingEnabled) {
        pos.add(this.offset);
      }

      if (meshGroup.circle && i === 0) {
        meshGroup.circle.position.copy(pos);
      }
      if (meshGroup.joints && meshGroup.joints[i]) {
        meshGroup.joints[i].position.copy(pos);
      }
    }

    // 4. Update bone lines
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
