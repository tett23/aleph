import json,sys,collections
B='/private/tmp/claude-clones/aleph-perf/out/gui/'
for tag in sys.argv[1:]:
    R=[json.loads(l) for l in open(B+tag+'/result.jsonl')]; P=[json.loads(l) for l in open(B+tag+'/ps.jsonl')]
    print('==',tag); ph=[r for r in R if r['kind']=='phase']
    for i,p in enumerate(ph[:-1]):
        s,e=p['at'],ph[i+1]['at']; r=[x for x in R if s<=x['at']<e]
        first={};last={};peak=collections.Counter()
        for q in P:
            if q['at']>e: break
            for k,(c,m) in q['p'].items():
                if q['at']<s: first[k]=c
                else: last[k]=c; peak[k.split(':')[0]]=max(peak[k.split(':')[0]],m)
        cpu=collections.Counter()
        for k,c in last.items(): cpu[k.split(':')[0]]+=c-first.get(k,0)
        print(f"-- {p['name']} {(e-s)/1000:.1f}s cpu(s)",{k:round(v,1) for k,v in cpu.items()},'rssMB',{k:v//1024 for k,v in peak.items()})
        for x in r:
            if x['kind'] in('until','frames','info','typing','timeout','error','saved','edited'): print('  ',f"+{(x['at']-s)/1000:.2f}",{k:(round(v,1) if isinstance(v,float) else v) for k,v in x.items() if k not in('at',)})
        g=collections.defaultdict(list)
        for x in r:
            if x['kind'] in('ipc','json','decode'): g[x['kind']+' '+x.get('name','')+(' '+x['arg'].split(' ')[0]+' '+(x['arg'].split('"')[1] if '"' in x['arg'] else '') if x.get('name')=='tool' else '')].append(x)
        for k,v in sorted(g.items(),key=lambda z:-sum(x['ms'] for x in z[1]))[:10]: print('    ',k,'n',len(v),'sum',round(sum(x['ms'] for x in v)),'max',round(max(x['ms'] for x in v)),'MB',round(sum(x.get('size') or 0 for x in v)/1e6,1))
        st=[x['ms'] for x in r if x['kind']=='stall']; print('     stalls n',len(st),'sum',round(sum(st)),'max',round(max(st,default=0)))
