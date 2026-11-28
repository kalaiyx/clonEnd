/**
 * ivr.js — Lock 3: Owner Lock (2G Tamil IVR Feature Phone)
 * ─────────────────────────────────────────────────────────────────────────────
 * Renders a CSS feature phone into #lock3-visual AND a compact DTMF keypad
 * into #ivr-container (inside the controls card).
 *
 * Features:
 *  - Personalised Tamil speech via window.speechSynthesis (lang "ta-IN").
 *  - Falls back silently if no Tamil TTS voice is installed.
 *  - Short beep on key press using Web Audio API (falls back gracefully).
 *  - Keyboard shortcuts: 1, 9, T.
 *  - Selected key stored in IVR.selectedDtmf (read by app.js).
 *
 * Usage:
 *   IVR.render()                     → call once on page load
 *   IVR.personalise(name, aadhaar, city, amount) → update text before speaking
 *   IVR.speak()                      → play Tamil voice prompt
 *   IVR.select(dtmf)                 → programmatically choose "1", "9", "TIMEOUT"
 *   IVR.selectedDtmf                 → current selection (string)
 *   IVR.reset()                      → back to pending state
 */
const IVR = (() => {
  /* ── State ─────────────────────────────────────────────────────────────── */
  let selectedDtmf  = '1';
  let promptTamil   = '';
  let promptEnglish = '';
  let audioCtx      = null;    // Web Audio context (lazy init)

  /* ── Build Tamil prompt text ─────────────────────────────────────────────── */
  function buildPrompt(name, aadhaar, city, amount) {
    promptTamil = `வணக்கம் ${name}! உங்கள் ஆதார் எண் ${aadhaar} பயன்படுத்தி, ${city} வங்கி மித்ரா மையத்தில் ரூபாய் ${amount} பணம் எடுக்க முயற்சி செய்யப்படுகிறது. நீங்கள் தான் என்றால் ஒன்று அழுத்தவும். நீங்கள் இல்லை என்றால் ஒன்பது அழுத்தவும்.`;
    promptEnglish = `Hello ${name}! Someone is attempting to withdraw ₹${amount} from your Aadhaar account (${aadhaar}) at ${city} Bank Mitra kiosk. Press 1 to approve. Press 9 if this is not you (fraud).`;
    _updateTranscript();
  }

  /* ── Render CSS feature phone in Lock 3 card ─────────────────────────────── */
  function render() {
    // ── Feature phone in the lock card ──────────────────────────────────────
    const phoneContainer = document.getElementById('lock3-visual');
    if (phoneContainer) {
      phoneContainer.innerHTML = `
<div class="phone" role="img" aria-label="2G feature phone IVR display">
  <div class="phone-top-slot"></div>
  <div class="phone-screen">
    <div class="phone-status-bar">
      <span>📶 2G BSNL</span>
      <span>🔋 88%</span>
    </div>
    <div class="phone-call-title">📲 Incoming IVR Call</div>
    <div class="phone-call-sub" id="phone-screen-status">Select a key below</div>
    <div class="phone-pill" id="phone-status-pill">Pending</div>
  </div>
</div>`;
    }

    // ── Compact DTMF keypad in controls card ─────────────────────────────────
    const ivrContainer = document.getElementById('ivr-container');
    if (ivrContainer) {
      ivrContainer.innerHTML = `
<div class="form-group">
  <span class="form-label">Lock 3: Owner IVR Response</span>
  <div class="ivr-keypad" role="group" aria-label="IVR keypad">
    <button type="button" class="dtmf-btn" data-dtmf="1" id="dtmf-1"
            aria-pressed="true">
      <span class="dtmf-num">1</span>
      <span lang="ta" class="tamil">ஆம் (Approve)</span>
    </button>
    <button type="button" class="dtmf-btn" data-dtmf="9" id="dtmf-9"
            aria-pressed="false">
      <span class="dtmf-num">9</span>
      <span lang="ta" class="tamil">இல்லை (Scam)</span>
    </button>
    <button type="button" class="dtmf-btn dtmf-timeout" data-dtmf="TIMEOUT"
            id="dtmf-timeout" aria-pressed="false">
      <span class="dtmf-num">⏱</span>
      <span>Timeout</span>
    </button>
  </div>
  <div class="ivr-transcript-box" id="ivr-transcript-box">
    <p lang="ta" class="tamil ivr-tamil" id="ivr-tamil-text">
      (Select beneficiary to see personalised Tamil prompt)
    </p>
    <p class="ivr-english muted" id="ivr-english-text">(English transcript)</p>
    <button type="button" class="speak-btn" id="speak-btn" aria-label="Play Tamil IVR prompt">
      🔊 Play Tamil Prompt
    </button>
    <p class="ivr-privacy-note" id="ivr-tts-note"></p>
  </div>
</div>`;

      // Add inline styles for the phone and keypad (avoids adding more CSS rules)
      _injectStyles();

      // Wire up events
      document.querySelectorAll('.dtmf-btn').forEach(btn => {
        btn.addEventListener('click', () => select(btn.dataset.dtmf));
      });
      document.getElementById('speak-btn')?.addEventListener('click', speak);

      // Keyboard shortcuts: 1, 9, T
      document.addEventListener('keydown', (e) => {
        if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
        if (e.key === '1') select('1');
        if (e.key === '9') select('9');
        if (e.key === 't' || e.key === 'T') select('TIMEOUT');
      });

      // Set default selection
      _highlightBtn(selectedDtmf);
    }
  }

  /* ── Inject component-specific styles ───────────────────────────────────── */
  function _injectStyles() {
    if (document.getElementById('ivr-styles')) return;
    const style = document.createElement('style');
    style.id = 'ivr-styles';
    style.textContent = `
/* Feature phone */
.phone {
  background: linear-gradient(160deg, #1e293b 0%, #0f172a 100%);
  border-radius: 18px;
  padding: 10px;
  color: #fff;
  box-shadow: inset 0 0 0 1.5px #334155, 0 4px 12px rgba(0,0,0,0.3);
  width: 150px;
  flex-shrink: 0;
}
.phone-top-slot {
  width: 36px; height: 5px;
  background: #334155;
  border-radius: 999px;
  margin: 0 auto 8px;
}
.phone-screen {
  background: #d1fae5;
  border-radius: 8px;
  padding: 6px 8px;
  color: #064e3b;
}
.phone-status-bar {
  display: flex;
  justify-content: space-between;
  font-size: 9px;
  font-weight: 700;
  margin-bottom: 4px;
}
.phone-call-title { font-size: 11px; font-weight: 700; }
.phone-call-sub   { font-size: 10px; margin-top: 2px; color: #065f46; }
.phone-pill {
  display: inline-block;
  margin-top: 4px;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 9px;
  font-weight: 700;
  background: #fff;
  color: #064e3b;
}
.phone-pill.approved { background: #2ECC71; color: #fff; }
.phone-pill.rejected { background: #E74C3C; color: #fff; }
.phone-pill.timeout  { background: #F5A623; color: #fff; }

/* DTMF Keypad */
.ivr-keypad {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-top: 6px;
}
.dtmf-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px 4px;
  border-radius: 10px;
  border: 2px solid #E2E8F0;
  background: #F4F7FB;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s;
  font-family: inherit;
  min-height: 44px;
}
.dtmf-btn:hover { border-color: #14B8A6; background: #F0FDFA; }
.dtmf-btn[aria-pressed="true"] {
  border-color: #14B8A6;
  background: #CCFBF1;
}
.dtmf-btn[data-dtmf="9"][aria-pressed="true"] {
  border-color: #E74C3C;
  background: #FEE2E2;
}
.dtmf-timeout { grid-column: span 2; }
.dtmf-num  { font-size: 18px; font-weight: 800; color: #0B132B; }
.dtmf-btn .tamil { font-size: 11px; font-family: 'Noto Sans Tamil', sans-serif; color: #5B6B82; }

/* Transcript box */
.ivr-transcript-box {
  margin-top: 8px;
  background: #F0FDFA;
  border-left: 3px solid #14B8A6;
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ivr-tamil   { font-family: 'Noto Sans Tamil', sans-serif; font-size: 12px; line-height: 1.7; color: #0B132B; }
.ivr-english { font-size: 11px; line-height: 1.5; }
.speak-btn {
  align-self: flex-start;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid #14B8A6;
  background: transparent;
  color: #14B8A6;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.2s;
}
.speak-btn:hover { background: #14B8A6; color: #fff; }
.ivr-privacy-note { font-size: 10px; color: #5B6B82; font-style: italic; }
`;
    document.head.appendChild(style);
  }

  /* ── Update transcript display ────────────────────────────────────────────── */
  function _updateTranscript() {
    const tEl = document.getElementById('ivr-tamil-text');
    const eEl = document.getElementById('ivr-english-text');
    if (tEl) tEl.textContent = promptTamil || '(Select beneficiary to see personalised Tamil prompt)';
    if (eEl) eEl.textContent = promptEnglish || '(English transcript)';
  }

  /* ── Highlight the selected DTMF button ──────────────────────────────────── */
  function _highlightBtn(dtmf) {
    document.querySelectorAll('.dtmf-btn').forEach(b => {
      b.setAttribute('aria-pressed', b.dataset.dtmf === dtmf ? 'true' : 'false');
    });
    const screenStatus = document.getElementById('phone-screen-status');
    if (screenStatus) {
      screenStatus.textContent =
        dtmf === '1'       ? 'Selected: [1] ஆம்' :
        dtmf === '9'       ? 'Selected: [9] இல்லை' :
                             'Selected: Timeout';
    }
    const pill = document.getElementById('phone-status-pill');
    if (pill) {
      pill.className = 'phone-pill';
      if (dtmf === '1')       { pill.textContent = 'Approved';    pill.classList.add('approved'); }
      else if (dtmf === '9')  { pill.textContent = 'Rejected';    pill.classList.add('rejected'); }
      else                    { pill.textContent = 'No Response'; pill.classList.add('timeout'); }
    }
  }

  /* ── Beep using Web Audio API ─────────────────────────────────────────────── */
  function _beep(freq = 880, dur = 0.08) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc  = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.1, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
      osc.start();
      osc.stop(audioCtx.currentTime + dur);
    } catch (e) { /* silent fallback */ }
  }

  /* ── Speak Tamil prompt via speechSynthesis ───────────────────────────────── */
  function speak() {
    if (!window.speechSynthesis || !promptTamil) return;

    // Check for Tamil voice
    const voices = window.speechSynthesis.getVoices();
    const tamilVoice = voices.find(v => v.lang.startsWith('ta'));
    const noteEl = document.getElementById('ivr-tts-note');

    if (!tamilVoice && noteEl) {
      noteEl.textContent = '⚠️ Tamil voice not installed on this device — showing text only.';
    }

    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(promptTamil);
    utt.lang  = 'ta-IN';
    utt.rate  = 0.85;
    utt.pitch = 1.0;
    if (tamilVoice) utt.voice = tamilVoice;
    window.speechSynthesis.speak(utt);
  }

  /* ── Public API ──────────────────────────────────────────────────────────── */
  function personalise(name, aadhaar, city, amount) {
    buildPrompt(name, aadhaar, city, amount);
  }

  function select(dtmf) {
    selectedDtmf = dtmf;
    _highlightBtn(dtmf);
    _beep(dtmf === '9' ? 440 : dtmf === 'TIMEOUT' ? 220 : 880);
  }

  function reset() {
    selectedDtmf = '1';
    _highlightBtn('1');
    const pill = document.getElementById('phone-status-pill');
    if (pill) { pill.className = 'phone-pill'; pill.textContent = 'Pending'; }
    const screenStatus = document.getElementById('phone-screen-status');
    if (screenStatus) screenStatus.textContent = 'Select a key below';
    const noteEl = document.getElementById('ivr-tts-note');
    if (noteEl) noteEl.textContent = '';
  }

  return {
    render,
    personalise,
    speak,
    select,
    reset,
    get selectedDtmf() { return selectedDtmf; },
  };
})();
