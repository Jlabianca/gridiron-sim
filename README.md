# Gridiron Sim

A play-by-play NFL game simulator that runs in the browser. Pick a matchup and you can:

https://jlabianca.github.io/gridiron-sim/

- **Today** (home page): every upcoming game as a simple card with the model's winner, spread and total picks, a plain-English preview, a **Why?** list of the reasons (power ratings, matchup edges, QB changes, injuries, weather, home field, gap vs. the market), players to watch, and the slate's best bets.
- **Confidence labels** on picks and bets: **Strong** (big gap vs. the book), **Lean** (modest gap), **Pass** (close to the book) or **Check** (a gap so large the model is probably missing news). They measure disagreement with the market, not certainty, so check the Scorecard for the track record.
- **Watch a sim**: an animated, drive-by-drive replay of one simulated game, with a scoreboard, field view, line score and final box score. Every game comes from a seed, and *Copy link* shares that exact game (for example `#CAR@GB/42`).
- **Projections & props**: re-run the game 1,000–20,000 times to get win probability, fair moneylines, cover and over/under odds against the market line, the margin and total distributions, and per-player prop distributions. Type in a sportsbook line and it shows the model's over/under probability and fair odds.
- **Injuries / usage**: toggle players in or out. Players listed Out or Doubtful on the injury report, or not on the active roster, start out. Their carries and targets are re-split among the remaining players.

- **Same-game parlay builder** (Projections tab): add moneyline, spread, total, team total, player prop and anytime-TD legs. The model prices the parlay by counting how often *all* legs hit in the same simulated game, so correlated legs are priced as a combination, and shows that next to the "if independent" price and the EV against your book's odds.
- **Edge board**: every game with sportsbook lines is simulated 10,000 times and compared with FanDuel's price (lines from [The Odds API](https://the-odds-api.com)), ranked by expected value. Bets with very large gaps are flagged "check news". *(Tab hidden for now; its data still feeds the Today page, the picker badges and player cards. Remove `hidden` from the Edge board tab button in `site/index.html` to bring it back.)*
- **Game day**: enter any game situation (score, clock, possession, field position, down and distance, timeouts) or load it from the replay, and the model simulates the rest of the game for live win probability, projected final, fair live moneyline and pregame spread/total odds. On 4th down it compares going for it, kicking and punting by win probability, and flags toss-ups that fall inside the simulation's noise.
- **Win-probability chart** in the replay: the chance of winning before every snap (300 sims each). Click the chart to jump to that moment.
- **Fantasy**: weekly projections for every QB, RB, WR, TE, K and D/ST (PPR, half or standard) for this week's remaining games and next week's. Each shows a floor-to-ceiling range and boom/bust chances. Tick 2–4 players for a start/sit comparison that gives each player's chance of scoring the most. The player panel also charts fantasy points game by game.
- **Head-to-head**: in any player panel, **⇄ Compare** picks a second player. You get side-by-side bars for recent games against your line, plus averages, hit rates, usage share, the model's next-game projection and fantasy projections.
- **Season**: every remaining game is simulated with the engine, then the rest of the season is replayed 10,000 times. That gives playoff, division, #1-seed, conference and Super Bowl odds (the NFL's tiebreakers, 14-team bracket) and the race for the #1 pick. **Power rankings** rate each team in points versus an average opponent, split into offense and defense, with a week-by-week trend line, rank movement and rest-of-schedule difficulty. Click any team for its seed and win-total distributions and its remaining games. **Playoff picture** shows the seeds and bracket if the season ended today or if every favorite wins out. In the last two weeks it adds what each team needs: `scripts/playoffs.js` tries every win, loss and tie that matters and lists what clinches a spot, a division or the #1 seed, what knocks a team out, and its chances by its own results. `scripts/tiebreak.js` reproduces every real playoff field from 2002 to 2025, and the solver matched the NFL's published week 17 scenarios for 2026 exactly.
- **Player panel**: click any player name (QBs also get a combined **Pass + Rush yds** view, which is in the prop table too) (props, edge board, rosters, box scores, parlay legs) to see a chart of their recent games against a prop line you choose, hit rates, a game log with target and carry shares, and the model's projection and odds for their next game. It also shows the sportsbook line when there is one, plus how the opponent's defense ranks.
- **Both sides agree**: for each game this week, lines where the player or team has hit it 75%+ this season *and* the opponent's defense has allowed it 75%+ (5+ games each). Player lines compare by role (a WR2 against what each defense allowed to WR2s, roles from usage over the last six games). Lines are FanDuel's own when posted (main and alternate player lines, alternate spreads/totals/team totals, and half/quarter markets, pulled for games in the next 48 hours), otherwise an estimated main line or an alt line from the same "X+" ladders FanDuel and DraftKings offer, one per player, bet and period. Each line gets an estimated fair price (half the model, half the last 8 games), and anything around −500 or shorter is dropped as a heavy favorite. Halves and quarters are included (team totals, game totals and spreads with alternates, period props for the main players, and "team that scores last wins"). Each game also flags its biggest "only one side agrees" split. Built by `scripts/agree.js`.
- **Prices are FanDuel's** (The Odds API, `bookmakers=fanduel`; set `ODDS_BOOKS` to compare more books). They're pulled on the overnight run, so the bet slip lets you edit any leg's line and price to match the app before you bet; the model re-prices that exact line.
- **Incentive watch** (Today page): reported contract incentives (`config/incentives.json`, a hand-kept list of stat bonuses: player, target, pay) tracked against this season's box scores, with each player's chance to get there this week and by season's end, the next game and a + slip button for the yards he still needs. Built by `scripts/incentives.py`.
- **My bets**: save a bet from the bet slip (with your book's odds, stake and book) or add one by hand. Saved slip bets grade themselves from final scores and box scores (a player who doesn't play voids his leg; parlays with a pushed or voided leg are repriced). Shows record, profit, ROI, a profit-over-time chart, breakdowns by bet type and book, and how many wins the model expected. Bets are stored in the browser (localStorage), with optional sync across devices through a private GitHub gist (paste a token with only the `gist` scope on each device; edits and deletions merge by timestamp), plus backup/restore and CSV export.
- **Defense vs position** (player cards): what the player's next opponent allows per game to his position for the selected stat, with its league rank, the league average, how the top player at that position has done against them, and their last 5 games. Built by `scripts/defense_pos.js`.
- **Model picks** (Projections & props): for each game, the 3 best FanDuel props by the model (52–80% model chance, positive value, priced −300 or longer, one per player). Each card shows the pick and price, the model's projection, chance and a grade, the player's last 10 games against the line, how the opponent has defended his position (rank and per-game average) and FanDuel's alternate lines in the same direction. Built by `scripts/picks.js`.
- **Finished games**: pick a game that's over in Projections & props to see its final box score instead of a simulation: linescore, team stats, scoring plays and passing/rushing/receiving/kicking lines for both teams, plus what the model projected before kickoff and whether its picks hit. **Simulate this matchup anyway** still runs the sims. Box scores are built from nflverse play-by-play by `scripts/box_scores.py`.
- **Ask the Council**: on each Today game card and in the bet slip, opens [AI Council](https://jlabianca.github.io/ai-council/) with the model's numbers attached, so Claude, ChatGPT, Perplexity, Gemini and Muse research the game and weigh in against the sim.
- **Scorecard**: every projection is saved before kickoff and graded afterwards, covering straight-up, against the spread, totals, strong picks, units at −110, and a Brier score against the market. Weeks 3–8 were backfilled from models rebuilt with only the data available before each week.

The site is fully static: one JSON model file and plain JavaScript, with no server. It's hosted on GitHub Pages, and a scheduled GitHub Action rebuilds the model from fresh nflverse data every day.

## How the model works

`scripts/build_data.py` reads nflverse play-by-play, weekly rosters, injury reports and the schedule (with closing lines), then writes `site/data/model.json`:

- **Team rates (offense and defense)**: sack, scramble, interception and completion rates, yards per completion and per carry, and pass rate over expected (by down, distance and game script). Rates are recency-weighted (half-life of 8 games), the prior season counts at a small weight, and everything is shrunk toward league average.
- **Matchups**: offense and defense rates are combined with log5, and yards are scaled by the defense's yards allowed. Home teams get about 1.5 points of edge.
- **Players**: carry and target shares come from recent games (half-life of 3 games) and only count weeks the player was active, so missed games don't drag down his usage when he returns, with separate red-zone and goal-line shares. Each player has a catch rate and their own yardage samples, so a deep threat and a check-down back produce different stat lines.
- **Situations**: league tables cover 4th-down go/punt/FG decisions, field-goal make rate by distance, kickoff and punt field position, penalties, field-zone yardage near the goal line, the clock (normal pace, hurry-up, milking the clock), kneel-downs, timeouts and overtime.

- **Weather**: the effects of wind (above 10 mph), cold (below 40°F), rain and snow on pass rate, sacks, completions, interceptions, yards per completion and carry, fumbles, and field-goal and extra-point accuracy. These are measured from 2018–2026 play-by-play by `scripts/fit_weather.py`, which compares every offense and defense with its own season average so that cold-weather teams being good or bad doesn't skew the results. Noisy effects are shrunk toward zero. Upcoming games get a forecast for kickoff ±3 hours from [Open-Meteo](https://open-meteo.com) (free, no API key). Domes and retractable roofs are treated as indoor. Completed games use the conditions that were actually reported. On the site you can also ignore the weather or enter your own.
- **Quarterbacks**: each QB's own sack, scramble, completion and interception rates and yards per completion, shrunk toward a "backup QB" baseline. The team's passing numbers are adjusted by how the starter compares with the QB mix that produced them, so a backup starting lowers the offense. Every active QB on the roster can be picked as the starter in the Injuries / usage tab.

`site/js/sim.js` plays the game one snap at a time from those tables. `scripts/calibrate.js` then sets five global dials so the simulated league matches the real season's plays, pass attempts, passing yards, rushing yards and points per game.

**Game-day uncertainty**: every simulated game draws its own form for each offense (completions, yards, pass/run lean, pace) and its own split of touches, so ranges are as wide as real results.

**Betting line**: `scripts/anchor.js` nudges each upcoming game's simulated score 70% of the way to the posted spread and total (30% stays the model's own view), because that mix tested better than the ratings alone. Change `--weight` in `.github/workflows/update.yml` (0 turns it off).

### Backtest (2025 weeks 4-18 and 2026 weeks 4-16, 415 games, each week using only earlier data)

| | Before (Dec 2026) | Now | Closing market |
|---|---|---|---|
| Margin error (MAE) | 10.10 | 9.57 | 9.49 |
| Total error (MAE) | 10.42 | 10.08 | 10.04 |
| Win-probability log loss | 0.638 | 0.611 | 0.608 |

Player projections (CRPS, lower is better) improved by 4% on passing yards, 4% on rushing yards, 3% on receiving yards, 6% on catches and 9% on carries and pass attempts. The simulated 80% range now holds the real number about 70-87% of the time depending on the stat (it was 61-76%). Settings were tuned mainly on 2025 and checked on 2026. **Bottom line: it does not beat the closing line on spreads.** Treat a gap between the model and the market as a reason to dig in, not as a bet. To rerun: `scripts/backtest.sh base`, change something, `scripts/backtest.sh try`, then `python scripts/backtest_report.py base try`.

### On your phone

The site can be installed like an app. On iPhone, open it in Safari, tap **Share**, then **Add to Home Screen**. On Android, open it in Chrome, open the **⋮** menu, then **Install app**. It opens full-screen, remembers your tab, replay speed and fantasy scoring format, and still works offline with the last data it downloaded.

## Run locally

```bash
pip install -r requirements.txt
python scripts/build_data.py          # downloads nflverse data into data_raw/, writes site/data/model.json
node scripts/calibrate.js             # tunes clock/scoring constants
cd site && python -m http.server 8000 # open http://localhost:8000
```

Opening `index.html` straight from disk won't work, because the page has to fetch the JSON file. Use the local server above.

## Deploy on GitHub Pages

1. Create a new repository on GitHub, then push this folder to it (`git init && git add . && git commit -m "Gridiron Sim" && git branch -M main && git remote add origin https://github.com/<you>/<repo>.git && git push -u origin main`).
2. In the repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. The workflow in `.github/workflows/update.yml` runs on every push, once a day overnight, after each Sunday game window and the morning after SNF, MNF and TNF (so finals, box scores, the scorecard and playoff odds update after games), and on demand from the **Actions** tab. Claude scheduled tasks also start a full run about an hour before the 1pm, 4pm and 8pm ET kickoffs (games already underway keep their pre-game lines). GitHub often starts its own scheduled runs late, so use **Run workflow** for an instant refresh. Only the overnight run and manual **Run workflow** runs pull sportsbook odds; code pushes and post-game refreshes reuse the last lines, so they don't spend API credits. It rebuilds the model and deploys the site to `https://<you>.github.io/<repo>/`.

### Sportsbook lines (optional)

The edge board needs a free API key from [The Odds API](https://the-odds-api.com), saved as the repository secret `ODDS_API_KEY` (Settings → Secrets and variables → Actions). The free plan allows 500 credits a month. Each daily run spends 3 credits on game lines. Player props (passing, rushing and receiving yards, receptions, anytime TD) cost 5 credits per game, so they're only fetched once a game is within about 30 hours of kickoff. That comes to roughly 100 credits a week. Without a key, everything else still works.

## Known limitations / ideas

- No rest days, travel or coaching changes. QB effects only cover passing efficiency, not play-calling.
- Weather effects are averages over every regular-season game from 2018 to 2026. Snow is rare (around 0.7% of games), so its effects are uncertain and shrunk heavily.
- Two-point conversions, onside kicks and return touchdowns on kicks aren't modelled.
- Receiver yardage samples are small early in the season and get shrunk toward the team average.
- Lines refresh once a day (around 6–7am ET). Click "Run workflow" in the Actions tab to refresh them on demand, which costs credits.

## Data and credits

Play-by-play, rosters, injury reports and the player directory come from [nflverse](https://github.com/nflverse/nflverse-data) (CC BY 4.0). The schedule and closing lines come from [nflverse/nfldata](https://github.com/nflverse/nfldata). This project isn't affiliated with the NFL. It's for entertainment and research.
