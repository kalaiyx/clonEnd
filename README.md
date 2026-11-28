# clonEnd — AePS 3-Lock Anti-Cloning Shield

> **Stopping Aadhaar Fingerprint Cloning Scams**

Scammers copy thumbprints from land-deed PDFs, make silicone fake fingers, and drain villagers' AePS accounts.
No OTP is ever sent. clonEnd adds three layers of defence: check the **finger**, the **place**, and the **owner**.

---

## Folder Structure

```
clonEnd-main/
  public/                 ← Vercel serves this as the website root
    index.html
    favicon.svg
    css/style.css
    js/app.js             ← Main UI controller
    js/liveness.js        ← Lock 1 webcam/simulation logic
    js/ivr.js             ← Lock 3 Tamil phone UI + TTS
    js/gauge.js           ← Lock 2 speedometer SVG
  api/
    index.py              ← Flask serverless backend
  data/
    beneficiaries.json
    cities.json
  vercel.json
  requirements.txt        ← Only: flask
  README.md               ← You are here
  .gitignore
```

---

## The 3 Locks

| Lock | What it checks | Pass condition |
|------|---------------|----------------|
| **Lock 1 Alive** | Skin perfusion, texture, pulse (rPPG) | Liveness score ≥ 65 |
| **Lock 2 Place** | Haversine distance home→kiosk vs elapsed time | Speed ≤ 120 km/h |
| **Lock 3 Owner** | Tamil IVR voice call to owner's keypad phone | Owner presses [1] |

All three must pass. Any single failure = **BLOCKED**.

---

## Run Locally

**Option A — Full stack (Flask serves everything):**
```bash
pip install -r requirements.txt
python api/index.py
# Visit: http://localhost:5000
```

**Option B — Frontend only (no Python needed):**
```bash
# Just open public/index.html in a browser.
# API calls will fail and the JS fallback logic runs automatically.
```

**Option C — Vercel dev (best, mirrors production exactly):**
```bash
npm install -g vercel       # one-time install
vercel dev                  # from the project root
# Visit the localhost URL it prints
```

**Self-test (Haversine check):**
```bash
python api/index.py --selftest
```
Expected output: Trichy → Coimbatore ≈ 215 km, 10-min travel blocked, all assertions pass.

---

## Deployment to Vercel (Step-by-Step)

### 1. Install Git
Download from https://git-scm.com/download/win and install with default options.

### 2. Create accounts
- GitHub: https://github.com/signup (free)
- Vercel: https://vercel.com/signup — sign in with your GitHub account

### 3. Prepare the project
Open a terminal (Command Prompt or PowerShell) **inside the clonEnd-main folder**:
```bash
git init
git add .
git commit -m "clonEnd prototype"
```

### 4. Push to GitHub
On GitHub, click **New Repository**, name it `clonend`, leave it empty, then:
```bash
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/clonend.git
git push -u origin main
```

### 5. Deploy on Vercel
1. Go to https://vercel.com → **Add New → Project**
2. Click **Import** next to your `clonend` repository
3. Under "Configure Project":
   - **Framework Preset:** `Other`
   - **Build Command:** *(leave empty)*
   - **Output Directory:** *(leave empty)*
4. Click **Deploy**
5. Wait ~60 seconds. Vercel gives you a URL like `clonend.vercel.app`

### 6. Verify deployment
Open the URL and check:
- [ ] Page loads with the navy header and teal shield logo
- [ ] `https://your-url.vercel.app/api/health` returns `{"status":"ok"}`
- [ ] Clicking a preset fills the form
- [ ] Execute button runs the pipeline and shows APPROVED or BLOCKED
- [ ] Responsive on mobile (try Chrome DevTools → Toggle Device Toolbar)

### 7. Updates
Every `git push` to `main` triggers an automatic re-deploy on Vercel.

---

## Test Scenarios

| # | Setup | Expected Result |
|---|-------|----------------|
| 1 | Ramasamy M, Trichy, 15 min, ₹3000, Genuine, Press 1 | ✅ APPROVED — all 3 green |
| 2 | Ramasamy M, Coimbatore, 10 min, ₹10000, Silicone, Press 9 | 🚨 BLOCKED — all 3 locks fail |
| 3 | Meenakshi S (Madurai home), Chennai kiosk, 5 min, Genuine, Press 1 | 🚨 BLOCKED — Lock 2 (1,100+ km/h) |
| 4 | Karthikeyan R, Coimbatore (home), Paper, Timeout | 🚨 BLOCKED — Locks 1 and 3 |

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| **Blank page on Vercel** | Make sure all files are inside `public/`. Open browser DevTools → Console and look for 404 errors. |
| **404 on CSS/JS** | The `vercel.json` uses `"rewrites"` not `"builds"`. Check the file is correct. |
| **Camera blocked** | HTTPS is required (Vercel provides it). On localhost use the Simulation Mode toggle instead. |
| **No Tamil voice** | A notice appears in the IVR box. The text transcript still shows. Install a Tamil TTS voice in your OS settings for audio. |
| **API 500 error** | Run `python api/index.py --selftest` locally. Check the Vercel function logs at vercel.com → your project → Functions tab. |
| **CSS not loading locally** | Use `python api/index.py` or `vercel dev`. Opening `index.html` directly (file://) breaks relative paths. |

---

## Simulation vs Production

This prototype **simulates** all three locks in the browser and Flask. In a real bank deployment:

- **Lock 1 (Alive Lock):** Runs on UIDAI's FMR-FIR servers at the AePS scanner hardware level (already partially implemented by UIDAI). Our score is a demo of what the telemetry *could* look like.
- **Lock 2 (Place Lock):** Would query the NPCI/bank transaction log for the last authenticated geolocation.
- **Lock 3 (Owner Lock):** Would use a telecom IVR gateway (BSNL / Exotel / Twilio) to place a real outbound voice call to the registered mobile number and capture DTMF tones in real time.

---

## 5 Demo Talking Points for Judges

1. **The Problem is Real and Invisible** — AePS has no OTP. Silicone fake thumbs costing ₹200 can drain ₹10,000 from a villager's account in under a minute.
2. **Three Independent Locks, Any Failure Blocks** — A scammer who somehow defeats one lock still fails the others. Defence in depth.
3. **Built for the Actual Infrastructure** — Lock 3 uses a 2G keypad call, not a smartphone app, because that's what elderly Bank Mitra customers actually have.
4. **Zero Cost, Zero New Hardware** — Runs on the existing AePS kiosk scanner, existing mobile number, and standard cloud serverless. Total deployment cost: ₹0.
5. **Live Demo Right Now** — Click "Clone Attack" preset and hit Execute. Watch all three locks fire in sequence and the Tamil SMS fraud alert appear in under 3 seconds.
