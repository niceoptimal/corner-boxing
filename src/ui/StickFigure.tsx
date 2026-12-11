// Animated stick-figure demo built from the engine's synthetic pose library (no copyrighted media).
import { useEffect, useRef } from 'react';
import { BONES, LM } from '../engine/landmarks';
import { blend, guardPose, punchTarget, punchVia, type Pose, type PunchKind } from '../engine/synthPose';
import type { Vec3 } from '../engine/types';

export type DemoMove = PunchKind | 'jabBody' | 'crossBody' | 'leadHookBody' | 'rearHookBody'
  | 'guard' | 'slipLeft' | 'slipRight' | 'roll' | 'duck' | 'pullBack' | 'pivot' | 'stepBack';

function headOffset(p: Pose, o: Vec3, shoulders = 0.5): Pose {
  const out: Pose = { ...p };
  for (let i = 0; i <= 10; i++) out[i] = { x: p[i].x + o.x, y: p[i].y + o.y, z: p[i].z + o.z };
  for (const i of [LM.leftShoulder, LM.rightShoulder, LM.leftElbow, LM.rightElbow, LM.leftWrist, LM.rightWrist])
    out[i] = { x: p[i].x + o.x * shoulders * (i > 12 ? 1.6 : 1), y: p[i].y + o.y * shoulders * (i > 12 ? 1.6 : 1), z: p[i].z };
  return out;
}

/** Key poses for a move: [guard, ...waypoints, target]. */
export function demoKeys(move: DemoMove, southpaw = false): Pose[] {
  const g = guardPose();
  let keys: Pose[];
  switch (move) {
    case 'guard': keys = [g, g]; break;
    case 'slipLeft': keys = [g, headOffset(g, { x: 0.16, y: 0.05, z: 0 })]; break;
    case 'slipRight': keys = [g, headOffset(g, { x: -0.16, y: 0.05, z: 0 })]; break;
    case 'duck': keys = [g, headOffset(g, { x: 0, y: 0.2, z: 0 }, 0.9)]; break;
    case 'roll': keys = [g, headOffset(g, { x: 0.12, y: 0.12, z: 0 }, 0.8), headOffset(g, { x: 0, y: 0.2, z: 0 }, 0.9), headOffset(g, { x: -0.12, y: 0.1, z: 0 }, 0.8)]; break;
    case 'pullBack': keys = [g, headOffset(g, { x: 0, y: -0.02, z: 0.12 })]; break;
    case 'pivot': { const p = { ...g }; p[LM.rightAnkle] = { x: 0.05, y: 0.85, z: 0.25 }; p[LM.rightKnee] = { x: -0.04, y: 0.42, z: 0.12 }; keys = [g, p]; break; }
    case 'stepBack': { const p: Pose = {}; for (const k of Object.keys(g)) p[+k] = { ...g[+k], y: g[+k].y, z: g[+k].z + 0.2 }; keys = [g, p]; break; }
    default: {
      const body = move.endsWith('Body');
      const kind = (body ? move.slice(0, -4) : move) as PunchKind;
      const via = punchVia(kind);
      keys = via ? [g, { ...g, ...via } as Pose, punchTarget(kind, body)] : [g, punchTarget(kind, body)];
    }
  }
  if (southpaw) {
    // mirror left/right: swap landmark sides and negate x
    keys = keys.map((p) => {
      const out: Pose = {};
      for (const [k, v] of Object.entries(p)) {
        const i = +k;
        const sw = i >= 11 && i <= 32 ? (i % 2 ? i + 1 : i - 1) : i === 7 ? 8 : i === 8 ? 7 : i;
        out[sw] = { ...v, x: -v.x };
      }
      return out;
    });
  }
  return keys;
}

export function StickFigure({ moves, southpaw = false, size = 260, speed = 1 }: { moves: DemoMove[]; southpaw?: boolean; size?: number; speed?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    cv.width = size * dpr; cv.height = size * 1.25 * dpr;
    ctx.scale(dpr, dpr);
    const seq = moves.map((m) => demoKeys(m, southpaw));
    let raf = 0;
    const start = performance.now();
    const perMove = 1300 / speed;
    const total = perMove * seq.length + 600;
    const draw = (now: number) => {
      const t = (now - start) % total;
      const mi = Math.min(seq.length - 1, Math.floor(t / perMove));
      const lt = (t - mi * perMove) / perMove; // 0..1 within a move
      const keys = seq[mi];
      // out over 45%, hold 15%, back over 40%
      let pose: Pose;
      const n = keys.length - 1;
      if (lt < 0.45) { const s = (lt / 0.45) * n; const i = Math.min(n - 1, Math.floor(s)); pose = blend(keys[i], keys[i + 1], ease(s - i)); }
      else if (lt < 0.6) pose = keys[n];
      else pose = blend(keys[n], keys[0], ease(Math.min(1, (lt - 0.6) / 0.35)));
      ctx.clearRect(0, 0, size, size * 1.25);
      // Mirror like a mirror: the viewer sees the figure as in their own front-camera preview.
      // 3/4 view so punches toward the camera are visible as extension.
      const P = (v: Vec3) => ({ x: size / 2 - (v.x * 0.82 + v.z * 0.57) * size * 1.15, y: size * 0.55 + v.y * size * 0.68 });
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#3a3a42'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(10, P({ x: 0, y: 0.9, z: 0 }).y + 6); ctx.lineTo(size - 10, P({ x: 0, y: 0.9, z: 0 }).y + 6); ctx.stroke();
      for (const [a, b] of BONES) {
        if (!pose[a] || !pose[b]) continue;
        const arm = [13, 14, 15, 16].includes(a) || [13, 14, 15, 16].includes(b);
        ctx.strokeStyle = arm ? '#ffd400' : '#f5f5f0';
        ctx.lineWidth = arm ? 7 : 6;
        const pa = P(pose[a]), pb = P(pose[b]);
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
      }
      const head = P(pose[LM.nose]);
      ctx.fillStyle = '#f5f5f0'; ctx.beginPath(); ctx.arc(head.x, head.y - 4, size * 0.055, 0, Math.PI * 2); ctx.fill();
      for (const w of [LM.leftWrist, LM.rightWrist]) { const p = P(pose[w]); ctx.fillStyle = '#ff3b3b'; ctx.beginPath(); ctx.arc(p.x, p.y, size * 0.035, 0, Math.PI * 2); ctx.fill(); }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [moves, southpaw, size, speed]);
  return <canvas ref={ref} style={{ width: size, height: size * 1.25, display: 'block', margin: '0 auto' }} />;
}

const ease = (t: number) => t * t * (3 - 2 * t);
