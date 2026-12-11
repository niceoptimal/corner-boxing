// Tiny k-nearest-neighbours classifier over punch trajectory features.
// Trained from the user's calibration samples; used on top of the rules.

export interface KnnResult { label: string; probs: Record<string, number>; nearestDist: number }

export class Knn {
  private X: number[][] = [];
  private y: string[] = [];
  private mean: number[] = [];
  private std: number[] = [];
  constructor(private k = 5) {}

  fit(samples: Record<string, number[][]>) {
    this.X = []; this.y = [];
    for (const [label, rows] of Object.entries(samples)) for (const r of rows) { this.X.push(r); this.y.push(label); }
    if (!this.X.length) return;
    const d = this.X[0].length;
    this.mean = Array(d).fill(0); this.std = Array(d).fill(0);
    for (const r of this.X) r.forEach((v, i) => (this.mean[i] += v / this.X.length));
    for (const r of this.X) r.forEach((v, i) => (this.std[i] += (v - this.mean[i]) ** 2 / this.X.length));
    this.std = this.std.map((s) => Math.sqrt(s) || 1);
    this.X = this.X.map((r) => this.norm(r));
  }

  get size() { return this.X.length; }
  get labels() { return [...new Set(this.y)]; }

  private norm(r: number[]) { return r.map((v, i) => (v - this.mean[i]) / this.std[i]); }

  predict(features: number[]): KnnResult | null {
    if (this.X.length < 6 || this.labels.length < 2) return null;
    const q = this.norm(features);
    const ds = this.X.map((r, i) => ({ d: Math.sqrt(r.reduce((s, v, j) => s + (v - q[j]) ** 2, 0)), label: this.y[i] }));
    ds.sort((a, b) => a.d - b.d);
    const top = ds.slice(0, Math.min(this.k, ds.length));
    const probs: Record<string, number> = {};
    let total = 0;
    for (const n of top) { const w = 1 / (n.d + 0.25); probs[n.label] = (probs[n.label] ?? 0) + w; total += w; }
    for (const l of Object.keys(probs)) probs[l] /= total;
    const label = Object.entries(probs).sort((a, b) => b[1] - a[1])[0][0];
    return { label, probs, nearestDist: top[0].d };
  }
}
