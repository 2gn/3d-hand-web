import { App } from './app.js';
import { HandDetector } from './handDetector.js';
import { PresetManager, DEFAULT_PRESETS } from './presetManager.js';

// Initialize Three.js Application
const container = document.getElementById('canvas-container');
const app = new App(container);

// Preset Manager for Hand Multipliers
const presetManager = new PresetManager();

// UI Elements
const toggleBtn = document.getElementById('toggle-camera-btn');
const resetCubeBtn = document.getElementById('reset-cube-btn');
const renderFpsEl = document.getElementById('render-fps');
const inferenceFpsEl = document.getElementById('inference-fps');
const gripStatusEl = document.getElementById('grip-status');
const cubeStatusEl = document.getElementById('cube-status');
const webcamPreview = document.getElementById('webcam-preview');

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

window.addEventListener('keydown', (e) => {
  if (e.key === 'r' || e.key === 'R') {
    app.resetCubes();
  }
});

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

async function init() {
  try {
    await handDetector.initialize();
    toggleBtn.disabled = false;
    toggleBtn.textContent = 'Start Camera';
  } catch (err) {
    console.error('Failed to initialize HandDetector:', err);
    toggleBtn.textContent = 'Init Failed';
  }
}

init();

// Toggle webcam and detection
toggleBtn.addEventListener('click', async () => {
  if (handDetector.isStreaming) {
    handDetector.stopWebcam();
    webcamPreview.style.display = 'none';
    toggleBtn.textContent = 'Start Camera';
    toggleBtn.classList.remove('active');
    inferenceFpsEl.textContent = '--';
    gripStatusEl.textContent = '--';
    gripStatusEl.className = 'fps-val grip-val';
    inferenceFrameCount = 0;
    app.clearHands();
  } else {
    try {
      toggleBtn.disabled = true;
      toggleBtn.textContent = 'Starting Camera...';
      webcamPreview.style.display = 'block';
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
            gripStatusEl.textContent = `${state} (${ratio.toFixed(2)})`;
            gripStatusEl.className = `fps-val grip-val ${isGripped ? 'gripped' : 'open'}`;
          } else {
            gripStatusEl.textContent = '--';
            gripStatusEl.className = 'fps-val grip-val';
          }

          // Calculate background worker inference FPS
          inferenceFrameCount++;
          const now = performance.now();
          const elapsed = now - lastInferenceFpsTime;
          if (elapsed >= 500) {
            const currentFps = Math.round((inferenceFrameCount * 1000) / elapsed);
            inferenceFpsEl.textContent = currentFps;
            inferenceFrameCount = 0;
            lastInferenceFpsTime = now;
          }
        },
      });

      toggleBtn.disabled = false;
      toggleBtn.textContent = 'Stop Camera';
      toggleBtn.classList.add('active');
    } catch (err) {
      console.error('Camera access error:', err);
      toggleBtn.disabled = false;
      toggleBtn.textContent = 'Start Camera';
      webcamPreview.style.display = 'none';
      inferenceFpsEl.textContent = '--';
      gripStatusEl.textContent = '--';
      gripStatusEl.className = 'fps-val grip-val';
    }
  }
});
