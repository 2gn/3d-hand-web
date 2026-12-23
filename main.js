import { App, MOBILE_BREAKPOINT_PX } from './app.js';
import { HandDetector } from './handDetector.js';
import { PresetManager, DEFAULT_PRESETS } from './presetManager.js';
import {
  ExperimentManager,
  isParticipantIdEven,
  computeExplorationAssignment,
} from './experimentManager.js';

const mobileQuery = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX}px)`);
let layoutMode = mobileQuery.matches ? 'mobile' : 'desktop';

const urlParams = new URLSearchParams(window.location.search);
const initialPhaseParam = urlParams.get('phase');
let currentMode =
  urlParams.get('mode') === 'experiment' || initialPhaseParam === 'calibration'
    ? 'experiment'
    : 'sandbox';

// Initialize Three.js Application
const container = document.getElementById('canvas-container');
const app = new App(container, { mode: currentMode, layoutMode });

// Preset Manager for Hand Multipliers
const presetManager = new PresetManager();

// UI Elements
const uiOverlay = document.getElementById('ui-overlay');
const multipliersOverlay = document.getElementById('multipliers-overlay');
const multipliersPanel = document.getElementById('multipliers-panel');
const hintOverlay = document.getElementById('hint-overlay');
const toggleBtn = document.getElementById('toggle-camera-btn');
const resetCubeBtn = document.getElementById('reset-cube-btn');
const toggleModeBtn = document.getElementById('toggle-mode-btn');
const renderFpsEl = document.getElementById('render-fps');
const inferenceFpsEl = document.getElementById('inference-fps');
const gripStatusEl = document.getElementById('grip-status');
const cubeStatusEl = document.getElementById('cube-status');
const webcamPreview = document.getElementById('webcam-preview');
const cameraStatusText = document.getElementById('camera-status-text');
const statusToast = document.getElementById('status-toast');
const settingsFab = document.getElementById('settings-fab');
const settingsDrawer = document.getElementById('settings-drawer');
const settingsBackdrop = document.getElementById('settings-backdrop');
const settingsCloseBtn = document.getElementById('settings-close-btn');
const drawerCameraSlot = document.getElementById('drawer-camera-slot');
const drawerMetricsSlot = document.getElementById('drawer-metrics-slot');
const drawerCalibrationSlot = document.getElementById('drawer-calibration-slot');
const drawerActionsSlot = document.getElementById('drawer-actions-slot');
const drawerActionsRow = document.getElementById('drawer-actions-row');
const desktopTopPanel = document.getElementById('desktop-top-panel');
const desktopCalibrationSlot = document.getElementById('desktop-calibration-slot');
const metricsGrid = document.getElementById('metrics-grid');

let toastHideTimer = null;
function showStatusToast(message, autoHideMs = 0) {
  if (!statusToast) return;
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = null;
  }
  statusToast.textContent = message;
  statusToast.classList.remove('hidden');
  if (autoHideMs > 0) {
    toastHideTimer = setTimeout(() => {
      statusToast.classList.add('hidden');
    }, autoHideMs);
  }
}

let settingsOpen = false;
function setSettingsOpen(open) {
  settingsOpen = Boolean(open);
  settingsDrawer?.classList.toggle('open', settingsOpen);
  settingsBackdrop?.classList.toggle('open', settingsOpen);
  settingsFab?.classList.toggle('open', settingsOpen);
  settingsFab?.setAttribute('aria-expanded', String(settingsOpen));
  settingsDrawer?.setAttribute('aria-hidden', String(!settingsOpen));
}

settingsFab?.addEventListener('click', () => {
  app.unlockAudio();
  setSettingsOpen(!settingsOpen);
});
settingsCloseBtn?.addEventListener('click', () => setSettingsOpen(false));
settingsBackdrop?.addEventListener('click', () => setSettingsOpen(false));

// Experiment UI Elements
const experimentHud = document.getElementById('experiment-hud');
const expHudTitle = document.getElementById('exp-hud-title');
const expHudGuide = document.getElementById('exp-hud-guide');
const expNextStepBtn = document.getElementById('exp-next-step-btn');
const expItiBanner = document.getElementById('experiment-iti-banner');
const expSetupModal = document.getElementById('experiment-setup-modal');
const expParticipantInput = document.getElementById('exp-participant-id');
const expStartPhaseSelect = document.getElementById('exp-start-phase');
const expSwapSidesCheckbox = document.getElementById('exp-swap-sides');
const expSwapColorCdCheckbox = document.getElementById('exp-swap-color-cd');
const expAssignmentPreview = document.getElementById('exp-assignment-preview');
const expCameraStatus = document.getElementById('exp-camera-status');
const expCameraBtn = document.getElementById('exp-camera-btn');
const expExitModeBtn = document.getElementById('exp-exit-mode-btn');
const expStartBtn = document.getElementById('exp-start-btn');
const expCompleteModal = document.getElementById('experiment-complete-modal');
const expCompleteDesc = document.getElementById('exp-complete-desc');
const expDownloadCsvBtn = document.getElementById('exp-download-csv-btn');
const expToStep3Btn = document.getElementById('exp-to-step3-btn');

let debugUiVisible = currentMode !== 'experiment';

// Listen for Three.js render FPS updates
app.onRenderFps((fps) => {
  renderFpsEl.textContent = fps;
});

// Listen for Interactive Cube state updates
app.onCubeState((state) => {
  if (cubeStatusEl) {
    cubeStatusEl.textContent = state;
    const modifier = state.startsWith('Grabbed')
      ? 'grabbed'
      : state.startsWith('Ready')
      ? 'hovered'
      : '';
    cubeStatusEl.className = `fps-val cube-val ${modifier}`;
  }
});

// Reset Cubes button and 'R' shortcut
if (resetCubeBtn) {
  resetCubeBtn.addEventListener('click', () => {
    app.resetCubes();
  });
}

// Motion Multipliers UI Controls (top right)
const sliderX = document.getElementById('slider-x');
const sliderY = document.getElementById('slider-y');
const sliderZ = document.getElementById('slider-z');
const valX = document.getElementById('val-x');
const valY = document.getElementById('val-y');
const valZ = document.getElementById('val-z');

// Position Offset UI Controls
const offsetSliderX = document.getElementById('offset-slider-x');
const offsetSliderY = document.getElementById('offset-slider-y');
const offsetSliderZ = document.getElementById('offset-slider-z');
const offsetValX = document.getElementById('offset-val-x');
const offsetValY = document.getElementById('offset-val-y');
const offsetValZ = document.getElementById('offset-val-z');

// Grab Stickiness UI Controls
const sliderStickiness = document.getElementById('slider-stickiness');
const valStickiness = document.getElementById('val-stickiness');

const resetMultipliersBtn = document.getElementById('reset-multipliers-btn');
const flipZCheckbox = document.getElementById('flip-z-checkbox');

// Preset UI Elements
const presetSelect = document.getElementById('preset-select');
const defaultsGroup = document.getElementById('preset-defaults-group');
const customGroup = document.getElementById('preset-custom-group');
const savePresetBtn = document.getElementById('save-preset-btn');
const deletePresetBtn = document.getElementById('delete-preset-btn');

function getCurrentMultiplierValues() {
  return {
    x: parseFloat(sliderX?.value || 1.0),
    y: parseFloat(sliderY?.value || 1.0),
    z: parseFloat(sliderZ?.value || 1.0),
  };
}

function getCurrentOffsetValues() {
  return {
    x: parseFloat(offsetSliderX?.value || 0.0),
    y: parseFloat(offsetSliderY?.value || 0.0),
    z: parseFloat(offsetSliderZ?.value || 0.0),
  };
}

function getFlipZValue() {
  return Boolean(flipZCheckbox?.checked);
}

function getCurrentStickinessValue() {
  return parseInt(sliderStickiness?.value || 8, 10);
}

function updateMultiplier(axis, value, syncSlider = false, autoSave = true) {
  if (app.settingsLocked) return;
  const num = Math.round(parseFloat(value) * 10) / 10;
  app.setMovementMultiplier(axis, num);

  if (axis === 'x' && valX) {
    valX.textContent = `${num.toFixed(1)}x`;
    if (syncSlider && sliderX) sliderX.value = num;
  } else if (axis === 'y' && valY) {
    valY.textContent = `${num.toFixed(1)}x`;
    if (syncSlider && sliderY) sliderY.value = num;
  } else if (axis === 'z' && valZ) {
    valZ.textContent = `${num.toFixed(1)}x`;
    if (syncSlider && sliderZ) sliderZ.value = num;
  }

  if (autoSave) {
    const curMult = getCurrentMultiplierValues();
    const curOff = getCurrentOffsetValues();
    const curFlipZ = getFlipZValue();
    const curStickiness = getCurrentStickinessValue();
    presetManager.saveActiveState(curMult, curOff, curFlipZ, curStickiness);
    syncPresetDropdownSelection(curMult, curOff, curFlipZ, curStickiness);
  }
}

function updateOffset(axis, value, syncSlider = false, autoSave = true) {
  if (app.settingsLocked) return;
  const num = Math.round(parseFloat(value) * 100) / 100;
  app.setHandOffset(axis, num);
  const sign = num > 0 ? '+' : '';
  const formatted = `${sign}${num.toFixed(2)}m`;

  if (axis === 'x' && offsetValX) {
    offsetValX.textContent = formatted;
    if (syncSlider && offsetSliderX) offsetSliderX.value = num;
  } else if (axis === 'y' && offsetValY) {
    offsetValY.textContent = formatted;
    if (syncSlider && offsetSliderY) offsetSliderY.value = num;
  } else if (axis === 'z' && offsetValZ) {
    offsetValZ.textContent = formatted;
    if (syncSlider && offsetSliderZ) offsetSliderZ.value = num;
  }

  if (autoSave) {
    const curMult = getCurrentMultiplierValues();
    const curOff = getCurrentOffsetValues();
    const curFlipZ = getFlipZValue();
    const curStickiness = getCurrentStickinessValue();
    presetManager.saveActiveState(curMult, curOff, curFlipZ, curStickiness);
    syncPresetDropdownSelection(curMult, curOff, curFlipZ, curStickiness);
  }
}

function updateStickiness(value, syncSlider = false, autoSave = true) {
  if (app.settingsLocked) return;
  const frames = Math.max(0, Math.min(30, Math.round(parseFloat(value) || 0)));
  app.setStickiness(frames);

  if (valStickiness) {
    valStickiness.textContent = `${frames}f`;
    valStickiness.title = `${frames} frames (~${Math.round(frames * 16.7)}ms)`;
  }
  if (syncSlider && sliderStickiness) {
    sliderStickiness.value = frames;
  }

  if (autoSave) {
    const curMult = getCurrentMultiplierValues();
    const curOff = getCurrentOffsetValues();
    const curFlipZ = getFlipZValue();
    presetManager.saveActiveState(curMult, curOff, curFlipZ, frames);
    syncPresetDropdownSelection(curMult, curOff, curFlipZ, frames);
  }
}

function renderPresetDropdown(selectedId = null) {
  if (!presetSelect) return;

  // Clear groups
  if (defaultsGroup) defaultsGroup.innerHTML = '';
  if (customGroup) customGroup.innerHTML = '';

  // Populate built-in presets
  DEFAULT_PRESETS.forEach((preset) => {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.name;
    defaultsGroup?.appendChild(opt);
  });

  // Populate custom user presets from localStorage
  presetManager.customPresets.forEach((preset) => {
    const opt = document.createElement('option');
    opt.value = preset.id;
    const flipTag = preset.flipZ ? ', Flipped' : '';
    opt.textContent = `${preset.name} (${preset.values.x}x, ${preset.offsets?.y >= 0 ? '+' : ''}${preset.offsets?.y || 0}m${flipTag})`;
    customGroup?.appendChild(opt);
  });

  if (customGroup) {
    customGroup.style.display = presetManager.customPresets.length > 0 ? '' : 'none';
  }

  if (selectedId) {
    presetSelect.value = selectedId;
  }
  updateDeleteButtonVisibility();
}

function updateDeleteButtonVisibility() {
  const isCustom = presetSelect?.value?.startsWith('custom_');
  if (deletePresetBtn) {
    deletePresetBtn.style.display = isCustom ? 'inline-block' : 'none';
  }
}

function syncPresetDropdownSelection(values, offsets, flipZ = null, stickiness = null) {
  const currentFlipZ = flipZ !== null ? flipZ : getFlipZValue();
  const currentStickiness = stickiness !== null ? stickiness : getCurrentStickinessValue();
  const matchingId = presetManager.findMatchingPresetId(values, offsets, currentFlipZ, currentStickiness);
  if (matchingId) {
    if (presetSelect) presetSelect.value = matchingId;
  } else {
    // If customized and no exact match, add or select temporary 'custom' option
    let customOpt = presetSelect?.querySelector('option[value="__custom__"]');
    if (!customOpt && presetSelect) {
      customOpt = document.createElement('option');
      customOpt.value = '__custom__';
      customOpt.textContent = 'Custom (Modified)';
      presetSelect.insertBefore(customOpt, presetSelect.firstChild);
    }
    if (presetSelect) presetSelect.value = '__custom__';
  }
  updateDeleteButtonVisibility();
}

function applyPresetById(presetId) {
  if (app.settingsLocked) return;
  const preset = presetManager.getPresetById(presetId);
  if (!preset) return;

  // Remove temporary custom option if present
  const customOpt = presetSelect?.querySelector('option[value="__custom__"]');
  if (customOpt) customOpt.remove();

  // Multipliers
  updateMultiplier('x', preset.values.x, true, false);
  updateMultiplier('y', preset.values.y, true, false);
  updateMultiplier('z', preset.values.z, true, false);

  // Offsets
  const offsets = preset.offsets || { x: 0.0, y: 0.0, z: 0.0 };
  updateOffset('x', offsets.x, true, false);
  updateOffset('y', offsets.y, true, false);
  updateOffset('z', offsets.z, true, false);

  // Stickiness
  const stickiness = typeof preset.stickiness === 'number' ? preset.stickiness : 8;
  updateStickiness(stickiness, true, false);

  // Flip Z
  const flipZ = Boolean(preset.flipZ);
  if (flipZCheckbox) flipZCheckbox.checked = flipZ;
  app.setFlipZ(flipZ);

  presetManager.saveActiveState(preset.values, offsets, flipZ, stickiness);
  if (presetSelect) presetSelect.value = preset.id;
  updateDeleteButtonVisibility();
}

// Preset dropdown selection handler
if (presetSelect) {
  presetSelect.addEventListener('change', (e) => {
    const selectedId = e.target.value;
    if (selectedId && selectedId !== '__custom__') {
      applyPresetById(selectedId);
    }
  });
}

// Save preset button handler
if (savePresetBtn) {
  savePresetBtn.addEventListener('click', () => {
    if (app.settingsLocked) return;
    const curMult = getCurrentMultiplierValues();
    const curOff = getCurrentOffsetValues();
    const curFlipZ = getFlipZValue();
    const curStickiness = getCurrentStickinessValue();
    const defaultName = `Preset ${presetManager.customPresets.length + 1}`;
    const name = window.prompt(
      `Save current calibration as preset:\nMultipliers: (${curMult.x}x, ${curMult.y}x, ${curMult.z}x)\nOffsets: (${curOff.x}m, ${curOff.y}m, ${curOff.z}m)\nFlip Z: ${curFlipZ ? 'Yes' : 'No'}\nStickiness: ${curStickiness} frames`,
      defaultName
    );

    if (name !== null && name.trim()) {
      const newPreset = presetManager.addPreset(name.trim(), curMult, curOff, curFlipZ, curStickiness);
      renderPresetDropdown(newPreset.id);
      applyPresetById(newPreset.id);
    }
  });
}

// Delete custom preset button handler
if (deletePresetBtn) {
  deletePresetBtn.addEventListener('click', () => {
    if (app.settingsLocked) return;
    const currentId = presetSelect?.value;
    if (!currentId || !currentId.startsWith('custom_')) return;

    const preset = presetManager.getPresetById(currentId);
    if (!preset) return;

    if (window.confirm(`Delete preset "${preset.name}" from localStorage?`)) {
      presetManager.deletePreset(currentId);
      renderPresetDropdown('default');
      applyPresetById('default');
    }
  });
}

// Multiplier slider input event listeners
if (sliderX && sliderY && sliderZ) {
  sliderX.addEventListener('input', (e) => updateMultiplier('x', e.target.value));
  sliderY.addEventListener('input', (e) => updateMultiplier('y', e.target.value));
  sliderZ.addEventListener('input', (e) => updateMultiplier('z', e.target.value));
}

// Offset slider input event listeners
if (offsetSliderX && offsetSliderY && offsetSliderZ) {
  offsetSliderX.addEventListener('input', (e) => updateOffset('x', e.target.value));
  offsetSliderY.addEventListener('input', (e) => updateOffset('y', e.target.value));
  offsetSliderZ.addEventListener('input', (e) => updateOffset('z', e.target.value));
}

// Stickiness slider input event listener
if (sliderStickiness) {
  sliderStickiness.addEventListener('input', (e) => updateStickiness(e.target.value));
}

// Flip Z checkbox change handler
if (flipZCheckbox) {
  flipZCheckbox.addEventListener('change', (e) => {
    if (app.settingsLocked) {
      e.target.checked = app.flipZ;
      return;
    }
    const isChecked = e.target.checked;
    app.setFlipZ(isChecked);
    const curMult = getCurrentMultiplierValues();
    const curOff = getCurrentOffsetValues();
    const curStickiness = getCurrentStickinessValue();
    presetManager.saveActiveState(curMult, curOff, isChecked, curStickiness);
    syncPresetDropdownSelection(curMult, curOff, isChecked, curStickiness);
  });
}

// Reset button handler (reverts to 1.0x default multipliers, 0.0m offsets, 8f stickiness, and unflipped Z)
if (resetMultipliersBtn) {
  resetMultipliersBtn.addEventListener('click', () => {
    applyPresetById('default');
  });
}

// Load persisted active calibration or default on startup
const savedActive = presetManager.loadActiveState();
if (savedActive) {
  updateMultiplier('x', savedActive.values.x, true, false);
  updateMultiplier('y', savedActive.values.y, true, false);
  updateMultiplier('z', savedActive.values.z, true, false);
  updateOffset('x', savedActive.offsets.x, true, false);
  updateOffset('y', savedActive.offsets.y, true, false);
  updateOffset('z', savedActive.offsets.z, true, false);
  const stickiness = typeof savedActive.stickiness === 'number' ? savedActive.stickiness : 8;
  updateStickiness(stickiness, true, false);
  const flipZ = Boolean(savedActive.flipZ);
  if (flipZCheckbox) flipZCheckbox.checked = flipZ;
  app.setFlipZ(flipZ);
  renderPresetDropdown();
  syncPresetDropdownSelection(savedActive.values, savedActive.offsets, flipZ, stickiness);
} else {
  renderPresetDropdown('default');
  applyPresetById('default');
}

// Initialize HandDetector
const handDetector = new HandDetector({ numHands: 1 });

let inferenceFrameCount = 0;
let lastInferenceFpsTime = performance.now();

function syncCameraButtons({ disabled, label, active, statusText }) {
  if (toggleBtn) {
    toggleBtn.disabled = disabled;
    toggleBtn.textContent = label;
    toggleBtn.classList.toggle('active', Boolean(active));
  }
  if (expCameraBtn) {
    expCameraBtn.disabled = disabled;
    expCameraBtn.textContent = label;
    expCameraBtn.classList.toggle('active', Boolean(active));
  }
  if (expCameraStatus && statusText) {
    expCameraStatus.textContent = statusText;
  }
  if (cameraStatusText && statusText) {
    cameraStatusText.textContent = statusText;
  }
}

async function startCamera() {
  if (handDetector.isStreaming) return;
  try {
    syncCameraButtons({
      disabled: true,
      label: '起動中...',
      active: false,
      statusText: 'カメラ: 起動中...',
    });
    showStatusToast('カメラを起動中...');
    inferenceFrameCount = 0;
    lastInferenceFpsTime = performance.now();

    await handDetector.startWebcam({
      videoElement: webcamPreview,
      onResults: (result) => {
        app.updateHands(result);

        // Update grip status
        const hand = result.hands?.[0];
        if (hand?.grip) {
          const { isGripped, ratio, state } = hand.grip;
          if (gripStatusEl) {
            gripStatusEl.textContent = `${state} (${ratio.toFixed(2)})`;
            gripStatusEl.className = `fps-val grip-val ${isGripped ? 'gripped' : 'open'}`;
          }
        } else if (gripStatusEl) {
          gripStatusEl.textContent = '--';
          gripStatusEl.className = 'fps-val grip-val';
        }

        // Calculate background worker inference FPS
        inferenceFrameCount++;
        const now = performance.now();
        const elapsed = now - lastInferenceFpsTime;
        if (elapsed >= 500) {
          const currentFps = Math.round((inferenceFrameCount * 1000) / elapsed);
          if (inferenceFpsEl) inferenceFpsEl.textContent = currentFps;
          inferenceFrameCount = 0;
          lastInferenceFpsTime = now;
        }
      },
    });

    syncCameraButtons({
      disabled: false,
      label: layoutMode === 'mobile' ? 'カメラ停止' : 'Stop Camera',
      active: true,
      statusText: 'カメラ: 起動中 (OK)',
    });
    updateDebugUiVisibility();
    showStatusToast('カメラ起動完了・手でスイッチを操作', 2600);
  } catch (err) {
    console.error('Camera access error:', err);
    syncCameraButtons({
      disabled: false,
      label: layoutMode === 'mobile' ? 'カメラ開始' : 'Start Camera',
      active: false,
      statusText: 'カメラ: 未接続 / 許可なし',
    });
    updateDebugUiVisibility();
    showStatusToast('カメラ未接続（タップ操作可）', 4000);
    if (inferenceFpsEl) inferenceFpsEl.textContent = '--';
    if (gripStatusEl) {
      gripStatusEl.textContent = '--';
      gripStatusEl.className = 'fps-val grip-val';
    }
  }
}

async function toggleCamera() {
  app.unlockAudio();

  if (handDetector.isStreaming) {
    handDetector.stopWebcam();
    syncCameraButtons({
      disabled: false,
      label: layoutMode === 'mobile' ? 'カメラ開始' : 'Start Camera',
      active: false,
      statusText: 'カメラ: 停止中',
    });
    updateDebugUiVisibility();
    showStatusToast('カメラ停止中（タップ操作可）', 2400);
    if (inferenceFpsEl) inferenceFpsEl.textContent = '--';
    if (gripStatusEl) {
      gripStatusEl.textContent = '--';
      gripStatusEl.className = 'fps-val grip-val';
    }
    inferenceFrameCount = 0;
    app.clearHands();
  } else {
    await startCamera();
  }
}

async function init() {
  try {
    await handDetector.initialize();
    syncCameraButtons({
      disabled: false,
      label: layoutMode === 'mobile' ? 'カメラ開始' : 'Start Camera',
      active: false,
      statusText: 'カメラ: 準備完了',
    });
    // Auto-start camera only in mobile layout (where controls live inside the gear drawer)
    if (layoutMode === 'mobile') {
      await startCamera();
    }
  } catch (err) {
    console.error('Failed to initialize HandDetector:', err);
    syncCameraButtons({
      disabled: true,
      label: layoutMode === 'mobile' ? '初期化失敗' : 'Init Failed',
      active: false,
      statusText: 'カメラ: 初期化失敗',
    });
    if (layoutMode === 'mobile') {
      showStatusToast('ハンド検出初期化失敗（タップ操作可）', 4500);
    }
  }
}

init();

// Toggle webcam and detection
toggleBtn?.addEventListener('click', toggleCamera);
expCameraBtn?.addEventListener('click', toggleCamera);

// --- Experiment Mode UI & Lifecycle ---
let isCalibrationPhase = false;

function setCalibrationControlsLocked(locked) {
  const isLocked = Boolean(locked);
  if (multipliersPanel) {
    multipliersPanel.classList.toggle('calibration-locked', isLocked);
    const controls = multipliersPanel.querySelectorAll('input, select, button');
    controls.forEach((el) => {
      el.disabled = isLocked;
    });
  }
}

function mountUiForLayout(nextLayout) {
  if (nextLayout === 'desktop') {
    if (desktopTopPanel) {
      if (toggleBtn) desktopTopPanel.appendChild(toggleBtn);
      if (drawerActionsRow) desktopTopPanel.appendChild(drawerActionsRow);
      if (metricsGrid) desktopTopPanel.appendChild(metricsGrid);
    }
    if (desktopCalibrationSlot && multipliersOverlay) {
      desktopCalibrationSlot.appendChild(multipliersOverlay);
    }
    if (webcamPreview && webcamPreview.parentElement !== document.body) {
      document.body.appendChild(webcamPreview);
    }
  } else {
    if (drawerCameraSlot) {
      if (webcamPreview) drawerCameraSlot.insertBefore(webcamPreview, drawerCameraSlot.children[1] || null);
      const cameraControlsGroup = document.getElementById('camera-controls-group');
      if (cameraControlsGroup && toggleBtn) {
        cameraControlsGroup.appendChild(toggleBtn);
      }
    }
    if (drawerMetricsSlot && metricsGrid) {
      drawerMetricsSlot.appendChild(metricsGrid);
    }
    if (drawerCalibrationSlot && multipliersOverlay) {
      drawerCalibrationSlot.appendChild(multipliersOverlay);
    }
    if (drawerActionsSlot && drawerActionsRow) {
      drawerActionsSlot.appendChild(drawerActionsRow);
    }
  }
}

function applyLayoutMode(nextLayout) {
  layoutMode = nextLayout === 'mobile' ? 'mobile' : 'desktop';
  document.body.dataset.layout = layoutMode;
  mountUiForLayout(layoutMode);

  if (layoutMode === 'desktop') {
    setSettingsOpen(false);
    if (resetCubeBtn) resetCubeBtn.textContent = 'Reset Cubes';
    if (toggleModeBtn) {
      toggleModeBtn.textContent =
        currentMode === 'experiment' ? 'Sandbox Mode' : 'Experiment Mode';
    }
    if (toggleBtn && !toggleBtn.disabled) {
      toggleBtn.textContent = handDetector.isStreaming ? 'Stop Camera' : 'Start Camera';
    }
  } else {
    if (resetCubeBtn) resetCubeBtn.textContent = 'リセット';
    if (toggleModeBtn) {
      toggleModeBtn.textContent =
        currentMode === 'experiment' ? 'デモモード' : '実験モード';
    }
    if (toggleBtn && !toggleBtn.disabled) {
      toggleBtn.textContent = handDetector.isStreaming ? 'カメラ停止' : 'カメラ開始';
    }
  }

  app.setLayoutMode(layoutMode);
  updateDebugUiVisibility();
}

function updateDebugUiVisibility() {
  const inCalibration = currentMode === 'experiment' && isCalibrationPhase;
  if (layoutMode === 'desktop') {
    const showAllDebug = currentMode === 'sandbox' || debugUiVisible;
    uiOverlay?.classList.toggle('debug-hidden', !(showAllDebug || inCalibration));
    multipliersOverlay?.classList.toggle('debug-hidden', !(showAllDebug || inCalibration));
    hintOverlay?.classList.toggle('debug-hidden', !showAllDebug);
    webcamPreview?.classList.toggle(
      'debug-hidden',
      !(handDetector.isStreaming && (showAllDebug || inCalibration))
    );
  } else {
    uiOverlay?.classList.remove('debug-hidden');
    multipliersOverlay?.classList.remove('debug-hidden');
    hintOverlay?.classList.add('debug-hidden');
    webcamPreview?.classList.remove('debug-hidden');
    if (inCalibration) {
      setSettingsOpen(true);
    }
  }
}

function syncPhaseUrlParam(phase) {
  const url = new URL(window.location.href);
  if (currentMode !== 'experiment') {
    url.searchParams.delete('mode');
    url.searchParams.delete('phase');
  } else {
    url.searchParams.set('mode', 'experiment');
    if (phase === 'calibration' || phase === 'step1' || phase === 'step2' || phase === 'step3') {
      url.searchParams.set('phase', phase);
    } else if (phase === 'setup') {
      url.searchParams.delete('phase');
    }
  }
  window.history.replaceState({}, '', url);
}

function updateAssignmentPreview() {
  if (!expAssignmentPreview) return;
  const swapSides = Boolean(expSwapSidesCheckbox?.checked);
  const swapColorCd = Boolean(expSwapColorCdCheckbox?.checked);
  const { left, right } = computeExplorationAssignment({ swapSides, swapColorCd });
  expAssignmentPreview.textContent = `Step 1/3 割当: 左=${left.colorLabel} λ=${left.cdRatio} / 右=${right.colorLabel} λ=${right.cdRatio}`;
}

function renderExperimentState(state) {
  if (currentMode !== 'experiment') {
    isCalibrationPhase = false;
    setCalibrationControlsLocked(false);
    if (experimentHud) experimentHud.style.display = 'none';
    if (expItiBanner) expItiBanner.style.display = 'none';
    if (expSetupModal) expSetupModal.style.display = 'none';
    if (expCompleteModal) expCompleteModal.style.display = 'none';
    updateDebugUiVisibility();
    return;
  }

  const {
    phase,
    settingsLocked,
    configuredViaSetup,
    trialNumber,
    totalTrials,
    lastCsvFilename,
  } = state;

  isCalibrationPhase = phase === 'calibration';
  setCalibrationControlsLocked(settingsLocked);
  updateDebugUiVisibility();
  syncPhaseUrlParam(phase);

  if (expSetupModal) {
    expSetupModal.style.display = phase === 'setup' ? 'flex' : 'none';
  }
  if (expCompleteModal) {
    expCompleteModal.style.display = phase === 'step2_complete' ? 'flex' : 'none';
  }
  if (expItiBanner) {
    expItiBanner.style.display = phase === 'step2_iti' ? 'block' : 'none';
  }
  if (expCompleteDesc && lastCsvFilename) {
    expCompleteDesc.textContent = `全24試行のデータを "${lastCsvFilename}" としてダウンロードしました。`;
  }

  if (!experimentHud) return;

  if (phase === 'setup' || phase === 'step2_complete') {
    experimentHud.style.display = 'none';
    return;
  }

  experimentHud.style.display = 'block';

  if (phase === 'calibration') {
    expHudTitle.textContent = 'Calibration: 事前キャリブレーション';
    expHudGuide.textContent = '右上のパネルでオフセット等を調整してください（実験開始後は変更不可）';
    if (expNextStepBtn) {
      expNextStepBtn.style.display = 'inline-block';
      expNextStepBtn.textContent = configuredViaSetup
        ? '設定を確定して Step 1 へ →'
        : '設定を確定してセットアップへ →';
    }
  } else if (phase === 'step1') {
    expHudTitle.textContent = 'Step 1: 自由探索フェーズ';
    expHudGuide.textContent = '左右のキューブを持ち上げて比較してください';
    if (expNextStepBtn) {
      expNextStepBtn.style.display = 'inline-block';
      expNextStepBtn.textContent = '次へ (Step 2) →';
    }
  } else if (phase === 'step2' || phase === 'step2_iti') {
    expHudTitle.textContent = `Trial: ${trialNumber} / ${totalTrials}`;
    expHudGuide.innerHTML =
      '左が重い: <span class="exp-key-badge">←</span> キー / 右が重い: <span class="exp-key-badge">→</span> キー';
    if (expNextStepBtn) {
      expNextStepBtn.style.display = 'none';
    }
  } else if (phase === 'step3') {
    expHudTitle.textContent = 'Step 3: 種明かし後の再検証';
    expHudGuide.textContent = '同じ白黒キューブの感覚を再確認してください';
    if (expNextStepBtn) {
      expNextStepBtn.style.display = 'inline-block';
      expNextStepBtn.textContent = 'セットアップに戻る';
    }
  }
}

const experimentManager = new ExperimentManager({
  app,
  onStateChange: renderExperimentState,
});

function applyCalibrationForMode(mode) {
  if (mode === 'experiment') {
    app.setSettingsLocked(false);
    // Keep neutral 1.0x multipliers in Experiment Mode so C/D ratio λ is unconfounded
    updateMultiplier('x', 1.0, true, false);
    updateMultiplier('y', 1.0, true, false);
    updateMultiplier('z', 1.0, true, false);
  } else {
    app.setSettingsLocked(false);
    setCalibrationControlsLocked(false);
    const active = presetManager.loadActiveState();
    if (active) {
      updateMultiplier('x', active.values.x, true, false);
      updateMultiplier('y', active.values.y, true, false);
      updateMultiplier('z', active.values.z, true, false);
    }
  }
}

function setAppMode(nextMode) {
  const normalized = nextMode === 'experiment' ? 'experiment' : 'sandbox';
  currentMode = normalized;
  app.setMode(normalized);
  applyCalibrationForMode(normalized);

  if (normalized === 'experiment') {
    debugUiVisible = false;
    setSettingsOpen(false);
    if (toggleModeBtn) {
      toggleModeBtn.textContent = layoutMode === 'desktop' ? 'Sandbox Mode' : 'デモモード';
    }
    experimentManager.resetToSetup();
  } else {
    debugUiVisible = true;
    if (toggleModeBtn) {
      toggleModeBtn.textContent = layoutMode === 'desktop' ? 'Experiment Mode' : '実験モード';
    }
    renderExperimentState(experimentManager.getState());
  }
  syncPhaseUrlParam(normalized === 'experiment' ? experimentManager.phase : null);
  updateDebugUiVisibility();
}

// Participant ID input automatically sets Left/Right counterbalance parity (odd=off, even=on)
if (expParticipantInput) {
  const syncParityFromId = () => {
    if (expSwapSidesCheckbox) {
      expSwapSidesCheckbox.checked = isParticipantIdEven(expParticipantInput.value);
    }
    updateAssignmentPreview();
  };
  expParticipantInput.addEventListener('input', syncParityFromId);
  syncParityFromId();
}

expSwapSidesCheckbox?.addEventListener('change', updateAssignmentPreview);
expSwapColorCdCheckbox?.addEventListener('change', updateAssignmentPreview);

expStartBtn?.addEventListener('click', () => {
  app.unlockAudio();
  experimentManager.startExperiment({
    participantId: expParticipantInput?.value || 'P01',
    startPhase: expStartPhaseSelect?.value || 'calibration',
    swapSides: Boolean(expSwapSidesCheckbox?.checked),
    swapColorCd: Boolean(expSwapColorCdCheckbox?.checked),
  });
});

expNextStepBtn?.addEventListener('click', () => {
  app.unlockAudio();
  experimentManager.advancePhase();
});

expDownloadCsvBtn?.addEventListener('click', () => {
  experimentManager.downloadCsv();
});

expToStep3Btn?.addEventListener('click', () => {
  app.unlockAudio();
  experimentManager.advancePhase();
});

toggleModeBtn?.addEventListener('click', () => {
  setAppMode(currentMode === 'experiment' ? 'sandbox' : 'experiment');
});

expExitModeBtn?.addEventListener('click', () => {
  setAppMode('sandbox');
});

// Keyboard shortcuts: 'R' reset switches/cubes, 'H' toggle settings drawer, ArrowLeft/ArrowRight 2AFC response
window.addEventListener('keydown', (e) => {
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (e.key === 'r' || e.key === 'R') {
    app.resetCubes();
    return;
  }

  if (e.key === 'h' || e.key === 'H') {
    if (layoutMode === 'desktop' && currentMode === 'experiment') {
      debugUiVisible = !debugUiVisible;
      updateDebugUiVisibility();
    } else if (layoutMode === 'mobile') {
      setSettingsOpen(!settingsOpen);
    }
    return;
  }

  if (currentMode === 'experiment') {
    if (!e.repeat && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      if (experimentManager.phase === 'step2') {
        e.preventDefault();
        app.unlockAudio();
        experimentManager.submitResponse(e.key === 'ArrowLeft' ? 'left' : 'right');
      }
    }
  }
});

// Initialize layout mode UI and auto-switch when viewport crosses breakpoint
applyLayoutMode(layoutMode);
if (typeof mobileQuery.addEventListener === 'function') {
  mobileQuery.addEventListener('change', (e) => {
    applyLayoutMode(e.matches ? 'mobile' : 'desktop');
  });
} else if (typeof mobileQuery.addListener === 'function') {
  mobileQuery.addListener((e) => {
    applyLayoutMode(e.matches ? 'mobile' : 'desktop');
  });
}

// Initialize mode UI on startup
if (currentMode === 'experiment') {
  applyCalibrationForMode('experiment');
  if (toggleModeBtn) {
    toggleModeBtn.textContent = layoutMode === 'desktop' ? 'Sandbox Mode' : 'デモモード';
  }
  if (initialPhaseParam === 'calibration') {
    experimentManager.startCalibration({ fromSetup: false });
  } else {
    if (
      expStartPhaseSelect &&
      (initialPhaseParam === 'step1' || initialPhaseParam === 'step2' || initialPhaseParam === 'step3')
    ) {
      expStartPhaseSelect.value = initialPhaseParam;
    }
    experimentManager.resetToSetup();
  }
} else {
  if (toggleModeBtn) {
    toggleModeBtn.textContent = layoutMode === 'desktop' ? 'Experiment Mode' : '実験モード';
  }
}
updateDebugUiVisibility();
