// NFL standings and tiebreakers: the league's published order, used by season.js and playoffs.js.
//   Division: head-to-head, division record, common games, conference record, strength of victory, strength of schedule.
//   Wild card (and seeding division winners): best team of each division first, then head-to-head (a sweep when 3+),
//   conference record, common games (minimum 4), strength of victory, strength of schedule.
//   Whenever a step knocks out a team, the rest start over at step 1.
// The league's last steps (points rankings, net points, coin toss) are decided by `last`, a score per team.
const DIV = {
  "AFC East": ["BUF", "MIA", "NE", "NYJ"], "AFC North": ["BAL", "CIN", "CLE", "PIT"], "AFC South": ["HOU", "IND", "JAX", "TEN"], "AFC West": ["DEN", "KC", "LV", "LAC"],
  "NFC East": ["DAL", "NYG", "PHI", "WAS"], "NFC North": ["CHI", "DET", "GB", "MIN"], "NFC South": ["ATL", "CAR", "NO", "TB"], "NFC West": ["ARI", "LA", "SF", "SEA"],
};
const DIVS = Object.keys(DIV), TEAMS = DIVS.flatMap((d) => DIV[d]);   // index: division = i >> 2, conference = i >> 4
const IDX = Object.fromEntries(TEAMS.map((t, i) => [t, i]));
const N = 32, EPS = 1e-9;

class Standings {
  constructor() {
    this.hp = new Int8Array(N * N);   // half points a took off b (win 2, tie 1)
    this.gp = new Int8Array(N * N);   // games a played against b
    this.win = new Int8Array(N * N);  // a's wins over b
    this.H = new Int16Array(N); this.G = new Int16Array(N);     // overall
    this.dH = new Int16Array(N); this.dG = new Int16Array(N);   // division
    this.cH = new Int16Array(N); this.cG = new Int16Array(N);   // conference
    this.last = new Float64Array(N);
    this.onDeep = null;               // called with the tied teams when a tie reaches strength of victory
  }
  // res: 2 home win, 1 tie, 0 away win; s = 1 to add, -1 to take back
  add(h, a, res, s = 1) {
    const x = res * s, y = (2 - res) * s, ha = h * N + a, ah = a * N + h;
    this.hp[ha] += x; this.hp[ah] += y; this.gp[ha] += s; this.gp[ah] += s;
    if (res === 2) this.win[ha] += s; else if (res === 0) this.win[ah] += s;
    this.H[h] += x; this.H[a] += y; this.G[h] += s; this.G[a] += s;
    if (h >> 4 === a >> 4) {
      this.cH[h] += x; this.cH[a] += y; this.cG[h] += s; this.cG[a] += s;
      if (h >> 2 === a >> 2) { this.dH[h] += x; this.dH[a] += y; this.dG[h] += s; this.dG[a] += s; }
    }
  }
  pct(t) { return this.G[t] ? this.H[t] / (2 * this.G[t]) : 0; }
  // strength of victory: combined win % of the teams beaten; strength of schedule: of everyone played
  sov(t) { let h = 0, g = 0; for (let o = 0; o < N; o++) { const k = this.win[t * N + o]; if (k) { h += k * this.H[o]; g += k * this.G[o]; } } return g ? h / (2 * g) : 0; }
  sos(t) { let h = 0, g = 0; for (let o = 0; o < N; o++) { const k = this.gp[t * N + o]; if (k) { h += k * this.H[o]; g += k * this.G[o]; } } return g ? h / (2 * g) : 0; }
  _h2h(grp) {
    return grp.map((t) => { let h = 0, g = 0; for (const o of grp) if (o !== t) { h += this.hp[t * N + o]; g += this.gp[t * N + o]; } return g ? h / (2 * g) : 0.5; });
  }
  _common(grp, min) {
    const out = [];
    for (const t of grp) {
      let h = 0, g = 0;
      for (let o = 0; o < N; o++) {
        let all = true; for (const x of grp) if (!this.gp[x * N + o]) { all = false; break; }
        if (all) { h += this.hp[t * N + o]; g += this.gp[t * N + o]; }
      }
      if (g < Math.max(min, 1)) return null;
      out.push(h / (2 * g));
    }
    return out;
  }
  // best team of a tied group
  best(grp, inDiv) {
    for (;;) {
      if (grp.length === 1) return grp[0];
      let next = null;
      const cut = (v) => { if (!v) return false; let m = -1; for (const x of v) if (x > m) m = x; const k = grp.filter((_, i) => v[i] > m - EPS); if (k.length < grp.length) { next = k; return true; } return false; };
      const rec = (H, G) => grp.map((t) => (G[t] ? H[t] / (2 * G[t]) : 0));
      if (inDiv) {
        if (cut(this._h2h(grp)) || cut(rec(this.dH, this.dG)) || cut(this._common(grp, 1)) || cut(rec(this.cH, this.cG))) { grp = next; continue; }
      } else {
        if (grp.length === 2) { if (cut(this._h2h(grp))) { grp = next; continue; } }
        else {
          // sweep: beat every other tied team, or lost to every one
          let sw = -1, lost = -1;
          for (const t of grp) {
            let w = true, l = true;
            for (const o of grp) if (o !== t) { const g = this.gp[t * N + o], h = this.hp[t * N + o]; if (!g || h !== 2 * g) w = false; if (!g || h !== 0) l = false; }
            if (w) sw = t; if (l) lost = t;
          }
          if (sw >= 0) return sw;
          if (lost >= 0) { grp = grp.filter((t) => t !== lost); continue; }
        }
        if (cut(rec(this.cH, this.cG)) || cut(this._common(grp, 4))) { grp = next; continue; }
      }
      if (this.onDeep) this.onDeep(grp);
      if (cut(grp.map((t) => this.sov(t))) || cut(grp.map((t) => this.sos(t)))) { grp = next; continue; }
      let b = grp[0]; for (const t of grp) if (this.last[t] > this.last[b]) b = t;
      return b;
    }
  }
  _top(list) { let m = -1; const out = []; for (const t of list) { const p = this.pct(t); if (p > m + EPS) { m = p; out.length = 0; out.push(t); } else if (p > m - EPS) out.push(t); } return out; }
  // division order, best first (n = how many places are needed)
  division(d, n = 4) {
    let left = [d * 4, d * 4 + 1, d * 4 + 2, d * 4 + 3]; const out = [];
    while (out.length < n) { const b = this.best(this._top(left), true); out.push(b); left = left.filter((t) => t !== b); }
    return out;
  }
  // best of a list that may hold several teams of a division
  _wild(list) {
    const top = this._top(list); if (top.length === 1) return top[0];
    const reps = [];
    for (let d = top[0] >> 2; d < 8; d++) { const g = top.filter((t) => t >> 2 === d); if (g.length) reps.push(g.length === 1 ? g[0] : this.best(g, true)); }
    return this.best(reps, false);
  }
  // seeds of a conference (0 AFC, 1 NFC), n places
  seeds(conf, n = 7) {
    const win = [0, 1, 2, 3].map((k) => this.division(conf * 4 + k, 1)[0]), out = [];
    let left = win.slice();
    while (left.length) { const b = this.best(this._top(left), false); out.push(b); left = left.filter((t) => t !== b); }
    left = []; for (let t = conf * 16; t < conf * 16 + 16; t++) if (!win.includes(t)) left.push(t);
    while (out.length < n) { const b = this._wild(left); out.push(b); left = left.filter((t) => t !== b); }
    return out;
  }
}
module.exports = { DIV, DIVS, TEAMS, IDX, N, Standings };
