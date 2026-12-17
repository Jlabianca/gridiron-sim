// "Both sides agree": for every game this week, find lines where the player (or team) has hit it
// 75%+ of the time this season AND the opponent's defense has allowed it 75%+ of the time.
// Player lines are compared by role: a WR2 against what each defense allowed to WR2s.
//
//   node scripts/agree.js site/data/model.json site/data/odds.json site/data/box site/data/agree.json [sims]
//
// Lines, most realistic first:
//   1. sportsbook lines posted for the game (The Odds API: spreads, totals, main player props)
//   2. an estimated main line (where a book would set the over/under: the middle of the model's
//      projection and the player's recent games), when nothing is posted yet
//   3. alternate "X+" ladders that match what FanDuel/DraftKings actually offer (40+ rush + rec, not 25+)
// Every line gets an estimated price: half the model's chance, half the recent hit rate (books lean
// heavily on recent form, so the model alone runs too long on steady players). Lines estimated at
// 83% or more (about -500 or shorter), or posted at -500 or shorter, are dropped as heavy favorites.
const fs = require("fs");
const path = require("path");
const Sim = require("../site/js/sim.js");
const [modelPath, oddsPath, boxDir, outPath, nArg] = process.argv.slice(2);
const N = +nArg || 2000;
const HIT = 0.75, MIN_N = 5, HEAVY = 0.83, POSTED_HEAVY = -500, ONE_SIDE_N = 8, RECENT = 8;
const ONE_SIDE_HI = 0.8, ONE_SIDE_LO = 0.4;

const model = JSON.parse(fs.readFileSync(modelPath));
const odds = fs.existsSync(oddsPath) ? JSON.parse(fs.readFileSync(oddsPath)) : { games: {} };
const season = model.season;
const files = fs.readdirSync(boxDir).filter((f) => f.startsWith(season + "_") && f.endsWith(".json"));
const box = files.map((f) => JSON.parse(fs.readFileSync(path.join(boxDir, f)))).sort((a, b) => a.week - b.week);

// periods: index into the linescore (4 = overtime, which counts toward the 2nd half but not the 4th quarter)
const PER = { h1: [0, 1], h2: [2, 3, 4], q1: [0], q2: [1], q3: [2], q4: [3] };
const PER_NAME = { h1: "1st Half", h2: "2nd Half", q1: "1st Quarter", q2: "2nd Quarter", q3: "3rd Quarter", q4: "4th Quarter" };
const PER_SHORT = { h1: "1H", h2: "2H", q1: "Q1", q2: "Q2", q3: "Q3", q4: "Q4" };
const sumIdx = (arr, idx) => idx.reduce((a, i) => a + ((arr || [])[i] || 0), 0);

// ---------- team game logs ----------
const teamLog = {}; // team -> [{week, opp, v:{metric:value}}]
for (const g of box) {
  const winner = g.home_score > g.away_score ? g.home : g.away_score > g.home_score ? g.away : null;
  const last = g.scoring.length ? g.scoring[g.scoring.length - 1].team : null;
  for (const [t, o, side, oside] of [[g.away, g.home, "away", "home"], [g.home, g.away, "home", "away"]]) {
    const ls = g.linescore[side], ols = g.linescore[oside];
    const pts = g[side + "_score"], opp = g[oside + "_score"];
    const fd = (g.first_drive || {})[t] || {};
    const v = {
      pts, opp, margin: pts - opp, tot: pts + opp,
      h1: (ls[0] || 0) + (ls[1] || 0), h2: pts - (ls[0] || 0) - (ls[1] || 0), q1: ls[0] || 0,
      first: g.scoring.length ? +(g.scoring[0].team === t) : 0,
      q1score: +((ls[0] || 0) > 0),
      fd20: +!!fd.play20, fdp20: +!!fd.pass20, fdscore: +!!fd.score,
      lastwins: winner && last ? +(last === winner) : 0,
    };
    for (const per in PER) {
      const a = sumIdx(ls, PER[per]), b = sumIdx(ols, PER[per]);
      v["t_" + per] = a; v["g_" + per] = a + b; v["m_" + per] = a - b;
    }
    (teamLog[t] = teamLog[t] || []).push({ week: g.week, opp: o, v, gid: g.game_id });
  }
}

// ---------- player game logs with roles ----------
// role in each game: QB1 by attempts, RB1-2 by carries + targets, WR1-3 and TE1-2 by targets
const ROLE_N = { QB: 1, RB: 2, WR: 3, TE: 2 };
const posOf = (p) => (p.pos === "FB" || p.pos === "HB" ? "RB" : p.pos);
const playerLog = {}; // id -> [{week, team, opp, role, s}]
const roleLog = {};   // team -> week -> role -> stats   (what that offense's role player did)
for (const g of box) {
  for (const t of [g.away, g.home]) {
    const opp = t === g.away ? g.home : g.away;
    const mine = g.players.filter((p) => p.team === t);
    const roles = {};
    for (const pos in ROLE_N) {
      const score = pos === "QB" ? (p) => p.pa + p.sk : pos === "RB" ? (p) => p.ra + p.tg : (p) => p.tg + p.recy / 100;
      mine.filter((p) => posOf(p) === pos && score(p) > 0).sort((a, b) => score(b) - score(a))
        .slice(0, ROLE_N[pos]).forEach((p, i) => (roles[p.id] = pos + (i + 1)));
    }
    roleLog[t] = roleLog[t] || {};
    const byRole = (roleLog[t][g.week] = {});
    for (const p of mine) {
      const s = { pa: p.pa, pc: p.pc, py: p.py, ptd: p.ptd, ra: p.ra, ry: p.ry, rec: p.rec, recy: p.recy,
        rry: p.ry + p.recy, td: +(p.rtd + p.rectd > 0), q: p.q || null };
      const role = roles[p.id] || null;
      if (role) byRole[role] = s;
      if (p.pa + p.ra + p.tg > 0) (playerLog[p.id] = playerLog[p.id] || []).push({ week: g.week, team: t, opp, role, s, pos: posOf(p) });
    }
  }
}
// a player's role now: rank his average usage (last 6 games with this team) among the team's
// active players at his position, so an injured WR1 moves everyone up a spot
const USAGE = { QB: (s) => s.pa, RB: (s) => s.ra + s.rec * 1.5, WR: (s) => s.rec * 3 + s.recy / 10, TE: (s) => s.rec * 3 + s.recy / 10 };
function rolesFor(team) {
  const by = {};
  for (const p of model.teams[team].players) {
    if (p.out || p.gone) continue;
    const lg = (playerLog[p.id] || []);
    const withTeam = lg.filter((x) => x.team === team);
    const recent = (withTeam.length >= 2 ? withTeam : lg).slice(-6);
    if (!recent.length) continue;
    const pos = recent[recent.length - 1].pos;
    if (!USAGE[pos]) continue;
    const u = recent.reduce((a, x) => a + USAGE[pos](x.s), 0) / recent.length;
    (by[pos] = by[pos] || []).push([p.id, u]);
  }
  const roles = {};
  for (const pos in by) by[pos].sort((a, b) => b[1] - a[1]).slice(0, ROLE_N[pos]).forEach(([id], i) => (roles[id] = pos + (i + 1)));
  return roles;
}

// ---------- line families ----------
const range = (a, b, s) => { const r = []; for (let x = a; x <= b + 1e-9; x += s) r.push(+x.toFixed(1)); return r; };
// alternate ladders as books list them ("X+"); floors match the lowest rung FanDuel/DraftKings offer
const PSTAT = {
  py: { label: "Passing Yards", ladder: [175, 200, 225, 250, 275, 300, 325, 350], roles: ["QB"] },
  pa: { label: "Pass Attempts", ladder: [], roles: ["QB"] },
  pc: { label: "Pass Completions", ladder: [], roles: ["QB"] },
  ptd: { label: "Passing TDs", ladder: [2, 3, 4], roles: ["QB"], intLine: true },
  ry: { label: "Rushing Yards", ladder: [25, 40, 50, 60, 70, 80, 90, 100, 125, 150], roles: ["QB", "RB"] },
  ra: { label: "Rush Attempts", ladder: [], roles: ["RB"] },
  rec: { label: "Receptions", ladder: [2, 3, 4, 5, 6, 7, 8, 9, 10], roles: ["RB", "WR", "TE"] },
  recy: { label: "Receiving Yards", ladder: [25, 40, 50, 60, 70, 80, 90, 100, 125, 150], roles: ["RB", "WR", "TE"] },
  rry: { label: "Rush + Rec Yards", ladder: [40, 50, 60, 70, 80, 90, 100, 125, 150], roles: ["RB"] },
  td: { label: "Anytime TD", ladder: [1], roles: ["RB", "WR", "TE"], binary: true },
};
const ALT_MKT = { py: "player_pass_yds_alternate", ry: "player_rush_yds_alternate", recy: "player_reception_yds_alternate", rec: "player_receptions_alternate",
  rry: "player_rush_reception_yds_alternate", ptd: "player_pass_tds_alternate" };
const MAIN_MKT = { pa: "player_pass_attempts", pc: "player_pass_completions", ra: "player_rush_attempts" };
const ODDS_STAT = { player_pass_yds: "py", player_rush_yds: "ry", player_reception_yds: "recy", player_receptions: "rec", player_anytime_td: "td" };
// team lines: [key, metric, period label, ladder, direction(s)]
// team totals: alternate lines exist for the full game; halves and quarters only get a main line
const TSTAT = [
  { key: "pts", label: "Team Total Points", alt: true },
];
const BIN = [
  { key: "first", label: "Scores First", period: "game" },
  { key: "q1score", label: "Scores in the 1st Quarter", period: "Q1" },
  { key: "fd20", label: "1st Drive - 20+ Yard Play", period: "drive1" },
  { key: "fdp20", label: "1st Drive - 20+ Yard Passing Play", period: "drive1" },
  { key: "fdscore", label: "Scores on 1st Drive", period: "drive1" },
  { key: "lastwins", label: "Will the Team That Scores Last Win the Game?", period: "game", game: true },
];

const dedupe = (arr, key) => { const seen = new Set(); return arr.filter((r) => { const k = key(r); if (seen.has(k)) return false; seen.add(k); return true; }); };
const implied = (am) => (am < 0 ? -am / (-am + 100) : 100 / (am + 100));
const FD = "FanDuel";
const fmtLine = (x) => (Number.isInteger(x) ? x + ".0" : "" + x);
const sgn = (x) => (x > 0 ? "+" + x : "" + x);
const count = (vals, f) => [vals.filter(f).length, vals.length];
const rate = (c) => (c[1] ? c[0] / c[1] : 0);
const norm = (s) => String(s || "").toLowerCase().replace(/[.'’-]/g, "").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/\s+/g, " ").trim();

// share of a team's points scored in each period, from every team-game this season; used to turn the
// simulated final scores into rough period scores (only to drop heavy favorites, never shown)
const SHARES = [];
for (const t in teamLog) for (const x of teamLog[t]) if (x.v.pts > 0) {
  const sh = { h1: x.v.h1 / x.v.pts, h2: x.v.h2 / x.v.pts, q1: x.v.q1 / x.v.pts };
  for (const per in PER) sh["t_" + per] = x.v["t_" + per] / x.v.pts;
  SHARES.push(sh);
}
// how a player's game splits across periods (from every player-game with a real workload), used to
// turn simulated game totals into rough period numbers
const PSTATS_Q = { ry: "Rushing Yards", recy: "Receiving Yards", rec: "Receptions" };
const FRAC = {};
for (const k in PSTATS_Q) {
  FRAC[k] = [];
  for (const id in playerLog) for (const x of playerLog[id]) {
    const tot = x.s[k], q = x.s.q && x.s.q[k];
    if (!q || tot < (k === "rec" ? 3 : 30)) continue;
    const f = {};
    for (const per in PER) f[per] = sumIdx(q, PER[per]) / tot;
    FRAC[k].push(f);
  }
}
const perVal = (s2, k, per) => (s2.q && s2.q[k] ? sumIdx(s2.q[k], PER[per]) : null);

const BASE = {};
for (const b of BIN) { let c = 0, m = 0; for (const t in teamLog) for (const x of teamLog[t]) { m++; c += x.v[b.key]; } BASE[b.key] = m ? c / m : 0.5; }
const half = (x) => Math.floor(x) + 0.5;           // 23.2 -> 23.5, a book-style line
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const median = (a) => { const s2 = a.slice().sort((x, y) => x - y); return s2.length ? s2[Math.floor((s2.length - 1) / 2)] : 0; };

const target = model.target_week;
const games = model.schedule.filter((g) => g.week === target && g.home_score == null);
const out = { generated: new Date().toISOString(), season, week: target, games: [] };
let nAgree = 0;

for (const g of games) {
  const oddsG = Object.values(odds.games || {}).find((o) => o.away === g.away && o.home === g.home) || {};
  // FanDuel's posted alternate and period lines for this game (from fetch_odds.py "alts"):
  // {market: [[who, side, point, price], ...]}; who = player / team / "" (game), side = Over / Under / team
  const AL = oddsG.alts || {};
  const fdRows = (markets) => markets.flatMap((m) => (AL[m] || []).map((r) => ({ who: r[0], side: r[1], point: r[2], price: r[3], market: m })));
  const fdSpreads = (markets, team) => dedupe(fdRows(markets).filter((r) => r.side === team && r.point != null).map((r) => ({ line: r.point, price: r.price })), (r) => r.line);
  const fdTotals = (markets, who) => dedupe(fdRows(markets).filter((r) => r.who === who && r.point != null && (r.side === "Over" || r.side === "Under"))
    .map((r) => ({ x: r.point, dir: r.side, price: r.price })), (r) => r.dir + r.x);
  const weather = g.weather && g.weather.features ? g.weather.features : null;
  const agg = Sim.simulateMany(model, { away: g.away, home: g.home, seed: 4242, weather }, N);
  const n = agg.n;
  const pModel = (arr, f) => { if (!arr) return null; let c = 0; for (let i = 0; i < n; i++) if (f(arr[i])) c++; return c / n; };
  const scores = { [g.away]: agg.away, [g.home]: agg.home };
  const periodP = (arr, k, f) => {
    let c = 0;
    for (let i = 0; i < n; i++) { const sh = SHARES[(i * 7919) % SHARES.length][k]; if (f(Math.round(arr[i] * sh))) c++; }
    return c / n;
  };
  const groups = [], oneSide = [];

  for (const [t, o] of [[g.away, g.home], [g.home, g.away]]) {
    const lines = [];
    const consider = (L) => {
      // L: {who, label, side, posted, price, book, model, hit, allow, recent:[k,n], est, fam}
      if (L.hit[1] < MIN_N || L.allow[1] < MIN_N) return;
      const rh = rate(L.hit), ra = rate(L.allow);
      if (L.posted && L.price != null) L.est = implied(L.price);
      if (L.est == null) L.est = L.model != null ? 0.5 * L.model + 0.5 * rate(L.recent) : rate(L.recent);
      if (L.posted && L.price != null ? L.price <= POSTED_HEAVY : L.est >= HEAVY) return;
      if (rh >= HIT && ra >= HIT) lines.push(L);
      else if (L.est >= 0.35 && L.hit[1] >= ONE_SIDE_N && L.allow[1] >= ONE_SIDE_N && ((rh >= ONE_SIDE_HI && ra <= ONE_SIDE_LO) || (ra >= ONE_SIDE_HI && rh <= ONE_SIDE_LO)))
        oneSide.push(Object.assign({ team: t, opp: o, gap: Math.abs(rh - ra) }, L));
    };

    // ---- team lines ----
    const mine = (teamLog[t] || []).map((x) => x.v);
    // what the opponent's defense allowed: the other team's numbers in each of the opponent's games
    const allowed = (teamLog[o] || []).map((x) => (teamLog[x.opp] || []).find((y) => y.gid === x.gid)).filter(Boolean).map((y) => y.v);
    const tm = scores[t], om = scores[o];
    // spread: posted line first, then the alternate ladder
    const spHome = oddsG.spread_home != null ? oddsG.spread_home : g.spread != null ? -g.spread : null;
    const posted = spHome == null ? null : t === g.home ? spHome : -spHome;
    const spreadLines = [];
    if (posted != null) spreadLines.push({ line: posted, posted: true, price: t === g.home ? oddsG.spread_home_price : oddsG.spread_away_price, book: t === g.home ? oddsG.spread_home_book : oddsG.spread_away_book });
    const fdSp = fdSpreads(["alternate_spreads"], t).filter((r) => r.line !== posted);
    if (fdSp.length) fdSp.forEach((r) => spreadLines.push({ line: r.line, posted: true, price: r.price, book: FD }));
    else for (let x = -13.5; x <= 13.5; x += 1) spreadLines.push({ line: x });
    const recentT = mine.slice(-RECENT);
    for (const s of spreadLines) {
      const f = (v) => v.margin + s.line > 0;
      consider({ fam: "spread", who: t, teamLine: true, label: s.posted ? "Spread" : "Alternate Spread", side: sgn(s.line), posted: !!s.posted, price: s.price, book: s.book,
        model: (() => { let c = 0; for (let i = 0; i < n; i++) if (tm[i] - om[i] + s.line > 0) c++; return c / n; })(),
        hit: count(mine, f), allow: count(allowed, f), recent: count(recentT, f), line: s.line });
    }
    for (const ts of TSTAT) {
      // model's chance for a period score (full game straight from the sims, periods scaled from them)
      const pm = (g2) => (ts.key === "pts" ? pModel(tm, g2) : periodP(tm, ts.key, g2));
      const proj = ts.key === "pts" ? median(Array.from(tm)) : median(Array.from(tm, (y, i) => Math.round(y * SHARES[(i * 7919) % SHARES.length][ts.key])));
      const main = half((proj + median(recentT.map((v) => v[ts.key]))) / 2);
      const fdT = fdTotals(["team_totals", "alternate_team_totals"], t);
      const opts = fdT.length ? fdT.map((r) => ({ x: r.x, dir: r.dir, price: r.price }))
        : (ts.alt ? range(main - 10, main + 10, 1) : [main]).flatMap((x) => [{ x, dir: "Over" }, { x, dir: "Under" }]);
      for (const { x, dir, price } of opts) {
        const f = dir === "Over" ? (v) => v[ts.key] > x : (v) => v[ts.key] < x;
        consider({ fam: "t_" + ts.key + dir, who: t, teamLine: true, label: price != null ? ts.label : x === main ? ts.label : "Alt " + ts.label, side: `${dir} ${x}`,
          posted: price != null, price, book: price != null ? FD : null, estMain: price == null && x === main,
          model: pm((y) => (dir === "Over" ? y > x : y < x)), hit: count(mine, f), allow: count(allowed, f), recent: count(recentT, f), line: dir === "Over" ? x : -x });
      }
    }
    for (const b of BIN) for (const yes of [1, 0]) {
      if (b.game && t !== g.away) continue;           // game-wide bets are listed once, under the away team
      const f = (v) => v[b.key] === yes, base = yes ? BASE[b.key] : 1 - BASE[b.key];
      const recent = count(recentT, f);
      consider({ fam: "b_" + b.key, who: t, teamLine: true, label: b.label, side: yes ? "Yes" : "No", posted: false,
        est: 0.5 * base + 0.5 * rate(recent), hit: count(mine, f), allow: count(allowed, f), recent, line: 0 });
    }

    // ---- halves and quarters: team totals, game totals and spreads (with alternate lines) ----
    const L_ = SHARES.length;
    const perSim = (per) => {   // simulated period points for this team and the opponent
      const T = new Int16Array(n), O = new Int16Array(n);
      for (let i = 0; i < n; i++) { T[i] = Math.round(tm[i] * SHARES[(i * 7919) % L_]["t_" + per]); O[i] = Math.round(om[i] * SHARES[(i * 104729 + 13) % L_]["t_" + per]); }
      return [T, O];
    };
    const frac = (arr, f) => { let c = 0; for (let i = 0; i < arr.length; i++) if (f(arr[i], i)) c++; return c / arr.length; };
    for (const per in PER) {
      const [T, O] = perSim(per), isHalf = per[0] === "h";
      // team total for the period
      const tMain = half((mean(Array.from(T)) + mean(recentT.map((v) => v["t_" + per]))) / 2);
      const fdTT = fdTotals(["team_totals_" + per, "alternate_team_totals_" + per], t);
      const ttOpts = fdTT.length ? fdTT : (isHalf ? range(Math.max(0.5, tMain - 8), tMain + 8, 1) : [tMain]).flatMap((x) => [{ x, dir: "Over" }, { x, dir: "Under" }]);
      for (const { x, dir, price } of ttOpts) {
        const f = dir === "Over" ? (v) => v["t_" + per] > x : (v) => v["t_" + per] < x;
        consider({ fam: "tt_" + per + "_" + dir, who: t, teamLine: true, label: `${price == null && x !== tMain ? "Alt " : ""}${PER_NAME[per]} Team Total`, side: `${dir} ${x}`,
          posted: price != null, price, book: price != null ? FD : null, estMain: price == null && x === tMain,
          model: frac(T, (y) => (dir === "Over" ? y > x : y < x)), hit: count(mine, f), allow: count(allowed, f), recent: count(recentT, f), line: 0 });
      }
      // period spread: "Chiefs 2nd Half Spread +3.5"
      const M = Array.from(T, (y, i) => y - O[i]);
      const sMain = half(-median(M));
      const fdPS = fdSpreads(["spreads_" + per, "alternate_spreads_" + per], t);
      const spOpts = fdPS.length ? fdPS.map((r) => ({ x: r.line, price: r.price })) : range(sMain - (isHalf ? 6 : 2), sMain + (isHalf ? 6 : 2), 1).map((x) => ({ x }));
      for (const { x, price } of spOpts) {
        const f = (v) => v["m_" + per] + x > 0;
        consider({ fam: "sp_" + per, who: t, teamLine: true, label: `${price == null && x !== sMain ? "Alt " : ""}${PER_NAME[per]} Spread`, side: sgn(x),
          posted: price != null, price, book: price != null ? FD : null, estMain: price == null && x === sMain,
          model: frac(M, (y) => y + x > 0), hit: count(mine, f), allow: count(allowed, f), recent: count(recentT, f), line: 0 });
      }
      // game total for the period (both teams), listed once under the away team
      if (t === g.away) {
        const G = Array.from(T, (y, i) => y + O[i]);
        const gMain = half((mean(G) + mean(recentT.map((v) => v["g_" + per]))) / 2);
        const fdGT = fdTotals(["totals_" + per, "alternate_totals_" + per], "");
        const gtOpts = fdGT.length ? fdGT : range(Math.max(0.5, gMain - (isHalf ? 10 : 4)), gMain + (isHalf ? 10 : 4), 1).flatMap((x) => [{ x, dir: "Over" }, { x, dir: "Under" }]);
        for (const { x, dir, price } of gtOpts) {
          const f = dir === "Over" ? (v) => v["g_" + per] > x : (v) => v["g_" + per] < x;
          const main = price != null ? (AL["totals_" + per] || []).some((r) => r[2] === x) : x === gMain;
          consider({ fam: "gt_" + per + "_" + dir, who: t, teamLine: true, label: main ? `${PER_NAME[per]} Total` : `Total Alternate - ${PER_NAME[per]}`, side: `${dir} ${x}`,
            posted: price != null, price, book: price != null ? FD : null, estMain: price == null && x === gMain, gameWide: true,
            model: frac(G, (y) => (dir === "Over" ? y > x : y < x)), hit: count(mine, f), allow: count(allowed, f), recent: count(recentT, f), line: 0 });
        }
      }
    }
    // full-game total (both teams): posted line plus alternates, under the away team
    if (t === g.away) {
      const G = Array.from(tm, (y, i) => y + om[i]);
      const gp = oddsG.total != null ? oddsG.total : g.total;
      const opts = [];
      if (gp != null) opts.push({ x: gp, posted: true, prices: { Over: [oddsG.over_price, oddsG.over_book], Under: [oddsG.under_price, oddsG.under_book] } });
      const gMain = gp != null ? gp : half(median(G));
      const fdAT = fdTotals(["alternate_totals"], "").filter((r) => r.x !== gp);
      if (fdAT.length) fdAT.forEach((r) => opts.push({ x: r.x, only: r.dir, fdPrice: r.price }));
      else for (const x of range(gMain - 10, gMain + 10, 1)) if (x !== gp) opts.push({ x });
      for (const o2 of opts) for (const dir of ["Over", "Under"]) {
        if (o2.only && o2.only !== dir) continue;
        const x = o2.x, f = dir === "Over" ? (v) => v.tot > x : (v) => v.tot < x;
        const pr = o2.fdPrice != null ? [o2.fdPrice, FD] : o2.posted && oddsG.total != null ? o2.prices[dir] : [null, null];
        consider({ fam: "gt_game_" + dir, who: t, teamLine: true, label: o2.posted ? "Total" : "Alternate Total", side: `${dir} ${x}`, posted: pr[0] != null, price: pr[0], book: pr[1],
          gameWide: true, model: frac(G, (y) => (dir === "Over" ? y > x : y < x)), hit: count(mine, f), allow: count(allowed, f), recent: count(recentT, f), line: 0 });
      }
    }

    // ---- player lines ----
    const props = (oddsG.props || []);
    const roles = rolesFor(t);
    for (const p of model.teams[t].players) {
      if (p.out || p.gone) continue;
      const role = roles[p.id];
      if (!role) continue;
      const pos = role.replace(/\d/, "");
      const lg = (playerLog[p.id] || []);
      if (lg.length < MIN_N) continue;
      // the opponent's defense: the same role on every offense it faced
      const allowedRole = (teamLog[o] || []).map((x) => (roleLog[x.opp] || {})[x.week]).filter(Boolean).map((r) => r[role]).filter(Boolean);
      const simP = agg.players[p.id];
      const arrOf = (k) => {
        if (!simP) return null;
        const S = simP.stats;
        if (k === "rry") return S.ry.map((y, i) => y + S.recy[i]);
        if (k === "td") return S.rtd.map((y, i) => y + S.rectd[i]);
        return S[k];
      };
      for (const k in PSTAT) {
        const st = PSTAT[k];
        if (!st.roles.includes(pos)) continue;
        const arr = arrOf(k);
        if (!arr) continue;
        const vals = lg.map((x) => x.s[k]), av = allowedRole.map((s) => s[k]), rv = vals.slice(-RECENT);
        const mk = (o2) => Object.assign({ fam: "p_" + p.id + "_" + k, who: p.name, pid: p.id, pos, role, stat: k }, o2);
        const over = (x) => (y) => y > x, under = (x) => (y) => y < x;
        const line3 = (f) => ({ model: pModel(arr, f), hit: count(vals, f), allow: count(av, f), recent: count(rv, f) });
        // 1) posted sportsbook line(s)
        const posted = props.filter((x) => ODDS_STAT[x.market] === k && norm(x.player) === norm(p.name));
        if (MAIN_MKT[k]) {
          const rows = fdRows([MAIN_MKT[k]]).filter((r) => norm(r.who) === norm(p.name) && r.point != null);
          const ov = rows.find((r) => r.side === "Over"), un = rows.find((r) => r.side === "Under" && ov && r.point === ov.point);
          if (ov) posted.push({ line: ov.point, over_price: ov.price, over_book: FD, under_price: un ? un.price : null, under_book: FD });
        }
        for (const pr of posted) {
          if (st.binary) { consider(mk(Object.assign({ label: st.label, side: "Yes", posted: true, price: pr.over_price, book: pr.over_book, line: 1 }, line3((y) => y >= 1)))); continue; }
          consider(mk(Object.assign({ label: st.label, side: `Over ${pr.line}`, posted: true, price: pr.over_price, book: pr.over_book, line: pr.line }, line3(over(pr.line)))));
          consider(mk(Object.assign({ label: st.label, side: `Under ${pr.line}`, posted: true, price: pr.under_price, book: pr.under_book, line: -pr.line }, line3(under(pr.line)))));
        }
        if (st.binary) {
          if (!posted.length) consider(mk(Object.assign({ label: st.label, side: "Yes", posted: false, line: 1 }, line3((y) => y >= 1))));
          continue;
        }
        // 2) estimated main line, until the book posts one
        if (!posted.length) {
          const mm = (median(Array.from(arr)) + median(rv)) / 2;
          const main = st.intLine ? Math.max(0.5, Math.round(mm) - 0.5) : half(mm);
          for (const dir of ["Over", "Under"])
            consider(mk(Object.assign({ label: st.label, side: `${dir} ${main}`, posted: false, estMain: true, line: dir === "Over" ? main : -main }, line3(dir === "Over" ? over(main) : under(main)))));
        }
        // 3) alternate "X+" lines: FanDuel's own rungs and prices when posted, else the standard ladder
        const fdAlt = ALT_MKT[k] ? dedupe(fdRows([ALT_MKT[k]]).filter((r) => r.side === "Over" && r.point != null && norm(r.who) === norm(p.name)), (r) => r.point) : [];
        if (fdAlt.length) for (const r of fdAlt) {
          const rung = r.point % 1 ? Math.ceil(r.point) : r.point;      // "Over 39.5" is FanDuel's "40+"
          consider(mk(Object.assign({ label: `${rung}+ ${st.label}`, side: "", posted: true, price: r.price, book: FD, line: rung }, line3((y) => y > r.point))));
        }
        else for (const x of st.ladder)
          consider(mk(Object.assign({ label: `${x}+ ${st.label}`, side: "", posted: false, line: x }, line3((y) => y >= x))));
        // 4) half and quarter props: "Q2 Over 6.5 Rushing Yards"
        // books only post these for the main pieces: RB1 rushing, and receiving for WR1, WR2, TE1 and RB1
        const qOK = k === "ry" ? role === "RB1" : ["WR1", "WR2", "TE1", "RB1"].includes(role);
        if (PSTATS_Q[k] && FRAC[k].length && qOK) {
          const FR = FRAC[k];
          for (const per in PER) {
            const pvals = lg.map((x) => perVal(x.s, k, per)).filter((v) => v != null), pav = allowedRole.map((s2) => perVal(s2, k, per)).filter((v) => v != null);
            if (pvals.length < MIN_N) continue;
            const sim = Array.from(arr, (y, i) => Math.round(y * FR[(i * 7919) % FR.length][per]));
            const prv = pvals.slice(-RECENT);
            const main = half((median(sim) + median(prv)) / 2);
            // realistic period lines: yards 4.5+, receptions only for halves at 1.5+
            if (k === "rec" ? per[0] !== "h" || main < 1.5 : main < 4.5) continue;
            for (const dir of ["Over", "Under"]) {
              const f = dir === "Over" ? (y) => y > main : (y) => y < main;
              let c = 0; for (const y of sim) if (f(y)) c++;
              consider(mk({ fam: "p_" + p.id + "_" + k + "_" + per, label: PSTATS_Q[k], per: PER_SHORT[per], side: `${dir} ${main}`, posted: false, estMain: true,
                model: c / sim.length, hit: count(pvals, f), allow: count(pav, f), recent: count(prv, f), line: 0 }));
            }
          }
        }
      }
    }

    // one line per player/team, bet and period: the posted line if it qualifies, otherwise the hardest one
    const best = {};
    const hardness = (L) => L.est;
    for (const L of lines) {
      const fam = L.fam.replace(/(Over|Under)$/, "");
      const cur = best[fam];
      if (!cur || (L.posted && !cur.posted) || (L.posted === cur.posted && hardness(L) < hardness(cur))) best[fam] = L;
    }
    const kept = Object.values(best).sort((a, b) => Math.min(rate(b.hit), rate(b.allow)) - Math.min(rate(a.hit), rate(a.allow)) || (rate(b.hit) + rate(b.allow)) - (rate(a.hit) + rate(a.allow)));
    nAgree += kept.length;
    groups.push({ team: t, opp: o, lines: kept.map(clean) });
  }
  // the single biggest disagreement in the game
  oneSide.sort((a, b) => b.gap - a.gap || (b.posted ? 1 : 0) - (a.posted ? 1 : 0) || b.hit[1] + b.allow[1] - a.hit[1] - a.allow[1]);
  out.games.push({ game_id: g.game_id, away: g.away, home: g.home, date: g.date, time: g.time, groups,
    one_side: oneSide.length ? Object.assign(clean(oneSide[0]), { team: oneSide[0].team, opp: oneSide[0].opp }) : null });
}

function clean(L) {
  const o = { who: L.who, label: L.label, side: L.side, posted: L.posted, hit: L.hit, allow: L.allow };
  if (L.pid) Object.assign(o, { pid: L.pid, pos: L.pos, role: L.role });
  if (L.teamLine) o.team_line = true;
  if (L.price != null) Object.assign(o, { price: L.price, book: L.book });
  if (L.model != null) o.model = +L.model.toFixed(3);
  if (!L.posted && L.est != null) o.est = +L.est.toFixed(3);
  if (L.estMain) o.est_main = true;
  if (L.per) o.per = L.per;
  if (L.gameWide) o.game_wide = true;
  return o;
}

fs.writeFileSync(outPath, JSON.stringify(out));
console.log(`agree: week ${target}, ${out.games.length} games, ${nAgree} lines where both sides agree`);
