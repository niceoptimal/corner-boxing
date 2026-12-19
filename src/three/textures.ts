// Every texture that can be drawn instead of shipped: kit colours and lettering, the focus mitt's
// face, ring canvas, glows. All original, drawn once and shared between figures.
import * as THREE from 'three';

type Ctx = CanvasRenderingContext2D;
export function canvasTexture(w: number, h: number, draw: (g: Ctx, w: number, h: number) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
export function mulberry(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const css = (h: number) => `#${h.toString(16).padStart(6, '0')}`;

export interface KitColors { shorts: number; trim: number; boots: number; bootTrim: number; sole: number; lace: number; glove: number; gloveTrim: number; mittBack: number; mittTrim: number; strap: number; text: number; band: number }
/** Order of the palette cells baked into the model's UVs (scripts/blender/build_boxer.py: PAL). */
const CELLS: (keyof KitColors)[] = ['shorts', 'trim', 'boots', 'bootTrim', 'sole', 'lace', 'glove', 'gloveTrim', 'mittBack', 'mittTrim', 'strap'];
const ROUGH: Record<string, number> = { shorts: 0.66, trim: 0.62, boots: 0.5, bootTrim: 0.55, sole: 0.8, lace: 0.85, glove: 0.3, gloveTrim: 0.36, mittBack: 0.42, mittTrim: 0.4, strap: 0.6 };

/** Kit atlas: waistband lettering in the top half, 16 colour cells in the bottom half. */
export function kitTexture(k: KitColors): THREE.CanvasTexture {
  const t = canvasTexture(1024, 128, (g, w, h) => {
    g.fillStyle = css(k.band); g.fillRect(0, 0, w, h / 2);
    // elastic ribs
    g.fillStyle = 'rgba(0,0,0,.10)';
    for (let y = 3; y < h / 2; y += 6) g.fillRect(0, y, w, 2);
    g.fillStyle = css(k.text);
    g.fillRect(0, 0, w, 4); g.fillRect(0, h / 2 - 4, w, 4);
    g.font = '900 italic 40px "Arial Black", Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const x of [w / 2, 0, w]) { g.save(); g.translate(x, h / 4 + 2); g.scale(0.92, 1); g.fillText('CORNER', 0, 0); g.restore(); }
    CELLS.forEach((c, i) => { g.fillStyle = css(k[c]); g.fillRect((i * w) / 16, h / 2, w / 16, h / 2); });
  });
  t.flipY = false; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}
export function kitRoughness(): THREE.CanvasTexture {
  const t = canvasTexture(64, 8, (g) => {
    const v = (r: number) => `rgb(255,${Math.round(r * 255)},0)`;
    g.fillStyle = v(0.7); g.fillRect(0, 0, 64, 4);
    CELLS.forEach((c, i) => { g.fillStyle = v(ROUGH[c]); g.fillRect(i * 4, 4, 4, 4); });
  }, false);
  t.flipY = false; t.wrapS = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  return t;
}

/** Fine crinkle for leather: a grey height field used as a bump map. */
function leatherNoise(g: Ctx, w: number, h: number, seed: number, n: number) {
  const r = mulberry(seed);
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, s = 2 + r() * 5;
    g.strokeStyle = r() > 0.5 ? 'rgba(255,255,255,.10)' : 'rgba(0,0,0,.12)';
    g.lineWidth = 0.8 + r();
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * s * 3, y + (r() - 0.5) * s * 3); g.stroke();
  }
}
/** The striking face: light leather so the cue colour tints it, stitched rings, a target, scuffs. */
export function mittFaceTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const N = 512, K = 2.6;
  // superellipse matching the pad's outline
  const path = (g: Ctx, k: number) => {
    g.beginPath();
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), r = (Math.abs(c) ** K + Math.abs(s) ** K) ** (-1 / K);
      const x = N / 2 + r * s * k * 0.49 * N * 0.97, y = N / 2 - r * c * k * 0.49 * N * 0.97;
      if (i) g.lineTo(x, y); else g.moveTo(x, y);
    }
    g.closePath();
  };
  const stitches = (g: Ctx, k: number, col: string, w: number) => { path(g, k); g.setLineDash([9, 6]); g.lineCap = 'round'; g.lineWidth = w; g.strokeStyle = col; g.stroke(); g.setLineDash([]); };
  const map = canvasTexture(N, N, (g) => {
    const grad = g.createRadialGradient(N / 2, N / 2, 20, N / 2, N / 2, N * 0.6);
    grad.addColorStop(0, '#f6f3ec'); grad.addColorStop(0.75, '#e6e1d6'); grad.addColorStop(1, '#b9b2a4');
    g.fillStyle = grad; g.fillRect(0, 0, N, N);
    const r = mulberry(11);
    for (let i = 0; i < 46; i++) { // scuffs where the punches land
      const a = r() * 6.28, d = r() * r() * N * 0.33, x = N / 2 + Math.cos(a) * d, y = N / 2 + Math.sin(a) * d, L = 8 + r() * 34, b = r() * 3.1;
      g.strokeStyle = `rgba(${r() > 0.6 ? '90,24,20' : '40,34,28'},${0.05 + r() * 0.13})`; g.lineWidth = 1 + r() * 5; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(b) * L * 0.5 + 4, y + Math.sin(b) * L * 0.5, x + Math.cos(b) * L, y + Math.sin(b) * L); g.stroke();
    }
    path(g, 1.0); g.lineWidth = 30; g.strokeStyle = '#17171a'; g.stroke();
    stitches(g, 0.83, 'rgba(60,54,46,.75)', 3.2);
    g.strokeStyle = '#17171a'; g.lineWidth = 15; g.beginPath(); g.arc(N / 2, N / 2, 92, 0, 7); g.stroke();
    g.fillStyle = '#17171a'; g.beginPath(); g.arc(N / 2, N / 2, 40, 0, 7); g.fill();
    g.fillStyle = '#f6f3ec'; g.beginPath(); g.arc(N / 2, N / 2, 12, 0, 7); g.fill();
  });
  const bump = canvasTexture(N, N, (g) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, N, N);
    leatherNoise(g, N, N, 5, 5200);
    path(g, 0.83); g.lineWidth = 12; g.strokeStyle = '#4a4a4a'; g.stroke();
    stitches(g, 0.83, '#e8e8e8', 4);
    g.strokeStyle = '#585858'; g.lineWidth = 5; for (const q of [82, 100, 41]) { g.beginPath(); g.arc(N / 2, N / 2, q, 0, 7); g.stroke(); }
  }, false);
  const glow = canvasTexture(128, 128, (g, w) => {
    const q = g.createRadialGradient(w / 2, w / 2, 4, w / 2, w / 2, w / 2);
    q.addColorStop(0, '#fff'); q.addColorStop(0.62, '#b0b0b0'); q.addColorStop(1, '#202020');
    g.fillStyle = q; g.fillRect(0, 0, w, w);
  }, false);
  for (const t of [map, bump, glow]) { t.flipY = false; t.anisotropy = 4; }
  return { map, bump, glow };
}

/** Soft disc / vertical fade used for glows, light pools and contact shadows. */
export function softDisc(stops: [number, string][], size = 128, vertical = false) {
  return canvasTexture(size, size, (g, w) => {
    const q = vertical ? g.createLinearGradient(0, 0, 0, w) : g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    for (const [o, c] of stops) q.addColorStop(o, c);
    g.fillStyle = q; g.fillRect(0, 0, w, w);
  });
}

/** Ring canvas: off-white duck cloth with seams, scuffs, boot marks, old stains and a painted ring. */
export function ringCanvasTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const N = 1024, M = N / 6; // 6 m across
  const map = canvasTexture(N, N, (g) => {
    g.fillStyle = '#b3aa98'; g.fillRect(0, 0, N, N);
    const r = mulberry(21);
    for (let i = 0; i < 240; i++) { // broad uneven tone
      const x = r() * N, y = r() * N, s = 40 + r() * 170, q = g.createRadialGradient(x, y, 0, x, y, s);
      const c = r() > 0.5 ? '205,196,178' : '92,82,68';
      q.addColorStop(0, `rgba(${c},.09)`); q.addColorStop(1, `rgba(${c},0)`); g.fillStyle = q; g.fillRect(x - s, y - s, 2 * s, 2 * s);
    }
    // painted centre ring and wordmark, worn through where people stand
    g.strokeStyle = 'rgba(226,182,8,.92)'; g.lineWidth = 0.1 * M; g.beginPath(); g.arc(N / 2, N / 2, 1.12 * M, 0, 7); g.stroke();
    g.strokeStyle = 'rgba(24,23,22,.85)'; g.lineWidth = 0.025 * M; for (const q of [1.02, 1.22]) { g.beginPath(); g.arc(N / 2, N / 2, q * M, 0, 7); g.stroke(); }
    g.fillStyle = 'rgba(24,23,22,.82)'; g.font = `900 italic ${0.42 * M}px "Arial Black", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.save(); g.translate(N / 2, N / 2 + 1.62 * M); g.scale(1, 1.25); g.fillText('CORNER', 0, 0); g.restore();
    g.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 900; i++) { // scuffs and wear
      const a = r() * 6.28, d = Math.sqrt(r()) * N * 0.5, x = N / 2 + Math.cos(a) * d, y = N / 2 + Math.sin(a) * d, L = 4 + r() * 46, b = r() * 6.28;
      g.strokeStyle = r() > 0.45 ? `rgba(190,180,160,${0.08 + r() * 0.22})` : `rgba(34,30,26,${0.04 + r() * 0.16})`;
      g.lineWidth = 0.6 + r() * 4; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + r() * 16 - 8, y + r() * 16 - 8, x + Math.cos(b) * L, y + Math.sin(b) * L); g.stroke();
    }
    g.strokeStyle = 'rgba(60,52,42,.55)'; g.lineWidth = 2; // seams
    for (const x of [N * 0.2, N * 0.8]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, N); g.stroke(); }
    const im = g.getImageData(0, 0, N, N), d = im.data; // weave and grain, also hides gradient banding
    for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i += 4) {
      const n = (r() - 0.5) * 15 + ((x & 1) ^ (y & 1) ? 3 : -3);
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    g.putImageData(im, 0, 0);
  });
  const bump = canvasTexture(256, 256, (g, w) => {
    const r = mulberry(8);
    const im = g.createImageData(w, w);
    for (let y = 0, i = 0; y < w; y++) for (let x = 0; x < w; x++, i += 4) {
      const v = 128 + 46 * Math.sin((x / w) * Math.PI * 2 * 64) * (y & 2 ? 1 : 0.3) + 46 * Math.sin((y / w) * Math.PI * 2 * 64) * (x & 2 ? 1 : 0.3) + (r() - 0.5) * 50;
      im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
  }, false);
  map.anisotropy = 8;
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping; bump.repeat.set(14, 14); bump.anisotropy = 4;
  return { map, bump };
}

/** The dark arena behind the ropes, painted once: haze, light rig, out-of-focus crowd and lamps.
 * One textured quad instead of seventy blended sprites. Dithered, so the dark gradients never band. */
export function arenaTexture(): THREE.CanvasTexture {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#0a0a0e'); sky.addColorStop(0.4, '#17151a'); sky.addColorStop(0.72, '#0e0d11'); sky.addColorStop(1, '#070709');
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    const r = mulberry(7);
    const blob = (x: number, y: number, s: number, c: string, a: number, hard = 0.0) => {
      const q = g.createRadialGradient(x, y, 0, x, y, s);
      q.addColorStop(0, `rgba(${c},${a})`); if (hard) { q.addColorStop(hard, `rgba(${c},${a * 0.86})`); q.addColorStop(hard + 0.02, `rgba(${c},${a * 1.15})`); q.addColorStop(Math.min(0.99, hard + 0.07), `rgba(${c},0)`); }
      q.addColorStop(1, `rgba(${c},0)`); g.fillStyle = q; g.fillRect(x - s, y - s, s * 2, s * 2);
    };
    g.globalCompositeOperation = 'lighter';
    blob(w * 0.5, h * 0.2, w * 0.55, '120,84,40', 0.36);
    blob(w * 0.12, h * 0.42, w * 0.32, '36,52,92', 0.3); blob(w * 0.9, h * 0.4, w * 0.32, '36,52,92', 0.26);
    g.globalCompositeOperation = 'source-over';
    for (let row = 0; row < 7; row++) { // blurred heads, rows further away are smaller and dimmer
      const y = h * (0.5 + row * 0.052), s = 13 + row * 4.5;
      for (let x = -s; x < w + s; x += s * (1.25 + r() * 0.9)) {
        const l = 14 + row * 2 + r() * 20, tint = r();
        blob(x, y + r() * 8, s * 1.15, `${l + 9 * tint},${l + 4},${l + 6 * (1 - tint)}`, 0.85);
        blob(x, y + s * 1.5, s * 1.9, `${l * 0.7},${l * 0.65},${l * 0.8}`, 0.8);
      }
    }
    g.globalCompositeOperation = 'lighter';
    const cols = ['255,214,140', '255,236,205', '150,186,255', '255,200,90', '255,140,96'];
    for (let i = 0; i < 64; i++) { // lamps and phone screens as bokeh
      const top = r() < 0.5, x = r() * w, y = top ? h * (0.06 + r() * 0.3) : h * (0.42 + r() * 0.34);
      blob(x, y, (top ? 16 : 5) + r() * (top ? 26 : 12), cols[Math.floor(r() * cols.length)], (top ? 0.10 : 0.16) + r() * 0.22, 0.8);
    }
    g.globalCompositeOperation = 'source-over';
    const im = g.getImageData(0, 0, w, h), d = im.data;
    for (let i = 0; i < d.length; i += 4) { const n = (r() - 0.5) * 5; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(im, 0, 0);
  });
}
