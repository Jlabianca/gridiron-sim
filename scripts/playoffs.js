// Playoff picture and "what each team needs".
//   node scripts/playoffs.js site/data/model.json site/data/season.json site/data/playoffs.json
//
// 1. Seeds if the season ended today, and seeds if every remaining favorite wins.
// 2. Clinching: with two weeks or less left, every result (win, loss, tie) of every game that matters is tried,
//    with the NFL's tiebreakers. A team has clinched only if it gets in every time. When strength of victory could
//    decide a spot, the games that don't otherwise matter are pushed to both extremes.
// 3. The road in: the same exhaustive search over wins and losses, weighted by the model's chance for each game.
const fs = require("fs"), { spawn } = require("child_process");
const { DIVS, TEAMS, IDX, Standings } = require("./tiebreak.js");
const argv = process.argv.slice(2), [modelPath, seasonPath, outPath] = argv;
const only = argv.includes("--conf") ? +argv[argv.indexOf("--conf") + 1] : null;
const model = JSON.parse(fs.readFileSync(modelPath)), season = JSON.parse(fs.readFileSync(seasonPath));
const MAX_CORE = 17, W = 2, T = 1, L = 0;

const st = new Standings(), rem = [];
for (const g of model.schedule) {
  const h = IDX[g.home], a = IDX[g.away]; if (h == null || a == null) continue;
  if (g.home_score != null) { st.add(h, a, g.home_score > g.away_score ? W : g.home_score < g.away_score ? L : T); st.last[h] += g.home_score - g.away_score; st.last[a] += g.away_score - g.home_score; }
  else {
    const r = season.teams[g.home].rest.find((x) => x.w === g.week && x.opp === g.away);
    rem.push({ week: g.week, h, a, home: g.home, away: g.away, date: g.date, time: g.time, p: r ? Math.min(0.99, Math.max(0.01, r.p)) : 0.5 });
  }
}
const weeks = [...new Set(rem.map((g) => g.week))].sort((x, y) => x - y), W0 = weeks[0];
const left = new Array(32).fill(0); for (const g of rem) { left[g.h]++; left[g.a]++; }

function solve(conf) {
  const lo = conf * 16, C = Array.from({ length: 16 }, (_, i) => lo + i), bit = (t) => 1 << (t - lo);
  const net = st.last.slice();
  const maxH = (t) => st.H[t] + 2 * left[t];
  // records alone: who can still get in?
  const divAlive = (t) => C.every((o) => o >> 2 !== t >> 2 || maxH(t) >= st.H[o]);
  const alive = C.filter((t) => divAlive(t) || C.filter((o) => st.H[o] > maxH(t)).length < 7);
  // long shots (rarely in, no path to the division) are checked only when a scenario leaves the door open
  const hits = new Int32Array(32); let seed = 7;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let k = 0; k < 3000; k++) {
    const rs = rem.map((g) => { const r = rnd() < 0.5 ? W : L; st.add(g.h, g.a, r); return r; });
    for (const t of st.seeds(conf)) hits[t]++;
    rem.forEach((g, i) => st.add(g.h, g.a, rs[i], -1));
  }
  const long = alive.filter((t) => !divAlive(t) && hits[t] < 45), core = alive.filter((t) => !long.includes(t));
  const inv = (list) => (g) => list.includes(g.h) || list.includes(g.a);
  const coreG = rem.filter(inv(core)).sort((x, y) => x.week - y.week), extraG = rem.filter((g) => !inv(core)(g) && inv(long)(g)), freeG = rem.filter((g) => !inv(core)(g) && !inv(long)(g));
  const base = { alive: alive.map((t) => TEAMS[t]), long: long.map((t) => TEAMS[t]), games: coreG.length };
  if (weeks.length > 2 || coreG.length > MAX_CORE) return base;

  // ---- one scenario: masks of who must / can make it, win the division, get the top seed ----
  const M = { inn: 0, div: 0, one: 0 }, R = { mi: 0, md: 0, m1: 0, ci: 0, cd: 0, c1: 0 };
  let groups = null; st.onDeep = (g) => { if (groups) { const k = g.join(); if (!groups.has(k)) groups.set(k, g.slice()); } };
  const evalOnce = () => { const s = st.seeds(conf); let i = 0, d = 0; for (let k = 0; k < 7; k++) { i |= bit(s[k]); if (k < 4) d |= bit(s[k]); } M.inn = i; M.div = d; M.one = bit(s[0]); return s; };
  const merge = () => { R.mi &= M.inn; R.md &= M.div; R.m1 &= M.one; R.ci |= M.inn; R.cd |= M.div; R.c1 |= M.one; };
  const coef = new Float64Array(32);
  function withFree(list, res, fn) { list.forEach((g, i) => st.add(g.h, g.a, res(g, i))); fn(); list.forEach((g, i) => st.add(g.h, g.a, res(g, i), -1)); }
  function evalFull(free) {   // everything but `free` is set
    groups = new Map(); let s7;
    withFree(free, () => W, () => { s7 = evalOnce(); merge(); });
    if (groups.size) {
      const done = new Set();
      for (let guard = 0; guard < 6; guard++) {
        const todo = [...groups].filter(([k]) => !done.has(k)); if (!todo.length) break;
        for (const [k, grp] of todo) {
          done.add(k);
          for (const a of grp) for (const b of grp) {
            if (a === b) continue;
            // push the open games toward a's strength of victory and away from b's
            let wa = 0, wb = 0; for (let o = 0; o < 32; o++) { wa += st.win[a * 32 + o]; wb += st.win[b * 32 + o]; }
            for (let o = 0; o < 32; o++) coef[o] = (wa ? st.win[a * 32 + o] / wa : 0) - (wb ? st.win[b * 32 + o] / wb : 0) + 1e-4 * (st.gp[a * 32 + o] - st.gp[b * 32 + o]);
            const res = free.map((g) => (coef[g.h] >= coef[g.a] ? W : L));
            st.last.fill(0); st.last[a] = 2; st.last[b] = 1;
            withFree(free, (_, i) => res[i], () => { evalOnce(); merge(); });
          }
        }
      }
    }
    groups = null; return s7;
  }
  const extraLeft = new Array(32).fill(0); for (const g of extraG) { extraLeft[g.h]++; extraLeft[g.a]++; }
  const openAll = extraG.concat(freeG);
  function leaf() {
    R.mi = R.md = R.m1 = 0xffff; R.ci = R.cd = R.c1 = 0;
    const s = evalFull(openAll), bar = st.H[s[6]] - 2 * 0;
    if (long.length && long.some((t) => st.H[t] + 2 * extraLeft[t] >= bar)) {
      const rec = (i) => { if (i === extraG.length) return void evalFull(freeG); for (const r of [W, T, L]) { st.add(extraG[i].h, extraG[i].a, r); rec(i + 1); st.add(extraG[i].h, extraG[i].a, r, -1); } };
      rec(0);
    }
  }

  // ---- this week: every win / loss / tie ----
  const now = coreG.filter((g) => g.week === W0), later = coreG.filter((g) => g.week !== W0), n = now.length, cells = 3 ** n;
  const cell = ["mi", "md", "m1", "ci", "cd", "c1"].reduce((o, k) => ((o[k] = new Uint16Array(cells).fill(k[0] === "m" ? 0xffff : 0)), o), {});
  (function outer(i, idx) {
    if (i < n) { for (const r of [L, T, W]) { st.add(now[i].h, now[i].a, r); outer(i + 1, idx * 3 + r); st.add(now[i].h, now[i].a, r, -1); } return; }
    (function inner(j) {
      if (j < later.length) { for (const r of [L, T, W]) { st.add(later[j].h, later[j].a, r); inner(j + 1); st.add(later[j].h, later[j].a, r, -1); } return; }
      leaf();
      cell.mi[idx] &= R.mi; cell.md[idx] &= R.md; cell.m1[idx] &= R.m1; cell.ci[idx] |= R.ci; cell.cd[idx] |= R.cd; cell.c1[idx] |= R.c1;
    })(0);
  })(0, 0);

  const pow = Array.from({ length: n + 1 }, (_, i) => 3 ** (n - 1 - i));
  // shortest sets of results that force `ok(cell)`; a result is win / loss / win-or-tie / loss-or-tie for the home team
  const LITS = [[W, T], [L, T], [W], [L]];
  function forced(ok) {
    if (!cells) return []; const found = [];
    let any = false; for (let c = 0; c < cells && !any; c++) any = ok(c); if (!any) return [];
    const holds = (set) => { const fix = new Map(set); let good = true; (function go(i, idx) { if (!good) return; if (i === n) { if (!ok(idx)) good = false; return; } for (const r of fix.get(i) || [L, T, W]) go(i + 1, idx + r * pow[i]); })(0, 0); return good; };
    const implied = (set) => found.some((f) => f.every(([g, l]) => set.some(([g2, l2]) => g2 === g && l2.every((x) => l.includes(x)))));
    if (holds([])) return [[]];
    for (let size = 1; size <= 4; size++) {
      const cand = [];
      (function pick(s, set) { if (set.length === size) return void cand.push(set); for (let g = s; g < n; g++) for (const l of LITS) pick(g + 1, set.concat([[g, l]])); })(0, []);
      cand.sort((x, y) => y.reduce((a, [, l]) => a + l.length, 0) - x.reduce((a, [, l]) => a + l.length, 0));
      for (const c of cand) if (!implied(c) && holds(c)) found.push(c);
      if (size >= 3 && found.length) break;
    }
    return found;
  }
  // [team, "win" | "win/tie" | "loss" | "loss/tie"], told from the side the reader cares about
  const word = (set, me) => set.map(([gi, l]) => {
    const g = now[gi], mine = g.h === me || g.a === me;
    const inC = (t) => core.includes(t);
    const who = mine ? me : inC(g.h) && !inC(g.a) ? g.h : inC(g.a) && !inC(g.h) ? g.a : l.includes(W) ? g.a : g.h;   // two rivals: name the one who doesn't win
    const v = who === g.h ? l : l.map((r) => 2 - r);
    return { t: TEAMS[who], o: TEAMS[who === g.h ? g.a : g.h], r: (v.includes(W) ? "win" : "loss") + (v.includes(T) ? "/tie" : ""), wk: W0 };
  }).sort((x, y) => (y.t === TEAMS[me]) - (x.t === TEAMS[me]));
  const and = (a) => a.reduce((x, y) => x & y, 0xffff), or = (a) => a.reduce((x, y) => x | y, 0);
  const all = { mi: and(cell.mi), md: and(cell.md), m1: and(cell.m1), ci: or(cell.ci), cd: or(cell.cd), c1: or(cell.c1) };

  // ---- the road in: every win / loss combination of every game that matters, weighted by the model ----
  const bin = coreG.concat(extraG), m = bin.length, size = 2 ** m, inMask = new Uint16Array(size), divMask = new Uint16Array(size), prob = new Float64Array(size);
  (function go(i, idx, p) {
    if (i < m) { for (const r of [L, W]) { st.add(bin[i].h, bin[i].a, r); go(i + 1, idx * 2 + (r ? 1 : 0), p * (r ? bin[i].p : 1 - bin[i].p)); st.add(bin[i].h, bin[i].a, r, -1); } return; }
    R.mi = R.md = R.m1 = 0xffff; R.ci = R.cd = R.c1 = 0; evalFull(freeG); inMask[idx] = R.mi; divMask[idx] = R.md; prob[idx] = p;
  })(0, 0, 1);
  const at = (i) => m - 1 - i;   // bit position of game i

  const out = {};
  for (const t of C) {
    const b = bit(t), name = TEAMS[t], o = (out[name] = {});
    o.status = all.m1 & b ? "seed1" : all.md & b ? "division" : all.mi & b ? "in" : all.ci & b ? "alive" : "out";
    if (o.status === "out") continue;
    o.can = { div: !!(all.cd & b), one: !!(all.c1 & b) };
    // clinch / miss this week
    if (!(all.m1 & b) && all.c1 & b) o.clinch1 = forced((c) => cell.m1[c] & b).map((s) => word(s, t));
    if (!(all.md & b) && all.cd & b) o.clinchDiv = forced((c) => cell.md[c] & b).map((s) => word(s, t));
    if (o.status === "alive") { o.clinchIn = forced((c) => cell.mi[c] & b).map((s) => word(s, t)); o.outIf = forced((c) => !(cell.ci[c] & b)).map((s) => word(s, t)); }
    if (o.status !== "alive") continue;
    // by its own results
    const own = bin.map((g, i) => ({ g, i })).filter(({ g }) => g.h === t || g.a === t), others = bin.map((g, i) => i).filter((i) => !own.some((x) => x.i === i));
    const nOwn = own.length; o.own = [];
    for (let pat = 0; pat < 1 << nOwn; pat++) {   // bit k set = wins own[k]
      let need = 0, mask = 0, pr = 1;
      own.forEach(({ g, i }, k) => { const win = pat >> k & 1, r = g.h === t ? win : 1 - win; mask |= 1 << at(i); if (r) need |= 1 << at(i); pr *= r ? g.p : 1 - g.p; });
      let inn = 0, cnt = 0, tot = 0;
      for (let x = 0; x < size; x++) if ((x & mask) === need) { tot++; if (inMask[x] & b) { cnt++; inn += prob[x]; } }
      o.own.push({ res: own.map(({ g }, k) => ({ wk: g.week, opp: TEAMS[g.h === t ? g.a : g.h], home: g.h === t, win: !!(pat >> k & 1) })), p: +pr.toFixed(4), in: +(inn / pr).toFixed(4), sure: cnt === tot, never: cnt === 0, need, mask });
    }
    o.own.sort((x, y) => y.res.filter((r) => r.win).length - x.res.filter((r) => r.win).length || y.in - x.in);
    // help needed for each of its own results: smallest sets of other results that guarantee a spot
    for (const c of o.own) {
      if (c.sure || c.never) continue;
      const cnt = []; for (let x = 0; x < size; x++) if ((x & c.mask) === c.need) cnt.push(x);
      const bad = cnt.filter((x) => !(inMask[x] & b)), found = [];
      for (let sz = 1; sz <= 4 && !(sz === 4 && found.length); sz++) {
        (function pick(s, mk, nd, k) {
          if (k === sz) {
            if (found.some((f) => (mk & f.mk) === f.mk && (nd & f.mk) === f.nd)) return;
            for (const x of bad) if ((x & mk) === nd) return;
            found.push({ mk, nd }); return;
          }
          for (let q = s; q < others.length; q++) { const z = 1 << at(others[q]); pick(q + 1, mk | z, nd | z, k + 1); pick(q + 1, mk | z, nd, k + 1); }
        })(0, 0, 0, 0);
      }
      c.help = found.map((f) => {
        const set = []; let p = 1;
        for (const i of others) { const z = 1 << at(i); if (!(f.mk & z)) continue; const g = bin[i], hw = !!(f.nd & z); p *= hw ? g.p : 1 - g.p; set.push({ wk: g.week, win: hw ? g.home : g.away, lose: hw ? g.away : g.home }); }
        return { p: +p.toFixed(4), set };
      }).sort((x, y) => y.p - x.p);
      c.paths = c.help.length; c.help = c.help.slice(0, 6);
    }
    for (const c of o.own) { delete c.need; delete c.mask; }
    // who to root for this week: swing in the chance to get in
    let tot = 0; for (let x = 0; x < size; x++) if (inMask[x] & b) tot += prob[x];
    o.p = +tot.toFixed(4);
    o.root = others.filter((i) => bin[i].week === W0).map((i) => {
      const g = bin[i], z = 1 << at(i); let hi = 0, low = 0;
      for (let x = 0; x < size; x++) if (inMask[x] & b) { if (x & z) hi += prob[x]; else low += prob[x]; }
      const d = hi / g.p - low / (1 - g.p); return { win: d >= 0 ? g.home : g.away, over: d >= 0 ? g.away : g.home, swing: +Math.abs(d).toFixed(4) };
    }).filter((x) => x.swing >= 0.005).sort((x, y) => y.swing - x.swing);
  }
  st.onDeep = null; st.last.set(net);
  if (argv.includes("--cells")) base.cells = { now: now.map((g) => [g.home, g.away]), mi: [...cell.mi], md: [...cell.md], m1: [...cell.m1], ci: [...cell.ci] };
  return { ...base, week: W0, teams: out };
}

if (only != null) { process.stdout.write(JSON.stringify(solve(only))); return; }

// ---- the bracket today, and if the favorites win out ----
const HFA = 1.6, SD = 13.5;   // same as season.js
const erf = (x) => { const t = 1 / (1 + 0.3275911 * Math.abs(x)); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y; };
const pWin = (h, a, neutral) => 0.5 * (1 + erf((season.teams[h].rating - season.teams[a].rating + (neutral ? 0 : HFA)) / (SD * Math.SQRT2)));
const recOf = (t) => { let w = 0, g = 0; for (let o = 0; o < 32; o++) { w += st.win[t * 32 + o]; g += st.gp[t * 32 + o]; } const tie = st.H[t] - 2 * w; return `${w}-${g - w - tie}${tie ? "-" + tie : ""}`; };
function picture() {
  const conf = [0, 1].map((c) => {
    const s = st.seeds(c, 16).map((t) => TEAMS[t]);
    const seventh = IDX[s[6]], gb = (t) => ((st.H[seventh] - st.H[t]) - ((2 * st.G[seventh] - st.H[seventh]) - (2 * st.G[t] - st.H[t]))) / 4;
    return { order: s, rec: Object.fromEntries(s.map((t) => [t, recOf(IDX[t])])), gb: Object.fromEntries(s.slice(7).map((t) => [t, gb(IDX[t])])) };
  });
  // favorites the rest of the way
  const br = conf.map(({ order: s }) => {
    const seed = (t) => s.indexOf(t) + 1, play = (h, a) => { const p = +pWin(h, a).toFixed(3); return { h, a, hs: seed(h), as: seed(a), p, win: p >= 0.5 ? h : a }; };
    const wc = [play(s[1], s[6]), play(s[2], s[5]), play(s[3], s[4])];
    const al = [s[0], ...wc.map((g) => g.win)].sort((x, y) => seed(x) - seed(y));
    const dv = [play(al[0], al[3]), play(al[1], al[2])], f = dv.map((g) => g.win).sort((x, y) => seed(x) - seed(y));
    return { wc, dv, cc: play(f[0], f[1]) };
  });
  const [x, y] = br.map((b) => b.cc.win), p = +pWin(x, y, true).toFixed(3);
  return { conf, bracket: br, sb: { h: x, a: y, p, win: p >= 0.5 ? x : y } };
}
const today = picture();
for (const g of rem) st.add(g.h, g.a, g.p >= 0.5 ? W : L);
const projected = picture();
for (const g of rem) st.add(g.h, g.a, g.p >= 0.5 ? W : L, -1);

const run = (c) => new Promise((ok, no) => {
  const k = spawn(process.execPath, [__filename, ...argv, "--conf", c]); let s = "";
  k.stdout.on("data", (d) => (s += d)); k.stderr.pipe(process.stderr); k.on("close", (e) => (e ? no(new Error("solver failed")) : ok(JSON.parse(s))));
});
Promise.all([run(0), run(1)]).then((sol) => {
  const teams = Object.assign({}, sol[0].teams, sol[1].teams), solved = !!(sol[0].teams && sol[1].teams);
  const games = rem.map(({ week, home, away, date, time, p }) => ({ week, home, away, date, time, p }));
  const o = { season: model.season, through_week: model.through_week, week: W0 || null, weeks_left: weeks.length, generated: model.generated, solved, divisions: DIVS, today, projected, teams, games };
  if (argv.includes("--cells")) o.cells = sol.map((s) => s.cells);
  fs.writeFileSync(outPath, JSON.stringify(o));
  const n = (s) => Object.values(teams).filter((t) => s.includes(t.status)).length;
  console.log(solved ? `playoffs: ${n(["seed1", "division", "in"])} clinched, ${n(["alive"])} alive, ${n(["out"])} out, ${rem.length} games left` : `playoffs: picture only, ${rem.length} games left`);
}).catch((e) => { console.error(e); process.exit(1); });
