// Make the simulated league match this season's real averages per team: plays, pass attempts,
// passing yards, rushing yards and points. Each has its own dial in model.league.
// Usage: node scripts/calibrate.js site/data/model.json
const fs = require("fs");
const Sim = require("../site/js/sim.js");
const path = process.argv[2] || "site/data/model.json";
const model = JSON.parse(fs.readFileSync(path));
const L = model.league, teams = Object.keys(model.teams);
const GAMES = 2400;
function run() {
  const t = { plays: 0, pts: 0, pa: 0, py: 0, ry: 0 };
  let k = 0;
  for (let i = 0; i < GAMES; i++) {
    const a = teams[i % teams.length], h = teams[(i * 7 + 3 + Math.floor(i / teams.length)) % teams.length];
    if (a === h) continue;
    const r = Sim.simulateGame(model, { away: a, home: h, seed: 1000 + i });
    t.plays += r.tstats.away.plays + r.tstats.home.plays; t.pts += r.score.away + r.score.home; k += 2;
    for (const id in r.box) { const b = r.box[id]; t.pa += b.pa; t.py += b.py; t.ry += b.ry; }
  }
  for (const x in t) t[x] /= k;
  return t;
}
const T = { plays: L.target_plays_per_team, pts: L.target_pts_per_team, pa: L.target_pass_att, py: L.target_pass_yds, ry: L.target_rush_yds };
const tol = { plays: 0.3, pts: 0.3, pa: 0.3, py: 2, ry: 1.5 };
Object.assign(L, { clock_scale: L.clock_scale || 1, pass_scale: 1, rush_scale: 1, rz_scale: 1, pass_lean: 0 });
const lim = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
for (let it = 0; it < 14; it++) {
  const s = run();
  console.log(`calibrate ${it}: ` + Object.keys(T).map((k) => `${k} ${s[k].toFixed(1)}/${T[k].toFixed(1)}`).join("  "));
  if (Object.keys(T).every((k) => Math.abs(s[k] - T[k]) < tol[k])) break;
  L.clock_scale = lim(L.clock_scale * Math.pow(s.plays / T.plays, 1.4), 0.7, 1.5);
  L.pass_lean = lim(L.pass_lean + 0.06 * (T.pa - s.pa), -0.6, 0.6);
  L.pass_scale = lim(L.pass_scale * Math.pow(T.py / s.py, 0.9), 0.75, 1.35);
  L.rush_scale = lim(L.rush_scale * Math.pow(T.ry / s.ry, 0.9), 0.75, 1.35);
  L.rz_scale = lim(L.rz_scale * Math.pow(T.pts / s.pts, 0.9), 0.5, 1.5);
}
for (const k of ["clock_scale", "pass_scale", "rush_scale", "rz_scale", "pass_lean"]) L[k] = +L[k].toFixed(4);
fs.writeFileSync(path, JSON.stringify(model));
