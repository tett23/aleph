"""Run one scenario of AlephPerf in its own HOME and sample its processes.
run.py <app: src|src-old> <project> <doc> <steps,comma> <dpi> <tag> [--sample phase:seconds] [--bin new|old] [--limit s]"""
import argparse,json,os,re,shutil,subprocess,sys,time
B='/private/tmp/claude-clones/aleph-heavy-adr'; H=os.path.expanduser('~')
a=argparse.ArgumentParser(); 
for n in ('app','project','doc','steps'): a.add_argument(n)
a.add_argument('dpi',type=int); a.add_argument('tag'); a.add_argument('--sample',default=''); a.add_argument('--bin',default='new'); a.add_argument('--limit',type=int,default=170)
a.add_argument('--near',action='store_true'); a.add_argument('--keep',action='store_true'); a=a.parse_args()
out=f'{B}/out/gui/{a.tag}'; shutil.rmtree(out,ignore_errors=True); os.makedirs(out)
home=f'{B}/homes/{a.tag}'; shutil.rmtree(home,ignore_errors=True)
src=f'{B}/ms/{a.project}'; ws=f'{home}/ws'; proj=f'{ws}/{os.path.basename(a.project)}'; os.makedirs(ws)
subprocess.run(['cp','-cR',src,proj],check=True); shutil.rmtree(proj+'/build',ignore_errors=True)
ctl=f'{home}/ctl'; os.makedirs(ctl)
bins=f'{H}/.local/bin' if a.bin=='new' else f'{H}/.local/share/golem-suite-bin-backup/20261223-before-install'
ident='dev.tett23.aleph.perf'; cfgd=f'{home}/Library/Application Support/{ident}'; os.makedirs(cfgd); os.makedirs(f'{home}/lib')
doc=f'{proj}/{a.doc}'; assert os.path.exists(doc),doc
cfg={"dpi":a.dpi,"rebuildOnSave":True,"autosaveSeconds":10,"formatOnSave":True,"autoCommit":False,"assistantEnabled":False,"golemPath":bins+'/golem',"shemPath":bins+'/shem',"ktavPath":bins+'/ktav',"sofelPath":bins+'/sofel',"libraryDir":f'{home}/lib',"workspaces":[ws,ctl],
"ui":{"workspace":ws,"previewMode":"pages","pageZoom":1,"splitRatio":0.5228501228501229,"showSidebar":True,"showRightSidebar":True,"showBottomPanel":True,"bottomPanelHeight":328,"buildOptions":{"marks":"none","profile":"dev","target":"pdf"},
"tabs":{ws:{"pane":0,"panes":[{"active":0,"tabs":[{"focus":0,"paths":[doc]}]},{"active":0,"tabs":[{"preview":True}]}]}},
"perf":{"near":a.near,"out":ctl+'/result.jsonl',"doc":doc,"steps":a.steps.split(',')}}}
json.dump(cfg,open(cfgd+'/config.json','w'),ensure_ascii=False)
def ps():
    r=subprocess.run(['ps','-axo','pid=,ppid=,time=,rss=,command='],capture_output=True,text=True).stdout; d={}
    for l in r.splitlines():
        p=l.split(None,4)
        if len(p)==5:
            m=re.match(r'(?:(\d+)-)?(?:(\d+):)?(\d+):([\d.]+)$',p[2]); 
            cpu=sum(float(x or 0)*k for x,k in zip(m.groups(),(86400,3600,60,1))) if m else 0
            d[int(p[0])]=(int(p[1]),cpu,int(p[3]),p[4])
    return d
load=lambda:subprocess.run("top -l 2 -n 0 | awk '/CPU usage/{v=$0} END{print v}'; sysctl -n vm.loadavg vm.swapusage",shell=True,capture_output=True,text=True).stdout
before=set(ps()); meta={'args':vars(a),'load0':load(),'t0':time.time()}
env={k:v for k,v in os.environ.items() if not k.startswith('CLAUDE')}; env.update(HOME=home,CFFIXED_USER_HOME=home)
log=open(out+'/app.log','w'); t0=time.time()
app=subprocess.Popen([f'{B}/apps/{a.app}/AlephPerf.app/Contents/MacOS/aleph','-NSAppSleepDisabled','YES'],env=env,stdout=log,stderr=log,cwd=home)
cache=f'{home}/Library/Caches/{ident}'; seen=set(); samplers=[]; web={}; want=[x.split(':') for x in a.sample.split(',') if x]
sf=open(out+'/ps.jsonl','w'); done=False
try:
    while time.time()-t0<a.limit and app.poll() is None:
        now=time.time(); cur=ps(); mine={}
        for pid,(pp,cpu,rss,cmd) in cur.items():
            if pid in before: continue
            if pid==app.pid: web[pid]='aleph'
            elif 'com.apple.WebKit.' in cmd and pid not in web and now-t0<8: web[pid]=re.search(r'WebKit\.(GPU|WebContent|Networking)',cmd).group(1)
            n=web.get(pid) or next((b for b in ('golem lsp','golem','shem','ktav','sofel') if (bins+'/'+b) in cmd and home in cmd or (pp==app.pid and (bins+'/'+b) in cmd)),None)
            if n: mine[f'{n}:{pid}']=(round(cpu,2),rss)
        sf.write(json.dumps({'at':now*1000,'p':mine})+'\n'); sf.flush()
        for d in (os.listdir(cache) if os.path.isdir(cache) else []):
            if d.startswith('perf-phase-') and d not in seen:
                seen.add(d); ph=d.split('-')[2]
                if ph=='end': done=True
                for w in want:
                    if w[0]==ph:
                        for pid,n in list(web.items()):
                            samplers.append(subprocess.Popen(['/usr/bin/sample',str(pid),w[1],'5','-mayDie','-file',f'{out}/sample-{ph}-{n}-{pid}.txt'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL))
        if done: time.sleep(1); break
        time.sleep(.4)
finally:
    for s in samplers: s.wait(timeout=60)
    app.terminate()
    try: app.wait(10)
    except subprocess.TimeoutExpired: app.kill()
meta.update(load1=load(),web={str(k):v for k,v in web.items()},done=done,seconds=time.time()-t0,rc=app.returncode)
json.dump(meta,open(out+'/meta.json','w'),ensure_ascii=False,indent=1)
if os.path.exists(ctl+'/result.jsonl'): shutil.copy(ctl+'/result.jsonl',out)
du=subprocess.run(['du','-sm',cache],capture_output=True,text=True).stdout; print(tag:=a.tag,'done',done,round(meta['seconds'],1),'s cache',du.split()[0] if du else '-'); print(meta['load0'].strip()); 
if done and not a.keep: shutil.rmtree(home,ignore_errors=True)
