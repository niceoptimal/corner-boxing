# Corner — on-device boxing coach (PWA)

Camera pose tracking (MediaPipe PoseLandmarker, on the phone), voice coaching, virtual pad work,
shadowboxing, correction drills, tracked conditioning with a redo rule, lessons, progress and
recordings. Works offline after the first load. No backend, no accounts, no analytics.

## Install on iPhone
1. Open the live URL (see `PROGRESS.md`) in **Safari**.
2. Tap **Share → Add to Home Screen → Add**.
3. Open **Corner** from the home screen. Allow the camera when asked.
4. Open it once while online so everything (≈30 MB incl. the pose model) is cached. After that it works offline.

If you denied the camera: Settings → Safari → Camera → Allow (or remove and re-add the home-screen app).

## Run locally on your phone (Wi-Fi)
```
npm install
npm run dev
```
Vite prints a `Network:` address such as `https://192.168.1.23:5173`. PC and iPhone must be on the same Wi-Fi.
If Windows Firewall asks, allow Node.js on **private** networks.

On the iPhone, open that address in Safari. It uses a self-signed certificate, so Safari warns:
**Show Details → visit this website → Visit Website** (confirm again if asked). The camera then works.
(The service worker/offline mode doesn't run on a self-signed certificate — that only matters for the deployed version.)

Desktop testing without HTTPS: `npm run dev:local` → http://localhost:5174. Add `?sim` to the URL to drive the
app with a simulated boxer instead of a camera.

## Tests
```
npm test
```
Engine tests use synthetic landmark sequences (`src/engine/synthPose.ts`). Real sequences can be saved from the
phone in debug mode (Settings → tap the version line 7×, then “Save 10 s fixture” during a session).

## Deploy (GitHub Pages)
Every push to `main` builds and deploys via `.github/workflows/deploy.yml`.

Manual redeploy:
```
git add -A
git commit -m "your message"
git push
```
or re-run the last workflow: `gh workflow run "Deploy to GitHub Pages"`. Watch it with `gh run watch`.
Vite's `base` is `/corner-boxing/` for builds (see `vite.config.ts`) — change it if the repo is renamed.
