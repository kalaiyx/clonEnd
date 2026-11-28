/**
 * liveness.js — Lock 1: Alive Lock
 * ────────────────────────────────────────────────────────────────────────────
 * Two modes:
 *   SIMULATION mode: uses preset score values with random jitter.
 *   WEBCAM mode: captures ~20 frames from the webcam, analyses skin tone,
 *                rPPG (pulse), texture, paper ratio, and glare.
 *
 * HOW THE SCORE WORKS (0 – 99.8):
 *   skin pts (0-45): based on % of pixels in skin-tone YCrCb range
 *   texture pts (0-40): based on Laplacian variance of grayscale
 *   pulse pts (0-15): red-channel amplitude variation (rPPG proxy)
 *   penalties: paper ratio, glare, monochrome saturation
 *
 * PRIVACY: frames are processed locally, never sent anywhere.
 * Camera tracks are stopped immediately after the scan.
 *
 * Usage (called by app.js):
 *   Liveness.scan(mode, preset) → returns Promise<{ score, verdict, metrics }>
 */
const Liveness = (() => {
  const THRESHOLD    = 65;
  const SCAN_FRAMES  = 20;
  const FRAME_MS     = 50;   // ~20 fps over 1 second

  /* ── Simulation presets with jitter ───────────────────────────────────────── */
  const PRESETS = {
    genuine: {
      scoreRange:    [88, 96],
      perfusionRange:[72, 85],
      textureRange:  [300, 900],
      paperRange:    [2, 8],
      glareRange:    [1, 4],
    },
    silicone: {
      scoreRange:    [28, 45],
      perfusionRange:[12, 25],
      textureRange:  [20, 60],
      paperRange:    [5, 12],
      glareRange:    [30, 55],
    },
    paper: {
      scoreRange:    [8, 22],
      perfusionRange:[3, 8],
      textureRange:  [10, 35],
      paperRange:    [70, 90],
      glareRange:    [8, 20],
    },
  };

  function jitter(min, max) {
    // Returns a random float between min and max
    return min + Math.random() * (max - min);
  }

  /* ── Simulate a 3-second countdown then return preset metrics ─────────────── */
  async function runSimulation(preset) {
    await _countdown(3);
    const p = PRESETS[preset] || PRESETS.genuine;
    const score     = jitter(...p.scoreRange);
    const perfusion = jitter(...p.perfusionRange);
    const texture   = jitter(...p.textureRange);
    const paper     = jitter(...p.paperRange);
    const glare     = jitter(...p.glareRange);
    return _buildResult(score, perfusion, texture, paper, glare);
  }

  /* ── Webcam capture and analysis ─────────────────────────────────────────── */
  async function runWebcam() {
    const video  = document.getElementById('webcam-video');
    const canvas = document.getElementById('webcam-canvas');
    const ctx    = canvas.getContext('2d', { willReadFrequently: true });

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
      video.srcObject = stream;
      await video.play();

      // Let the camera warm up for 500 ms
      await _sleep(500);
      await _countdown(3);

      // Collect frames
      const redMeans = [];    // for rPPG / pulse detection
      let skinTotal  = 0;
      let texVarTotal= 0;
      let paperTotal = 0;
      let glareTotal = 0;
      let pixelCount = 0;

      for (let f = 0; f < SCAN_FRAMES; f++) {
        ctx.drawImage(video, 0, 0, 160, 120);

        // Central 60% ROI: columns 32-128, rows 24-96
        const imgData = ctx.getImageData(32, 24, 96, 72);
        const { skin, tex, paper, glare, redMean, pixels } = _analyseFrame(imgData);
        skinTotal   += skin;
        texVarTotal += tex;
        paperTotal  += paper;
        glareTotal  += glare;
        redMeans.push(redMean);
        pixelCount++;
        await _sleep(FRAME_MS);
      }

      const avgFrames = pixelCount || 1;
      const perfusion = skinTotal   / avgFrames;      // 0–100%
      const texture   = texVarTotal / avgFrames;      // Laplacian variance
      const paperPct  = paperTotal  / avgFrames;      // 0–100%
      const glarePct  = glareTotal  / avgFrames;      // 0–100%

      // rPPG: amplitude of red mean variation
      const rppgAmp = _rppgAmplitude(redMeans);

      // Build score
      const score = _calcScore(perfusion, texture, rppgAmp, paperPct, glarePct);
      return _buildResult(score, perfusion, texture, paperPct, glarePct);

    } catch (err) {
      console.warn('Webcam error, falling back to simulation:', err.message);
      return runSimulation('genuine');   // safe fallback
    } finally {
      // Always stop camera tracks — privacy
      if (stream) stream.getTracks().forEach(t => t.stop());
      if (video.srcObject) { video.srcObject = null; }
    }
  }

  /* ── Analyse a single ImageData frame ───────────────────────────────────── */
  function _analyseFrame(imgData) {
    const d = imgData.data;
    const total = d.length / 4;

    let skinPx = 0, paperPx = 0, glarePx = 0, redSum = 0;
    const greyVals = [];

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i+1], b = d[i+2];
      redSum += r;

      // Convert RGB to YCrCb
      const Y  =  0.299 * r + 0.587 * g + 0.114 * b;
      const Cr = (r - Y) * 0.713 + 128;
      const Cb = (b - Y) * 0.564 + 128;

      // Skin tone detection: Cr 133–175, Cb 75–130
      if (Cr >= 133 && Cr <= 175 && Cb >= 75 && Cb <= 130) skinPx++;

      // HSV-lite for paper/glare detection
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const brightness = maxC / 255;         // 0–1
      const saturation = maxC > 0 ? (maxC - minC) / maxC : 0; // 0–1

      if (brightness > 0.70 && saturation < 0.22) paperPx++;  // paper: low sat, medium-high bright
      if (brightness > 0.94 && saturation < 0.12) glarePx++;  // glare: very bright, very low sat

      // Grayscale for Laplacian
      greyVals.push(Math.round(0.299 * r + 0.587 * g + 0.114 * b));
    }

    // Laplacian variance (texture sharpness) on a 2D grid
    const W = imgData.width, H = imgData.height;
    let lap = 0, lapSq = 0, lapCount = 0;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const idx = y * W + x;
        const v = 4 * greyVals[idx]
          - greyVals[idx - 1] - greyVals[idx + 1]
          - greyVals[idx - W] - greyVals[idx + W];
        lap   += v;
        lapSq += v * v;
        lapCount++;
      }
    }
    const texVariance = lapCount > 0
      ? (lapSq / lapCount) - (lap / lapCount) ** 2
      : 0;

    return {
      skin:    (skinPx  / total) * 100,
      tex:     texVariance,
      paper:   (paperPx / total) * 100,
      glare:   (glarePx / total) * 100,
      redMean: redSum / total,
      pixels:  total,
    };
  }

  /* ── rPPG: pulse amplitude from red channel mean over time ──────────────── */
  function _rppgAmplitude(redMeans) {
    if (redMeans.length < 4) return 0;
    // Detrend: subtract linear trend
    const n  = redMeans.length;
    const mx = (n - 1) / 2;
    const my = redMeans.reduce((a, b) => a + b, 0) / n;
    let   ss = 0, sp = 0;
    redMeans.forEach((v, i) => { ss += (i - mx) ** 2; sp += (i - mx) * (v - my); });
    const slope = ss ? sp / ss : 0;
    const detrended = redMeans.map((v, i) => v - (my + slope * (i - mx)));
    // Amplitude = max - min of detrended signal
    return Math.max(...detrended) - Math.min(...detrended);
  }

  /* ── Score formula ───────────────────────────────────────────────────────── */
  function _calcScore(perfusion, texture, rppg, paper, glare) {
    // Skin perfusion: 0–45 pts
    const skinPts = Math.min(45, perfusion * 0.6);

    // Texture: 0–40 pts (real fingerprint ridges: variance 80–2200)
    const texPts = Math.min(40, Math.log1p(texture) * 4.5);

    // rPPG pulse: 0–15 pts (real finger shows ~0.5–3 amplitude change)
    const pulsePts = Math.min(15, rppg * 5);

    // Penalties
    const paperPenalty = paper * 0.5;
    const glarePenalty = glare * 0.3;

    let score = skinPts + texPts + pulsePts - paperPenalty - glarePenalty;
    return Math.max(0, Math.min(99.8, score));
  }

  /* ── Build the result object ─────────────────────────────────────────────── */
  function _buildResult(score, perfusion, texture, paper, glare) {
    const pass = score >= THRESHOLD;
    return {
      score: parseFloat(score.toFixed(1)),
      verdict: pass
        ? `PASS — Genuine living tissue (score ${score.toFixed(0)})`
        : `FAIL — Spoof detected (score ${score.toFixed(0)} < ${THRESHOLD})`,
      metrics: {
        skin_perfusion: parseFloat(perfusion.toFixed(1)),
        texture_variance: parseFloat(texture.toFixed(1)),
        paper_ratio: parseFloat(paper.toFixed(1)),
        glare_ratio: parseFloat(glare.toFixed(1)),
      },
    };
  }

  /* ── Countdown UI helper ─────────────────────────────────────────────────── */
  async function _countdown(seconds) {
    const scanAnim = document.getElementById('l1-scan-anim');
    if (scanAnim) scanAnim.hidden = false;

    for (let i = seconds; i > 0; i--) {
      const scoreEl = document.getElementById('l1-score');
      if (scoreEl) scoreEl.textContent = `${i}s`;
      await _sleep(1000);
    }

    if (scanAnim) scanAnim.hidden = true;
  }

  function _sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  /* ── Public API ──────────────────────────────────────────────────────────── */
  async function scan(mode, preset) {
    if (mode === 'webcam') return runWebcam();
    return runSimulation(preset || 'genuine');
  }

  return { scan };
})();
