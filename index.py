"""
clonEnd — Backend API (api/index.py)
======================================
A tiny Flask application that Vercel runs as a serverless function.
Vercel requires the Flask object to be named "app" at module level.

HOW VERCEL RUNS THIS:
  Vercel looks at api/index.py and calls the WSGI `app` object.
  It never runs "if __name__ == '__main__'" — that block is only for local testing.

FILESYSTEM NOTE:
  Vercel's filesystem is READ-ONLY except for /tmp.
  So fraud logs are stored in memory (resets on cold start) — this is fine for a prototype.
  The browser also stores logs in localStorage for persistence.

PASS --selftest to quickly verify the Haversine formula locally:
  python api/index.py --selftest
"""

import json
import math
import os
import sys
import uuid
from datetime import datetime, timezone, timedelta
from flask import Flask, jsonify, request

# ── Flask app object (Vercel requires this name at module level) ──────────────
app = Flask(__name__)

# ── IST timezone (+05:30) ─────────────────────────────────────────────────────
IST = timezone(timedelta(hours=5, minutes=30))

# ── In-memory fraud log (resets on serverless cold start, capped at 100) ─────
_fraud_log: list[dict] = []

# ═══════════════════════════════════════════════════════════════════════════════
# DATA LOADING — reads JSON files relative to this file's location
# Falls back to hardcoded values if the file is missing (safe on Vercel).
# ═══════════════════════════════════════════════════════════════════════════════

HERE = os.path.dirname(os.path.abspath(__file__))          # = project root
DATA = HERE                                                # = JSON files sit in root


def _load_json(filename: str, fallback: list) -> list:
    """Try to read a JSON file; return the fallback list if anything goes wrong."""
    path = os.path.join(DATA, filename)
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return fallback


# Hard-coded fallbacks (identical to the JSON files, so the app still works
# if Vercel somehow can't read the data/ folder).
_CITIES_FALLBACK = [
    {"name": "Coimbatore", "lat": 11.0168, "lon": 76.9558},
    {"name": "Trichy",     "lat": 10.7905, "lon": 78.7047},
    {"name": "Chennai",    "lat": 13.0827, "lon": 80.2707},
    {"name": "Madurai",    "lat":  9.9252, "lon": 78.1198},
]

_BENEFICIARIES_FALLBACK = [
    {"aadhaar": "XXXX-XXXX-1011", "name": "Ramasamy M",   "bank": "State Bank of India", "balance": 18500, "home_city": "Trichy"},
    {"aadhaar": "XXXX-XXXX-2244", "name": "Meenakshi S",  "bank": "Indian Bank",         "balance": 24200, "home_city": "Madurai"},
    {"aadhaar": "XXXX-XXXX-3377", "name": "Karthikeyan R","bank": "Canara Bank",          "balance": 12750, "home_city": "Coimbatore"},
]

CITIES:        list[dict] = _load_json("cities.json",        _CITIES_FALLBACK)
BENEFICIARIES: list[dict] = _load_json("beneficiaries.json", _BENEFICIARIES_FALLBACK)

# Build a quick lookup dict: city name (lowercase) -> {lat, lon}
CITY_MAP: dict[str, dict] = {c["name"].lower(): c for c in CITIES}

# ═══════════════════════════════════════════════════════════════════════════════
# MATH HELPERS
# ═══════════════════════════════════════════════════════════════════════════════

def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """
    Returns the straight-line distance between two GPS coordinates in kilometres.
    Uses the Haversine formula — the standard formula for GPS distance on a sphere.
    R = 6371 km (mean Earth radius).
    """
    R = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi   = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return R * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def ist_now() -> str:
    """Return current time in IST as a human-readable string like '2026-11-28 08:30:00 IST'."""
    return datetime.now(IST).strftime("%Y-%m-%d %H:%M:%S IST")


def make_txn_id() -> str:
    """Generate a unique transaction ID like AEPS-20261128-482913."""
    stamp = datetime.now(IST).strftime("%Y%m%d")
    suffix = str(uuid.uuid4().int)[:6]
    return f"AEPS-{stamp}-{suffix}"

# ═══════════════════════════════════════════════════════════════════════════════
# LOCK EVALUATION FUNCTIONS
# ═══════════════════════════════════════════════════════════════════════════════

def eval_place_lock(home_city: str, kiosk_city: str, elapsed_minutes: float) -> dict:
    """
    Lock 2: Place Lock.
    Checks whether the kiosk city is physically reachable from the home city
    in the given elapsed time at a realistic travel speed (max 120 km/h).

    Returns a dict with is_valid, distance_km, speed_kmh, risk, verdict.
    """
    h = CITY_MAP.get(home_city.lower())
    k = CITY_MAP.get(kiosk_city.lower())

    # If we don't recognise one of the cities, give benefit of the doubt
    if not h or not k:
        return {
            "is_valid": True,
            "distance_km": 0,
            "speed_kmh": 0,
            "risk": "UNKNOWN",
            "verdict": "City not in database — skipped",
            "math_detail": "N/A",
        }

    dist = round(haversine_km(h["lat"], h["lon"], k["lat"], k["lon"]), 1)

    # Same city or very close (< 15 km) — no travel needed
    if dist < 15:
        return {
            "is_valid": True,
            "distance_km": dist,
            "speed_kmh": 0,
            "risk": "LOW",
            "verdict": "PASS — Local transaction",
            "math_detail": f"{dist} km — same area",
        }

    # Convert minutes to hours; cap at minimum 1 minute to avoid divide-by-zero
    hours = max(elapsed_minutes / 60.0, 1 / 60.0)
    speed = round(dist / hours, 1)

    is_valid = speed <= 120.0
    risk = "LOW" if speed <= 60 else ("MEDIUM" if speed <= 120 else "HIGH")
    verdict = (
        "PASS — Travel Velocity Plausible" if is_valid
        else "Impossible Travel Velocity"
    )
    detail = f"{dist} km ÷ {elapsed_minutes} min = {speed} km/h (limit 120 km/h)"

    return {
        "is_valid": is_valid,
        "distance_km": dist,
        "speed_kmh": speed,
        "risk": risk,
        "verdict": verdict,
        "math_detail": detail,
    }


def eval_owner_lock(dtmf: str, name: str, kiosk_city: str, amount: float) -> dict:
    """
    Lock 3: Owner Lock.
    Checks the DTMF key the account holder pressed on the IVR call.
      "1"       -> owner confirmed -> PASS
      "9"       -> owner rejected  -> BLOCKED (they reported a scam)
      "TIMEOUT" -> no answer       -> BLOCKED (conservative — block if unsure)
      anything else -> invalid key -> BLOCKED
    """
    dtmf = str(dtmf or "TIMEOUT").strip().upper()

    if dtmf == "1":
        return {
            "is_confirmed": True,
            "dtmf": "1",
            "status": "Approved",
            "verdict": "PASS — Owner confirmed with [1]",
        }
    elif dtmf == "9":
        return {
            "is_confirmed": False,
            "dtmf": "9",
            "status": "Rejected",
            "verdict": "FAIL — Owner pressed [9] (reported scam)",
        }
    elif dtmf in ("TIMEOUT", "T", ""):
        return {
            "is_confirmed": False,
            "dtmf": "TIMEOUT",
            "status": "No Response",
            "verdict": "FAIL — No response in 30 s (blocked for safety)",
        }
    else:
        return {
            "is_confirmed": False,
            "dtmf": dtmf,
            "status": "Invalid Key",
            "verdict": f"FAIL — Invalid key '{dtmf}' pressed",
        }


def eval_alive_lock(client_score: float, client_verdict: str) -> dict:
    """
    Lock 1: Alive Lock (server-side re-check).
    The browser does the actual camera analysis and sends us a score (0–100).
    We just validate that the score meets the threshold (65).
    In a real bank deployment this would call a UIDAI FMR-FIR API instead.
    """
    score = float(client_score or 0)
    is_live = score >= 65.0
    return {
        "is_live": is_live,
        "score": score,
        "threshold": 65.0,
        "verdict": client_verdict if client_verdict else (
            "PASS — Genuine living tissue" if is_live else "FAIL — Spoof detected"
        ),
    }

# ═══════════════════════════════════════════════════════════════════════════════
# SMS ALERT TEXT (bilingual Tamil + English)
# ═══════════════════════════════════════════════════════════════════════════════

def build_sms(aadhaar: str, city: str, amount: float, failed_summary: str) -> str:
    """Generate the Tamil + English fraud alert SMS text."""
    amt_str = f"₹{int(amount):,}"
    tamil = (
        f"🚨 எச்சரிக்கை! உங்கள் ஆதார் எண் {aadhaar} பயன்படுத்தி "
        f"{city}-ல் {amt_str} திருட முயற்சி clonEnd-ஆல் தடுக்கப்பட்டது. "
        f"காரணம்: {failed_summary}."
    )
    english = (
        f"FRAUD ALERT: Attempt to withdraw {amt_str} from your Aadhaar "
        f"account ({aadhaar}) at {city} was BLOCKED by clonEnd. Reason: {failed_summary}."
    )
    return f"{tamil}\n\n{english}"

# ═══════════════════════════════════════════════════════════════════════════════
# ROUTES
# ═══════════════════════════════════════════════════════════════════════════════

@app.route("/api/health")
def health():
    """Quick health check — Vercel uses this to verify the function is running."""
    return jsonify({"status": "ok", "service": "clonEnd"})


@app.route("/api/beneficiaries")
def beneficiaries():
    """Return the list of sample beneficiaries (aadhaar numbers are masked)."""
    return jsonify(BENEFICIARIES)


@app.route("/api/cities")
def cities():
    """Return the list of Tamil Nadu cities with GPS coordinates."""
    return jsonify(CITIES)


@app.route("/api/logs")
def logs():
    """Return the last 50 blocked attempts stored in memory."""
    return jsonify(_fraud_log[-50:])


@app.route("/api/evaluate", methods=["POST"])
def evaluate():
    """
    Main endpoint: receives transaction details, runs all 3 locks, returns decision.

    Expected JSON body:
      {
        "beneficiary":    "Ramasamy M",
        "kiosk_city":     "Coimbatore",
        "elapsed_minutes": 10,
        "amount":          3000,
        "lock1": { "score": 88, "verdict": "PASS ...", "metrics": {...} },
        "dtmf":           "1"
      }
    """
    body = request.get_json(silent=True) or {}

    # ── Input validation ──────────────────────────────────────────────────────
    try:
        amount = float(body.get("amount", 0))
        elapsed = float(body.get("elapsed_minutes", 0))
    except (ValueError, TypeError):
        return jsonify({"error": "amount and elapsed_minutes must be numbers"}), 400

    if not (100 <= amount <= 50000):
        return jsonify({"error": "Amount must be between ₹100 and ₹50,000"}), 400
    if amount % 100 != 0:
        return jsonify({"error": "Amount must be in multiples of ₹100"}), 400
    if not (1 <= elapsed <= 1440):
        return jsonify({"error": "Elapsed time must be between 1 and 1440 minutes"}), 400

    # ── Find beneficiary ──────────────────────────────────────────────────────
    bname = str(body.get("beneficiary", "")).strip()
    bene = next((b for b in BENEFICIARIES if b["name"].lower() == bname.lower()), BENEFICIARIES[0])

    kiosk_city = str(body.get("kiosk_city", "Trichy")).strip()
    dtmf       = str(body.get("dtmf", "TIMEOUT")).strip()

    # ── Lock 1: Alive Lock ───────────────────────────────────────────────────
    lock1_input = body.get("lock1", {}) or {}
    lock1 = eval_alive_lock(
        client_score=lock1_input.get("score", 0),
        client_verdict=lock1_input.get("verdict", ""),
    )
    # Carry through browser-computed metrics for display
    lock1["metrics"] = lock1_input.get("metrics", {})

    # ── Lock 2: Place Lock ───────────────────────────────────────────────────
    lock2 = eval_place_lock(bene["home_city"], kiosk_city, elapsed)

    # ── Lock 3: Owner Lock ───────────────────────────────────────────────────
    lock3 = eval_owner_lock(dtmf, bene["name"], kiosk_city, amount)

    # ── Decision engine ──────────────────────────────────────────────────────
    all_pass = lock1["is_live"] and lock2["is_valid"] and lock3["is_confirmed"]

    failed_locks = []
    if not lock1["is_live"]:    failed_locks.append("Lock 1 Alive")
    if not lock2["is_valid"]:   failed_locks.append("Lock 2 Place")
    if not lock3["is_confirmed"]: failed_locks.append("Lock 3 Owner")

    now = ist_now()

    if all_pass:
        new_balance = round(bene["balance"] - amount, 2)
        return jsonify({
            "decision":     "APPROVED",
            "status_color": "green",
            "txn_id":       make_txn_id(),
            "timestamp":    now,
            "amount":       amount,
            "new_balance":  new_balance,
            "beneficiary":  bene,
            "failed_locks": [],
            "lock1": lock1,
            "lock2": lock2,
            "lock3": lock3,
            "sms_alert":    None,
        })

    # ── BLOCKED path ─────────────────────────────────────────────────────────
    failed_summary = " + ".join(failed_locks)
    sms = build_sms(bene["aadhaar"], kiosk_city, amount, failed_summary)

    log_entry = {
        "timestamp":    now,
        "name":         bene["name"],
        "aadhaar":      bene["aadhaar"],
        "kiosk_city":   kiosk_city,
        "amount":       amount,
        "failed_locks": failed_locks,
        "speed_kmh":    lock2.get("speed_kmh", 0),
        "lock1_score":  lock1.get("score", 0),
    }
    _fraud_log.append(log_entry)
    if len(_fraud_log) > 100:          # keep memory bounded
        _fraud_log.pop(0)

    return jsonify({
        "decision":     "BLOCKED",
        "status_color": "red",
        "txn_id":       None,
        "timestamp":    now,
        "amount":       amount,
        "new_balance":  bene["balance"],
        "beneficiary":  bene,
        "failed_locks": failed_locks,
        "lock1": lock1,
        "lock2": lock2,
        "lock3": lock3,
        "sms_alert":    sms,
    })


# ═══════════════════════════════════════════════════════════════════════════════
# STATIC FILE SERVING (local dev only — Vercel serves public/ automatically)
# ═══════════════════════════════════════════════════════════════════════════════

@app.route("/")
def index():
    """Serve index.html from project root."""
    from flask import send_from_directory
    return send_from_directory(HERE, "index.html")


@app.route("/<path:filename>")
def static_files(filename):
    """Serve CSS, JS, and favicon from project root."""
    from flask import send_from_directory
    return send_from_directory(HERE, filename)


# ═══════════════════════════════════════════════════════════════════════════════
# SELF-TEST (run: python api/index.py --selftest)
# ═══════════════════════════════════════════════════════════════════════════════

def selftest():
    """Quick sanity checks — no pytest needed."""
    print("── clonEnd Self-Test ──")

    # Haversine check
    dist = haversine_km(10.7905, 78.7047, 11.0168, 76.9558)  # Trichy -> Coimbatore
    assert 185 < dist < 220, f"Expected ~190-215 km (road straight-line), got {dist:.1f}"
    print(f"✓ Trichy → Coimbatore: {dist:.1f} km (Haversine straight-line, ~190-215 km expected)")

    # Speed check: 215 km in 10 min = 1290 km/h → BLOCKED
    result = eval_place_lock("Trichy", "Coimbatore", 10)
    assert not result["is_valid"], "Should be BLOCKED (too fast)"
    print(f"✓ Place Lock blocks 10-min travel: {result['speed_kmh']} km/h → BLOCKED")

    # Same city → valid
    result2 = eval_place_lock("Trichy", "Trichy", 5)
    assert result2["is_valid"], "Same city should pass"
    print("✓ Same city passes Place Lock")

    # Owner lock
    assert eval_owner_lock("1",       "", "", 0)["is_confirmed"]  is True
    assert eval_owner_lock("9",       "", "", 0)["is_confirmed"]  is False
    assert eval_owner_lock("TIMEOUT", "", "", 0)["is_confirmed"] is False
    print("✓ Owner Lock: 1→PASS, 9→FAIL, TIMEOUT→FAIL")

    # Alive lock
    assert eval_alive_lock(88, "")["is_live"] is True
    assert eval_alive_lock(40, "")["is_live"] is False
    print("✓ Alive Lock: 88→PASS, 40→FAIL")

    print("\n✅ All self-tests passed.")


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        selftest()
    else:
        # Local development server — visit http://localhost:5000
        print("Starting clonEnd local server at http://localhost:5000")
        app.run(debug=True, port=5000)
