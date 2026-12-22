import * as THREE from 'three';

function createHazardTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = '#18181b';
  const stripeWidth = 32;
  for (let i = -256; i < 512; i += stripeWidth * 2) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + stripeWidth, 0);
    ctx.lineTo(i + stripeWidth - 256, 256);
    ctx.lineTo(i - 256, 256);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createLabelTexture(title, subtitle = '', accentColor = '#38bdf8') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, 512, 128);

  // Pill background
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 4;
  roundRect(ctx, 8, 8, 496, 112, 24);
  ctx.fill();
  ctx.stroke();

  // Title text
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 40px -apple-system, BlinkMacSystemFont, "Noto Sans CJK JP", "Hiragino Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, subtitle ? 48 : 66);

  if (subtitle) {
    ctx.fillStyle = accentColor;
    ctx.font = '600 28px monospace, -apple-system, sans-serif';
    ctx.fillText(subtitle, 256, 90);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { texture: tex, canvas, ctx };
}

function updateLabelTexture(labelObj, title, subtitle = '', accentColor = '#38bdf8') {
  const { ctx, texture } = labelObj;
  ctx.clearRect(0, 0, 512, 128);

  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 4;
  roundRect(ctx, 8, 8, 496, 112, 24);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 40px -apple-system, BlinkMacSystemFont, "Noto Sans CJK JP", "Hiragino Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, subtitle ? 48 : 66);

  if (subtitle) {
    ctx.fillStyle = accentColor;
    ctx.font = '600 28px monospace, -apple-system, sans-serif';
    ctx.fillText(subtitle, 256, 90);
  }

  texture.needsUpdate = true;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * InteractiveSwitchBoard manages 3 vertically stacked tactile virtual switches:
 * 1) Top:    Missile Launch Button (momentary red dome + hazard ring + shockwave)
 * 2) Middle: Wall Light Switch (rocker toggle controlling scene illumination)
 * 3) Bottom: Latching Push Switch (push-in / push-out toggle plunger)
 *
 * Supports both 3D hand-tracking presses (palm/fingertip proximity & pinch)
 * and direct mouse/touch raycast clicks for mobile usability.
 */
export class InteractiveSwitchBoard {
  constructor({ scene, onLightChange = null, onStateChange = null, audioContextProvider = null }) {
    this.scene = scene;
    this.onLightChange = onLightChange;
    this.onStateChange = onStateChange;
    this.audioContextProvider = audioContextProvider;

    this.group = new THREE.Group();
    this.group.name = 'SwitchBoard';
    this.scene.add(this.group);

    this.switches = [];
    this.hitMeshes = [];
    this.disposables = [];

    // Switch states
    this.missileCount = 0;
    this.missileDepth = 0; // 0..1
    this.missileCooldown = 0;
    this.shockwaveProgress = 1; // 0..1 (1 = hidden)

    this.lightOn = true;
    this.lightAngle = 1; // 1 = ON (tilted up), -1 = OFF (tilted down)

    this.latchIn = false;
    this.latchDepth = 0; // 0 = popped out, 1 = pushed in

    // Per-switch hand hover/press tracking
    this._handWasInside = {
      missile: false,
      light: false,
      latch: false,
    };
    this._pointerPressTimer = {
      missile: 0,
    };

    this._buildBackboard();
    this._buildMissileButton(0, 0.72, 0);
    this._buildLightSwitch(0, 0.0, 0);
    this._buildLatchSwitch(0, -0.72, 0);

    this._emitState('Ready');
  }

  _trackDisposable(obj) {
    this.disposables.push(obj);
    return obj;
  }

  _buildBackboard() {
    const boardGeo = this._trackDisposable(new THREE.BoxGeometry(1.16, 2.38, 0.14));
    const boardMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x26282e,
        roughness: 0.72,
        metalness: 0.25,
      })
    );
    const board = new THREE.Mesh(boardGeo, boardMat);
    board.position.set(0, 0, -0.07);
    board.receiveShadow = true;
    board.castShadow = true;
    this.group.add(board);

    // Subtle metallic trim border
    const trimEdges = this._trackDisposable(new THREE.EdgesGeometry(boardGeo));
    const trimMat = this._trackDisposable(
      new THREE.LineBasicMaterial({ color: 0x52525b, transparent: true, opacity: 0.65 })
    );
    const trim = new THREE.LineSegments(trimEdges, trimMat);
    trim.position.copy(board.position);
    this.group.add(trim);

    // 4 corner bolts
    const boltGeo = this._trackDisposable(new THREE.CylinderGeometry(0.024, 0.024, 0.03, 12));
    boltGeo.rotateX(Math.PI / 2);
    const boltMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.3 })
    );
    const corners = [
      [-0.51, 1.11],
      [0.51, 1.11],
      [-0.51, -1.11],
      [0.51, -1.11],
    ];
    for (const [x, y] of corners) {
      const bolt = new THREE.Mesh(boltGeo, boltMat);
      bolt.position.set(x, y, 0.01);
      this.group.add(bolt);
    }
  }

  _buildLabel(parent, text, subtitle, accentColor, yOffset = -0.255) {
    const labelObj = createLabelTexture(text, subtitle, accentColor);
    this._trackDisposable(labelObj.texture);

    const geo = this._trackDisposable(new THREE.PlaneGeometry(0.76, 0.19));
    const mat = this._trackDisposable(
      new THREE.MeshBasicMaterial({
        map: labelObj.texture,
        transparent: true,
        depthWrite: false,
      })
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, yOffset, 0.1);
    parent.add(mesh);
    return labelObj;
  }

  _buildMissileButton(x, y, z) {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    this.group.add(root);

    // Hazard striped housing base
    const hazardTex = this._trackDisposable(createHazardTexture());
    const baseGeo = this._trackDisposable(new THREE.BoxGeometry(0.56, 0.44, 0.09));
    const baseMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({
        map: hazardTex,
        roughness: 0.5,
        metalness: 0.2,
      })
    );
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(0, 0.02, 0.045);
    base.castShadow = true;
    base.receiveShadow = true;
    root.add(base);

    // Dark bezel collar around dome
    const collarGeo = this._trackDisposable(new THREE.CylinderGeometry(0.185, 0.205, 0.06, 32));
    collarGeo.rotateX(Math.PI / 2);
    const collarMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.4, metalness: 0.6 })
    );
    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.position.set(0, 0.02, 0.105);
    collar.castShadow = true;
    root.add(collar);

    // Moving red mushroom dome plunger
    const plunger = new THREE.Group();
    plunger.position.set(0, 0.02, 0.12);
    root.add(plunger);

    const capGeo = this._trackDisposable(new THREE.CylinderGeometry(0.145, 0.155, 0.11, 32));
    capGeo.rotateX(Math.PI / 2);
    const capMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0xdc2626,
        emissive: 0x450a0a,
        emissiveIntensity: 0.6,
        roughness: 0.25,
        metalness: 0.15,
      })
    );
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.set(0, 0, 0.055);
    cap.castShadow = true;
    cap.userData.switchId = 'missile';
    plunger.add(cap);

    const domeGeo = this._trackDisposable(
      new THREE.SphereGeometry(0.145, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2)
    );
    domeGeo.rotateX(Math.PI / 2);
    domeGeo.scale(1, 1, 0.48);
    const dome = new THREE.Mesh(domeGeo, capMat);
    dome.position.set(0, 0, 0.108);
    dome.userData.switchId = 'missile';
    plunger.add(dome);

    // Shockwave ring on launch
    const waveGeo = this._trackDisposable(new THREE.RingGeometry(0.17, 0.22, 40));
    const waveMat = this._trackDisposable(
      new THREE.MeshBasicMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      })
    );
    const wave = new THREE.Mesh(waveGeo, waveMat);
    wave.position.set(0, 0.02, 0.14);
    root.add(wave);

    const label = this._buildLabel(root, 'ミサイル発射', 'LAUNCH: 0', '#f87171', -0.265);

    this.missileUI = {
      root,
      plunger,
      capMat,
      wave,
      waveMat,
      label,
      worldCenter: new THREE.Vector3(),
      hitRadius: 0.27,
    };
    this.hitMeshes.push(cap, dome);
    this.switches.push({ id: 'missile', ui: this.missileUI });
  }

  _buildLightSwitch(x, y, z) {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    this.group.add(root);

    // Wide Japanese-style white wall plate
    const plateGeo = this._trackDisposable(new THREE.BoxGeometry(0.46, 0.50, 0.06));
    const plateMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0xf4f4f5,
        roughness: 0.38,
        metalness: 0.05,
      })
    );
    const plate = new THREE.Mesh(plateGeo, plateMat);
    plate.position.set(0, 0.04, 0.03);
    plate.castShadow = true;
    plate.receiveShadow = true;
    plate.userData.switchId = 'light';
    root.add(plate);

    // Inner recessed frame
    const frameGeo = this._trackDisposable(new THREE.BoxGeometry(0.28, 0.34, 0.04));
    const frameMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({ color: 0xe4e4e7, roughness: 0.5 })
    );
    const frame = new THREE.Mesh(frameGeo, frameMat);
    frame.position.set(0, 0.04, 0.055);
    root.add(frame);

    // Pivoting rocker paddle
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.04, 0.075);
    root.add(pivot);

    const paddleGeo = this._trackDisposable(new THREE.BoxGeometry(0.24, 0.30, 0.07));
    const paddleMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.28,
        metalness: 0.04,
      })
    );
    const paddle = new THREE.Mesh(paddleGeo, paddleMat);
    paddle.position.set(0, 0, 0.02);
    paddle.castShadow = true;
    paddle.userData.switchId = 'light';
    pivot.add(paddle);

    // Pilot LED bar on the rocker
    const ledGeo = this._trackDisposable(new THREE.BoxGeometry(0.11, 0.026, 0.015));
    const ledMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.6,
        roughness: 0.2,
      })
    );
    const led = new THREE.Mesh(ledGeo, ledMat);
    led.position.set(0, -0.075, 0.058);
    pivot.add(led);

    const label = this._buildLabel(root, '壁の電気スイッチ', 'LIGHT: ON', '#facc15', -0.265);

    this.lightUI = {
      root,
      pivot,
      ledMat,
      paddleMat,
      label,
      worldCenter: new THREE.Vector3(),
      hitRadius: 0.27,
    };
    this.hitMeshes.push(plate, paddle);
    this.switches.push({ id: 'light', ui: this.lightUI });
  }

  _buildLatchSwitch(x, y, z) {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    this.group.add(root);

    // Brushed metal housing base
    const baseGeo = this._trackDisposable(new THREE.BoxGeometry(0.50, 0.44, 0.07));
    const baseMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: 0.4,
        metalness: 0.65,
      })
    );
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(0, 0.02, 0.035);
    base.castShadow = true;
    base.receiveShadow = true;
    root.add(base);

    // Outer glowing status ring
    const ringGeo = this._trackDisposable(new THREE.TorusGeometry(0.165, 0.018, 16, 40));
    const ringMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x64748b,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.15,
        roughness: 0.3,
      })
    );
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(0, 0.02, 0.085);
    root.add(ring);

    // Retractable cylindrical push plunger
    const plunger = new THREE.Group();
    plunger.position.set(0, 0.02, 0.08);
    root.add(plunger);

    const cylGeo = this._trackDisposable(new THREE.CylinderGeometry(0.135, 0.135, 0.18, 32));
    cylGeo.rotateX(Math.PI / 2);
    const cylMat = this._trackDisposable(
      new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        emissive: 0x0369a1,
        emissiveIntensity: 0.35,
        roughness: 0.25,
        metalness: 0.35,
      })
    );
    const cyl = new THREE.Mesh(cylGeo, cylMat);
    cyl.position.set(0, 0, 0.09);
    cyl.castShadow = true;
    cyl.userData.switchId = 'latch';
    plunger.add(cyl);

    // Concentric cap accent
    const innerCapGeo = this._trackDisposable(new THREE.RingGeometry(0.06, 0.085, 32));
    const innerCapMat = this._trackDisposable(
      new THREE.MeshBasicMaterial({ color: 0xe0f2fe, side: THREE.DoubleSide })
    );
    const innerCap = new THREE.Mesh(innerCapGeo, innerCapMat);
    innerCap.position.set(0, 0, 0.182);
    innerCap.userData.switchId = 'latch';
    plunger.add(innerCap);

    const label = this._buildLabel(root, 'プッシュロック', 'STATE: OUT (出)', '#38bdf8', -0.265);

    this.latchUI = {
      root,
      plunger,
      ringMat,
      cylMat,
      label,
      worldCenter: new THREE.Vector3(),
      hitRadius: 0.26,
    };
    this.hitMeshes.push(cyl, innerCap);
    this.switches.push({ id: 'latch', ui: this.latchUI });
  }

  _playSound(type) {
    const ctx = this.audioContextProvider?.();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'missile') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.09);
      osc.frequency.exponentialRampToValueAtTime(75, now + 0.42);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.start(now);
      osc.stop(now + 0.46);
    } else if (type === 'light-on') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(680, now);
      osc.frequency.exponentialRampToValueAtTime(980, now + 0.045);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      osc.start(now);
      osc.stop(now + 0.08);
    } else if (type === 'light-off') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.05);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.start(now);
      osc.stop(now + 0.085);
    } else if (type === 'latch-in') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.setValueAtTime(260, now + 0.03);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.08, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.start(now);
      osc.stop(now + 0.095);
    } else if (type === 'latch-out') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(300, now);
      osc.frequency.exponentialRampToValueAtTime(640, now + 0.06);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.start(now);
      osc.stop(now + 0.095);
    }
  }

  triggerSwitch(switchId) {
    if (switchId === 'missile') {
      if (this.missileCooldown > 0) return;
      this.missileCount += 1;
      this.missileCooldown = 0.25;
      this._pointerPressTimer.missile = 0.22;
      this.shockwaveProgress = 0;
      updateLabelTexture(
        this.missileUI.label,
        'ミサイル発射',
        `LAUNCHED: ${this.missileCount}`,
        '#fb923c'
      );
      this._playSound('missile');
      this._emitState(`Missile x${this.missileCount}`);
    } else if (switchId === 'light') {
      this.lightOn = !this.lightOn;
      updateLabelTexture(
        this.lightUI.label,
        '壁の電気スイッチ',
        this.lightOn ? 'LIGHT: ON' : 'LIGHT: OFF',
        this.lightOn ? '#facc15' : '#94a3b8'
      );
      this._playSound(this.lightOn ? 'light-on' : 'light-off');
      this.onLightChange?.(this.lightOn);
      this._emitState(`Light ${this.lightOn ? 'ON' : 'OFF'}`);
    } else if (switchId === 'latch') {
      this.latchIn = !this.latchIn;
      updateLabelTexture(
        this.latchUI.label,
        'プッシュロック',
        this.latchIn ? 'STATE: IN (押込)' : 'STATE: OUT (出)',
        this.latchIn ? '#34d399' : '#38bdf8'
      );
      this._playSound(this.latchIn ? 'latch-in' : 'latch-out');
      this._emitState(`Latch ${this.latchIn ? 'IN' : 'OUT'}`);
    }
  }

  reset() {
    this.missileCount = 0;
    this.missileDepth = 0;
    this.shockwaveProgress = 1;
    updateLabelTexture(this.missileUI.label, 'ミサイル発射', 'LAUNCH: 0', '#f87171');

    this.lightOn = true;
    this.lightAngle = 1;
    updateLabelTexture(this.lightUI.label, '壁の電気スイッチ', 'LIGHT: ON', '#facc15');
    this.onLightChange?.(true);

    this.latchIn = false;
    this.latchDepth = 0;
    updateLabelTexture(this.latchUI.label, 'プッシュロック', 'STATE: OUT (出)', '#38bdf8');

    this._emitState('Ready');
  }

  _emitState(text) {
    this.onStateChange?.(text);
  }

  update(deltaTime, handMeshes = []) {
    const dt = Math.min(Math.max(deltaTime, 0.001), 0.05);
    const lerpSpeed = 1 - Math.exp(-16 * dt);

    if (this.missileCooldown > 0) this.missileCooldown = Math.max(0, this.missileCooldown - dt);
    if (this._pointerPressTimer.missile > 0) {
      this._pointerPressTimer.missile = Math.max(0, this._pointerPressTimer.missile - dt);
    }

    // Collect active hand interaction points (palm circle + index fingertip #8)
    const handPoints = [];
    for (let i = 0; i < handMeshes.length; i++) {
      const mg = handMeshes[i];
      if (!mg?.group?.visible) continue;
      if (mg.circle) {
        handPoints.push({
          pos: mg.circle.position,
          isGripped: Boolean(mg.isGripped),
        });
      }
      if (mg.jointMeshes?.[8]) {
        handPoints.push({
          pos: mg.jointMeshes[8].position,
          isGripped: Boolean(mg.isGripped),
        });
      }
    }

    // Check hand proximity triggers for each switch (edge-triggered)
    let anyHovered = false;
    for (const sw of this.switches) {
      const ui = sw.ui;
      ui.root.getWorldPosition(ui.worldCenter);
      ui.worldCenter.z += 0.14;

      let inside = false;
      for (const hp of handPoints) {
        const dx = hp.pos.x - ui.worldCenter.x;
        const dy = hp.pos.y - ui.worldCenter.y;
        const dz = hp.pos.z - ui.worldCenter.z;
        const distXY = Math.hypot(dx, dy);
        if (distXY < ui.hitRadius && dz > -0.22 && dz < 0.28) {
          inside = true;
          anyHovered = true;
          break;
        }
      }

      if (inside && !this._handWasInside[sw.id]) {
        this.triggerSwitch(sw.id);
      }
      this._handWasInside[sw.id] = inside;
    }

    // Highlight hand ring subtly when hovering over a switch
    for (let i = 0; i < handMeshes.length; i++) {
      handMeshes[i].canGrab = anyHovered;
    }

    // 1. Animate Missile Button
    const targetMissileDepth =
      this._pointerPressTimer.missile > 0 || this._handWasInside.missile ? 1 : 0;
    this.missileDepth += (targetMissileDepth - this.missileDepth) * lerpSpeed;
    this.missileUI.plunger.position.z = 0.12 - this.missileDepth * 0.085;
    this.missileUI.capMat.emissiveIntensity = 0.55 + this.missileDepth * 1.4;

    if (this.shockwaveProgress < 1) {
      this.shockwaveProgress = Math.min(1, this.shockwaveProgress + dt * 2.1);
      const s = 1 + this.shockwaveProgress * 2.4;
      this.missileUI.wave.scale.set(s, s, 1);
      this.missileUI.waveMat.opacity = (1 - this.shockwaveProgress) * 0.85;
    } else {
      this.missileUI.waveMat.opacity = 0;
    }

    // 2. Animate Wall Light Switch
    const targetLightAngle = this.lightOn ? 1 : -1;
    this.lightAngle += (targetLightAngle - this.lightAngle) * lerpSpeed;
    this.lightUI.pivot.rotation.x = this.lightAngle * -0.22;
    this.lightUI.ledMat.emissiveIntensity = this.lightOn ? 1.8 : 0.05;
    this.lightUI.ledMat.color.setHex(this.lightOn ? 0xfacc15 : 0x52525b);

    // 3. Animate Latching Push-In / Push-Out Switch
    const targetLatchDepth = this.latchIn ? 1 : 0;
    this.latchDepth += (targetLatchDepth - this.latchDepth) * lerpSpeed;
    this.latchUI.plunger.position.z = 0.08 - this.latchDepth * 0.11;
    this.latchUI.cylMat.color.setHex(this.latchIn ? 0x10b981 : 0x0ea5e9);
    this.latchUI.cylMat.emissive.setHex(this.latchIn ? 0x047857 : 0x0369a1);
    this.latchUI.cylMat.emissiveIntensity = this.latchIn ? 0.95 : 0.35;
    this.latchUI.ringMat.color.setHex(this.latchIn ? 0x34d399 : 0x64748b);
    this.latchUI.ringMat.emissive.setHex(this.latchIn ? 0x10b981 : 0x0ea5e9);
    this.latchUI.ringMat.emissiveIntensity = this.latchIn ? 1.2 : 0.2;
  }

  dispose() {
    this.scene.remove(this.group);
    for (const d of this.disposables) {
      d?.dispose?.();
    }
    this.disposables = [];
    this.hitMeshes = [];
    this.switches = [];
  }
}
