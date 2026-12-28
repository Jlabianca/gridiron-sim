"""Score backtests: python scripts/backtest_report.py base [variant ...]

Reads backtest/res/NAME.SEASON.WEEK.json. 'base' fixes which player lines count, so variants are
compared on the same props. Market figures are in brackets. Props show CRPS (lower is better) and
how often the real number landed in the simulated 80% range.
"""
import json,glob,sys,warnings,numpy as np
warnings.filterwarnings('ignore')
def load(n):
    G=[];P={}
    for f in sorted(glob.glob(f'backtest/res/{n}.20*.json')):
        d=json.load(open(f)); G+=d['G']
        for p in d['P']: P[(int(p[0]),int(p[1]),p[2],p[4])]=p[3:4]+p[5:]
    return {(g['id']):g for g in G},P
def ll(p,y): p=np.clip(p,.02,.98); return -np.mean(y*np.log(p)+(1-y)*np.log(1-p))
def games(G,s):
    g=[x for x in G.values() if x['s']==s]; a=lambda k:np.array([x[k] for x in g],float)
    m,t,sd,ph,pc,po,sp,tot,am,at=[a(k) for k in 'm t sd ph pc po sp tot am at'.split()]
    y=(am>0)+.5*(am==0)
    imp=lambda o:np.where(o<0,-o/(-o+100),100/(o+100)); h,aw=imp(a('hml')),imp(a('aml')); mk=h/(h+aw)
    nz=am!=sp; nt=at!=tot
    return dict(n=len(g),mMAE=np.abs(m-am).mean(),mkM=np.abs(sp-am).mean(),bias=(m-am).mean(),tMAE=np.abs(t-at).mean(),mkT=np.abs(tot-at).mean(),tbias=(t-at).mean(),LL=ll(ph,y),mkLL=ll(mk,y),win=np.mean((ph>.5)==(am>0)),mkwin=np.mean((sp>0)==(am>0)),covLL=ll(pc[nz],am[nz]>sp[nz]),ovLL=ll(po[nt],at[nt]>tot[nt]),sdM=sd.mean(),resM=np.std(m-am),corr=np.corrcoef(m,sp)[0,1])
def props(P,B,s):
    # B: baseline dict that fixes which player-stats count (baseline mean over a floor)
    fl=dict(py=100,pa=15,ry=8,ra=2,recy=8,rec=.8,td=.03); r={}
    for k in fl:
        ks=[x for x in B if x[0]==s and x[3]==k and B[x][1]>=fl[k] and x in P]
        v=[P[x] for x in ks]
        if k=='td': r[k]=ll(np.array([z[1] for z in v]),np.array([z[3] for z in v],float)); continue
        me,md,ac,cr,pit=[np.array([z[i] for z in v],float) for i in range(1,6)]
        r[k]=cr.mean(); r[k+'_mae']=np.abs(md-ac).mean(); r[k+'_b']=(me-ac).mean(); r[k+'_80']=np.mean((pit>.1)&(pit<.9))
    return r
if __name__=='__main__':
    B=load('base')[1]
    for s in (2025,2026):
        print('==',s)
        for n in sys.argv[1:]:
            G,P=load(n); g=games(G,s) if any(x['s']==s for x in G.values()) else None
            if not g: continue
            p=props(P,B,s)
            print(f"{n:10s} n{g['n']} mMAE {g['mMAE']:.2f}({g['mkM']:.2f}) b{g['bias']:+.2f} tMAE {g['tMAE']:.2f}({g['mkT']:.2f}) b{g['tbias']:+.2f} LL {g['LL']:.4f}({g['mkLL']:.4f}) win {g['win']:.3f}({g['mkwin']:.3f}) cov {g['covLL']:.4f} ov {g['ovLL']:.4f} sd {g['sdM']:.1f}/{g['resM']:.1f} r{g['corr']:.2f}")
            print('           '+' '.join(f"{k}:{p[k]:.4f}" if k=='td' else f"{k}:{p[k]:.3f}[mae{p[k+'_mae']:.2f} b{p[k+'_b']:+.1f} in80 {p[k+'_80']:.2f}]" for k in ('py','pa','ry','ra','recy','rec','td')))
