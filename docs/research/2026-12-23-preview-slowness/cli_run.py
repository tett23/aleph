#!/usr/bin/env python3
"""Measure one command with rusage. Usage:
  run.py LABEL [--approve] [--cwd DIR] -- cmd args...
--approve: speak Aleph's font-approval protocol (font_output.rs Job): read the first stdout line (font-plan), reply approved.
Appends one JSON line to logs/runs.jsonl and prints it."""
import sys, os, json, time, subprocess, re
def load():
    o = subprocess.run(["top","-l","2","-n","0"],capture_output=True,text=True).stdout
    idle = re.findall(r"([\d.]+)% idle", o)
    la = re.findall(r"Load Avg: ([\d.]+)", o)
    return {"idle": float(idle[-1]) if idle else None, "load1": float(la[-1]) if la else None}
a = sys.argv[1:]
label = a.pop(0); approve = False; cwd = None; noload = False
while a[0] != "--":
    f = a.pop(0)
    if f == "--approve": approve = True
    elif f == "--cwd": cwd = a.pop(0)
    elif f == "--noload": noload = True
a.pop(0)
before = None if noload else load()
logdir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "logs")
safe = re.sub(r"[^A-Za-z0-9_.-]", "_", label)
err = open(os.path.join(logdir, safe + ".stderr"), "ab")
t0 = time.time()
p = subprocess.Popen(a, cwd=cwd, stdin=subprocess.PIPE if approve else subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=err)
plan = None; t_plan = None; out = b""
if approve:
    line = p.stdout.readline()
    t_plan = time.time() - t0
    try:
        plan = json.loads(line)
        p.stdin.write((json.dumps({"type":"font-approval","version":1,"planId":plan["planId"],"approved":True})+"\n").encode()); p.stdin.flush()
    except Exception as e:
        out = line
    p.stdin.close()
out += p.stdout.read()
_, status, ru = os.wait4(p.pid, 0)
wall = time.time() - t0
after = None if noload else load()
open(os.path.join(logdir, safe + ".stdout"), "ab").write(out)
rec = {"label": label, "cmd": a, "code": os.waitstatus_to_exitcode(status), "wall": round(wall,3), "user": round(ru.ru_utime,3), "sys": round(ru.ru_stime,3),
       "cpu": round(ru.ru_utime+ru.ru_stime,3), "maxrss_mb": round(ru.ru_maxrss/1048576,1), "t_plan": round(t_plan,3) if t_plan else None,
       "fonts": len(plan["fonts"]) if plan and "fonts" in plan else None, "before": before, "after": after, "at": time.strftime("%H:%M:%S")}
open(os.path.join(logdir, "runs.jsonl"), "a").write(json.dumps(rec, ensure_ascii=False)+"\n")
print(json.dumps({k: rec[k] for k in ("label","code","wall","user","sys","cpu","maxrss_mb","t_plan","fonts","before","after")}, ensure_ascii=False))
