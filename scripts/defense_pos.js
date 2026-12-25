// What each defense has allowed to each position this season, game by game (for the player cards).
//
//   node scripts/defense_pos.js site/data/model.json site/data/box site/data/defense_pos.json
//
// Output: teams[DEF][POS] = { avg: {stat: per game}, rank: {stat: 1 = fewest allowed}, games: [{w, opp, v: {stat: total},
// top: {stat: [best single player's number, name]}}] }, and league[POS][stat] = average across teams.
const fs = require("fs");
const path = require("path");
const [modelPath, boxDir, outPath] = process.argv.slice(2);
const season = JSON.parse(fs.readFileSync(modelPath)).season;
const POS = ["QB", "RB", "WR", "TE"];
const VAL = {
  py: (p) => p.py, pa: (p) => p.pa, pc: (p) => p.pc, ptd: (p) => p.ptd, pint: (p) => p.pint, pry: (p) => p.py + p.ry,
  ry: (p) => p.ry, ra: (p) => p.ra, recy: (p) => p.recy, rec: (p) => p.rec, tg: (p) => p.tg, rry: (p) => p.ry + p.recy, td: (p) => p.rtd + p.rectd,
};
const FOR = { QB: ["py", "pry", "pa", "pc", "ptd", "pint", "ry", "ra", "td"], RB: ["ry", "ra", "recy", "rec", "tg", "rry", "td"],
  WR: ["recy", "rec", "tg", "ry", "ra", "rry", "td"], TE: ["recy", "rec", "tg", "ry", "ra", "rry", "td"] };
const posOf = (p) => (p.pos === "FB" || p.pos === "HB" ? "RB" : p.pos);
const box = fs.readdirSync(boxDir).filter((f) => f.startsWith(season + "_") && f.endsWith(".json"))
  .map((f) => JSON.parse(fs.readFileSync(path.join(boxDir, f)))).sort((a, b) => a.week - b.week);

const teams = {};
for (const g of box) for (const def of [g.away, g.home]) {
  const opp = def === g.away ? g.home : g.away;
  for (const pos of POS) {
    const ps = g.players.filter((p) => p.team === opp && posOf(p) === pos);
    const v = {}, top = {};
    for (const k of FOR[pos]) {
      v[k] = ps.reduce((a, p) => a + (VAL[k](p) || 0), 0);
      const best = ps.slice().sort((a, b) => VAL[k](b) - VAL[k](a))[0];
      top[k] = best ? [VAL[k](best), best.name] : [0, null];
    }
    const t = (teams[def] = teams[def] || {});
    (t[pos] = t[pos] || { avg: {}, rank: {}, games: [] }).games.push({ w: g.week, opp, v, top });
  }
}
const league = {};
for (const pos of POS) {
  league[pos] = {};
  for (const k of FOR[pos]) {
    const all = Object.keys(teams).map((t) => [t, teams[t][pos].games.reduce((a, g) => a + g.v[k], 0) / teams[t][pos].games.length]);
    all.sort((a, b) => a[1] - b[1]).forEach(([t, x], i) => { teams[t][pos].avg[k] = +x.toFixed(1); teams[t][pos].rank[k] = i + 1; });
    league[pos][k] = +(all.reduce((a, x) => a + x[1], 0) / (all.length || 1)).toFixed(1);
  }
}
fs.writeFileSync(outPath, JSON.stringify({ season, n: Object.keys(teams).length, league, teams }));
console.log(`defense vs position: ${Object.keys(teams).length} teams, ${box.length} games`);
