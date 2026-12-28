// Backtest one or more weeks: simulate every game with a model built only from earlier games and
// save the projections next to what happened (scored by scripts/backtest_report.py).
// node scripts/backtest.js <season> <out.json> <sims> <box dir> model.json:week ...
const fs=require("fs"),[season,outf,N0,boxDir,...ms]=process.argv.slice(2),Sim=require("../site/js/sim.js"),N=+N0;
const crps=(s,y)=>{const n=s.length;let a=0,b=0;for(let i=0;i<n;i++){a+=Math.abs(s[i]-y);b+=(2*i-n+1)*s[i]}return a/n-b/(n*n)};
const G=[],P=[];
for(const m0 of ms){const [mp,w]=m0.split(":");const model=JSON.parse(fs.readFileSync(mp));
 for(const g of model.schedule.filter(g=>g.week==+w&&g.home_score!=null)){
  const agg=Sim.simulateMany(model,{away:g.away,home:g.home,seed:7,neutral:false,weather:g.weather&&g.weather.features||null},N);
  let sm=0,st=0,v=0,cov=0,ov=0,p1=0,p2=0;for(let i=0;i<N;i++){const m=agg.home[i]-agg.away[i],t=agg.home[i]+agg.away[i];sm+=m;st+=t;v+=m*m;if(m>g.spread)cov++;else if(m===g.spread)p1++;if(t>g.total)ov++;else if(t===g.total)p2++}
  G.push({s:+season,w:+w,id:g.game_id,m:sm/N,t:st/N,sd:Math.sqrt(v/N-(sm/N)**2),ph:(agg.wins.home+agg.wins.tie/2)/N,pc:cov/(N-p1||1),po:ov/(N-p2||1),sp:g.spread,tot:g.total,aml:g.away_ml,hml:g.home_ml,am:g.home_score-g.away_score,at:g.home_score+g.away_score});
  const TS={};for(const id in agg.players){const q=agg.players[id],t=TS[q.team]=TS[q.team]||{tpa:0,tra:0,tsk:0,tpy:0,trushy:0};const mn=a=>a.reduce((x,y)=>x+y,0)/N;t.tpa+=mn(q.stats.pa);t.tra+=mn(q.stats.ra);t.tsk+=mn(q.stats.sk);t.tpy+=mn(q.stats.py);t.trushy+=mn(q.stats.ry)}
  const bx=JSON.parse(fs.readFileSync(`${boxDir}/${g.game_id}.json`));
  G[G.length-1].T=[g.away,g.home].map(t=>{const z={tpa:0,tra:0,tsk:0,tpy:0,trushy:0};for(const a of bx.players)if(a.team===t){z.tpa+=a.pa;z.tra+=a.ra;z.tsk+=a.sk;z.tpy+=a.py;z.trushy+=a.ry}return [TS[t],z]});
  for(const a of bx.players){const q=agg.players[a.id];if(!q)continue;
   const A={py:a.py,ry:a.ry,recy:a.recy,rec:a.rec,ra:a.ra,pa:a.pa,td:+(a.rtd+a.rectd>0)};
   for(const k of ["py","pa","ry","ra","recy","rec","td"]){
    if((k==="py"||k==="pa")&&a.pos!=="QB")continue; if((k==="recy"||k==="rec")&&!["WR","TE","RB","FB"].includes(a.pos))continue; if((k==="ry"||k==="ra")&&!["RB","FB","QB"].includes(a.pos))continue; if(k==="td"&&a.pos==="QB")continue;
    const s=k==="td"?q.stats.rtd.map((x,i)=>+(x+q.stats.rectd[i]>0)):q.stats[k].slice().sort((x,y)=>x-y);
    const mean=s.reduce((x,y)=>x+y,0)/N;
    if(k==="td"){P.push([season,w,a.id,a.pos,k,mean,0,A[k],0,0]);continue}
    const med=s[N>>1];let lt=0,eq=0;for(const x of s){if(x<A[k])lt++;else if(x===A[k])eq++}
    P.push([season,w,a.id,a.pos,k,+mean.toFixed(2),med,A[k],+crps(s,A[k]).toFixed(3),+((lt+eq/2)/N).toFixed(3)]);
   }}}}
fs.writeFileSync(outf,JSON.stringify({G,P}));
