// Pad placement + drawing for Virtual Pad Work (canvas, screen pixels).
import type { ComboResult } from '../engine/padSession';
import type { ComboToken } from '../engine/combos';
import { LM } from '../engine/landmarks';
import type { Landmark, Stance } from '../engine/types';
import type { Project } from './CameraStage';

export interface PadState { tokens: ComboToken[]; idx: number; hits: ComboResult['hits']; calledAt: number; flashUntil: number }

/** Where a punch should land, relative to the user's own head/torso as seen on screen. */
export function padPosition(tok: ComboToken, im: Landmark[], P: Project, stance: Stance) {
  const nose = P(im[LM.nose].x, im[LM.nose].y);
  const ls = P(im[LM.leftShoulder].x, im[LM.leftShoulder].y), rs = P(im[LM.rightShoulder].x, im[LM.rightShoulder].y);
  const lh = P(im[LM.leftHip].x, im[LM.leftHip].y), rh = P(im[LM.rightHip].x, im[LM.rightHip].y);
  const sw = Math.max(40, Math.hypot(ls.x - rs.x, ls.y - rs.y));
  const head = sw * 0.55;
  const lead = stance === 'orthodox' ? ls : rs, rear = stance === 'orthodox' ? rs : ls;
  const dirLead = Math.sign(lead.x - rear.x) || 1; // screen direction of the lead side
  const bodyY = (ls.y + rs.y + lh.y + rh.y) / 4 + sw * 0.15;
  if (tok.kind === 'defense') return { x: nose.x, y: nose.y, r: head * 0.7 };
  const lateral: Record<string, number> = { jab: 0.35, cross: -0.35, leadHook: 1.25, rearHook: -1.25, leadUppercut: 0.3, rearUppercut: -0.3 };
  const x = nose.x + dirLead * lateral[tok.base] * head;
  let y = nose.y;
  if (tok.base.includes('Uppercut')) y = nose.y + head * 0.9;
  if (tok.target === 'body') y = bodyY;
  return { x, y, r: head * 0.62 };
}

export function drawPads(ctx: CanvasRenderingContext2D, st: PadState | null, im: Landmark[] | null, P: Project, stance: Stance, now: number) {
  if (!st || !im) return;
  st.tokens.forEach((tok, i) => {
    if (i < st.idx && now > st.flashUntil) return; // hit pads disappear after the flash
    if (i > st.idx + 1) return; // show current + next
    const pos = padPosition(tok, im, P, stance);
    if (tok.kind === 'defense') {
      if (i !== st.idx) return;
      drawIncoming(ctx, tok.move, pos, now - st.calledAt);
      return;
    }
    const hit = st.hits[i];
    const cur = i === st.idx;
    const fill = hit === 'clean' ? '#22e07a' : hit ? '#ff3b3b' : cur ? '#ffd400' : 'rgba(255,255,255,.28)';
    const pulse = cur ? 1 + 0.06 * Math.sin(now / 90) : 0.8;
    ctx.save();
    ctx.globalAlpha = cur || hit ? 0.95 : 0.55;
    ctx.fillStyle = fill;
    ctx.strokeStyle = '#000'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(pos.x, pos.y, pos.r * pulse, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    ctx.beginPath(); ctx.arc(pos.x, pos.y, pos.r * pulse * 0.55, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = cur && !hit ? '#141100' : '#fff';
    ctx.font = `900 italic ${Math.round(pos.r * 0.95)}px -apple-system, "Arial Black", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`${tok.num}${tok.target === 'body' ? 'B' : ''}`, pos.x, pos.y + 2);
    ctx.restore();
  });
}

function drawIncoming(ctx: CanvasRenderingContext2D, move: string, head: { x: number; y: number; r: number }, age: number) {
  const k = Math.min(1, age / 550);
  // Glove comes from the side opposite to where the user should move (mirrored screen:
  // the user's left is the screen's left).
  const toLeft = move === 'slipLeft';
  const fromX = move === 'slipLeft' ? head.x + head.r * 6 : move === 'slipRight' ? head.x - head.r * 6 : head.x + head.r * 5;
  const x = fromX + (head.x - fromX) * k;
  const y = move === 'duck' || move === 'roll' ? head.y - head.r * 0.2 : head.y;
  ctx.save();
  ctx.fillStyle = '#ff3b3b'; ctx.strokeStyle = '#000'; ctx.lineWidth = 6;
  ctx.beginPath(); ctx.ellipse(x, y, head.r * 1.1, head.r * 0.9, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = `900 italic ${Math.round(head.r * 0.9)}px -apple-system, "Arial Black", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const arrow = move === 'slipLeft' ? '←' : move === 'slipRight' ? '→' : move === 'pullBack' ? '↑' : '↓';
  ctx.fillText(arrow, head.x + (toLeft ? -1 : move === 'slipRight' ? 1 : 0) * head.r * 2.2, head.y + (move === 'duck' || move === 'roll' ? head.r * 2 : 0));
  ctx.restore();
}
