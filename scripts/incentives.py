"""Incentive watch: progress on reported NFL contract incentives, from this season's box scores.

    python scripts/incentives.py [--config config/incentives.json] [--box site/data/box]
                                 [--pbp data_raw/pbp_<season>.parquet] [--model site/data/model.json]
                                 [--out site/data/incentives.json]

config/incentives.json is a hand-kept list (player, gsis id, team, stat, target, pay). Stats are
counted from the site's own box scores (sacks from play-by-play), so progress updates with every
refresh. Chances come from the player's own games this season: "this week" is how often he has
put up what he still needs in one game (last 8 games), and "by season's end" resamples his games
for the games his team has left.
"""
import argparse, glob, json, os, random

import pandas as pd

STAT_LABEL = {"recy": "receiving yards", "rec": "receptions", "rectd": "receiving TDs", "ry": "rushing yards",
              "rtd": "rushing TDs", "scrim": "scrimmage yards", "td": "total TDs", "py": "passing yards",
              "ptd": "passing TDs", "sacks": "sacks", "ints": "interceptions"}
LEG_STAT = {"recy": "recy", "rec": "rec", "ry": "ry", "scrim": "rry", "py": "py"}   # bettable in the slip


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config/incentives.json")
    ap.add_argument("--box", default="site/data/box")
    ap.add_argument("--pbp", default=None)
    ap.add_argument("--model", default="site/data/model.json")
    ap.add_argument("--out", default="site/data/incentives.json")
    a = ap.parse_args()
    cfg = json.load(open(a.config))
    model = json.load(open(a.model))
    season = model["season"]
    if cfg.get("season") != season:
        json.dump({"season": season, "items": [], "note": "No incentive list for this season yet."}, open(a.out, "w"))
        print("incentives: no list for", season); return

    # per-player game logs (regular season) from the box scores
    logs = {}
    for f in sorted(glob.glob(os.path.join(a.box, f"{season}_*.json"))):
        g = json.load(open(f))
        if g["week"] > 18: continue
        for p in g["players"]:
            v = dict(recy=p["recy"], rec=p["rec"], rectd=p["rectd"], ry=p["ry"], rtd=p["rtd"], scrim=p["ry"] + p["recy"],
                     td=p["rtd"] + p["rectd"], py=p["py"], ptd=p["ptd"], sacks=0, ints=0)
            logs.setdefault(p["id"], {})[g["week"]] = v
    # sacks (and half sacks) from play-by-play
    pbp_path = a.pbp or f"data_raw/pbp_{season}.parquet"
    if os.path.exists(pbp_path):
        pbp = pd.read_parquet(pbp_path, columns=["season_type", "week", "sack_player_id", "half_sack_1_player_id", "half_sack_2_player_id", "interception_player_id"])
        pbp = pbp[pbp.season_type == "REG"]
        for col, w in (("sack_player_id", 1.0), ("half_sack_1_player_id", 0.5), ("half_sack_2_player_id", 0.5)):
            for (pid, wk), n in pbp.dropna(subset=[col]).groupby([col, "week"]).size().items():
                d = logs.setdefault(pid, {}).setdefault(int(wk), dict.fromkeys(STAT_LABEL, 0))
                d["sacks"] = d.get("sacks", 0) + n * w
        for (pid, wk), n in pbp.dropna(subset=["interception_player_id"]).groupby(["interception_player_id", "week"]).size().items():
            d = logs.setdefault(pid, {}).setdefault(int(wk), dict.fromkeys(STAT_LABEL, 0))
            d["ints"] = d.get("ints", 0) + n
    sched = model["schedule"]
    through = model["through_week"]
    rng = random.Random(7)
    items = []
    for inc in cfg["incentives"]:
        pid, k, target = inc["pid"], inc["stat"], inc["target"]
        lg = logs.get(pid, {})
        team_games = [g for g in sched if inc["team"] in (g["away"], g["home"]) and g["week"] <= 18]
        if k in ("sacks", "ints"):
            # play-by-play only shows a defender when he gets a sack / pick, so count every team game (0 when none)
            weeks = [g["week"] for g in team_games if g["home_score"] is not None]
        else:
            weeks = sorted(lg)
        vals = [lg.get(w, {}).get(k, 0) for w in weeks]
        cur = sum(vals)
        left = [g for g in team_games if g["home_score"] is None]
        nxt = left[0] if left else None
        need = max(0, target - cur)
        played = len(vals)
        recent = vals[-8:]
        if need == 0:
            p_week = p_season = 1.0
        elif not recent:
            p_week = p_season = None
        else:
            p_week = sum(v >= need for v in recent) / len(recent)
            hits = 0
            for _ in range(4000):
                if sum(rng.choice(vals) for _ in range(len(left))) >= need: hits += 1
            p_season = hits / 4000 if left else 0.0
        item = dict(inc, label=STAT_LABEL.get(k, k), current=round(cur, 1), need=round(need, 1), games=played,
                    per_game=round(cur / played, 1) if played else 0, games_left=len(left),
                    p_week=None if p_week is None else round(p_week, 3), p_season=None if p_season is None else round(p_season, 3),
                    earned=need == 0, last3=vals[-3:])
        if nxt:
            opp = nxt["home"] if nxt["away"] == inc["team"] else nxt["away"]
            item["next"] = dict(week=nxt["week"], opp=opp, home=nxt["home"] == inc["team"], date=nxt["date"], time=nxt.get("time"),
                                game=f'{nxt["away"]}@{nxt["home"]}')
        if k in LEG_STAT and need > 0:
            item["leg"] = dict(stat=LEG_STAT[k], line=need - 0.5)
        items.append(item)
    out = dict(season=season, through_week=through, list_updated=cfg.get("updated"), source=cfg.get("source"), items=items)
    json.dump(out, open(a.out, "w"))
    live = [i for i in items if not i["earned"]]
    print(f"incentives: {len(items)} tracked, {len(items) - len(live)} earned, {sum(1 for i in live if (i['p_week'] or 0) >= 0.5)} likely this week")


if __name__ == "__main__":
    main()
