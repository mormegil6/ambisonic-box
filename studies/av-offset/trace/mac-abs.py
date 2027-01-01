# light and sound against the Mac's page clock. usage: mac-abs.py <tag>...
import json,sys,wave,numpy as np

R=__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)),'..','runs','');sr=48000;W=240
def st(v): return 'n%2d median %6.1f  (%5.1f to %5.1f)'%(len(v),np.median(v),min(v),max(v)) if len(v) else 'none'
for t in sys.argv[1:]:
    d=json.load(open(R+t+'.json'));ck=json.load(open(R+t+'.clock.json'));s0,s1=[json.load(open(R+f'{t}.psync{i}.json')) for i in(0,1)]
    x=np.frombuffer((lambda w:w.readframes(w.getnframes()))(wave.open(R+t+'.rig.wav')),'<i2').reshape(-1,4)/32768
    def page(i):   # sample -> page ms
        rt=ck['T0_realtime']+i/ck['rate'];  # Pi realtime, s; psync offset = Pi - Mac at Mac time
        a,b=s0['at_pi_realtime'],s1['at_pi_realtime'];f=min(1,max(0,(rt-a)/(b-a)));mac=rt*1e3-(s0['offset_ms']+f*(s1['offset_ms']-s0['offset_ms']))
        return mac-(d['w0']+f*(d['w1']-d['w0']))
    def samp(p): # page ms -> sample, by inversion
        a=page(0);b=page(len(x));return int((p-a)/(b-a)*len(x))
    L=x[:,1];li=abs(x[:,2]-np.median(x[:,2]));z=L*np.exp(-2j*np.pi*1000*np.arange(len(L))/sr);c=np.cumsum(np.r_[0,z]);e=abs((c[W:]-c[:-W])/W)*2
    c=np.cumsum(np.r_[0,L]);bad=abs((c[480:]-c[:-480])/480)>.03
    lr=[];lp=[];so=[];sl=[];pr=[];lm=[];ln=[]
    for r in d['log']:
        i=samp(r['rafT']);s=li[max(0,i-480):i+9600]
        if len(s)<9000: continue
        k=int(np.argmax(s>=.9*s.max()));j=int(np.argmax(s[:k+1]>=.5*s.max()));pl=page(max(0,i-480)+j);lr.append(pl-r['rafT']);(lm if r['marker'] else ln).append(pl-r['rafT'])
        if r.get('presentationTime'): lp.append(pl-r['presentationTime']);pr.append(r['presentationTime']-r['rafT'])
        i=samp(r['due']);a=i-2400;lev=np.median(e[i+9600:i+19200]);bl=np.where(e[a:i+9600]<.5*lev)[0];b=a+bl[-1]+1+W//2
        if bad[b-2880:b+1440].any(): continue
        so.append(page(b)-r['due']);tc=r['ts0'];sl.append(page(b)-(tc[3]+(r['T']-tc[2]+r['lat'])*1e3))
    print(t,d['ua'].split()[-2:],'rAF step %.2f'%np.median(np.diff(d['rf'])),'| sync rtt min',s0['rtt_min_ms'],s1['rtt_min_ms'],'offset',s0['offset_ms'],s1['offset_ms'],'bounds',s0['bound_ms'],s1['bound_ms'],'outputLatency ms',sorted({round(r['lat']*1e3,1) for r in d['log']}))
    for n,v in(('light - rAF',lr),('   marked',lm),('   unmarked',ln),('presentation - rAF',pr),('light - presentation',lp),('sound - getOutputTimestamp',so),('sound - currentTime+outputLatency',sl)): print('   %-34s'%n,st(v))
