/**
 * app.js — Main UI Controller for clonEnd
 * ─────────────────────────────────────────────────────────────────────────────
 * Responsibilities:
 *  1. Load beneficiaries and cities from the API on page load.
 *  2. Wire up all form inputs, preset buttons, and the Execute button.
 *  3. Run the 3-lock evaluation sequence with animation delays.
 *  4. Update all card UIs (Lock 1 bar, Lock 2 speedometer, Lock 3 phone).
 *  5. Display the Decision Bar result.
 *  6. Persist stats and fraud log to localStorage.
 *  7. Build a CSV download from localStorage logs.
 *  8. Fall back to client-side logic if the API is unreachable.
 *
 * Dependencies (loaded before this file):
 *   gauge.js → Gauge.init(), Gauge.setSpeed(), Gauge.reset()
 *   liveness.js → Liveness.scan(mode, preset)
 *   ivr.js → IVR.render(), IVR.personalise(), IVR.selectedDtmf, IVR.reset()
 */

/* ── Helpers ──────────────────────────────────────────────────────────────── */
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Safely escape a string for text node insertion (no innerHTML injection). */
function esc(str) {
  const d = document.createElement('div');
  d.appendChild(document.createTextNode(String(str ?? '')));
  return d.innerHTML;
}

/** Set an element's text content safely. */
function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = String(val ?? '—');
}

/** Show or hide an element by its id. */
function setHidden(id, hidden) {
  const el = document.getElementById(id);
  if (el) el.hidden = hidden;
}

/** Show a toast notification for a few seconds. */
function showToast(msg, durationMs = 4000) {
  const toast = document.getElementById('toast');
  const textEl = document.getElementById('toast-text');
  if (!toast || !textEl) return;
  textEl.textContent = msg;
  toast.hidden = false;
  clearTimeout(toast._timeout);
  toast._timeout = setTimeout(() => { toast.hidden = true; }, durationMs);
}

/* ── LocalStorage stat helpers ───────────────────────────────────────────── */
const LS_STATS = 'clonend_stats';
const LS_LOG   = 'clonend_log';

function loadStats() {
  try { return JSON.parse(localStorage.getItem(LS_STATS)) || { attempts: 0, blocked: 0, approved: 0 }; }
  catch { return { attempts: 0, blocked: 0, approved: 0 }; }
}

function saveStats(stats) {
  try { localStorage.setItem(LS_STATS, JSON.stringify(stats)); } catch {}
}

function loadLog() {
  try { return JSON.parse(localStorage.getItem(LS_LOG)) || []; }
  catch { return []; }
}

function appendLog(entry) {
  const log = loadLog();
  log.unshift(entry);           // newest first
  if (log.length > 100) log.pop();
  try { localStorage.setItem(LS_LOG, JSON.stringify(log)); } catch {}
}

function renderStats() {
  const s = loadStats();
  setText('stat-attempts', s.attempts);
  setText('stat-blocked',  s.blocked);
  setText('stat-approved', s.approved);
}

/* ── Application state ───────────────────────────────────────────────────── */
let beneficiaries = [];
let cities        = [];
let isWebcamMode  = false;

/* ── Boot: runs when DOM is ready ──────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', async () => {
  // Initialise sub-modules
  Gauge.init();
  IVR.render();
  renderStats();

  // Load data
  await Promise.all([loadBeneficiaries(), loadCities()]);

  // Wire up controls
  wirePresets();
  wireFormListeners();
  wireButtons();
  wireCameraToggle();

  // Initial travel hint
  updateTravelHint();
});

/* ── Load beneficiaries from API (fall back to hardcoded) ─────────────────── */
async function loadBeneficiaries() {
  try {
    const r = await fetch('/api/beneficiaries');
    if (!r.ok) throw new Error('API error');
    beneficiaries = await r.json();
  } catch {
    beneficiaries = [
      { aadhaar: 'XXXX-XXXX-1011', name: 'Ramasamy M',    bank: 'SBI',         balance: 18500, home_city: 'Trichy' },
      { aadhaar: 'XXXX-XXXX-2244', name: 'Meenakshi S',   bank: 'Indian Bank',  balance: 24200, home_city: 'Madurai' },
      { aadhaar: 'XXXX-XXXX-3377', name: 'Karthikeyan R', bank: 'Canara Bank',  balance: 12750, home_city: 'Coimbatore' },
    ];
  }
  const sel = document.getElementById('sel-beneficiary');
  if (!sel) return;
  sel.innerHTML = '';
  beneficiaries.forEach(b => {
    const opt = document.createElement('option');
    opt.value = b.name;
    opt.textContent = `${b.name} (Home: ${b.home_city})`;
    sel.appendChild(opt);
  });
  updateBeneficiaryHint();
}

/* ── Load cities from API (fall back to hardcoded) ────────────────────────── */
async function loadCities() {
  try {
    const r = await fetch('/api/cities');
    if (!r.ok) throw new Error('API error');
    cities = await r.json();
  } catch {
    cities = [
      { name: 'Coimbatore', lat: 11.0168, lon: 76.9558 },
      { name: 'Trichy',     lat: 10.7905, lon: 78.7047 },
      { name: 'Chennai',    lat: 13.0827, lon: 80.2707 },
      { name: 'Madurai',    lat:  9.9252, lon: 78.1198 },
    ];
  }
  const sel = document.getElementById('sel-city');
  if (!sel) return;
  sel.innerHTML = '';
  cities.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c.name;
    opt.textContent = c.name;
    sel.appendChild(opt);
  });
  updateTravelHint();
}

/* ── Helpers: update hints ───────────────────────────────────────────────── */
function updateBeneficiaryHint() {
  const name = document.getElementById('sel-beneficiary')?.value;
  const b = beneficiaries.find(x => x.name === name);
  const hint = document.getElementById('bene-hint');
  if (b && hint) {
    hint.textContent = `🏠 Home: ${b.home_city} | 💰 Balance: ₹${b.balance.toLocaleString('en-IN')} | 🏦 ${b.bank}`;
  }
  updateTravelHint();
  // Personalise IVR prompt
  if (b) {
    const city  = document.getElementById('sel-city')?.value || '—';
    const amt   = document.getElementById('inp-amount')?.value || '3000';
    IVR.personalise(b.name, b.aadhaar, city, amt);
  }
}

function updateTravelHint() {
  const hintEl = document.getElementById('travel-hint-text');
  if (!hintEl) return;
  const beneName  = document.getElementById('sel-beneficiary')?.value;
  const kioskCity = document.getElementById('sel-city')?.value;
  const elapsed   = parseFloat(document.getElementById('inp-elapsed')?.value) || 10;
  const b = beneficiaries.find(x => x.name === beneName);
  if (!b || !kioskCity) { hintEl.textContent = 'Select beneficiary and kiosk city.'; return; }
  if (b.home_city === kioskCity) { hintEl.textContent = `✅ Local kiosk — no travel needed.`; return; }

  const dist = haversineKm(b.home_city, kioskCity);
  if (dist === null) { hintEl.textContent = 'City coordinates not found.'; return; }
  const hours = Math.max(elapsed / 60, 1 / 60);
  const speed = Math.round(dist / hours);
  const ok = speed <= 120;
  hintEl.textContent = `${b.home_city} → ${kioskCity}: ~${Math.round(dist)} km in ${elapsed} min = ${speed} km/h. ${ok ? '✅ Plausible.' : `🚨 Impossible (limit 120 km/h)!`}`;
}

/** Client-side Haversine (mirrors api/index.py for the hint text). */
function haversineKm(cityA, cityB) {
  const a = cities.find(c => c.name === cityA);
  const b = cities.find(c => c.name === cityB);
  if (!a || !b) return null;
  const R = 6371, toRad = d => d * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const x = Math.sin(dLat/2)**2 + Math.cos(toRad(a.lat))*Math.cos(toRad(b.lat))*Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
}

/* ── Form event wiring ───────────────────────────────────────────────────── */
function wireFormListeners() {
  document.getElementById('sel-beneficiary')?.addEventListener('change', updateBeneficiaryHint);
  document.getElementById('sel-city')?.addEventListener('change', () => { updateTravelHint(); updateBeneficiaryHint(); });
  document.getElementById('inp-elapsed')?.addEventListener('input', updateTravelHint);
  document.getElementById('inp-amount')?.addEventListener('input', updateBeneficiaryHint);
}

/* ── Camera toggle ────────────────────────────────────────────────────────── */
function wireCameraToggle() {
  const toggle    = document.getElementById('toggle-webcam');
  const labelText = document.getElementById('toggle-label');
  const simGroup  = document.getElementById('sim-preset-group');
  const camGroup  = document.getElementById('webcam-group');
  if (!toggle) return;
  toggle.addEventListener('change', () => {
    isWebcamMode = toggle.checked;
    if (labelText) labelText.textContent = isWebcamMode ? 'Live Webcam' : 'Simulation Mode';
    if (simGroup)  simGroup.hidden = isWebcamMode;
    if (camGroup)  camGroup.hidden = !isWebcamMode;
    if (isWebcamMode) startWebcamPreview();
    else stopWebcamPreview();
  });
}

async function startWebcamPreview() {
  const video = document.getElementById('webcam-video');
  if (!video) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
    video.srcObject = stream;
    await video.play();
    document.getElementById('scan-ring')?.removeAttribute('hidden');
  } catch (err) {
    showToast('Camera blocked or not available. Using Simulation Mode.');
    document.getElementById('toggle-webcam').checked = false;
    document.getElementById('toggle-webcam').dispatchEvent(new Event('change'));
  }
}

function stopWebcamPreview() {
  const video = document.getElementById('webcam-video');
  if (video?.srcObject) {
    video.srcObject.getTracks().forEach(t => t.stop());
    video.srcObject = null;
  }
}

/* ── Preset buttons ──────────────────────────────────────────────────────── */
const PRESETS = {
  legitimate: {
    beneficiary: 'Ramasamy M',  city: 'Trichy',      elapsed: 15,
    amount: 3000,  lock1: 'genuine', dtmf: '1',
  },
  'clone-attack': {
    beneficiary: 'Ramasamy M',  city: 'Coimbatore',  elapsed: 10,
    amount: 10000, lock1: 'silicone', dtmf: '9',
  },
  'impossible-travel': {
    beneficiary: 'Meenakshi S', city: 'Chennai',     elapsed: 5,
    amount: 5000,  lock1: 'genuine', dtmf: '1',
  },
  'paper-timeout': {
    beneficiary: 'Karthikeyan R', city: 'Coimbatore', elapsed: 20,
    amount: 2000,  lock1: 'paper',  dtmf: 'TIMEOUT',
  },
};

function wirePresets() {
  document.querySelectorAll('.preset-btn').forEach(btn => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });
}

function applyPreset(key) {
  const p = PRESETS[key];
  if (!p) return;
  const selB = document.getElementById('sel-beneficiary');
  const selC = document.getElementById('sel-city');
  const inpE = document.getElementById('inp-elapsed');
  const inpA = document.getElementById('inp-amount');
  const selL = document.getElementById('sel-lock1');

  if (selB) selB.value = p.beneficiary;
  if (selC) selC.value = p.city;
  if (inpE) inpE.value = p.elapsed;
  if (inpA) inpA.value = p.amount;
  if (selL) selL.value = p.lock1;
  IVR.select(p.dtmf);
  updateBeneficiaryHint();
  updateTravelHint();
  resetCards();
}

/* ── Wire Execute button and Run Again / Download ─────────────────────────── */
function wireButtons() {
  document.getElementById('sim-form')?.addEventListener('submit', e => {
    e.preventDefault();
    runEvaluation();
  });
  document.getElementById('btn-run-again')?.addEventListener('click', resetAll);
  document.getElementById('btn-dl-log')?.addEventListener('click', downloadCsv);
}

/* ── RESET helpers ───────────────────────────────────────────────────────── */
function resetCards() {
  ['lock1', 'lock2', 'lock3'].forEach(id => {
    const card = document.getElementById(`card-${id}`);
    if (card) card.className = 'card lock-card';
    const verdict = document.getElementById(`verdict-${id}`);
    if (verdict) { verdict.className = 'verdict-strip neutral'; verdict.textContent = 'Awaiting Transaction…'; }
  });
  setText('l1-score', '—'); setText('l1-perfusion', '—'); setText('l1-texture', '—'); setText('l1-paper', '—');
  const bar = document.getElementById('l1-bar');
  if (bar) { bar.style.height = '0%'; bar.className = 'vbar-fill'; }
  Gauge.reset();
  setText('l2-distance', '—'); setText('l2-elapsed', '—'); setText('l2-speed', '—');
  setText('l3-dtmf', '—'); setText('l3-status', '—'); setText('l3-time', '—');
  IVR.reset();
  const bar2 = document.getElementById('decision-bar');
  if (bar2) bar2.className = 'decision-bar neutral';
  document.getElementById('decision-title').textContent = 'READY TO EVALUATE AEPS TRANSACTION';
  document.getElementById('decision-sub').textContent = 'Configure parameters and click Execute.';
  setHidden('sms-bubble', true);
  setHidden('decision-actions', true);
  setHidden('recent-card', true);
}

function resetAll() {
  resetCards();
  updateBeneficiaryHint();
}

/* ════════════════════════════════════════════════════════════════════════════
   MAIN EVALUATION SEQUENCE
   ════════════════════════════════════════════════════════════════════════════ */
async function runEvaluation() {
  const btn        = document.getElementById('execute-btn');
  const btnLabel   = document.getElementById('execute-label');
  const btnSpinner = document.getElementById('execute-spinner');

  // Disable button, show spinner
  btn.disabled = true;
  if (btnLabel)   btnLabel.hidden = true;
  if (btnSpinner) btnSpinner.hidden = false;

  resetCards();

  try {
    /* Read all form inputs */
    const beneName  = document.getElementById('sel-beneficiary')?.value;
    const kioskCity = document.getElementById('sel-city')?.value;
    const elapsed   = parseFloat(document.getElementById('inp-elapsed')?.value) || 10;
    const amount    = parseFloat(document.getElementById('inp-amount')?.value) || 3000;
    const lock1Mode = isWebcamMode ? 'webcam' : 'simulation';
    const lock1Preset = document.getElementById('sel-lock1')?.value || 'genuine';
    const dtmf      = IVR.selectedDtmf;

    const bene = beneficiaries.find(b => b.name === beneName) || beneficiaries[0];

    // ── STEP 1: Lock 1 Alive Lock scan (1.2 s with animation) ──────────────
    _highlight('card-lock1');
    document.getElementById('l1-scan-anim')?.removeAttribute('hidden');
    const lock1Result = await Liveness.scan(lock1Mode, lock1Preset);
    await sleep(200);                // brief pause after scan
    _updateLock1UI(lock1Result);
    await sleep(300);

    // ── STEP 2: Lock 2 Place Lock gauge sweep (0.8 s) ──────────────────────
    _highlight('card-lock2');
    // Animate gauge from 0 briefly before we set the real speed
    Gauge.setSpeed(0);
    await sleep(400);
    // We'll get real speed from API; preview client-side while waiting
    const previewDist  = haversineKm(bene.home_city, kioskCity) || 0;
    const previewSpeed = Math.round(previewDist / Math.max(elapsed / 60, 1 / 60));
    Gauge.setSpeed(previewSpeed);
    await sleep(600);

    // ── STEP 3: Lock 3 Owner Lock ring (1 s) ───────────────────────────────
    _highlight('card-lock3');
    setText('l3-status', 'Ringing…');
    await sleep(1000);

    // ── POST to API ─────────────────────────────────────────────────────────
    let data;
    try {
      const res = await fetch('/api/evaluate', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          beneficiary:     beneName,
          kiosk_city:      kioskCity,
          elapsed_minutes: elapsed,
          amount,
          lock1:           lock1Result,
          dtmf,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      data = await res.json();
    } catch (apiErr) {
      showToast(`⚠️ Server unreachable: ${apiErr.message}. Running local fallback.`);
      data = localFallback({ beneName, kioskCity, elapsed, amount, lock1Result, dtmf, bene });
    }

    // ── UPDATE ALL UIs with final API data ─────────────────────────────────
    _updateLock1Final(data.lock1);
    _updateLock2UI(data.lock2, elapsed);
    _updateLock3UI(data.lock3, dtmf);
    _updateDecisionBar(data, bene, kioskCity, amount);

    // ── Persist stats & log ─────────────────────────────────────────────────
    const stats = loadStats();
    stats.attempts++;
    if (data.decision === 'APPROVED') stats.approved++;
    else {
      stats.blocked++;
      appendLog({
        time:  new Date().toLocaleTimeString('en-IN'),
        name:  beneName,
        city:  kioskCity,
        amount,
        failed: (data.failed_locks || []).join(' | '),
      });
    }
    saveStats(stats);
    renderStats();
    _renderRecentTable();

  } catch (err) {
    showToast(`Unexpected error: ${err.message}`);
    console.error(err);
  } finally {
    btn.disabled = false;
    if (btnLabel)   btnLabel.hidden = false;
    if (btnSpinner) btnSpinner.hidden = true;
  }
}

/* ── Card highlight (teal ring while that lock is evaluating) ─────────────── */
function _highlight(cardId) {
  const card = document.getElementById(cardId);
  if (card) {
    card.style.border = '2px solid var(--teal)';
    card.style.boxShadow = '0 0 0 2px rgba(20,184,166,0.3)';
  }
}

/* ── Update Lock 1 card (bar + score) ────────────────────────────────────── */
function _updateLock1UI(lock1) {
  const score  = lock1.score || 0;
  const passed = score >= 65;
  const bar    = document.getElementById('l1-bar');
  if (bar) {
    bar.style.height = `${Math.min(100, score)}%`;
    bar.className = `vbar-fill ${passed ? 'pass' : ''}`;
    bar.style.background = passed ? 'var(--green)' : 'var(--red)';
  }
  setText('l1-score', `${score.toFixed(0)}`);
}

function _updateLock1Final(lock1) {
  if (!lock1) return;
  const passed = lock1.is_live;
  const m = lock1.metrics || {};
  _updateLock1UI({ score: lock1.score });
  setText('l1-perfusion', m.skin_perfusion != null ? `${m.skin_perfusion.toFixed(1)}%` : '—');
  setText('l1-texture',   m.texture_variance != null ? m.texture_variance.toFixed(1) : '—');
  setText('l1-paper',     m.paper_ratio != null ? `${m.paper_ratio.toFixed(1)}%` : '—');
  _setVerdict('lock1', passed, lock1.verdict);
  _setCardState('card-lock1', passed);
}

/* ── Update Lock 2 card ──────────────────────────────────────────────────── */
function _updateLock2UI(lock2, elapsed) {
  if (!lock2) return;
  Gauge.setSpeed(lock2.speed_kmh || 0);
  setText('l2-distance', lock2.distance_km != null ? `${lock2.distance_km} km` : '—');
  setText('l2-elapsed',  `${elapsed} mins`);
  setText('l2-speed',    lock2.speed_kmh != null ? `${lock2.speed_kmh} km/h` : '—');
  _setVerdict('lock2', lock2.is_valid, lock2.verdict);
  _setCardState('card-lock2', lock2.is_valid);
}

/* ── Update Lock 3 card ──────────────────────────────────────────────────── */
function _updateLock3UI(lock3, dtmf) {
  if (!lock3) return;
  setText('l3-dtmf',   lock3.dtmf || dtmf || '—');
  setText('l3-status', lock3.status || '—');
  setText('l3-time',   lock3.is_confirmed ? '< 5 s' : (dtmf === 'TIMEOUT' ? '30 s (timed out)' : '< 2 s'));
  _setVerdict('lock3', lock3.is_confirmed, lock3.verdict);
  _setCardState('card-lock3', lock3.is_confirmed);
}

/* ── Set a card's pass/fail state and verdict strip ─────────────────────── */
function _setCardState(cardId, passed) {
  const card = document.getElementById(cardId);
  if (!card) return;
  card.style.border = '';
  card.style.boxShadow = '';
  card.classList.remove('state-pass', 'state-fail');
  card.classList.add(passed ? 'state-pass' : 'state-fail');
}

function _setVerdict(lockId, passed, text) {
  const el = document.getElementById(`verdict-${lockId}`);
  if (!el) return;
  el.className = `verdict-strip ${passed ? 'pass' : 'fail'}`;
  el.textContent = (passed ? '✅ ' : '❌ ') + (text || (passed ? 'PASS' : 'FAIL'));
}

/* ── Update the Decision Bar ─────────────────────────────────────────────── */
function _updateDecisionBar(data, bene, city, amount) {
  const bar   = document.getElementById('decision-bar');
  const title = document.getElementById('decision-title');
  const sub   = document.getElementById('decision-sub');
  if (!bar || !title || !sub) return;

  const approved = data.decision === 'APPROVED';
  bar.className = `decision-bar ${approved ? 'approved' : 'blocked'}`;

  document.getElementById('decision-icon').textContent = approved ? '✅' : '🚨';

  if (approved) {
    title.textContent = `CASH DISPENSED — TRANSACTION RELEASED`;
    sub.innerHTML =
      `<strong>₹${Number(data.amount).toLocaleString('en-IN')}</strong> withdrawn successfully. ` +
      `New balance: <strong>₹${Number(data.new_balance).toLocaleString('en-IN')}</strong>. ` +
      `Txn: <code>${esc(data.txn_id)}</code> | ${esc(data.timestamp)}`;
  } else {
    title.textContent = 'TRANSACTION BLOCKED — FRAUD PREVENTED';
    // Render failed lock chips
    const chips = (data.failed_locks || [])
      .map(l => `<span class="failed-chip">❌ ${esc(l)}</span>`)
      .join('');
    sub.innerHTML = `${chips}<br><small style="margin-top:6px;display:block">${esc(data.lock2?.math_detail || '')}</small>`;

    // Show SMS bubble
    if (data.sms_alert) {
      const smsBubble = document.getElementById('sms-bubble');
      const smsText   = document.getElementById('sms-text');
      if (smsBubble && smsText) {
        smsText.textContent = data.sms_alert;
        smsBubble.hidden = false;
      }
    }
  }

  setHidden('decision-actions', false);
  bar.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/* ── Render recent blocked attempts table ─────────────────────────────────── */
function _renderRecentTable() {
  const log   = loadLog().slice(0, 5);
  const tbody = document.getElementById('recent-tbody');
  const card  = document.getElementById('recent-card');
  if (!tbody || !card || log.length === 0) return;
  card.hidden = false;
  tbody.innerHTML = log.map(e => `
<tr>
  <td>${esc(e.time)}</td>
  <td>${esc(e.name)}</td>
  <td>${esc(e.city)}</td>
  <td>₹${Number(e.amount).toLocaleString('en-IN')}</td>
  <td>${esc(e.failed)}</td>
</tr>`).join('');
}

/* ── CSV download from localStorage ──────────────────────────────────────── */
function downloadCsv() {
  const log = loadLog();
  if (!log.length) { showToast('No blocked attempts logged yet.'); return; }
  const header = 'Time,Name,City,Amount,Failed Locks\n';
  const rows   = log.map(e =>
    `"${e.time}","${e.name}","${e.city}","${e.amount}","${e.failed}"`
  ).join('\n');
  const blob   = new Blob([header + rows], { type: 'text/csv' });
  const url    = URL.createObjectURL(blob);
  const a      = document.createElement('a');
  a.href = url; a.download = `clonend_fraud_log_${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/* ── Local fallback when API is unreachable ──────────────────────────────── */
function localFallback({ beneName, kioskCity, elapsed, amount, lock1Result, dtmf, bene }) {
  const dist  = haversineKm(bene.home_city, kioskCity) || 0;
  const hours = Math.max(elapsed / 60, 1 / 60);
  const speed = dist < 15 ? 0 : Math.round(dist / hours);
  const isValidPlace = dist < 15 || speed <= 120;

  const lock1 = { ...lock1Result, is_live: lock1Result.score >= 65, threshold: 65 };
  const lock2 = {
    is_valid:    isValidPlace,
    distance_km: Math.round(dist),
    speed_kmh:   speed,
    verdict:     isValidPlace ? 'PASS — Plausible' : 'Impossible Travel Velocity',
    math_detail: `${Math.round(dist)} km ÷ ${elapsed} min = ${speed} km/h`,
    risk:        speed <= 60 ? 'LOW' : speed <= 120 ? 'MEDIUM' : 'HIGH',
  };
  const lock3 = {
    is_confirmed: dtmf === '1',
    dtmf,
    status: dtmf === '1' ? 'Approved' : dtmf === '9' ? 'Rejected' : 'No Response',
    verdict: dtmf === '1' ? 'PASS — Owner confirmed' : 'FAIL — Owner did not confirm',
  };

  const allPass = lock1.is_live && lock2.is_valid && lock3.is_confirmed;
  const failed  = [];
  if (!lock1.is_live)     failed.push('Lock 1 Alive');
  if (!lock2.is_valid)    failed.push('Lock 2 Place');
  if (!lock3.is_confirmed) failed.push('Lock 3 Owner');

  return {
    decision:     allPass ? 'APPROVED' : 'BLOCKED',
    status_color: allPass ? 'green' : 'red',
    txn_id:       allPass ? `AEPS-LOCAL-${Date.now()}` : null,
    timestamp:    new Date().toLocaleString('en-IN'),
    amount,
    new_balance:  allPass ? bene.balance - amount : bene.balance,
    failed_locks: failed,
    lock1, lock2, lock3,
    sms_alert:    allPass ? null :
      `🚨 Fraud Alert: Attempt to withdraw ₹${amount} at ${kioskCity} BLOCKED. Reason: ${failed.join(', ')}.`,
  };
}
