import * as THREE from 'three';

/**
 * Interactive 3D Cube with realistic gravity physics, floor collision,
 * and 3D hand grabbing & throwing interactions.
 */
export class InteractiveCube {
  /**
   * @param {Object} [options]
   * @param {THREE.Scene} options.scene The Three.js scene to add the cube to
   * @param {number} [options.size=0.35] Cube side length in world units
   * @param {THREE.Vector3} [options.spawnPos] Initial spawn position
   * @param {number} [options.gravity=-9.8] Gravity acceleration (units/s^2)
   * @param {number} [options.restitution=0.45] Bounciness on collision (0-1)
   * @param {number} [options.friction=0.88] Surface friction when touching floor (0-1)
   * @param {number} [options.grabRadius=0.45] Max distance from hand grasp center to grab cube
   */
  constructor(options = {}) {
    this.scene = options.scene;
    this.size = options.size ?? 0.35;
    this.halfSize = this.size / 2;
    this.spawnPos = options.spawnPos?.clone() ?? new THREE.Vector3(0, 1.2, 0);

    // Heavy cube configuration
    this.isHeavy = options.isHeavy ?? true;
    this.heavyMultiplierY = options.heavyMultiplierY ?? 0.8;

    // Heavy physics parameters
    this.gravity = options.gravity ?? -12.0;
    this.restitution = options.restitution ?? 0.22;
    this.friction = options.friction ?? 0.92;
    this.airDamping = 0.992;
    this.floorY = 0;
    this.grabRadius = options.grabRadius ?? 0.45;

    // Physics state
    this.position = this.spawnPos.clone();
    this.velocity = new THREE.Vector3(0, 0, 0);
    this.angularVelocity = new THREE.Vector3(0, 0, 0);

    // Interaction state
    this.isGrabbed = false;
    this.isHovered = false;
    this.grabbedByHand = null;
    this.grabOffset = new THREE.Vector3(0, 0, 0);
    this._lastGraspPos = new THREE.Vector3(0, 0, 0);
    this._smoothedHandVel = new THREE.Vector3(0, 0, 0);

    // Heavy metallic visual colors
    this.colors = {
      default: 0x475569,  // Solid slate / forged steel
      hovered: 0x38bdf8,  // Vibrant cyan hover glow
      grabbed: 0xf43f5e,  // Rose grabbed glow
    };

    this._createMesh();
  }

  /**
   * Create the 3D cube mesh with styled materials, bevel wireframe edges, and shadow support.
   * @private
   */
  _createMesh() {
    this.group = new THREE.Group();

    // Primary cube body: dense metallic block
    const geometry = new THREE.BoxGeometry(this.size, this.size, this.size);
    this.material = new THREE.MeshStandardMaterial({
      color: this.colors.default,
      roughness: 0.28,
      metalness: 0.75,
      emissive: 0x000000,
      emissiveIntensity: 0.0,
    });

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.group.add(this.mesh);

    // Subtle edge highlight lines for enhanced 3D visibility
    const edgesGeometry = new THREE.EdgesGeometry(geometry);
    this.edgesMaterial = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.35,
    });
    this.edges = new THREE.LineSegments(edgesGeometry, this.edgesMaterial);
    this.group.add(this.edges);

    this.group.position.copy(this.position);

    if (this.scene) {
      this.scene.add(this.group);
    }
  }

  /**
   * Compute the effective 3D grasp center of a hand using palm and finger landmark positions.
   * @param {Object} handMesh Hand mesh group with extrapolator
   * @returns {THREE.Vector3|null}
   */
  getHandGraspCenter(handMesh) {
    if (!handMesh || !handMesh.extrapolator || !handMesh.extrapolator.active) {
      return null;
    }

    const pts = handMesh.extrapolator.currentPositions;
    if (!pts || pts.length < 21) {
      return null;
    }

    // Palm center: average of WRIST (0) and MIDDLE_MCP (9)
    const pPalm = pts[0].clone().add(pts[9]).multiplyScalar(0.5);

    // Fingertips center: average of THUMB_TIP (4), INDEX_TIP (8), MIDDLE_TIP (12)
    const pFingers = pts[4].clone().add(pts[8]).add(pts[12]).multiplyScalar(1 / 3);

    // Grasp volume center (midpoint between palm and curling fingertips)
    return pPalm.add(pFingers).multiplyScalar(0.5);
  }

  /**
   * Frame update: checks hand proximity and grip state, updates grab or physics simulation.
   * @param {number} deltaTime Time delta in seconds
   * @param {Array<Object>} handMeshes Array of active hand mesh groups
   */
  update(deltaTime, handMeshes = []) {
    // Clamp dt to avoid physics explosions during tab switching or frame drops
    const dt = Math.min(Math.max(deltaTime, 0.0001), 0.05);

    let closestHand = null;
    let closestDist = Infinity;
    let closestGraspPoint = null;

    // 1. Check all visible hands for proximity and grip
    for (let i = 0; i < handMeshes.length; i++) {
      const hand = handMeshes[i];
      if (!hand.group.visible || !hand.extrapolator.active) continue;

      const graspPoint = this.getHandGraspCenter(hand);
      if (!graspPoint) continue;

      const dist = graspPoint.distanceTo(this.position);
      if (dist < closestDist) {
        closestDist = dist;
        closestHand = hand;
        closestGraspPoint = graspPoint;
      }
    }

    this.isHovered = !this.isGrabbed && closestDist <= this.grabRadius;

    // 2. Handle Grab Triggering
    if (!this.isGrabbed) {
      if (closestHand && closestDist <= this.grabRadius && closestHand.isGripped) {
        this.grab(closestHand, closestGraspPoint);
      }
    }

    // 3. Handle Active Grab or Physics Integration
    if (this.isGrabbed) {
      this._updateGrabbedState(dt, closestGraspPoint);
    } else {
      this._updatePhysics(dt);
    }

    // 4. Update Visual Feedback
    this._updateVisuals();

    // 5. Synchronize 3D Mesh
    this.group.position.copy(this.position);
  }

  /**
   * Grab the cube with the specified hand.
   * @param {Object} hand Hand mesh group
   * @param {THREE.Vector3} graspPoint Point of grip
   */
  grab(hand, graspPoint) {
    this.isGrabbed = true;
    this.grabbedByHand = hand;
    this.velocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);

    // Preserve the relative offset from the hand's grasp point to cube center
    this.grabOffset.copy(this.position).sub(graspPoint);
    this._lastGraspPos.copy(graspPoint);
    this._smoothedHandVel.set(0, 0, 0);
  }

  /**
   * Release the cube, imparting the hand's release velocity.
   */
  release() {
    if (!this.isGrabbed) return;

    this.isGrabbed = false;
    this.grabbedByHand = null;

    // Apply smoothed hand velocity as the cube's throw velocity
    this.velocity.copy(this._smoothedHandVel);

    // Clamp throw velocity to realistic range (max 10 m/s)
    const maxThrowSpeed = 10.0;
    const speed = this.velocity.length();
    if (speed > maxThrowSpeed) {
      this.velocity.multiplyScalar(maxThrowSpeed / speed);
    }

    // Add tumbling angular velocity based on throw direction
    this.angularVelocity.set(
      (Math.random() - 0.5) * 4.0 + this.velocity.z * 1.5,
      (Math.random() - 0.5) * 3.0,
      (Math.random() - 0.5) * 4.0 - this.velocity.x * 1.5
    );
  }

  /**
   * Update cube state while being actively held by a hand.
   * @private
   */
  _updateGrabbedState(dt, fallbackGraspPoint) {
    // If hand was lost or tracking dropped, release the cube
    if (
      !this.grabbedByHand ||
      !this.grabbedByHand.group.visible ||
      !this.grabbedByHand.extrapolator.active
    ) {
      this.release();
      return;
    }

    // If hand released grip (opened fingers), release the cube
    if (!this.grabbedByHand.isGripped) {
      this.release();
      return;
    }

    const currentGraspPoint =
      this.getHandGraspCenter(this.grabbedByHand) || fallbackGraspPoint;

    if (!currentGraspPoint) {
      this.release();
      return;
    }

    // Smoothly track hand velocity for realistic throwing
    const instantVel = currentGraspPoint
      .clone()
      .sub(this._lastGraspPos)
      .divideScalar(Math.max(dt, 0.005));

    // Exponential smoothing on velocity (alpha ~ 0.45)
    this._smoothedHandVel.lerp(instantVel, 0.45);
    this._lastGraspPos.copy(currentGraspPoint);

    // Target position held in hand
    const targetPos = currentGraspPoint.clone().add(this.grabOffset);

    // Soft follow with slight lerp for physical, elastic feel
    this.position.lerp(targetPos, 0.65);

    // Tumble slightly towards hand motion
    this.group.rotation.x += this._smoothedHandVel.z * dt * 0.5;
    this.group.rotation.z -= this._smoothedHandVel.x * dt * 0.5;
  }

  /**
   * Update free-fall physics, gravity, velocities, and floor/wall collisions.
   * @private
   */
  _updatePhysics(dt) {
    // 1. Apply gravity
    this.velocity.y += this.gravity * dt;

    // 2. Air resistance
    this.velocity.multiplyScalar(this.airDamping);
    this.angularVelocity.multiplyScalar(0.985);

    // 3. Integrate position
    this.position.addScaledVector(this.velocity, dt);

    // 4. Integrate rotation
    this.group.rotation.x += this.angularVelocity.x * dt;
    this.group.rotation.y += this.angularVelocity.y * dt;
    this.group.rotation.z += this.angularVelocity.z * dt;

    // 5. Floor collision
    const minY = this.floorY + this.halfSize;
    if (this.position.y <= minY) {
      this.position.y = minY;

      if (this.velocity.y < 0) {
        // Bounce with restitution
        this.velocity.y = -this.velocity.y * this.restitution;

        // Ground friction reduces horizontal sliding
        this.velocity.x *= this.friction;
        this.velocity.z *= this.friction;

        // Ground friction dampens angular velocity
        this.angularVelocity.multiplyScalar(0.7);

        // Rest threshold to prevent micro-jitter
        if (Math.abs(this.velocity.y) < 0.25) {
          this.velocity.y = 0;
        }
      }
    }

    // 6. Grid boundary bounds clamping (-4.8 to 4.8)
    const bound = 4.8;
    if (this.position.x < -bound) {
      this.position.x = -bound;
      this.velocity.x = -this.velocity.x * 0.5;
    } else if (this.position.x > bound) {
      this.position.x = bound;
      this.velocity.x = -this.velocity.x * 0.5;
    }

    if (this.position.z < -bound) {
      this.position.z = -bound;
      this.velocity.z = -this.velocity.z * 0.5;
    } else if (this.position.z > bound) {
      this.position.z = bound;
      this.velocity.z = -this.velocity.z * 0.5;
    }

    // Auto-respawn safety if fallen through void
    if (this.position.y < -3.0) {
      this.reset();
    }
  }

  /**
   * Update materials and emissive cues based on interaction state.
   * @private
   */
  _updateVisuals() {
    if (this.isGrabbed) {
      this.material.color.setHex(this.colors.grabbed);
      this.material.emissive.setHex(this.colors.grabbed);
      this.material.emissiveIntensity = 0.45;
      this.edgesMaterial.color.setHex(0xffffff);
      this.edgesMaterial.opacity = 0.8;
    } else if (this.isHovered) {
      this.material.color.setHex(this.colors.hovered);
      this.material.emissive.setHex(this.colors.hovered);
      this.material.emissiveIntensity = 0.25;
      this.edgesMaterial.color.setHex(0xffffff);
      this.edgesMaterial.opacity = 0.6;
    } else {
      this.material.color.setHex(this.colors.default);
      this.material.emissive.setHex(0x000000);
      this.material.emissiveIntensity = 0.0;
      this.edgesMaterial.color.setHex(0xffffff);
      this.edgesMaterial.opacity = 0.35;
    }
  }

  /**
   * Reset cube to spawn position with zero velocity.
   * @param {THREE.Vector3} [newSpawnPos] Optional new spawn position
   */
  reset(newSpawnPos = null) {
    if (newSpawnPos) {
      this.spawnPos.copy(newSpawnPos);
    }
    this.isGrabbed = false;
    this.grabbedByHand = null;
    this.position.copy(this.spawnPos);
    this.velocity.set(0, 0, 0);
    this.angularVelocity.set(0, 0, 0);
    this.group.rotation.set(0, 0, 0);
    this.group.position.copy(this.position);
    this._updateVisuals();
  }

  /**
   * Dispose geometry and materials.
   */
  dispose() {
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.material.dispose();
    }
    if (this.edges) {
      this.edges.geometry.dispose();
      this.edgesMaterial.dispose();
    }
    if (this.scene && this.group) {
      this.scene.remove(this.group);
    }
  }
}
