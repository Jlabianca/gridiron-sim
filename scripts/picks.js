// Model picks: the 3 best player props in each game this week, with the story behind each one.
//
//   node scripts/picks.js site/data/model.json site/data/edges.json site/data/odds.json site/data/box site/data/picks.json
//
// Candidates are FanDuel's posted props priced in edges.json (model chance vs FanDuel's price).
// A pick needs the model at 52-80% and positive expected value (up to +40%; bigger gaps usually mean
// news the model hasn't caught, like an injury), priced no shorter than -300;
// the 3 with the best value go in, one per player and at most two of the same stat.
// Each pick carries his last 10 games against the line, how the opponent's defense has done
// against his position, FanDuel's alternate lines in the same direction, and a letter grade.
const fs = require("fs");
const path = require("path");
const [modelPath, edgesPath, oddsPath, boxDir, outPath] = process.argv.slice(2);
const model = JSON.parse(fs.readFileSync(modelPath));
const edges = fs.existsSync(edgesPath) ? JSON.parse(fs.readFileSync(edgesPath)) : { bets: [] };
const odds = fs.existsSync(oddsPath) ? JSON.parse(fs.readFileSync(oddsPath)) : { games: {} };
const season = model.season;
const box = fs.readdirSync(boxDir).filter((f) => f.startsWith(season + "_") && f.endsWith(".json"))
  .map((f) => JSON.parse(fs.readFileSync(path.join(boxDir, f)))).filter((g) => g.week <= 22).sort((a, b) => a.week - b.week);

const LABEL = { py: "Pass Yards", ry: "Rush Yards", recy: "Receiving Yards", rec: "Catches", td: "Touchdown" };
const UNIT = { py: "passing yards", ry: "rushing yards", recy: "receiving yards", rec: "catches", td: "touchdowns" };
const ALT_MKT = { py: "player_pass_yds_alternate", ry: "player_rush_yds_alternate", recy: "player_reception_yds_alternate", rec: "player_receptions_alternate" };
const statOf = (p, k) => (k === "td" ? p.rtd + p.rectd : p[k]);
const posOf = (p) => (p.pos === "FB" || p.pos === "HB" ? "RB" : p.pos);
const norm = (s) => String(s || "").toLowerCase().replace(/[.'’-]/g, "").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/\s+/g, " ").trim();
const dec = (am) => (am > 0 ? 1 + am / 100 : 1 + 100 / -am);

// game logs per player (this season), newest last
const logs = {};
for (const g of box) for (const p of g.players) {
  const opp = p.team === g.home ? g.away : g.home;
  (logs[p.id] = logs[p.id] || []).push({ week: g.week, opp, p });
}

// defense vs position: what each team allowed per game to QBs / RBs / WRs / TEs, ranked (1 = fewest)
const allowed = {};   // team -> pos -> stat -> [per-game totals]
for (const g of box) for (const def of [g.away, g.home]) {
  const sums = {};
  for (const p of g.players) {
    if (p.team === def) continue;
    const pos = posOf(p);
    if (!["QB", "RB", "WR", "TE"].includes(pos)) continue;
    const s = (sums[pos] = sums[pos] || { py: 0, ry: 0, recy: 0, rec: 0, td: 0 });
    s.py += p.py; s.ry += p.ry; s.recy += p.recy; s.rec += p.rec; s.td += p.rtd + p.rectd;
  }
  for (const pos of ["QB", "RB", "WR", "TE"]) for (const k of ["py", "ry", "recy", "rec", "td"]) {
    const t = ((allowed[def] = allowed[def] || {})[pos] = allowed[def][pos] || {});
    (t[k] = t[k] || []).push(sums[pos] ? sums[pos][k] : 0);
  }
}
const avg = (a) => (a && a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
function defense(team, pos, k) {
  const all = Object.keys(allowed).map((t) => [t, avg(((allowed[t] || {})[pos] || {})[k])]).sort((a, b) => a[1] - b[1]);
  const i = all.findIndex(([t]) => t === team);
  if (i < 0) return null;
  return { rank: i + 1, teams: all.length, per_game: +all[i][1].toFixed(1), league: +avg(all.map((x) => x[1])).toFixed(1) };
}

function grade(ev, p) {
  if (ev >= 0.15 && p >= 0.55) return "A+";
  if (ev >= 0.09) return "A";
  if (ev >= 0.05) return "B+";
  if (ev >= 0.02) return "B";
  return "C";
}

const target = model.target_week;
const games = model.schedule.filter((g) => g.week === target && g.home_score == null);
const out = { generated: new Date().toISOString(), season, week: target, games: [] };
let total = 0;
for (const g of games) {
  const gid = `${g.away}@${g.home}`;
  const og = (odds.games || {})[gid] || {};
  const alts = og.alts || {};
  const cands = edges.bets.filter((b) => b.kind === "prop" && b.game === gid && !b.out_in_model && b.price != null && b.p >= 0.52 && b.p <= 0.8 && b.ev > 0 && b.ev <= 0.4 && b.price >= -300)
    .sort((a, b) => b.ev - a.ev);
  const picks = [], seenP = new Set(), statN = {};
  for (const b of cands) {
    if (picks.length >= 3) break;
    if (seenP.has(b.pid) || (statN[b.stat] || 0) >= 2) continue;
    seenP.add(b.pid); statN[b.stat] = (statN[b.stat] || 0) + 1;
    const lg = (logs[b.pid] || []).slice(-10);
    const vals = lg.map((x) => statOf(x.p, b.stat));
    const hit = (v) => (b.side === "over" ? v > b.line : b.side === "under" ? v < b.line : v >= 1);
    const nHit = vals.filter(hit).length;
    const mean = vals.length ? avg(vals) : null;
    const team = b.team, opp = team === g.home ? g.away : g.home;
    const pos = b.pos === "FB" ? "RB" : b.pos;
    const def = defense(opp, pos, b.stat);
    // FanDuel's other lines in the same direction ("Over 5.5 catches +251")
    const altRows = ALT_MKT[b.stat] ? (alts[ALT_MKT[b.stat]] || []).filter((r) => norm(r[0]) === norm(b.player) && r[2] != null && r[1] === (b.side === "under" ? "Under" : "Over")) : [];
    const altLines = altRows.filter((r) => (b.side === "under" ? r[2] < b.line : r[2] > b.line)).sort((x, y) => (b.side === "under" ? y[2] - x[2] : x[2] - y[2]))
      .slice(0, 3).map(([, side, pt, price]) => ({ side, line: pt, price, hits: vals.filter((v) => (side === "Over" ? v > pt : v < pt)).length }));
    let why;
    if (b.stat === "td") {
      const tds = vals.reduce((a, v) => a + v, 0);
      why = `He's scored in ${nHit} of his last ${vals.length} games, with ${tds} touchdown${tds === 1 ? "" : "s"} in that stretch.`;
    } else if (vals.length) {
      why = `He's been ${b.side} this number in ${nHit} of his last ${vals.length} games and averaged ${mean.toFixed(1)} ${UNIT[b.stat]} across them.`;
      if ((b.side === "over") !== (mean > b.line)) why += ` The model still projects ${b.median} ${UNIT[b.stat]} this week.`;
    } else why = `The model projects ${b.median} ${UNIT[b.stat]} for him.`;
    picks.push({
      player: b.player, pid: b.pid, team, opp, pos, stat: b.stat, side: b.side, line: b.line, price: b.price, book: b.book,
      label: b.stat === "td" ? "Anytime Touchdown" : `${b.side === "over" ? "Over" : "Under"} ${b.line} ${LABEL[b.stat]}`,
      p: b.p, ev: b.ev, grade: grade(b.ev, b.p), projected: b.stat === "td" ? null : b.median, why,
      last10: lg.map((x, i) => ({ week: x.week, opp: x.opp, v: vals[i] })), hits: [nHit, vals.length],
      season_td_games: b.stat === "td" ? [(logs[b.pid] || []).filter((x) => statOf(x.p, "td") >= 1).length, (logs[b.pid] || []).length] : undefined,
      defense: def, alts: altLines,
    });
  }
  total += picks.length;
  out.games.push({ game: gid, away: g.away, home: g.home, date: g.date, time: g.time, picks, props_posted: (og.props || []).length > 0 });
}
fs.writeFileSync(outPath, JSON.stringify(out));
console.log(`picks: week ${target}, ${total} picks across ${out.games.filter((x) => x.picks.length).length} games`);
