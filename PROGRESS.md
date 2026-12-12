# Corner — build progress

## Where we left off
Session 1 (2026-12-11): all 10 phases built, 55 unit tests passing, deployed.
**Live URL: https://niceoptimal.github.io/corner-boxing/** (repo: https://github.com/niceoptimal/corner-boxing)
Session 2 (2026-12-11): first iPhone feedback acted on. False punches fixed, duck/slip detection rewritten, pad work rebuilt as a pad-holder bot with rhythm, tells and feints, new "Reading punches" and "Fix common problems" lesson tracks. 70 tests passing.
Session 3 (2026-12-11): 3D. A realistic human boxer (built in Blender with MakeHuman, all CC0) is now the pad holder (in a boxing ring, moves like a person) and the lesson demo figure (slow-mo, highlight pauses, technically correct poses incl. body shots with a level change).
Next session: iPhone check of the bot (timing windows feel, head-movement thresholds, tell readability from 2.5 m, 3D frame rate next to MediaPipe), then fixtures + tuning.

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
- **Head movement** (rewritten session 2): measured in the IMAGE (phone is fixed), units = image torso length, against a baseline that follows with a ~1.2 s time constant. Duck = head drop ≥ 0.24 torso; slip = head sideways ≥ 0.2 relative to hips or ≥ 0.3 absolute; pull-back = world z ≥ 0.35 sw. Emits the moment the head is off the line; held > 2.5 s = new neutral. Suppressed while a punch is in flight. (The old hip-relative version missed knee-bend ducks because the hips drop too.)
- **Landmark smoothing**: One Euro filter (min cutoff 3 Hz) on world + image landmarks before the engine.
- **False-punch guards** (session 2): punch must start from inside the guard zone, speed measured over 2 frames, mean speed ≥ 1.6 sw/s from motion start, and a real-movement check — straights must open the elbow ≥ 25°, hooks must travel ≥ 0.2 torso in the image, uppercuts must rise ≥ 0.1 torso in the image. No-return events with confidence < 0.6 are dropped.
- **Impact events**: the detector emits a provisional event at the peak (`TrackerOutput.impacts`) and the final one after the return, with the same `id`. Pads score on impact (instant feedback) and downgrade on a slow/no return.
- **Pad bot** (engine/padBot.ts + session/botDraw.ts): mitts presented one at a time on a beat (level 1 → 720 ms, level 10 → 390 ms); approach ring closes on the target time; window −(0.5 beat + 90) … +(0.6 beat + 160) ms, first mitt +450 ms and the bot re-anchors to your first punch. Hand must be right; a close read (called type prob ≥ 0.22) counts; only otherHandDropped / slow / no return mark a hit as flawed. Defence tokens = bot attacks with a tell (shoulder, hand back, elbow, weight, knee dip, eyes, step) of 1050 → 500 ms; dodge = head event in the tell window or head off-line at impact; feints (level ≥ 5) punish biting. Camera = picture-in-picture.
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

- **3D character**: `public/models/boxer.glb` (committed, ~4.9 MB, precached) is built by `scripts/blender/build_boxer.py` (Blender 4.2+ with the MPFB extension and the CC0 "MakeHuman system assets" pack): muscular male, Mixamo-compatible rig, MakeHuman skin/eyes/brows/hair, plus trunks and boots cut from the body surface and modelled gloves. Everything is CC0. Rebuild: `blender --background --python scripts/blender/build_boxer.py -- public/models/boxer.glb`.
- **Driving the character**: `src/three/humanRig.ts` retargets a 33-point landmark pose onto the rig (aim each limb bone at the next joint; hips/chest/head from two-vector frames). Kit colours tint trunks/trim per use (red for the demo boxer, black/gold for the pad holder). The low-poly figure in `figure.ts` stays as a fallback while the model loads or if it fails.
- **Demo poses** come from `src/three/technique.ts` (parametric: blade, hip/chest yaw, knee drop, lean, tilt, head, IK'd wrist targets), not from the engine's synthetic poses (those stay simple because the tests depend on them). Straights to the head go to the opponent's chin with an upright body; body shots change level with the knees; hooks ~90° with elbow at shoulder height and a foot pivot; uppercuts dip then drive up.
- **Pad holder** (`src/session/botDraw.ts` + `BotCanvas.tsx`): pose is a pure function of combo state + time (breathing, beat bounce, sway, wandering with real foot steps, glances, mitt taps between combos, step-in swings, tells as body motion). A 2D overlay draws the approach rings, grades and banners at the mitts' projected screen positions.

## Known issues / not yet verified on iPhone
- 3D rendering cost next to MediaPipe on the iPhone 14 is unmeasured (shadows + ~16k-vertex skinned character). If FPS drops, first lower the 3D pixel ratio or turn off shadows in `figure.ts`.
- **Nothing has run on a real iPhone or a real camera yet.** All tracking logic is verified on synthetic landmark sequences (unit tests) and a simulated boxer (`?sim`). Thresholds will need tuning from real fixtures.
- FPS target ≥ 25 on iPhone 14: unmeasured. Desktop (old GeForce GT 545, GPU delegate) ran ~57 ms/frame with no person in view. Lite model is the default; if FPS is low, check the debug readout first.
- MediaPipe world-landmark depth (z) is noisy: jab/cross detection uses extension and elbow angle mainly; pull-backs and shoulder/hip rotation are rough.
- Foot pivots, punch power, parries and heel position are not judged (the UI says so).
- iOS Safari: speechSynthesis voice selection and `onend` reliability (a watchdog covers missing `onend`); MediaRecorder MP4 support; Wake Lock needs iOS 16.4+; storage eviction (we request persistent storage).
- Service-worker registration can't be exercised in the Claude desktop browser pane on github.io (pane limitation); it was verified on localhost (installs, precaches models + WASM, serves offline).
- Burpee and jump-rope counters are the least validated (synthetic tests only for rope; burpee has no test yet).
- Bundle: one ~640 kB JS chunk (MediaPipe JS included). Fine for a PWA, could be code-split later.
- Pad bot timing windows, head-movement thresholds and tell readability are tuned on synthetic data and the simulator only. The eyes-open part of the flinch lesson can't be checked by the camera (the lesson says so).

## Changelog
- 2026-12-11: Scaffold, icons, asset pipeline. Engine modules + 51 unit tests.
- 2026-12-11: Browser layer (camera, pose loop, voice queue, sfx, wake lock, recorder), Dexie data layer, all screens and session runners, lessons, onboarding/placement, progress, recordings, settings, export/import.
- 2026-12-11: Sim camera mode, adaptive guard rails, calibration sample filter, fixture replay test. Public repo + GitHub Pages workflow; deployed. Offline verified on localhost.
- 2026-12-12: Punch detection now measures the arms in the torso's own frame (shoulder line / spine / chest), so turning, pivoting, stepping, bouncing, ducking, slipping and weaving with the hands in guard no longer count as punches (new tests/bodyMotion.test.ts). Body shots also recognised by a level change. Pad holder catches straights diagonally (opposite mitt near his centre line), hooks/uppercuts same side.
- 2026-12-11 (session 3): Realistic 3D boxer (Blender + MakeHuman, CC0) as pad holder in a ring and as the lesson demo figure; demo poses rewritten for correct technique; body-shot demos added.
- 2026-12-11 (session 2): From first iPhone use — false punches (arm already out / jitter), ducks and slips never registering, pad work disliked. Fixed detection (smoothing, start-from-guard, real-movement checks, image-space head movement), rebuilt pad work as a pad-holder bot with rhythm, tells, swings and feints, added "Reading punches" (tells quiz + bot reading drills, feints, rhythm, flinching) and "Fix common problems" (17 lessons) tracks.
