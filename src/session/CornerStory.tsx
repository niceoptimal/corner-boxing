// What the corner man had you work on: after the session, and later in the history.
import type { CornerNote } from './cornerMan';

const VERDICT: Record<CornerNote['verdict'], [string, string]> = { first: ['your corner’s first pick', ''], better: ['better', 'good'], same: ['no change', ''], worse: ['worse', 'bad'], unclear: ['too little to tell', ''] };
/** What the corner man had you work on, and how it went round by round. */
export function CornerStory({ notes }: { notes: CornerNote[] }) {
  const groups: { key: string; block: string; title: string; notes: CornerNote[] }[] = [];
  for (const n of notes) { const k = `${n.block}|${n.title}`, g = groups.find((x) => x.key === k); if (g) g.notes.push(n); else groups.push({ key: k, block: n.block, title: n.title, notes: [n] }); }
  const blocks = new Set(groups.map((g) => g.block)).size;
  return (
    <div className="card" style={{ marginTop: 10 }}>
      <div className="eyebrow" style={{ marginBottom: 6 }}>From your corner</div>
      {groups.map((g) => {
        const last = g.notes[g.notes.length - 1], [word, tone] = VERDICT[last.verdict];
        return (
          <div key={g.key} className="history-row">
            <span className="grow"><b style={{ fontWeight: 600, display: 'block' }}>{g.title}</b><span className="small muted">{blocks > 1 ? `${g.block}, ` : ''}{g.notes.map((n) => `round ${n.round}: ${n.n}×`).join(', ')}</span></span>
            <span className={`chip ${tone}`}>{g.notes.length === 1 && last.verdict === 'first' ? 'to work on' : word}</span>
          </div>
        );
      })}
    </div>
  );
}
