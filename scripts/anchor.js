// Nudge each upcoming game's simulation toward the betting line.
//
//   node scripts/anchor.js site/data/model.json [--odds site/data/odds.json] [--weight 0.7] [--all]
//
// Backtests on 2025 and 2026 show the line predicts margins and totals better than the ratings
// alone, and a mix beats both on most measures. For each game with a posted spread and total this
// finds one yardage factor per offense so the simulated score lands on
//   weight x market + (1 - weight) x model.
// Stored in model.anchor["AWAY@HOME"] and applied by sim.js everywhere that game is simulated.
// (--all: include finished games of the target week, for backtests.)
const fs = require("fs");
const Sim = require("../site/js/sim.js");
const args = process.argv.slice(2), path = args[0];
const wi = args.indexOf("--weight"), W = wi >= 0 ? +args[wi + 1] : 0.7, all = args.includes("--all");
const model = JSON.parse(fs.readFileSync(path));
const oi = args.indexOf("--odds"), oddsPath = oi >= 0 ? args[oi + 1] : null;
const odds = oddsPath && fs.existsSync(oddsPath) ? JSON.parse(fs.readFileSync(oddsPath)).games || {} : {};
const N = 1200;
model.anchor = {};
let n = 0, moved = 0;
for (const g of model.schedule) {
  if (all ? g.week !== model.target_week : g.home_score != null || g.week < model.target_week || g.week > model.target_week + 1) continue;
  // FanDuel's current line when we have it, otherwise the schedule's
  const key = g.away + "@" + g.home, o = odds[key] || {};
  const spread = o.spread_home != null ? -o.spread_home : g.spread, line = o.total != null ? o.total : g.total;
  if (spread == null || line == null) continue;
  const f = (model.anchor[key] = { away: 1, home: 1 });
  const weather = (g.weather && g.weather.features) || null;
  const score = (seed) => {
    let a = 0, h = 0;
    for (let i = 0; i < N; i++) { const r = Sim.simulateGame(model, { away: g.away, home: g.home, seed: seed + i * 7919, weather }); a += r.score.away; h += r.score.home; }
    return { away: a / N, home: h / N };
  };
  const base = score(11);
  const goal = { home: W * (line + spread) / 2 + (1 - W) * base.home, away: W * (line - spread) / 2 + (1 - W) * base.away };
  let s = base;
  for (let it = 0; it < 4; it++) {
    for (const k of ["away", "home"]) f[k] = Math.max(0.75, Math.min(1.3, f[k] * Math.pow(Math.max(goal[k], 3) / s[k], 0.55)));
    s = score(11);
    if (Math.abs(s.away - goal.away) < 0.3 && Math.abs(s.home - goal.home) < 0.3) break;
  }
  f.away = +f.away.toFixed(4); f.home = +f.home.toFixed(4);
  f.model = { margin: +(base.home - base.away).toFixed(1), total: +(base.home + base.away).toFixed(1) };
  n++; moved += Math.abs(s.home - s.away - base.home + base.away);
}
fs.writeFileSync(path, JSON.stringify(model));
console.log(`anchor: ${n} games, weight ${W}, average margin move ${n ? (moved / n).toFixed(1) : 0} points`);
