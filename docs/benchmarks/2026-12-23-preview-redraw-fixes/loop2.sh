cd /private/tmp/claude-clones/aleph-heavy-adr
run() { for i in $(seq 1 60); do I=$(top -l 2 -n 0 | grep "CPU usage" | tail -1 | sed "s/.*sys, \([0-9.]*\)%.*/\1/"); [ $(echo "$I >= 5" | bc) = 1 ] && break; sleep 20; done
echo "== $5 idle $I $(date +%T)"; python3 gui_run.py $1 manual preface.gm $2 $3 $5 --limit $4 $6; }
for v in after before; do run ${v}2 switch 0 700 switch-$v --keep; done
for r in 1 2 3; do for v in before after; do
run ${v}2 scroll,jump,zoom 0 400 auto-$v-$r; run ${v}2 scroll,jump,zoom 600 500 d600-$v-$r; run ${v}2 edit 0 500 edit-$v-$r; run ${v}2 resave 0 600 resave-$v-$r; done; done
