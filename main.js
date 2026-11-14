import { App } from './app.js';
import { HandDetector } from './handDetector.js';

// Initialize Three.js Application
const container = document.getElementById('canvas-container');
const app = new App(container);

// UI Elements
const toggleBtn = document.getElementById('toggle-camera-btn');
const detectionFps = document.getElementById('detection-fps');
const webcamPreview = document.getElementById('webcam-preview');

// Initialize HandDetector
const handDetector = new HandDetector({ numHands: 1 });

let frameCount = 0;
let lastFpsTime = performance.now();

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
    detectionFps.textContent = 'FPS: --';
    frameCount = 0;
    app.clearHands();
  } else {
    try {
      toggleBtn.disabled = true;
      toggleBtn.textContent = 'Starting Camera...';
      webcamPreview.style.display = 'block';
      frameCount = 0;
      lastFpsTime = performance.now();

      await handDetector.startWebcam({
        videoElement: webcamPreview,
        onResults: (result) => {
          app.updateHands(result);

          // Calculate detection FPS
          frameCount++;
          const now = performance.now();
          const elapsed = now - lastFpsTime;
          if (elapsed >= 500) {
            const currentFps = Math.round((frameCount * 1000) / elapsed);
            detectionFps.textContent = `FPS: ${currentFps}`;
            frameCount = 0;
            lastFpsTime = now;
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
      detectionFps.textContent = 'FPS: --';
    }
  }
});
