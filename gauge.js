/**
 * gauge.js — Lock 2 Speedometer (half-circle SVG gauge)
 * ───────────────────────────────────────────────────────
 * Draws a half-circle speedometer (0 – 300 km/h) into #gauge-container.
 * Green arc: 0 – 120 km/h. Red arc: 120 – 300 km/h.
 * The needle rotates smoothly via CSS transition.
 * This file has ZERO external dependencies.
 *
 * Usage (called by app.js):
 *   Gauge.init()           → build SVG, call once on page load
 *   Gauge.setSpeed(speed)  → animate needle to `speed` km/h
 *   Gauge.reset()          → needle back to 0
 */
const Gauge = (() => {
  /* ── Constants ──────────────────────────────────────────────────────────── */
  const W = 180, H = 110;        // SVG viewport size
  const CX = 90, CY = 100;      // needle pivot point
  const R  = 78;                 // arc radius
  const MIN_DEG = -180;          // 0 km/h = needle points left
  const MAX_DEG = 0;             // 300 km/h = needle points right
  const MAX_SPEED = 300;
  const THRESHOLD = 120;         // km/h above which = impossible travel

  /* ── SVG helper: arc path from angle1 to angle2 ─────────────────────────── */
  function polarToXY(angleDeg) {
    const rad = (angleDeg * Math.PI) / 180;
    return {
      x: CX + R * Math.cos(rad),
      y: CY + R * Math.sin(rad),
    };
  }

  function arcPath(startDeg, endDeg, color, strokeWidth = 14) {
    const s = polarToXY(startDeg);
    const e = polarToXY(endDeg);
    const largeArc = endDeg - startDeg > 180 ? 1 : 0;
    return `<path
      d="M ${s.x} ${s.y} A ${R} ${R} 0 ${largeArc} 1 ${e.x} ${e.y}"
      fill="none"
      stroke="${color}"
      stroke-width="${strokeWidth}"
      stroke-linecap="round"
    />`;
  }

  /* ── Build the SVG markup ─────────────────────────────────────────────────── */
  function buildSVG() {
    // Map 0 and 120 km/h to degree positions
    const degAt0   = -180;
    const degAt120 = degAt0 + (THRESHOLD / MAX_SPEED) * 180;  // = -108
    const degAt300 = 0;

    // Tick marks at 0, 60, 120, 180, 240, 300 km/h
    const tickMarkup = [0, 60, 120, 180, 240, 300].map(spd => {
      const angle = degAt0 + (spd / MAX_SPEED) * 180;
      const inner = polarToXY(angle);  // using R
      const outerR = R + 10;
      const outer = { x: CX + outerR * Math.cos(angle * Math.PI / 180),
                      y: CY + outerR * Math.sin(angle * Math.PI / 180) };
      return `<line x1="${inner.x}" y1="${inner.y}" x2="${outer.x}" y2="${outer.y}"
                     stroke="#aaa" stroke-width="1.5"/>`;
    }).join('');

    // Speed labels
    const labelMarkup = [0, 120, 300].map(spd => {
      const angle = degAt0 + (spd / MAX_SPEED) * 180;
      const lr = R + 20;
      const lx = CX + lr * Math.cos(angle * Math.PI / 180);
      const ly = CY + lr * Math.sin(angle * Math.PI / 180);
      return `<text x="${lx}" y="${ly}" text-anchor="middle"
                    dominant-baseline="middle"
                    font-size="9" fill="#5B6B82" font-family="Inter, sans-serif">${spd}</text>`;
    }).join('');

    return `
<svg id="gauge-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"
     role="img" aria-label="Speed gauge">
  <title>Speed gauge — 0 to 300 km/h</title>

  <!-- Background track (grey full arc) -->
  ${arcPath(degAt0, degAt300, '#E2E8F0', 14)}

  <!-- Green zone: 0 – 120 km/h -->
  ${arcPath(degAt0, degAt120, '#2ECC71', 14)}

  <!-- Red zone: 120 – 300 km/h -->
  ${arcPath(degAt120, degAt300, '#E74C3C', 14)}

  ${tickMarkup}
  ${labelMarkup}

  <!-- Needle (rotates around pivot CX, CY) -->
  <g id="gauge-needle" style="transform-origin:${CX}px ${CY}px; transform:rotate(${MIN_DEG}deg); transition:transform 1s ease-out;">
    <line x1="${CX}" y1="${CY}" x2="${CX}" y2="${CY - R + 10}"
          stroke="#0B132B" stroke-width="3" stroke-linecap="round"/>
    <circle cx="${CX}" cy="${CY}" r="6" fill="#0B132B"/>
  </g>

  <!-- Center cap -->
  <circle cx="${CX}" cy="${CY}" r="4" fill="white"/>
</svg>`;
  }

  /* ── Map speed (km/h) to rotation angle (degrees) ───────────────────────── */
  function speedToDeg(speed) {
    const clamped = Math.max(0, Math.min(speed, MAX_SPEED));
    return -180 + (clamped / MAX_SPEED) * 180;
  }

  /* ── Public API ──────────────────────────────────────────────────────────── */
  let container = null;

  function init() {
    container = document.getElementById('gauge-container');
    if (!container) return;
    container.innerHTML = buildSVG();
  }

  function setSpeed(speed) {
    if (!container) return;
    const needle = container.querySelector('#gauge-needle');
    const badge  = document.getElementById('speed-badge');
    if (!needle) return;

    const deg = speedToDeg(speed);
    needle.style.transform = `rotate(${deg}deg)`;

    if (badge) {
      badge.textContent = `${Math.round(speed)} km/h`;
      badge.classList.toggle('danger', speed > THRESHOLD);
    }
  }

  function reset() {
    setSpeed(0);
  }

  return { init, setSpeed, reset };
})();
