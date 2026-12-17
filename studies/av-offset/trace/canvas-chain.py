# Where a decoded video frame's time goes on its way to the screen, from a Perfetto trace of Chrome on Android
# (Chrome's viz, gpu, cc and media categories). Used for the 360 view against the flat one on the OnePlus 5T,
# 2026-12-16 (HISTORY.md, "where the 360 view's delay goes"). For each frame: when the GPU process has it ready
# (OnVideoFrameImageReady), when the page's WebGL draw of it is flushed (360 only), when the next display frame
# (Graphics.Pipeline.DrawAndSwap) starts, and when that frame is presented. Prints the medians.
#   python canvas-chain.py <trace.pftrace> 360|flat     (needs the perfetto package: pip install perfetto)
import sys, bisect, statistics as st
from perfetto.trace_processor import TraceProcessor
tp=TraceProcessor(trace=sys.argv[1]); q=lambda s: list(tp.query(s))
print('-- DrawAndSwap children')
for r in q("select c.name, count(*) n, avg(c.dur)/1e6 m from slice p join slice c on c.parent_id=p.id where p.name='Graphics.Pipeline.DrawAndSwap' group by c.name order by n desc limit 12"): print(r.n, round(r.m,2), r.name)
for r in q("select c.name, count(*) n, avg(c.dur)/1e6 m from slice p join slice c on c.parent_id=p.id join slice g on g.id=p.parent_id where g.name='Graphics.Pipeline.DrawAndSwap' group by c.name order by n desc limit 12"): print('  ', r.n, round(r.m,2), r.name)
ready=[r.e for r in q("select ts+dur e from slice where name='VideoVideoFrameFactoryImpl::OnVideoFrameImageReady' order by ts")]
gl=[r.e for r in q("select s.ts+s.dur e from slice s join thread_track tt on tt.id=s.track_id join thread th using(utid) where s.name='WebGL' and th.name='CrGpuMain' order by s.ts")]
ds=[(r.ts, r.e) for r in q("select ts, ts+dur e from slice where name='Graphics.Pipeline.DrawAndSwap' order by ts")]
dts=[d[0] for d in ds]
def after(lst,t): i=bisect.bisect_right(lst,t); return lst[i] if i<len(lst) else None
w1=[];w2=[];dsw=[];tot=[]
glmode = sys.argv[2]=='360'
for t in ready:
    t1=t
    if glmode:
        g=after(gl,t); 
        if g is None: continue
        w1.append((g-t)/1e6); t1=g
    i=bisect.bisect_right(dts,t1)
    if i>=len(ds): continue
    w2.append((ds[i][0]-t1)/1e6); dsw.append((ds[i][1]-ds[i][0])/1e6); tot.append((ds[i][1]-t)/1e6)
f=lambda a: f"n={len(a)} med={st.median(a):.1f} mean={st.mean(a):.1f}" if a else '-'
print('ready->WebGL flush', f(w1)); print('->viz draw start', f(w2)); print('draw->presented', f(dsw)); print('TOTAL ready->presented', f(tot))
