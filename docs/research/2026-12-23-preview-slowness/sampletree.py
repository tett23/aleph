#!/usr/bin/env python3
"""Summarise a /usr/bin/sample file: per thread busy counts, and inclusive counts of symbol patterns
(outermost match only) and top self symbols. usage: sampletree.py FILE [--thread SUBSTR] [--pat a,b,c] [--top N] [--depth-of PATTERN N]"""
import re, sys, collections
a = sys.argv[1:]; f = a.pop(0)
thr = None; pats = []; top = 25; children_of = None; nchild = 12
while a:
    k = a.pop(0)
    if k == "--thread": thr = a.pop(0)
    elif k == "--pat": pats = a.pop(0).split(",")
    elif k == "--top": top = int(a.pop(0))
    elif k == "--children": children_of = a.pop(0); nchild = int(a.pop(0))
txt = open(f, errors="replace").read()
graph = txt.split("Call graph:")[1].split("Total number in stack")[0]
line_re = re.compile(r"^([ +!:|]*?)(\d+) (.*?)(?:  \(in ([^)]*)\))?(?:\s+\+ .*|\s+\[.*)?$")
threads = []; cur = None
for ln in graph.splitlines():
    m = line_re.match(ln)
    if not m: continue
    depth = len(m.group(1)); n = int(m.group(2)); sym = m.group(3).strip(); lib = m.group(4) or ""
    if sym.startswith("Thread_"):
        cur = {"name": sym, "total": n, "rows": []}; threads.append(cur); continue
    if cur is not None: cur["rows"].append((depth, n, sym, lib))
WAIT = ("mach_msg", "__psynch", "kevent", "__ulock_wait", "semaphore_wait", "__workq_kernreturn", "__semwait", "poll", "__select", "read  ", "swtch_pri", "start_wqthread", "__read_nocancel", "_dispatch_sig_thread", "__sigsuspend")
for t in threads:
    rows = t["rows"]; self = collections.Counter()
    for i, (d, n, s, l) in enumerate(rows):
        child = 0; j = i + 1
        while j < len(rows) and rows[j][0] > d:
            if rows[j][0] == min(r[0] for r in rows[i+1:j+1]): pass
            j += 1
        # direct children: next rows with depth > d until depth <= d; direct = minimal depth among them at first occurrence chain
        k = i + 1; dd = None
        while k < len(rows) and rows[k][0] > d:
            if dd is None: dd = rows[k][0]
            if rows[k][0] == dd: child += rows[k][1]
            k += 1
        if n - child > 0: self[(s, l)] += n - child
    t["self"] = self
    t["busy"] = sum(c for (s, l), c in self.items() if not any(s.startswith(w) or w in s for w in WAIT))
print("threads (name total busy):")
for t in sorted(threads, key=lambda t: -t["busy"])[:8]: print("  ", t["name"][:70], t["total"], t["busy"])
sel = [t for t in threads if (thr in t["name"] if thr else True)]
if thr: sel = sel[:1]
for t in sel if thr else sorted(threads, key=lambda t: -t["busy"])[:1]:
    print("== thread", t["name"][:80], "total", t["total"], "busy", t["busy"])
    rows = t["rows"]
    for p in pats:
        inc = 0; skip = None
        for d, n, s, l in rows:
            if skip is not None and d > skip: continue
            skip = None
            if p in s: inc += n; skip = d
        print("  incl %-48s %6d  %5.1f%% of busy" % (p, inc, 100 * inc / max(1, t["busy"])))
    if children_of:
        best = None
        for i, (d, n, s, l) in enumerate(rows):
            if children_of in s and (best is None or n > rows[best][1]): best = i
        if best is not None:
            d0 = rows[best][0]; print("  children of", rows[best][2][:70], rows[best][1]); k = best + 1; out = []
            dd = None
            while k < len(rows) and rows[k][0] > d0:
                if dd is None: dd = rows[k][0]
                if rows[k][0] == dd: out.append((rows[k][1], rows[k][2][:90]))
                k += 1
            for n, s in sorted(out, reverse=True)[:nchild]: print("     %6d %s" % (n, s))
    print("  top self:")
    for (s, l), c in t["self"].most_common(top): print("     %6d %-90s %s" % (c, s[:90], l[:24]))
