#!/bin/bash
# Rebuild the model as it stood before each week of two seasons, simulate that week, save results.
#   scripts/backtest.sh NAME [seasons]     then: python scripts/backtest_report.py base NAME
# Needs play-by-play, rosters and injuries for the seasons (and the season before) in data_raw.
set -e
NAME=$1; SEASONS=${2:-"2025 2026"}; mkdir -p backtest/m/$NAME backtest/res
for s in $SEASONS; do
  python scripts/box_scores.py --season $s --out backtest/box/$s | tail -n 1
  LAST=18; [ "$s" = 2026 ] && LAST=${LAST_WEEK:-16}
  for w in $(seq 4 $LAST); do
    f=backtest/m/$NAME/${s}_$w.json
    python scripts/build_data.py --season $s --week $w --out $f --players-out "" > /dev/null
    node scripts/calibrate.js $f > /dev/null
    node scripts/anchor.js $f --all
    node scripts/backtest.js $s backtest/res/$NAME.$s.$w.json 1000 backtest/box/$s $f:$w
  done
done
