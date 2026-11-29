import { App } from './app.js';
import { HandDetector } from './handDetector.js';

// Initialize Three.js Application
const container = document.getElementById('canvas-container');
const app = new App(container);

// UI Elements
const toggleBtn = document.getElementById('toggle-camera-btn');
const renderFpsEl = document.getElementById('render-fps');
const inferenceFpsEl = document.getElementById('inference-fps');
const gripStatusEl = document.getElementById('grip-status');
const webcamPreview = document.getElementById('webcam-preview');

// Listen for Three.js render FPS updates
app.onRenderFps((fps) => {
  renderFpsEl.textContent = fps;
});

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
