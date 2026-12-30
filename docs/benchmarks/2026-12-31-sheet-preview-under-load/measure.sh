#!/bin/zsh
# measures five sheets on the machine as it is, with its CPU use beside them
S=/private/tmp/claude/sheet-run; export GOLEM=$S/golem-3; cd /private/tmp/claude/e2e
for p in "math/logic 05-relations.gm" "lp chapters/07.gm" "rx chapters/03-automata.gm" "man chapters/02-basics.gm" "chem chapters/05.gm"; do
  set -- ${=p}; echo "== $1 $2 $(date +%T) $(sysctl -n vm.loadavg)"
  iostat -w 5 -n 0 > cpu.log & io=$!
  OUT=/private/tmp/claude/e2e/out-$TAG node time.ts $S/$1 $2 5 2>&1 | grep -E "ready|first|built|round|median|rror" | cut -c1-260
  kill $io; awk 'NR>3 && $3 ~ /^[0-9]+$/ {n++; u+=$1; s+=$2; i+=$3} END {if (n) printf "machine: user %.0f%% sys %.0f%% idle %.0f%% (%d samples)\n", u/n, s/n, i/n, n}' cpu.log
done
