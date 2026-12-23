# page frames as render.ts builds them, with the same CSS; the images are a small SVG for the pages near the view
import sys
def html(n,variant):
    extra={'base':'','contain':'.page{contain:layout style}','cv':'.page{content-visibility:auto}','nopos':'.page{position:static}.page figcaption{position:static}','window':''}[variant]
    if variant=='window':
        body='<div id="top"></div>'+''.join('<figure class="page" data-page="%d" style="aspect-ratio:5.83/8.27"><img alt=""><span class="gutter-band" hidden></span><figcaption>%d</figcaption></figure>'%(i,i+1) for i in range(21))+'<div id="bottom" style="height:%dpx"></div>'%((n-21)*1319)
    else:
        body=''.join('<figure class="page" data-page="%d" style="aspect-ratio:5.83/8.27"><img alt=""><span class="gutter-band" aria-hidden="true" hidden></span><figcaption>%d</figcaption></figure>'%(i,i+1) for i in range(n))
    return '''<!DOCTYPE html><meta charset=utf-8><style>*{box-sizing:border-box}html,body{margin:0;height:100%%}figure{margin:0}
[hidden]{display:none!important}#s{height:1046px;overflow:auto;position:relative}.pages{padding:18px}
.page{margin:0 auto 26px;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.18);position:relative;width:calc(var(--zoom,1)*100%%)}
.page img{display:block;width:100%%}.page[data-page] img{height:100%%}.page[data-page] img:not([src]){visibility:hidden}
.page figcaption{position:absolute;bottom:-18px;width:100%%;text-align:center;font-size:10.5px}.gutter-band{position:absolute;inset-block:0}
%s</style><div id=s><div class="pview pages">%s</div></div><script>
const med=a=>a.sort((x,y)=>x-y)[a.length>>1],s=document.getElementById('s'),p=document.querySelector('.pages');
const frame=()=>new Promise(r=>requestAnimationFrame(r));
(async()=>{for(let i=0;i<20;i++)await frame();
const sc=[],zo=[],sf=[],zf=[];let last=performance.now();
for(let i=0;i<120;i++){const t=performance.now();s.scrollTop+=100;sc.push(performance.now()-t);await frame();const n=performance.now();sf.push(n-last);last=n}
for(let i=0;i<60;i++){p.style.setProperty('--zoom',String(1+(i%%10)*.05));const t=performance.now();p.offsetHeight;s.scrollHeight;zo.push(performance.now()-t);await frame();const n=performance.now();zf.push(n-last);last=n}
const f=x=>x.toFixed(2);webkit.messageHandlers.done.postMessage('scroll '+f(med(sc))+' frame '+f(med(sf))+' | zoom layout '+f(med(zo))+' frame '+f(med(zf)))})()
</script>'''%(extra,body)
for n in (108,606):
    for v in ('base','contain','cv','nopos','window'):
        open(f'p-{n}-{v}.html','w').write(html(n,v))
