# Corner — build progress

## Where we left off
Session 1 (2026-12-11): all 10 phases built, 55 unit tests passing, deployed.
**Live URL: https://niceoptimal.github.io/corner-boxing/** (repo: https://github.com/niceoptimal/corner-boxing)
Next session: on-iPhone testing. Record real fixtures in debug mode, tune thresholds (punch classifier, guard zone, head-movement trigger, rep counters) against them, and fix whatever the real camera shows.

## Phases
| # | Phase | Status |
|---|-------|--------|
| 1 | Project setup, PWA shell, offline caching, HTTPS dev server, deploy instructions | done |
| 2 | Camera + MediaPipe pose + skeleton overlay + debug mode + FPS | done |
| 3 | Engine: calibration, guard/stance/chin, punch detection/classification, head movement, gestures | done |
| 4 | Voice/audio system + round timer | done |
| 5 | Rep counters + conditioning screens + redo rule + gassed flow | done |
| 6 | Shadowboxing, Virtual Pad Work | done |
| 7 | Data layer, metrics, skill model, weak points, adaptive difficulty, workout generator | done |
| 8 | Lessons/curriculum + placement assessment | done |
| 9 | Progress charts, recordings, settings, export/import | done |
| 10 | Polish: design, iOS quirks, performance, empty/error states | done (first pass; needs on-device pass) |

## Current position
Next task: install on the iPhone, run calibration + a pad round with debug mode on, save fixtures, tune thresholds.
## Decisions made
- **Engine** lives in `src/engine/`, pure TS, no DOM/React. `Tracker` (tracker.ts) orchestrates per-frame: quality → features → punches → form → head movement → gestures.
- **Coordinates**: MediaPipe world landmarks (metres, hip-centred, y down, smaller z = closer). Person's left is detected per frame from shoulder x order. All distances are normalised by shoulder width ("sw"). The preview is mirrored in CSS only; landmarks are never mirrored.
- **Southpaw**: features use lead/rear roles; the punch detector mirrors x so the lead arm is always on the +x side.
- **Punch detection** (punchDetector.ts): per-arm state machine guard → active → returning. Start = wrist displacement > 0.35 sw at > 2.2 sw/s; peak must reach 0.5 sw. "Reach" adds 0.6× upward travel so uppercuts peak at the top, not at the dip. Classification = rule scores (straight/hook/upper from elbow angle, extension, elbow height, inward travel, dip-and-rise) blended with a per-user kNN (k=5) trained on calibration samples (trust 0.15–0.55 by nearest distance). Confidence < 0.55 → "unclear" (not wrong). Body shot = wrist > 0.4 sw below shoulder line at peak.
- **Verdict order**: unclear → other hand dropped (other wrist outside guard zone for ≥2 frames around impact) → no return / slow return (> guardReturnMs, default 600, adaptive 380–760) → chin up → no shoulder turn (cross/hooks, < 12°, only when visible).
- **Guard zone**: wrist-to-mouth distance ≤ calibrated guard dist × 1.5 + 0.15 sw (default guard dist 0.45 sw).
- **Head movement**: nose relative to hip mid vs a slowly re-learned neutral; trigger 0.32 sw, reset 0.14 sw; roll = drop + lateral range.
- **Gestures**: gassed = both wrists above eyes (+ elbows above shoulders) for 2 s; auto-pause = upper body not in frame for 3 s; resume = in frame + guard for 2 s.
- **Rep counters** (repCounters.ts): push-up elbow < 125 → > 150 (clean if < 100 and hips within line); squat knee < 125 → > 160 (clean if < 100, lean < 55°, knees not caving); jumping jack cycle with arms-overhead + feet > 1.5 sw; burpee floor → stand → jump; plank timer only while straight; jump rope = hip/ankle bounce peaks with adaptive hysteresis.
- **Adaptive** (adaptive.ts): level 1–10 → params (call interval, timing windows, guard-return limit, rounds, rest, drill reps). After a session: +0.3 if ≥ 80 % clean, −0.35 per gassed, −0.3 if < 55 %. Gassed mid-session → intensity 0.8 for the rest.
- **Tests**: vitest with synthetic landmark sequences in `tests/synth.ts`.
- **Git identity**: GitHub no-reply email (repo-local config) so no personal email is published. `BOXING_APP_PROMPT.md` is git-ignored (personal brief stays local).
- **Dev servers**: `npm run dev` = HTTPS on the LAN (phone). `npm run dev:local` = HTTP localhost:5174 (desktop; camera allowed on localhost). `?sim` = simulated boxer instead of the camera (lib/simCamera.ts).
- **Screens/navigation**: in-memory route stack in `src/app/store.tsx` (no router lib), browser back/edge-swipe pops it. Sessions render full-screen inside the screen that started them via `WorkoutRunner` (one block list for every mode).
- **Session runners** (`src/session/`): CameraStage hosts camera/pose/Tracker/overlay/gestures/recording; runners (Pads, Shadow, Drill, Exercise, Rope, Cooldown, GuardHold, Calibration) add their logic via `onOutput`. Redo rule: flawed → "Again — reason", not counted; unclear → not counted, not blamed. Gassed → `metrics.addGassed`, Recovery screen, intensity ×0.8 for the rest of the session.
- **Storage**: Dexie DB `corner`: kv (settings, calibration, skills, difficulty, weakPoints, weakHistory, placement, lessons, timerCfg), sessions, recordings (blob + compact landmark track + flags).
- **Difficulty only adapts** with ≥ 20 judged punches or ≥ 5 combos in a session.
- **Models**: `pose_landmarker_lite` (default, fastest) and `pose_landmarker_full` (optional in settings), float16, downloaded at build time by `scripts/prepare-assets.mjs` (not committed).

## Known issues / not yet verified on iPhone
- **Nothing has run on a real iPhone or a real camera yet.** All tracking logic is verified on synthetic landmark sequences (unit tests) and a simulated boxer (`?sim`). Thresholds will need tuning from real fixtures.
- FPS target ≥ 25 on iPhone 14: unmeasured. Desktop (old GeForce GT 545, GPU delegate) ran ~57 ms/frame with no person in view. Lite model is the default; if FPS is low, check the debug readout first.
- MediaPipe world-landmark depth (z) is noisy: jab/cross detection uses extension and elbow angle mainly; pull-backs and shoulder/hip rotation are rough.
- Foot pivots, punch power, parries and heel position are not judged (the UI says so).
- iOS Safari: speechSynthesis voice selection and `onend` reliability (a watchdog covers missing `onend`); MediaRecorder MP4 support; Wake Lock needs iOS 16.4+; storage eviction (we request persistent storage).
- Service-worker registration can't be exercised in the Claude desktop browser pane on github.io (pane limitation); it was verified on localhost (installs, precaches models + WASM, serves offline).
- Burpee and jump-rope counters are the least validated (synthetic tests only for rope; burpee has no test yet).
- Bundle: one ~640 kB JS chunk (MediaPipe JS included). Fine for a PWA, could be code-split later.

## Changelog
- 2026-12-11: Scaffold, icons, asset pipeline. Engine modules + 51 unit tests.
- 2026-12-11: Browser layer (camera, pose loop, voice queue, sfx, wake lock, recorder), Dexie data layer, all screens and session runners, lessons, onboarding/placement, progress, recordings, settings, export/import.
- 2026-12-11: Sim camera mode, adaptive guard rails, calibration sample filter, fixture replay test. Public repo + GitHub Pages workflow; deployed. Offline verified on localhost.
