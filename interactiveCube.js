import * as THREE from 'three';

/**
 * Interactive 3D Cube powered by Rapier 3D Physics Engine.
 * Supports realistic rigid-body collisions, tumbling, resting flat on faces,
 * and 3D hand grabbing & throwing interactions.
 */
export class InteractiveCube {
  /**
   * @param {Object} options
   * @param {THREE.Scene} options.scene The Three.js scene to add the cube to
   * @param {RAPIER.World} options.world The Rapier 3D physics world
   * @param {Object} options.RAPIER The Rapier library module
   * @param {string} [options.id='cube'] Unique identifier
   * @param {string} [options.name='Cube'] Display name
   * @param {'light'|'normal'|'heavy'} [options.weightType='normal'] Weight category
   * @param {THREE.Vector3} [options.spawnPos] Initial spawn position
   * @param {number} [options.size] Cube side length in world units
   * @param {number} [options.yMultiplier] Hand Y movement multiplier when held
   * @param {number} [options.grabRadius=0.45] Proximity radius to grab
   * @param {THREE.Texture|string|null} [options.texture=null] Optional surface texture or texture URL
   */
  constructor(options = {}) {
    this.scene = options.scene;
    this.world = options.world;
    this.RAPIER = options.RAPIER;
    this.id = options.id ?? 'cube';
    this.name = options.name ?? 'Cube';
    this.weightType = options.weightType ?? 'normal'; // 'light' | 'normal' | 'heavy'

    // Y movement multiplier when held: 1.2x (Light), 1.0x (Normal), 0.8x (Heavy)
    this.yMultiplier =
      options.yMultiplier ??
      (this.weightType === 'heavy' ? 0.8 : this.weightType === 'light' ? 1.2 : 1.0);

    // Cube size: Light (0.30m), Normal (0.35m), Heavy (0.38m)
    this.size =
      options.size ??
      (this.weightType === 'heavy' ? 0.38 : this.weightType === 'light' ? 0.30 : 0.35);
    this.halfSize = this.size / 2;
    this.spawnPos = options.spawnPos?.clone() ?? new THREE.Vector3(0, 1.2, 0);

    // Physics parameters based on weightType
    if (this.weightType === 'light') {
      this.density = options.density ?? 0.3;
      this.restitution = options.restitution ?? 0.7; // Bouncy
      this.friction = options.friction ?? 0.6;
      this.linearDamping = options.linearDamping ?? 0.4;
      this.angularDamping = options.angularDamping ?? 0.5;
      this.gravityScale = options.gravityScale ?? 0.6; // Floats down gently
    } else if (this.weightType === 'heavy') {
      this.density = options.density ?? 5.0; // Dense and heavy
      this.restitution = options.restitution ?? 0.15; // Low bounce, solid thud
      this.friction = options.friction ?? 0.95; // Strong grip
      this.linearDamping = options.linearDamping ?? 0.1;
      this.angularDamping = options.angularDamping ?? 0.6;
      this.gravityScale = options.gravityScale ?? 1.4; // Drops fast and heavy
    } else {
      // Normal
      this.density = options.density ?? 1.0;
      this.restitution = options.restitution ?? 0.4;
      this.friction = options.friction ?? 0.75;
      this.linearDamping = options.linearDamping ?? 0.2;
      this.angularDamping = options.angularDamping ?? 0.4;
      this.gravityScale = options.gravityScale ?? 1.0;
    }

    this.floorY = options.floorY ?? 0;
    this.grabRadius = options.grabRadius ?? 0.45;
    this.ungrabGraceFrames = options.ungrabGraceFrames ?? 8;

    // Position state
    this.position = this.spawnPos.clone();

    // Interaction state
    this.isGrabbed = false;
    this.isHovered = false;
    this.grabbedByHand = null;
    this.grabOffset = new THREE.Vector3(0, 0, 0);
    this._lastGraspPos = new THREE.Vector3(0, 0, 0);
    this._smoothedHandVel = new THREE.Vector3(0, 0, 0);
    this._ungrabFrames = 0;

    // Visual theme colors based on weightType
    const themeColors = {
      light: {
        default: 0x38bdf8, // Airy Sky Blue
        hovered: 0x7dd3fc, // Glowing Cyan
        grabbed: 0x06b6d4, // Bright Cyan
      },
      normal: {
        default: 0xf59e0b, // Amber Gold
        hovered: 0xfbbf24, // Glowing Gold
        grabbed: 0xf43f5e, // Rose
      },
      heavy: {
        default: 0x475569, // Dark Slate / Titanium Steel
        hovered: 0x94a3b8, // Steel Grey Highlight
        grabbed: 0xec4899, // Magenta
      },
    };

    this.colors = options.colors ?? (themeColors[this.weightType] || themeColors.normal);
    this._ownsTexture = typeof options.texture === 'string';
    this.texture = this._resolveTexture(options.texture ?? null);

    // 1. Create Three.js Visual Mesh
    this._createMesh();

    // 2. Create Rapier 3D Rigid Body & Collider
    this._createPhysics();
  }

  /**
   * Create the 3D cube mesh with styled materials, bevel wireframe edges, and shadow support.
   * @private
   */
  _createMesh() {
    this.group = new THREE.Group();

    const geometry = new THREE.BoxGeometry(this.size, this.size, this.size);

    let materialOptions = {
      color: this.colors.default,
      roughness: 0.35,
      metalness: 0.3,
      emissive: 0x000000,
      emissiveIntensity: 0.0,
    };
    let edgeColor = 0xffffff;
    let edgeOpacity = 0.4;

    if (this.weightType === 'light') {
      materialOptions = {
        color: this.colors.default,
        roughness: 0.2,
        metalness: 0.1,
        transparent: true,
        opacity: 0.88,
        emissive: 0x0284c7,
        emissiveIntensity: 0.1,
      };
      edgeColor = 0xbae6fd;
      edgeOpacity = 0.6;
    } else if (this.weightType === 'heavy') {
      materialOptions = {
        color: this.colors.default,
        roughness: 0.25,
        metalness: 0.8,
        emissive: 0x000000,
        emissiveIntensity: 0.0,
      };
      edgeColor = 0x94a3b8;
      edgeOpacity = 0.7;
    }

    if (this.texture) {
      materialOptions.map = this.texture;
      materialOptions.color = 0xffffff;
    }

    this.material = new THREE.MeshStandardMaterial(materialOptions);
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.group.add(this.mesh);

    // Edge highlight lines for enhanced 3D visibility
    const edgesGeometry = new THREE.EdgesGeometry(geometry);
    this.edgesMaterial = new THREE.LineBasicMaterial({
      color: edgeColor,
      transparent: true,
      opacity: edgeOpacity,
    });
    this.edges = new THREE.LineSegments(edgesGeometry, this.edgesMaterial);
    this.group.add(this.edges);

    this.group.position.copy(this.position);

    if (this.scene) {
      this.scene.add(this.group);
    }
  }

  /**
   * Create Rapier 3D rigid body and box collider.
   * @private
   */
  _createPhysics() {
    if (!this.world || !this.RAPIER) return;

    // Dynamic rigid body
    const bodyDesc = this.RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(this.spawnPos.x, this.spawnPos.y, this.spawnPos.z)
      .setLinearDamping(this.linearDamping)
      .setAngularDamping(this.angularDamping);

    this.rigidBody = this.world.createRigidBody(bodyDesc);

    // Box collider matching the visual dimensions
    const colliderDesc = this.RAPIER.ColliderDesc.cuboid(
      this.halfSize,
      this.halfSize,
      this.halfSize
    )
      .setDensity(this.density)
      .setFriction(this.friction)
      .setRestitution(this.restitution);

    this.collider = this.world.createCollider(colliderDesc, this.rigidBody);

    if (this.gravityScale !== undefined) {
      this.rigidBody.setGravityScale(this.gravityScale, true);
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
   * Check whether the given hand is within grab range of this cube.
   * @param {Object} handMesh Hand mesh group with extrapolator
   * @returns {boolean}
   */
  isHandInGrabRange(handMesh) {
    if (this.isGrabbed || !handMesh?.group?.visible || !handMesh.extrapolator?.active) {
      return false;
    }
    const graspPoint = this.getHandGraspCenter(handMesh);
    return Boolean(graspPoint && graspPoint.distanceTo(this.position) <= this.grabRadius);
  }

  /**
   * Frame update: checks hand proximity and grip state, updates grab or synchronizes physics.
   * @param {number} deltaTime Time delta in seconds
   * @param {Array<Object>} handMeshes Array of active hand mesh groups
   */
  update(deltaTime, handMeshes = []) {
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

    // 2. Handle Grab Triggering (only if hand isn't already holding another cube)
    if (!this.isGrabbed) {
      if (
        closestHand &&
        closestDist <= this.grabRadius &&
        closestHand.isGripped &&
        !closestHand.grabbedObject
      ) {
        this.grab(closestHand, closestGraspPoint);
      }
    }

    // 3. Handle Active Grab or Physics Synchronization
    if (this.isGrabbed) {
      this._updateGrabbedState(dt, closestGraspPoint);
    } else if (this.rigidBody) {
      // Synchronize Three.js visual mesh with Rapier rigid body simulation
      const t = this.rigidBody.translation();
      const r = this.rigidBody.rotation();
      this.position.set(t.x, t.y, t.z);
      this.group.position.set(t.x, t.y, t.z);
      this.group.quaternion.set(r.x, r.y, r.z, r.w);

      // Auto-respawn safety if fallen through void
      if (t.y < -3.0) {
        this.reset();
      }
    }

    // 4. Update Visual Feedback
    this._updateVisuals();
  }

  /**
   * Grab the cube with the specified hand.
   * @param {Object} hand Hand mesh group
   * @param {THREE.Vector3} graspPoint Point of grip
   */
  grab(hand, graspPoint) {
    this.isGrabbed = true;
    this.grabbedByHand = hand;
    hand.grabbedObject = this;

    // Switch Rapier body to kinematic mode while hand holds it
    if (this.rigidBody && this.RAPIER) {
      this.rigidBody.setBodyType(this.RAPIER.RigidBodyType.KinematicPositionBased, true);
      this.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }

    // Preserve the relative offset from the hand's grasp point to cube center
    this.grabOffset.copy(this.position).sub(graspPoint);
    this._lastGraspPos.copy(graspPoint);
    this._smoothedHandVel.set(0, 0, 0);
    this._ungrabFrames = 0;
  }

  /**
   * Release the cube, imparting the hand's release velocity to Rapier rigid body.
   */
  release() {
    if (!this.isGrabbed) return;

    if (this.grabbedByHand && this.grabbedByHand.grabbedObject === this) {
      this.grabbedByHand.grabbedObject = null;
    }

    this.isGrabbed = false;
    this.grabbedByHand = null;
    this._ungrabFrames = 0;

    // Switch Rapier body back to dynamic simulation
    if (this.rigidBody && this.RAPIER) {
      this.rigidBody.setBodyType(this.RAPIER.RigidBodyType.Dynamic, true);

      // Clamp throw velocity to realistic range (max 10 m/s)
      const maxThrowSpeed = 10.0;
      const speed = this._smoothedHandVel.length();
      if (speed > maxThrowSpeed) {
        this._smoothedHandVel.multiplyScalar(maxThrowSpeed / speed);
      }

      this.rigidBody.setLinvel(
        {
          x: this._smoothedHandVel.x,
          y: this._smoothedHandVel.y,
          z: this._smoothedHandVel.z,
        },
        true
      );

      // Add tumbling angular velocity based on throw direction
      const tumblingAngVel = {
        x: (Math.random() - 0.5) * 3.0 + this._smoothedHandVel.z * 1.5,
        y: (Math.random() - 0.5) * 2.0,
        z: (Math.random() - 0.5) * 3.0 - this._smoothedHandVel.x * 1.5,
      };
      this.rigidBody.setAngvel(tumblingAngVel, true);
    }
  }

  /**
   * Set the sticky grace frames for releasing after un-grabbing is detected.
   * @param {number} frames Number of frames (0 = immediate release / no stickiness)
   */
  setUngrabGraceFrames(frames) {
    this.ungrabGraceFrames = Math.max(0, Math.round(Number(frames) || 0));
  }

  /**
   * Resolve a texture input (THREE.Texture, URL string, or null) into a THREE.Texture or null.
   * @param {THREE.Texture|string|null} texture
   * @returns {THREE.Texture|null}
   * @private
   */
  _resolveTexture(texture) {
    if (!texture) return null;
    if (typeof texture === 'string') {
      const loaded = new THREE.TextureLoader().load(texture);
      loaded.colorSpace = THREE.SRGBColorSpace;
      return loaded;
    }
    return texture;
  }

  /**
   * Set or clear the cube's surface texture.
   * @param {THREE.Texture|string|null} texture Three.js texture, URL string, or null to clear
   */
  setTexture(texture) {
    if (this._ownsTexture && this.texture) {
      this.texture.dispose();
    }
    this._ownsTexture = typeof texture === 'string';
    this.texture = this._resolveTexture(texture ?? null);

    if (this.material) {
      this.material.map = this.texture;
      this.material.needsUpdate = true;
      this._updateVisuals();
    }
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

    // If hand released grip (opened fingers), keep the cube grabbed for grace frames (sticky grab)
    if (!this.grabbedByHand.isGripped) {
      if (this.ungrabGraceFrames <= 0) {
        this.release();
        return;
      }
      this._ungrabFrames++;
      if (this._ungrabFrames >= this.ungrabGraceFrames) {
        this.release();
        return;
      }
    } else {
      this._ungrabFrames = 0;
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

    // Prevent cube from sinking below floor while held
    const minY = (this.floorY ?? 0) + this.halfSize;
    if (targetPos.y < minY) {
      targetPos.y = minY;
    }

    this.position.copy(targetPos);
    this.group.position.copy(targetPos);

    if (this.rigidBody) {
      this.rigidBody.setNextKinematicTranslation(targetPos);
    }
  }

  /**
   * Update cube materials based on texture and weight type.
   * @private
   */
  _updateVisuals() {
    if (!this.material || !this.edgesMaterial) return;

    this.material.color.setHex(this.texture ? 0xffffff : this.colors.default);
    if (this.weightType === 'light') {
      this.material.emissive.setHex(0x0284c7);
      this.material.emissiveIntensity = 0.1;
    } else {
      this.material.emissive.setHex(0x000000);
      this.material.emissiveIntensity = 0.0;
    }
    this.edgesMaterial.color.setHex(
      this.weightType === 'light'
        ? 0xbae6fd
        : this.weightType === 'heavy'
        ? 0x94a3b8
        : 0xffffff
    );
    this.edgesMaterial.opacity =
      this.weightType === 'light' ? 0.6 : this.weightType === 'heavy' ? 0.7 : 0.4;
  }

  /**
   * Reset cube to spawn position with zero velocity.
   * @param {THREE.Vector3} [newSpawnPos] Optional new spawn position
   */
  reset(newSpawnPos = null) {
    if (newSpawnPos) {
      this.spawnPos.copy(newSpawnPos);
    }
    if (this.grabbedByHand && this.grabbedByHand.grabbedObject === this) {
      this.grabbedByHand.grabbedObject = null;
    }
    this.isGrabbed = false;
    this.grabbedByHand = null;
    this._ungrabFrames = 0;

    if (this.rigidBody && this.RAPIER) {
      this.rigidBody.setBodyType(this.RAPIER.RigidBodyType.Dynamic, true);
      this.rigidBody.setTranslation(this.spawnPos, true);
      this.rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
      this.rigidBody.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    }

    this.position.copy(this.spawnPos);
    this.group.position.copy(this.spawnPos);
    this.group.quaternion.identity();
    this._updateVisuals();
  }

  /**
   * Dispose geometry, materials, and Rapier rigid body.
   */
  dispose() {
    if (this.world && this.rigidBody) {
      this.world.removeRigidBody(this.rigidBody);
      this.rigidBody = null;
      this.collider = null;
    }
    if (this._ownsTexture && this.texture) {
      this.texture.dispose();
      this.texture = null;
    }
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
