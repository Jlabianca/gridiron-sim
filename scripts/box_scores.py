"""Box scores for every finished game of the season, from nflverse play-by-play.

Writes one small file per game, site/data/box/<game_id>.json, which the site loads when you
open a finished game. Includes the score by quarter, team stats, every player's passing,
rushing, receiving and kicking line, and the scoring plays.

    python scripts/box_scores.py [--season 2026] [--raw data_raw] [--out site/data/box]
"""
import argparse
import json
import os
import re

import numpy as np
import pandas as pd


def mmss(secs):
    secs = int(round(secs))
    return f"{secs // 60}:{secs % 60:02d}"


def to_secs(t):
    if not isinstance(t, str) or ":" not in t:
        return 0
    m, s = t.split(":")[:2]
    return int(m) * 60 + int(float(s))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--season", type=int, default=None)
    ap.add_argument("--raw", default="data_raw")
    ap.add_argument("--out", default="site/data/box")
    a = ap.parse_args()
    if a.season is None:
        g = pd.read_csv(os.path.join(a.raw, "games.csv"))
        a.season = int(g[g.home_score.notna()].season.max())
    d = pd.read_parquet(os.path.join(a.raw, f"pbp_{a.season}.parquet"))
    d = d[d.season_type.isin(["REG", "POST"])]
    players = pd.read_csv(os.path.join(a.raw, "players.csv"), low_memory=False)
    full = dict(zip(players.gsis_id, players.display_name))
    pos = dict(zip(players.gsis_id, players.position))
    os.makedirs(a.out, exist_ok=True)
    num = lambda s: pd.to_numeric(s, errors="coerce").fillna(0)

    written = 0
    index = {}
    for gid, g in d.sort_values(["game_id", "play_id"]).groupby("game_id", sort=False):
        home, away = g.home_team.iloc[0], g.away_team.iloc[0]
        # only finished games: the last play has a final score (nflverse marks "END GAME")
        if not (g.desc.astype(str).str.contains("END GAME").any() or g.qtr.max() >= 4 and g.game_seconds_remaining.min() <= 0):
            continue
        hs, as_ = int(num(g.total_home_score).max()), int(num(g.total_away_score).max())
        # score by quarter
        lines = {"away": [], "home": []}
        prev_h = prev_a = 0
        for q in sorted(g.qtr.dropna().unique()):
            gq = g[g.qtr <= q]
            h, aw = int(num(gq.total_home_score).max()), int(num(gq.total_away_score).max())
            lines["home"].append(h - prev_h); lines["away"].append(aw - prev_a)
            prev_h, prev_a = h, aw

        sc = g[g.play_type.isin(["pass", "run"]) & (num(g.two_point_attempt) != 1)]
        team = {}
        for t in (away, home):
            o = sc[sc.posteam == t]
            pyds = num(o[o.play_type == "pass"].passing_yards).sum()
            sack_y = -num(o[num(o.sack) == 1].yards_gained).sum()
            ryds = num(o[o.play_type == "run"].rushing_yards).sum()
            third = o[o.down == 3]
            conv = int(num(third.third_down_converted).sum()); fail = int(num(third.third_down_failed).sum())
            pen = g[(g.penalty_team == t) & (num(g.penalty) == 1)]
            dr = g[g.posteam == t].drop_duplicates("fixed_drive")
            top = sum(to_secs(x) for x in dr.drive_time_of_possession)
            team[t] = dict(
                plays=int(len(o)), yards=int(pyds - sack_y + ryds), pass_yds=int(pyds - sack_y), rush_yds=int(ryds),
                ypp=round(float((pyds - sack_y + ryds) / max(1, len(o))), 1),
                first_downs=int(num(o.first_down).sum()), third=f"{conv}/{conv + fail}",
                turnovers=int(num(o.interception).sum() + num(o.fumble_lost).sum()), sacks=int(num(o.sack).sum()),
                penalties=f"{len(pen)}-{int(num(pen.penalty_yards).sum())}", top=mmss(top) if top else None,
            )

        # each team's opening drive: any 20+ yard play / 20+ yard pass, and whether it scored
        first_drive = {}
        for t in (away, home):
            dt = g[g.posteam == t].dropna(subset=["fixed_drive"])
            if not len(dt):
                continue
            fd = dt[dt.fixed_drive == dt.fixed_drive.min()]
            plays = fd[fd.play_type.isin(["pass", "run"]) & (num(fd.two_point_attempt) != 1)]
            yg = num(plays.yards_gained)
            res = str(fd.fixed_drive_result.iloc[0]) if "fixed_drive_result" in fd else ""
            first_drive[t] = dict(play20=bool((yg >= 20).any()), pass20=bool(((plays.play_type == "pass") & (yg >= 20)).any()),
                                  td=res == "Touchdown", score=res in ("Touchdown", "Field goal"))

        def name(pid, fallback):
            return full.get(pid, fallback) if isinstance(pid, str) else fallback

        P = {}

        def pl(pid, nm, tm):
            if pid not in P:
                P[pid] = dict(id=pid, name=name(pid, nm), team=tm, pos=pos.get(pid, "") if isinstance(pos.get(pid, ""), str) else "",
                              pc=0, pa=0, py=0, ptd=0, pint=0, sk=0, ra=0, ry=0, rtd=0, rlong=0, tg=0, rec=0, recy=0, rectd=0, reclong=0,
                              q={k: [0, 0, 0, 0, 0] for k in ("ra", "ry", "rec", "recy")})   # by quarter, index 4 = overtime
            return P[pid]

        def qi(r):
            return min(int(r.qtr), 5) - 1 if not pd.isna(r.qtr) else 3
        ps = sc[sc.play_type == "pass"]
        for r in ps.itertuples():
            if isinstance(r.passer_player_id, str):
                p = pl(r.passer_player_id, r.passer_player_name, r.posteam)
                if r.sack == 1:
                    p["sk"] += 1
                else:
                    p["pa"] += 1; p["pc"] += int(r.complete_pass == 1); p["py"] += int(r.passing_yards or 0) if not pd.isna(r.passing_yards) else 0
                    p["ptd"] += int(r.pass_touchdown == 1); p["pint"] += int(r.interception == 1)
            if isinstance(r.receiver_player_id, str) and r.sack != 1:
                q = pl(r.receiver_player_id, r.receiver_player_name, r.posteam)
                q["tg"] += 1
                if r.complete_pass == 1:
                    y = 0 if pd.isna(r.receiving_yards) else int(r.receiving_yards)
                    q["rec"] += 1; q["recy"] += y; q["reclong"] = max(q["reclong"], y); q["rectd"] += int(r.pass_touchdown == 1)
                    q["q"]["rec"][qi(r)] += 1; q["q"]["recy"][qi(r)] += y
        for r in sc[sc.play_type == "run"].itertuples():
            if isinstance(r.rusher_player_id, str):
                p = pl(r.rusher_player_id, r.rusher_player_name, r.posteam)
                y = 0 if pd.isna(r.rushing_yards) else int(r.rushing_yards)
                p["ra"] += 1; p["ry"] += y; p["rlong"] = max(p["rlong"], y); p["rtd"] += int(r.rush_touchdown == 1)
                p["q"]["ra"][qi(r)] += 1; p["q"]["ry"][qi(r)] += y
        kick = {}
        for r in g[g.play_type.isin(["field_goal", "extra_point"]) & g.kicker_player_id.notna()].itertuples():
            k = kick.setdefault(r.kicker_player_id, dict(id=r.kicker_player_id, name=name(r.kicker_player_id, r.kicker_player_name), team=r.posteam, fgm=0, fga=0, long=0, xpm=0, xpa=0))
            if r.play_type == "field_goal":
                k["fga"] += 1
                if r.field_goal_result == "made":
                    k["fgm"] += 1; k["long"] = max(k["long"], int(r.kick_distance or 0))
            else:
                k["xpa"] += 1; k["xpm"] += int(r.extra_point_result == "good")

        # scoring plays (score shown after the try that follows a touchdown)
        scoring = []
        rows = g.reset_index(drop=True)
        for i, r in rows.iterrows():
            kind = None
            if r.touchdown == 1 and r.play_type != "extra_point":
                kind = "TD"
            elif r.play_type == "field_goal" and r.field_goal_result == "made":
                kind = "FG"
            elif r.safety == 1:
                kind = "Safety"
            if not kind:
                continue
            after = rows.iloc[min(i + 2, len(rows) - 1)] if kind == "TD" else r
            j = i
            if kind == "TD":   # find the try right after the TD
                for k in range(i + 1, min(i + 4, len(rows))):
                    if rows.loc[k, "play_type"] == "extra_point" or rows.loc[k, "two_point_attempt"] == 1:
                        j = k; break
            after = rows.loc[j]
            scorer = r.td_team if kind == "TD" and isinstance(r.td_team, str) else (r.posteam if kind != "Safety" else r.defteam)
            desc = re.sub(r"\s+", " ", str(r.desc)).strip()
            desc = re.sub(r"^\(\s*\d+:\d+\s*\)\s*", "", desc)
            scoring.append(dict(q=int(r.qtr), clock=str(r.time) if isinstance(r.time, str) else "", team=scorer, kind=kind,
                                desc=desc[:180], away=int(num(pd.Series([after.total_away_score])).iloc[0]), home=int(num(pd.Series([after.total_home_score])).iloc[0])))

        out = dict(game_id=gid, season=int(g.season.iloc[0]), week=int(g.week.iloc[0]), away=away, home=home,
                   away_score=as_, home_score=hs, linescore=lines, ot=bool(g.qtr.max() >= 5),
                   stadium=g.stadium.iloc[0] if "stadium" in g and isinstance(g.stadium.iloc[0], str) else "",
                   weather=g.weather.iloc[0] if isinstance(g.weather.iloc[0], str) else "",
                   team_stats=team, players=sorted(P.values(), key=lambda p: -(p["pa"] * 3 + p["ra"] + p["tg"])),
                   kickers=list(kick.values()), scoring=scoring, first_drive=first_drive)
        with open(os.path.join(a.out, f"{gid}.json"), "w") as f:
            json.dump(out, f, separators=(",", ":"))
        index[gid] = [away, as_, home, hs]
        written += 1
    with open(os.path.join(a.out, "index.json"), "w") as f:
        json.dump(index, f, separators=(",", ":"))
    print(f"box scores: {written} finished games written to {a.out}")


if __name__ == "__main__":
    main()
