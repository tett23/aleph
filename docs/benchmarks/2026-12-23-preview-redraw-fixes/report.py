import json,glob,re,statistics as S,collections
B='/private/tmp/claude-clones/aleph-heavy-adr/out/gui/'
med=lambda x: (round(S.median(x),1), [round(v,1) for v in x])
for sc in('auto','d600','edit','resave'):
    print('#####',sc)
    T=collections.defaultdict(lambda:{'before':[],'after':[]})
    for v in('before','after'):
        for r in(1,2,3):
            d=f'{B}{sc}-{v}-{r}'; R=[json.loads(l) for l in open(d+'/result.jsonl')]; m=json.load(open(d+'/meta.json'))
            add=lambda k,x:T[k][v].append(x)
            if not m['done'] or any(x['kind'] in('timeout','error') for x in R): print('BAD',d,[x for x in R if x['kind'] in('timeout','error')])
            tl=sum(1 for x in R if x['kind']=='stall' and 900<x['ms']<1100)
            if tl>3: print('throttle',d,tl)
            for x in R:
                k=x['kind']
                if k=='frames':
                    add(x['name']+' p50',x['p50']); add(x['name']+' p95',x['p95']); add(x['name']+' max',x['max']); add(x['name']+' over50',x['over50']); add(x['name']+' blank',x['blank'])
                if k=='until' and x['what']=='open': add('open s',x['ms']/1000)
                if k=='until' and x['what']=='rebuild': add('rebuild s',x['ms']/1000)
                if k=='until' and x['what']=='jump': add('jump ms',x['ms'])
                if k=='resave-done': add('resave s',x['ms']/1000)
            js=[x for x in R if x['kind']=='json' and x['size']>1e6]; add('big json n',len(js)); add('big json max ms',max([x['ms'] for x in js] or [0]))
            st=[(x['at'],x['ms']) for x in R if x['kind']=='stall']
            add('web stall max',max(b for a,b in st)); add('web stalls>50',sum(b>50 for a,b in st))
            ms=[tuple(map(int,l.split()[1:3])) for l in open(d+'/app.log') if l.startswith('mainstall')]
            add('main stall max',max([b for a,b in ms] or [0])); add('main stalls>50',sum(b>50 for a,b in ms))
            opens=[x for x in R if x['kind']=='ipc' and x['name']=='layoutMapOpen']
            readmap=[x for x in R if x['kind']=='ipc' and x['name']=='readText' and 'layout-map' in x['arg']]
            win=[(x['at'],x['at']+x['ms']) for x in (opens or readmap)]
            add('map open ms',max([b-a for a,b in win] or [0]))
            ov=lambda L,pad:max([w for at,w in L if any(at<b+pad and at+w>a for a,b in win)] or [0])
            add('web stall in map',ov(st,0)); add('web stall in map+1s',ov(st,1000)); add('main stall in map',ov([(a-b,b) for a,b in ms],0))
            pf=[x for x in R if x['kind']=='ipc' and x['name']=='tool' and 'preflight' in x['arg']]; add('preflight runs',len(pf))
            P=[json.loads(l) for l in open(d+'/ps.jsonl')]; tot=collections.defaultdict(dict); rss=collections.defaultdict(list)
            for p in P:
                for k,(c,m2) in p['p'].items():
                    n,pid=k.split(':'); tot[n][pid]=max(tot[n].get(pid,0),c); rss[n].append(m2/1024)
            for n in('aleph','WebContent','golem','shem'): add('cpu '+n,sum(tot[n].values()))
            for n in('aleph','WebContent'): add('rss max '+n,max(rss[n])); add('rss end '+n,rss[n][-1])
    for k,z in T.items(): print(f"{k:22} before {med(z['before']) if z['before'] else '-'}  after {med(z['after']) if z['after'] else '-'}")
