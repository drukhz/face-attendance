/* Camera + face-api.js helpers shared by Register, Login and Logout (window.FA). */
window.FA = (() => {
  /* ---------- tuning (change here) ---------- */
  const CONFIG = {
    MODEL_URL: '/static/models',
    MATCH_THRESHOLD: 0.5,    // max face-descriptor distance to count as the same person (lower = stricter)
    CONFIRM_FRAMES: 3,       // same person must be recognised in this many frames in a row
    COOLDOWN_MS: 5000,       // ignore the same person for this long after an action
    SCAN_INTERVAL_MS: 350,   // pause between recognition scans (Login / Logout)
    DETECT_INPUT_SIZE: 320,  // TinyFaceDetector input size: 224 (fastest) .. 416 (more accurate)
    DETECT_SCORE: 0.5,       // minimum detector confidence
  };

  /* ---------- models ---------- */
  let modelsPromise = null;
  function loadModels() {
    if (!modelsPromise) {
      modelsPromise = (async () => {
        if (!window.faceapi) throw new Error('face-api.js is missing - run "python download_models.py".');
        try { await faceapi.tf.setBackend('webgl'); } catch (_) { /* falls back to CPU */ }
        await faceapi.tf.ready();
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(CONFIG.MODEL_URL),
          faceapi.nets.faceLandmark68Net.loadFromUri(CONFIG.MODEL_URL),
          faceapi.nets.faceRecognitionNet.loadFromUri(CONFIG.MODEL_URL),
        ]);
      })();
      modelsPromise.catch(() => { modelsPromise = null; }); // allow retry
    }
    return modelsPromise;
  }

  function detectorOptions() {
    return new faceapi.TinyFaceDetectorOptions({ inputSize: CONFIG.DETECT_INPUT_SIZE, scoreThreshold: CONFIG.DETECT_SCORE });
  }

  /* ---------- friendly camera error messages ---------- */
  const ERRORS = {
    insecure: {
      title: 'Camera needs a secure connection',
      text: 'Browsers only allow the camera on https:// or on localhost.',
      tips: ['On this laptop open <b>https://localhost:5000</b>', 'On a phone open <b>https://&lt;laptop-IP&gt;:5000</b> and accept the certificate warning'],
    },
    NotAllowedError: {
      title: 'Camera permission denied',
      text: 'The browser is blocking the camera for this site.',
      tips: ['Click the camera / lock icon in the address bar and choose <b>Allow</b>',
        'Android Chrome: ⋮ → Settings → Site settings → Camera',
        'iPhone: Settings → Safari → Camera → Allow', 'Then press Retry (or reload the page)'],
    },
    NotFoundError: {
      title: 'No camera found',
      text: 'We could not find a camera on this device.',
      tips: ['Connect a webcam and press Retry', 'Check that the camera is enabled in Windows Settings → Privacy → Camera'],
    },
    NotReadableError: {
      title: 'Camera is busy',
      text: 'Another app or browser tab is using the camera.',
      tips: ['Close Zoom / Teams / Camera app or other tabs using the camera', 'Then press Retry'],
    },
    models: {
      title: 'Could not load face models',
      text: 'The face recognition model files are missing or failed to load.',
      tips: ['Run <b>python download_models.py</b> in the project folder', 'Restart the server and reload this page'],
    },
    unknown: { title: 'Camera problem', text: 'Something went wrong while starting the camera.', tips: ['Press Retry or reload the page'] },
  };
  ERRORS.PermissionDeniedError = ERRORS.SecurityError = ERRORS.NotAllowedError;
  ERRORS.OverconstrainedError = ERRORS.DevicesNotFoundError = ERRORS.NotFoundError;
  ERRORS.TrackStartError = ERRORS.AbortError = ERRORS.NotReadableError;

  /* ---------- CameraBox: one live camera with its overlay & status screens ---------- */
  class CameraBox {
    constructor(id, { onStart } = {}) {
      this.wrap = document.getElementById(`${id}-wrap`);
      this.video = document.getElementById(`${id}-video`);
      this.overlay = document.getElementById(`${id}-overlay`);
      this.pill = document.getElementById(`${id}-pill`);
      this.ctx = this.overlay.getContext('2d');
      this.stream = null;
      this.onStart = onStart;
      this.wrap.querySelector('[data-action=allow]').addEventListener('click', () => this.start());
      this.wrap.querySelector('[data-action=retry]').addEventListener('click', () => this.boot());
      window.addEventListener('pagehide', () => this.stop());
    }

    setState(state, loadingText) {
      this.wrap.dataset.state = state;
      if (loadingText) this.wrap.querySelector('[data-role=loading-text]').textContent = loadingText;
    }

    isLive() { return this.wrap.dataset.state === 'live' && this.video.readyState >= 2; }

    setPill(text, kind = 'ok') {
      this.pill.dataset.kind = kind;
      this.pill.querySelector('.txt').textContent = text;
    }

    showError(code, err) {
      if (err) console.error(err);
      const e = ERRORS[code] || ERRORS.unknown;
      this.wrap.querySelector('[data-role=error-title]').textContent = e.title;
      this.wrap.querySelector('[data-role=error-text]').textContent = e.text;
      this.wrap.querySelector('[data-role=error-tips]').innerHTML = e.tips.map(t => `<li>${t}</li>`).join('');
      this.setState('error');
    }

    /** Load models, then start the camera directly if permission was already granted, else ask first. */
    async boot() {
      if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return this.showError('insecure');
      }
      this.setState('loading', 'Loading face recognition models…');
      try { await loadModels(); } catch (err) { return this.showError('models', err); }

      let perm = 'prompt';
      try { perm = (await navigator.permissions.query({ name: 'camera' })).state; } catch (_) { /* Safari/Firefox */ }
      if (perm === 'granted') return this.start();
      if (perm === 'denied') return this.showError('NotAllowedError');
      this.setState('permission');
    }

    async start() {
      this.setState('loading', 'Starting camera…');
      this.stop();
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch (err) {
        return this.showError(err.name, err);
      }
      this.video.srcObject = this.stream;
      await new Promise(resolve => {
        if (this.video.readyState >= 2) resolve();
        else this.video.addEventListener('loadeddata', resolve, { once: true });
      });
      try { await this.video.play(); } catch (_) { /* autoplay muted is allowed */ }
      this.overlay.width = this.video.videoWidth;
      this.overlay.height = this.video.videoHeight;
      // if the camera gets unplugged / revoked while running
      this.stream.getVideoTracks()[0].addEventListener('ended', () => this.showError('NotReadableError'));
      this.setState('live');
      this.onStart && this.onStart();
    }

    stop() {
      if (this.stream) this.stream.getTracks().forEach(t => t.stop());
      this.stream = null;
    }

    /** Draw boxes on the overlay. The preview is mirrored, so mirror the x coordinate too. */
    drawBoxes(items) {
      const { ctx } = this, W = this.overlay.width, H = this.overlay.height;
      ctx.clearRect(0, 0, W, H);
      const lw = Math.max(2, W / 200), fs = Math.max(14, Math.round(W / 30));
      ctx.font = `600 ${fs}px Poppins, sans-serif`;
      for (const { box, label, color } of items) {
        const x = W - box.x - box.width, y = box.y;
        ctx.lineWidth = lw; ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(x, y, box.width, box.height, 12) : ctx.rect(x, y, box.width, box.height);
        ctx.stroke();
        if (label) {
          const tw = ctx.measureText(label).width + 16, th = fs + 10;
          const ly = y - th - 4 < 0 ? y + box.height + 4 : y - th - 4;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.roundRect ? ctx.roundRect(x, ly, tw, th, 8) : ctx.rect(x, ly, tw, th);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.fillText(label, x + 8, ly + fs);
        }
      }
    }

    /** Current frame as an (un-mirrored) canvas. */
    snapshot() {
      const c = document.createElement('canvas');
      c.width = this.video.videoWidth; c.height = this.video.videoHeight;
      c.getContext('2d').drawImage(this.video, 0, 0);
      return c;
    }
  }

  return { CONFIG, loadModels, detectorOptions, CameraBox };
})();
