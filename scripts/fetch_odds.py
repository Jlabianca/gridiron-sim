"""Fetch NFL game lines and player props from The Odds API into site/data/odds.json.

    ODDS_API_KEY=... python scripts/fetch_odds.py [--out site/data/odds.json] [--props-hours 30]

Credit budget (paid 20K plan): game lines cost 3 credits per run (h2h + spreads + totals, FanDuel).
Player props, FanDuel's alternate player lines and the game/period markets cost 1 credit per market
returned per game, and are fetched for games kicking off within --props-hours (default 48h): roughly
30-40 credits per game per pull, so ~1,000-1,200 credits a week with one pull a day.
Props already fetched earlier are kept, so the board stays filled between runs.
"""
import argparse
import json
import os
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

API = "https://api.the-odds-api.com/v4"
SPORT = "americanfootball_nfl"
PROP_MARKETS = ["player_pass_yds", "player_rush_yds", "player_reception_yds", "player_receptions", "player_anytime_td"]
# FanDuel's alternate ("X+") player lines and game/period lines, for "Both sides agree". Requested in
# small groups so one market the book or API doesn't offer can't sink the rest. The API only charges
# for markets that come back with odds.
ALT_GROUPS = [
    ["player_pass_yds_alternate", "player_rush_yds_alternate", "player_reception_yds_alternate", "player_receptions_alternate"],
    ["player_rush_reception_yds_alternate", "player_pass_tds_alternate", "player_pass_attempts", "player_pass_completions", "player_rush_attempts"],
    ["alternate_spreads", "alternate_totals", "team_totals", "alternate_team_totals"],
    ["spreads_h1", "totals_h1", "team_totals_h1", "alternate_spreads_h1", "alternate_totals_h1", "alternate_team_totals_h1"],
    ["spreads_h2", "totals_h2", "team_totals_h2", "alternate_spreads_h2", "alternate_totals_h2", "alternate_team_totals_h2"],
    ["spreads_q1", "totals_q1", "team_totals_q1", "alternate_spreads_q1", "alternate_totals_q1", "alternate_team_totals_q1"],
    ["spreads_q2", "totals_q2", "team_totals_q2", "spreads_q3", "totals_q3", "team_totals_q3", "spreads_q4", "totals_q4", "team_totals_q4"],
]
# FanDuel only, so prices on the site match the FanDuel app (set ODDS_BOOKS to compare more books;
# with several books the site shows the best price among them)
BOOKS = os.environ.get("ODDS_BOOKS", "fanduel")
TEAMS = {
    "Arizona Cardinals": "ARI", "Atlanta Falcons": "ATL", "Baltimore Ravens": "BAL", "Buffalo Bills": "BUF",
    "Carolina Panthers": "CAR", "Chicago Bears": "CHI", "Cincinnati Bengals": "CIN", "Cleveland Browns": "CLE",
    "Dallas Cowboys": "DAL", "Denver Broncos": "DEN", "Detroit Lions": "DET", "Green Bay Packers": "GB",
    "Houston Texans": "HOU", "Indianapolis Colts": "IND", "Jacksonville Jaguars": "JAX", "Kansas City Chiefs": "KC",
    "Las Vegas Raiders": "LV", "Los Angeles Chargers": "LAC", "Los Angeles Rams": "LA", "Miami Dolphins": "MIA",
    "Minnesota Vikings": "MIN", "New England Patriots": "NE", "New Orleans Saints": "NO", "New York Giants": "NYG",
    "New York Jets": "NYJ", "Philadelphia Eagles": "PHI", "Pittsburgh Steelers": "PIT", "San Francisco 49ers": "SF",
    "Seattle Seahawks": "SEA", "Tampa Bay Buccaneers": "TB", "Tennessee Titans": "TEN", "Washington Commanders": "WAS",
}


def get(path, key, **params):
    params["apiKey"] = key
    url = f"{API}{path}?{urllib.parse.urlencode(params)}"
    with urllib.request.urlopen(url, timeout=30) as r:
        remaining = r.headers.get("x-requests-remaining")
        return json.load(r), (int(float(remaining)) if remaining else None)


def books_view(event):
    """{market: [(book, outcome), ...]} flattened across bookmakers."""
    out = {}
    for b in event.get("bookmakers", []):
        for m in b.get("markets", []):
            for o in m.get("outcomes", []):
                out.setdefault(m["key"], []).append((b.get("title", b["key"]), o))
    return out


def best(outcomes, pred):
    """Best (highest) American price among outcomes matching pred -> (price, book)."""
    c = [(o["price"], book) for book, o in outcomes if pred(o)]
    return max(c, key=lambda x: x[0]) if c else (None, None)


def consensus_point(outcomes, pred):
    pts = [o.get("point") for _, o in outcomes if pred(o) and o.get("point") is not None]
    return max(set(pts), key=pts.count) if pts else None


def game_lines(ev, away, home):
    bv = books_view(ev)
    g = {}
    h2h = bv.get("h2h", [])
    for side, name in (("away", ev["away_team"]), ("home", ev["home_team"])):
        g[f"ml_{side}"], g[f"ml_{side}_book"] = best(h2h, lambda o, n=name: o["name"] == n)
    sp = bv.get("spreads", [])
    hp = consensus_point(sp, lambda o: o["name"] == ev["home_team"])
    if hp is not None:
        g["spread_home"] = hp  # e.g. -3.5 = home favored by 3.5
        g["spread_home_price"], g["spread_home_book"] = best(sp, lambda o: o["name"] == ev["home_team"] and o.get("point") == hp)
        g["spread_away_price"], g["spread_away_book"] = best(sp, lambda o: o["name"] == ev["away_team"] and o.get("point") == -hp)
    tt = bv.get("totals", [])
    tp = consensus_point(tt, lambda o: o["name"] == "Over")
    if tp is not None:
        g["total"] = tp
        g["over_price"], g["over_book"] = best(tt, lambda o: o["name"] == "Over" and o.get("point") == tp)
        g["under_price"], g["under_book"] = best(tt, lambda o: o["name"] == "Under" and o.get("point") == tp)
    return g


def props(ev):
    bv = books_view(ev)
    out = []
    for market in PROP_MARKETS:
        oc = bv.get(market, [])
        players = sorted({o.get("description") for _, o in oc if o.get("description")})
        for pl in players:
            mine = [(b, o) for b, o in oc if o.get("description") == pl]
            if market == "player_anytime_td":
                price, book = best(mine, lambda o: o["name"] in ("Yes", "Over"))
                if price is not None:
                    out.append(dict(player=pl, market=market, line=0.5, over_price=price, over_book=book))
                continue
            pt = consensus_point(mine, lambda o: o["name"] == "Over")
            if pt is None:
                continue
            op, ob = best(mine, lambda o: o["name"] == "Over" and o.get("point") == pt)
            up, ub = best(mine, lambda o: o["name"] == "Under" and o.get("point") == pt)
            out.append(dict(player=pl, market=market, line=pt, over_price=op, over_book=ob, under_price=up, under_book=ub,
                            books=len({b for b, _ in mine})))
    return out


def alt_lines(ev):
    """Every outcome of the alternate / period markets, compact: {market: [[who, side, point, price], ...]}.
    who = player name (player markets) or team abbreviation (team markets) or "" (game totals);
    side = Over / Under, or a team abbreviation for spreads."""
    out = {}
    for b in ev.get("bookmakers", []):
        for m in b.get("markets", []):
            if m["key"] in PROP_MARKETS or m["key"] in ("h2h", "spreads", "totals"):
                continue
            rows = out.setdefault(m["key"], [])
            for o in m.get("outcomes", []):
                if o.get("price") is None:
                    continue
                desc, name = o.get("description") or "", o.get("name") or ""
                who = TEAMS.get(desc, desc)
                side = TEAMS.get(name, name)
                rows.append([who, side, o.get("point"), o["price"]])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="site/data/odds.json")
    ap.add_argument("--props-hours", type=float, default=48)
    ap.add_argument("--min-credits", type=int, default=40, help="skip props when fewer credits remain")
    a = ap.parse_args()
    key = os.environ.get("ODDS_API_KEY")
    if not key:
        print("odds: ODDS_API_KEY not set, skipping"); return
    old = {}
    if os.path.exists(a.out):
        try:
            old = json.load(open(a.out))
        except Exception:
            old = {}
    now = datetime.now(timezone.utc)
    events, remaining = get(f"/sports/{SPORT}/odds", key, regions="us", markets="h2h,spreads,totals",
                            oddsFormat="american", bookmakers=BOOKS)
    games = {}
    n_props = n_alt = 0
    for ev in events:
        away, home = TEAMS.get(ev["away_team"]), TEAMS.get(ev["home_team"])
        if not away or not home:
            continue
        ko = datetime.fromisoformat(ev["commence_time"].replace("Z", "+00:00"))
        gid = f"{away}@{home}"
        if ko <= now:
            # already kicked off: these would be live in-game lines, so keep the last pre-game ones
            started = old.get("games", {}).get(gid)
            if started and started.get("event_id") == ev["id"]:
                games[gid] = started
            continue
        g = dict(event_id=ev["id"], away=away, home=home, commence=ev["commence_time"], lines_updated=now.isoformat(timespec="minutes"))
        g.update(game_lines(ev, away, home))
        prev = old.get("games", {}).get(gid, {})
        if prev.get("event_id") == ev["id"] and prev.get("props"):
            g["props"], g["props_updated"] = prev["props"], prev.get("props_updated")
            if prev.get("alts"):
                g["alts"] = prev["alts"]
        if timedelta(0) < ko - now <= timedelta(hours=a.props_hours) and (remaining is None or remaining >= a.min_credits):
            try:
                pe, remaining = get(f"/sports/{SPORT}/events/{ev['id']}/odds", key, regions="us",
                                    markets=",".join(PROP_MARKETS), oddsFormat="american", bookmakers=BOOKS)
                g["props"] = props(pe)
                g["props_updated"] = now.isoformat(timespec="minutes")
                n_props += 1
                alts = {}
                for grp in ALT_GROUPS:
                    try:
                        ae, remaining = get(f"/sports/{SPORT}/events/{ev['id']}/odds", key, regions="us",
                                            markets=",".join(grp), oddsFormat="american", bookmakers=BOOKS)
                        alts.update(alt_lines(ae))
                    except Exception as e:
                        print(f"odds: alt group {grp[0]}.. skipped for {gid}: {e}")
                g["alts"] = alts
                n_alt += sum(len(v) for v in alts.values())
            except Exception as e:
                print(f"odds: props failed for {gid}: {e}")
        games[gid] = g
    json.dump(dict(updated=now.isoformat(timespec="minutes"), credits_remaining=remaining, games=games), open(a.out, "w"))
    print(f"odds: {len(games)} games with lines, props refreshed for {n_props} ({n_alt} FanDuel alt/period lines), credits remaining {remaining}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # never break the site build over odds
        print("odds: failed:", e)
        sys.exit(0)
