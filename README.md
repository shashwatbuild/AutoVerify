<div align="center">

<img src="media/icon.svg" width="96" alt="AutoVerify logo">

# AutoVerify

### Inspect your car without the hassle

**📱 Walk round the car. 🤖 AI flags what it sees. 🧑‍⚖️ A person decides.**

![React](https://img.shields.io/badge/React-TypeScript-61dafb?logo=react&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Python%203.12-009688?logo=fastapi&logoColor=white)
![YOLO11](https://img.shields.io/badge/YOLO11-damage%20detection-111f68)
![ONNX](https://img.shields.io/badge/ONNX%20Runtime-CPU-005ced?logo=onnx&logoColor=white)
![OCR](https://img.shields.io/badge/RapidOCR-plate%20and%20chassis-f97316)
![TensorFlow.js](https://img.shields.io/badge/TensorFlow.js-on%20the%20phone-ff6f00?logo=tensorflow&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-3D%20car-000000?logo=threedotjs&logoColor=white)
![Rules](https://img.shields.io/badge/Decisions-rules%2C%20not%20a%20model-17a673)

[😩 Problem](#-the-problem) · [📊 How big](#-how-big-is-it-for-the-business) · [💡 What we built](#-what-we-built) · [📱 Screens](#-a-quick-look) · [🧊 3D](#-the-car-in-3d) · [🧹 Preprocessing](#-before-the-model-sees-a-photo) · [🧠 AI](#-ai-inside-autoverify) · [🏗️ Tech](#%EF%B8%8F-how-it-is-built) · [🧪 Proof](#-what-is-proven-and-what-is-not) · [🚀 Next](#-what-comes-next)

<br>

<img src="media/demo.gif" width="320" alt="The demo: checklist, route, 3D scan round the car and the AI result">

<sub>The demo walk-through: checklist, route, a 3D scan round the car, then possible damage marked on it. No photos needed. Findings shown are samples.</sub>

</div>

---

<div align="center">

## 🎬 Watch the film

### One car. One phone. Four questions before the cover can start.

<a href="https://youtu.be/b0t7PeTrPn8">
  <img src="media/film-thumbnail.jpg" width="820" alt="Watch the AutoVerify film on YouTube">
</a>

<br>

[![Watch on YouTube](https://img.shields.io/badge/%E2%96%B6%20Watch%20on%20YouTube-FF0033?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/b0t7PeTrPn8)

<sub>⏱️ 7½ minutes &nbsp;·&nbsp; 🎧 English narration &nbsp;·&nbsp; 📱 Screens from the app</sub>

<br><br>

| ⏱️ | Chapter | What you will see |
|:--:|:--|:--|
| [`0:00`](https://youtu.be/b0t7PeTrPn8?t=0s) | **Four questions** | Right car? Old damage? Honest video? Can cover begin? |
| [`0:18`](https://youtu.be/b0t7PeTrPn8?t=18s) | **Arjun's evening** | A lapsed policy, and cover on hold |
| [`1:35`](https://youtu.be/b0t7PeTrPn8?t=95s) | **The other side of the desk** | Why reviewers struggle today |
| [`2:28`](https://youtu.be/b0t7PeTrPn8?t=148s) | **Meet AutoVerify** | One link, one photo of the RC |
| [`3:29`](https://youtu.be/b0t7PeTrPn8?t=209s) | **🚶 The guided walk** | Route map, live checks, no walking backwards |
| [`4:46`](https://youtu.be/b0t7PeTrPn8?t=286s) | **🔎 AI damage check** | Possible damage marked on a 3D car |
| [`5:11`](https://youtu.be/b0t7PeTrPn8?t=311s) | **🧑‍⚖️ Reviewer desk** | Evidence first, then a decision |
| [`7:02`](https://youtu.be/b0t7PeTrPn8?t=422s) | **🎯 Targets and next** | Where we want to take it |

</div>

---

## 😩 The problem

When a car has been without insurance, **nobody knows what condition it is in on the day new cover starts.** So the insurer asks for an inspection first. Until it is approved, own-damage cover waits.

Customers film the car themselves. Then a person watches every video.

| What happens | What it costs |
|---|---|
| 🌙 **The video is dark, blurry or misses an angle** | **It is sent back, often one problem at a time** |
| ⏳ The video waits in a queue | The customer has no cover for hours |
| 👀 A reviewer hunts for scratches by eye | Small damage slips through |
| 🧾 Old damage is not written down | It gets claimed and paid later |
| 🎭 Another car, an old video, a screen recording, a hidden side | Fraud looks like an honest inspection |

## 📊 How big is it for the business

The case study follows a motor insurance broker whose 12-person desk checks about **600 videos a month**.

| Number | What it means |
|:---:|---|
| **7.4 hours** | Typical wait from upload to decision, against a promise of **60 minutes** |
| **22.2%** | Cases sent back for a re-shoot, and **19.8%** of those customers never return |
| **20.6%** | Damaged panels visible in the video that reviewers **missed** (30.7% for minor damage) |
| **₹8.5 lakh** | Paid out in 90 days on damage that **was already there** (108 claims, 15.9% of claim value) |
| **8.4%** | Videos that were fraudulent, and reviewers caught only **54.8%** of them |
| **9 minutes** | Reviewer time on every single case, clean or not |

<sub>These figures come from the synthetic data pack of an applied AI case study (April to September 2026). They do not describe any real company.</sub>

**Why it matters:** every slow decision risks the sale, every missed scratch becomes a claim, and every missed fraud is money gone.

## 💡 What we built

**A self-inspection that guides the customer while they are still standing next to the car**, and hands the reviewer evidence instead of a raw video.

```mermaid
flowchart LR
    A["Link on the phone"] --> B["Photo of the RC"] --> C["Guided walk<br/>round the car"]
    C --> D["Checks and<br/>AI flags"] --> E["Rule engine"]
    E --> F["Approve, or approve<br/>with exclusions"]
    E --> G["Re-shoot: every problem<br/>in one message"]
    E --> H["Reviewer or fraud desk"]
```

| Problem | What AutoVerify does | How it should help |
|---|---|---|
| 📝 Long forms | **One photo of the RC**, details are read for you | Fewer drop-offs at the start |
| 🌙 Night videos | **Daylight check** before recording | "Come back tomorrow" now, not 7 hours later |
| 🧭 Missed angles | **Route map, arrows and voice** across 12 views | Nothing is forgotten |
| 🌫️ Blur and glare | **Live checks** for light, sharpness and steadiness | A bad photo is caught on the spot |
| 🔁 Endless re-shoots | **Retake only what is unclear**, listed once | No starting over |
| 👀 Missed damage | **Possible damage marked** on a 3D car, with the photo behind it | The reviewer knows where to look |
| 🎭 Fraud | **Four checks:** wrong car, old video, screen recording, hidden side | Suspicious cases reach a person with evidence |
| ⚖️ Trust | **The AI suggests, rules route, a person decides** | Every decision can be explained |

**What makes it different:** the model is never allowed to approve or reject. It only reports what it sees.

## 👥 Who it is for

| Who | What they need | What they get |
|---|---|---|
| 🚗 **Car owner** | Cover that starts quickly | A guided walk and one clear message |
| 🧑‍💼 **Reviewer** | To stop watching clean videos | A short queue with findings and evidence |
| 🕵️ **Fraud desk** | Early signals with proof | Referrals with the pattern and the frames |
| 🧰 **Claims surveyor** | Proof of what was already damaged | A timestamped damage register |
| 🏢 **Insurer** | To plug it into the policy system | An API in, signed webhooks out |

## 📱 A quick look

<table>
<tr>
<td align="center" width="25%"><img src="media/home.png" width="210" alt="Home"><br><b>Home</b></td>
<td align="center" width="25%"><img src="media/rc.png" width="210" alt="Photo of the RC"><br><b>Photo of the RC</b></td>
<td align="center" width="25%"><img src="media/found.png" width="210" alt="Car found"><br><b>Car found</b></td>
<td align="center" width="25%"><img src="media/checklist.png" width="210" alt="Before you start"><br><b>Before you start</b></td>
</tr>
<tr>
<td align="center" width="25%"><img src="media/route.png" width="210" alt="Route round the car"><br><b>Route round the car</b></td>
<td align="center" width="25%"><img src="media/views_list.png" width="210" alt="The 12 views"><br><b>The 12 views</b></td>
<td align="center" width="25%"><img src="media/camera.png" width="210" alt="Guided camera"><br><b>Guided camera</b></td>
<td align="center" width="25%"><img src="media/night.png" width="210" alt="Daylight check"><br><b>Daylight check</b></td>
</tr>
</table>

## 🧊 The car in 3D

<table>
<tr>
<td align="center" width="50%"><img src="media/3d-scan.gif" width="300" alt="The camera gliding round the 3D car through 12 views"><br><b>Learn the walk</b></td>
<td align="center" width="50%"><img src="media/3d-result.gif" width="300" alt="The camera flying to each possible damage mark"><br><b>See what the AI flagged</b></td>
</tr>
<tr>
<td valign="top">Scroll, and the camera glides through all <b>12 views</b>, each with one plain instruction. It shows the customer where to stand before the first photo.</td>
<td valign="top">Possible damage is pinned on the same car. Tap a mark and the camera flies to it. A reviewer confirms every one.</td>
</tr>
</table>

<sub>The damage marks shown are sample findings, placed roughly.</sub>

### 🧑‍⚖️ The reviewer desk

<table>
<tr>
<td align="center" width="33%"><img src="media/rev_queue.png" alt="Review queue"><br><b>Queue</b></td>
<td align="center" width="33%"><img src="media/rev_case.png" alt="Case summary"><br><b>Case summary</b></td>
<td align="center" width="33%"><img src="media/rev_decide.png" alt="Decision"><br><b>Decision</b></td>
</tr>
</table>

<sub>All screens use demo data.</sub>

## 🧹 Before the model sees a photo

A damage model is only as good as its input. Every photo goes through these steps in order.

```mermaid
flowchart LR
  A[Photo] --> B[1. Quality gate<br/>light and sharpness] --> C[2. Car gate<br/>YOLO11n]
  C --> D[3. Prepare<br/>rotate, resize, scale] --> E[4. Optional clean-up] --> F[5. YOLO11m<br/>damage model] --> G[6. Filter<br/>the boxes]
```

| Step | What happens | Why |
|---|---|---|
| **1. Quality gate** | Brightness, sharpness (Laplacian variance) and blown-out highlights are measured. A dark or failed view is not sent to the damage model | A bad photo must never read as "no damage" |
| **2. Car gate** | A small YOLO11n checks there is a car in the photo and turns sideways shots upright | Stops boxes on notebooks and walls |
| **3. Prepare** | EXIF rotation, RGB, letterbox to 640×640 (bilinear, grey padding), pixels scaled to 0 to 1 | The exact input the model expects |
| **4. Clean-up** (off by default) | Denoise, white balance, exposure (gamma), local contrast (CLAHE), mild sharpening. Each runs only if the photo needs it | Helps dull, dark and noisy photos |
| **5. Model** | YOLO11m on ONNX Runtime: dent, scratch, crack, shattered glass, broken lamp, flat tyre | Returns boxes, never a decision |
| **6. Filter** | Confidence 0.70 or more, overlapping boxes of one type merged (NMS 0.45), and in guided scans boxes off the car are dropped | Fewer false marks |

<img src="media/preprocess.jpg" width="100%" alt="A dull photo before and after the clean-up">

<sub>An illustration on the demo car: poor light simulated in code, then passed through the real clean-up function.</sub>

**Rules we kept**

- The original photo is never replaced. The cleaned copy is an extra input, and boxes from both are merged.
- No super-resolution and no generative repair. They can invent texture that looks like damage.

**Does the clean-up help? A little.** Measured on 760 labelled photos, share of damage found at confidence 0.70:

| Photo condition | Original only | Original + cleaned |
|---|:--:|:--:|
| Dull | 3.1% | **4.3%** |
| Dark | 2.9% | **4.2%** |
| Noisy | 0.4% | **1.5%** |
| Normal | 3.7% | 3.8% |

Box precision fell by 1 to 3 points and blurry photos gained little, so it stays **off by default**. Gamma or CLAHE alone gave no benefit. The poor conditions were made in code, so real phone photos may differ. The numbers are low across the board: **the model is the limit, not the preprocessing.**

Two more recall options exist, also off by default: scanning four overlapping tiles so thin scratches get more pixels, and scanning a mirrored copy.

<sub>Code: <code>app/checks.py</code>, <code>app/vision/carcheck.py</code>, <code>app/vision/enhance.py</code>, <code>app/vision/panelpilot.py</code>, <code>evaluation/preprocess_eval.py</code></sub>

## 🧠 AI inside AutoVerify

AI is used to **observe**, never to decide.

```mermaid
flowchart LR
  P[Photos and video] --> Q{Light, blur,<br/>right view?}
  Q -- no --> R[Ask for a retake]
  Q -- yes --> C{Is there a car?}
  C -- no --> R
  C -- yes --> D[Damage boxes<br/>YOLO11m]
  P --> O[Plate and chassis<br/>local OCR]
  P --> F[Fraud signals]
  D --> E[Deterministic rule engine]
  O --> E
  F --> E
  E --> H[Decision or a person]
```

| Skill | Where it is used | In the code |
|---|---|---|
| **Computer vision on the phone** | TensorFlow.js finds the car in the camera view, and pixel checks measure light and sharpness live | `apps/web/src/detect.ts`, `focusAssistCore.ts` |
| **"Is this a car?" gate** | A small YOLO11n model runs first, so a notebook is never reported as a broken lamp | `services/inspection/app/vision/carcheck.py` |
| **Damage detection** | An open YOLO11m car-damage model on ONNX Runtime returns boxes: dent, scratch, crack and more | `app/vision/panelpilot.py` |
| **No double counting** | A close-up and a full view of one spot are not counted as two damages | `app/association.py` |
| **OCR that stays local** | Plate and chassis are read on our server. A one-character slip is treated differently from a mismatch | `app/identity_ocr.py`, `app/engine/identity.py` |
| **Multimodal model (optional)** | Gemini can look at single stills, with strict output checks. Off by default and needs consent | `app/vision/gemini.py` |
| **Generative AI (optional)** | Claude writes a plain-language summary from a short list of facts. It never sees photos, plate or name | `app/genai.py` |
| **Decision engine** | A pure function applies the inspection rules in a fixed order. No model inside | `app/engine/decision.py` |

### ⚖️ The decision order

| Priority | If | Then |
|:--:|---|---|
| 0 | Out of scope or broken evidence | Surveyor or technical review |
| 1 | Credible fraud signal | Fraud desk. The customer sees only neutral wording |
| 2 | Plate or chassis disagrees | Identity reviewer |
| 3 | Something is missing or unusable | Re-shoot, then a surveyor the second time |
| 4 | Severe damage | Reject is *recommended*, a reviewer confirms |
| 5 | Not sure | A person looks |
| 6 | Only minor or moderate damage | Approve with exclusions |
| 7 | Nothing found | Approve |

## 🏗️ How it is built

```mermaid
flowchart TB
  I[Insurer policy system] -- "inspection request" --> API
  subgraph Phone
    W[React web app<br/>camera, guidance, TensorFlow.js]
  end
  subgraph Server
    API[FastAPI] --> J[Background jobs]
    J --> V[ffmpeg, OCR,<br/>ONNX models]
    V --> E[Rule engine]
    API --> S[(SQLite and private<br/>evidence storage)]
  end
  W -- "resumable upload" --> API
  E --> RV[Reviewer and fraud desk]
  E -- "signed webhook" --> I
```

| Area | What we used | How |
|---|---|---|
| 🌐 **Web app** | React 18, TypeScript, Vite | Opens in the browser, nothing to install. English and Hindi |
| 📷 **Capture** | getUserMedia, MediaRecorder, motion sensors, speech | Silent recording, voice guidance, a check against walking the wrong way |
| 🧊 **3D** | Three.js | Findings shown on a car you can turn |
| 📤 **Upload** | Chunked and resumable, SHA-256 | A dropped network resumes where it stopped |
| ⚙️ **Backend** | Python 3.12, FastAPI, Pydantic | Strict schemas for everything that goes in and out |
| 🎞️ **Video checks** | ffmpeg, NumPy, OpenCV, Pillow | A timestamp counts only if the decoded frame matches the saved photo |
| 🤖 **Models** | ONNX Runtime, RapidOCR, YOLO11 | Run on CPU, loaded once, hash-checked |
| 🗄️ **Data** | SQLite, private file storage | Evidence is reachable only through signed, expiring links |
| 🔌 **Integration** | REST API, HMAC-signed webhooks | A repeated request never creates a second decision |
| 🛡️ **Safety** | Role-based access, audit log, neutral fraud wording | A reviewer can override any decision, with a reason |
| 📦 **Deploy** | One Docker image | Serves the web app and the API together |

## 🧪 What is proven, and what is not

| ✅ Tested | Result |
|---|---|
| Decision logic on 420 synthetic cases, written descriptions only | **408 of 420 correct (97.1%)**, and no case that should be rejected was approved |
| Frontend tests | **160 pass** |
| Safety rules | Covered by backend tests: unseen or unreadable evidence cannot be auto-approved |

| ⚠️ Not proven yet | Where it stands |
|---|---|
| **Damage detection accuracy** | **Weak.** On a third-party photo set it found only a small share of labelled damage. It is a pointer for a reviewer, not a verdict |
| Real phone footage | Quality and fraud thresholds are not calibrated on enough real recordings |
| The 97.1% above | Measures the rules on text. It says nothing about reading real video |
| Users | No usability study yet |

## 🎯 Targets

| Measure | Today (case study) | Our target |
|---|:--:|:--:|
| Time to decision | 7.4 hours | **under 1 hour** |
| Visible damage missed | 20.6% | **10% or less** |
| Fraud getting through | about 45% | **15% or less** |

## 🚀 What comes next

| Next | Why it matters |
|---|---|
| A better damage model, trained on real phone photos | This is the biggest gap today |
| Calibrate on real Android and iPhone recordings | Fewer wrong retakes |
| Repair cost per panel | A faster, clearer claim |
| Two-wheelers | A much larger market |
| Spotting repainted panels | Catches hidden repairs |

## ▶️ Run it

```bash
# API (Python 3.12)
cd services/inspection
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
PS03_ENV=dev PS03_SEED_REVIEW_DEMO=1 .venv/bin/python -m uvicorn app.main:app --port 8000
```

```bash
# Web app, in a second terminal
cd apps/web
npm install
npm run dev
```

Open `https://localhost:5173/demo` for the full walk-through. The browser warns once about the local certificate. On a phone-sized screen, `/scan-demo` shows only the 3D scan and `/scan-demo?real=1` the 3D result.

**Not included in this repository:** model weights (`infra/download_damage_model.py` fetches the damage model), the 3D car model (add your own at `apps/web/public/models/kia-sonet.glb`) and the case study data pack, so tests that read that pack do not run here.

<sub>Third-party models and photos keep their own licences. Car photo credits are in `apps/web/public/cars/credits.json`.</sub>

<div align="center">

---

**Built by Team 03** for an applied AI challenge on motor self-inspection.

<sub>A prototype on demo data. Not an insurance product.</sub>

</div>
