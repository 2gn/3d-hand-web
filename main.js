import { App } from './app.js';
import { HandDetector } from './handDetector.js';

// Initialize Three.js Application
const container = document.getElementById('canvas-container');
const app = new App(container);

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
    const modifier = state === 'Grabbed' ? 'grabbed' : state === 'Ready' ? 'hovered' : '';
    cubeStatusEl.className = `fps-val cube-val ${modifier}`;
  }
});

// Reset Cube button and 'R' shortcut
if (resetCubeBtn) {
  resetCubeBtn.addEventListener('click', () => {
    app.resetCube();
  });
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'r' || e.key === 'R') {
    app.resetCube();
  }
});

// Motion Multipliers UI Controls (top right)
const sliderX = document.getElementById('slider-x');
const sliderY = document.getElementById('slider-y');
const sliderZ = document.getElementById('slider-z');
const valX = document.getElementById('val-x');
const valY = document.getElementById('val-y');
const valZ = document.getElementById('val-z');
const resetMultipliersBtn = document.getElementById('reset-multipliers-btn');

function updateMultiplier(axis, value, syncSlider = false) {
  const num = parseFloat(value);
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
}

if (sliderX && sliderY && sliderZ) {
  sliderX.addEventListener('input', (e) => updateMultiplier('x', e.target.value));
  sliderY.addEventListener('input', (e) => updateMultiplier('y', e.target.value));
  sliderZ.addEventListener('input', (e) => updateMultiplier('z', e.target.value));
}

if (resetMultipliersBtn) {
  resetMultipliersBtn.addEventListener('click', () => {
    updateMultiplier('x', 1.0, true);
    updateMultiplier('y', 1.0, true);
    updateMultiplier('z', 1.0, true);
  });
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
