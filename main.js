import { App } from './app.js';
import { HandDetector } from './handDetector.js';

// Initialize Three.js Application
const container = document.getElementById('canvas-container');
const app = new App(container);

// UI Elements
const toggleBtn = document.getElementById('toggle-camera-btn');
const statusText = document.getElementById('status-text');
const webcamPreview = document.getElementById('webcam-preview');

// Initialize HandDetector
const handDetector = new HandDetector();

async function init() {
  try {
    statusText.textContent = 'Status: Loading MediaPipe model...';
    await handDetector.initialize();

    toggleBtn.disabled = false;
    toggleBtn.textContent = 'Start Camera';
    statusText.textContent = 'Status: Ready (Click Start Camera)';
  } catch (err) {
    console.error('Failed to initialize HandDetector:', err);
    statusText.textContent = 'Status: Initialization failed (see console)';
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
    statusText.textContent = 'Status: Camera stopped';
    app.clearHands();
  } else {
    try {
      toggleBtn.disabled = true;
      toggleBtn.textContent = 'Starting Camera...';
      webcamPreview.style.display = 'block';

      await handDetector.startWebcam({
        videoElement: webcamPreview,
        onResults: (result) => {
          app.updateHands(result);
          if (result.hasHands) {
            const summary = result.hands
              .map(
                (h) => {
                  const ySign = h.height.centimeters >= 0 ? '+' : '';
                  return `${h.handedness} (${Math.round(h.score * 100)}%, dist: ${h.distance.centimeters}cm, y: ${ySign}${h.height.centimeters}cm)`;
                }
              )
              .join(', ');
            statusText.textContent = `Status: Tracking ${result.hands.length} hand(s) - ${summary}`;
          } else {
            statusText.textContent = 'Status: Tracking (No hands detected)';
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
      statusText.textContent = `Error: ${err.message || 'Could not access camera'}`;
    }
  }
});
