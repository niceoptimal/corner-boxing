# Corner — build progress

## Where we left off
Session 1 (2026-12-11): scaffold + full engine with tests done. Next: browser integrations (camera/pose/audio/db) and UI screens.

## Phases
| # | Phase | Status |
|---|-------|--------|
| 1 | Project setup, PWA shell, offline caching, HTTPS dev server, deploy instructions | in progress |
| 2 | Camera + MediaPipe pose + skeleton overlay + debug mode + FPS | not started |
| 3 | Engine: calibration, guard/stance/chin, punch detection/classification, head movement, gestures | done (logic + tests; UI wiring in phase 2/6) |
| 4 | Voice/audio system + round timer | not started |
| 5 | Rep counters + conditioning screens + redo rule + gassed flow | in progress (counters done) |
| 6 | Shadowboxing, Virtual Pad Work | in progress (matcher done) |
| 7 | Data layer, metrics, skill model, weak points, adaptive difficulty, workout generator | in progress (engine side done) |
| 8 | Lessons/curriculum + placement assessment | in progress (placement scoring done) |
| 9 | Progress charts, recordings, settings, export/import | not started |
| 10 | Polish: design, iOS quirks, performance, empty/error states | not started |

### Phase 1 checklist
- [x] Vite + React + TS, vite-plugin-pwa, basic-ssl
- [x] Self-hosted MediaPipe WASM + models (scripts/prepare-assets.mjs)
- [x] Icons (scripts/make-icons.mjs)
- [ ] App shell + service worker verified offline
- [ ] GitHub repo + Pages workflow + first deploy

## Current position
Next task: `src/lib/` browser integrations (pose.ts, camera, speech, sfx, wake lock, recorder) and `src/data/db.ts`.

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
- **Models**: `pose_landmarker_lite` (default, fastest) and `pose_landmarker_full` (optional in settings), float16, downloaded at build time by `scripts/prepare-assets.mjs` (not committed).

## Known issues / not yet verified on iPhone
- Thresholds are tuned on synthetic data only. Real-world tuning needs debug-mode fixture recordings.

## Changelog
- 2026-12-11: Scaffold, icons, asset pipeline. Engine modules + 51 unit tests.
