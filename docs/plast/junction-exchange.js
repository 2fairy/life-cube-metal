import {traceTransfer} from './material-trace.js';

const capsuleVolume=(radius,span)=>Math.PI*radius*radius*(span+4*radius/3);

// Both ports are modelled by their existing, root-connected owner stores.
// Energy per living cell is their solute concentration. There is no separate
// sap inventory. Flow is a permeability signal; all matter comes from energy.
export function exchangeAcrossJunction(w,net,j,a,b,sources,wet,rooted,span,dt,clear,radiusFor){
  j.flux=0;
  if(!sources||!rooted.has(a.id)||!rooted.has(b.id)||!(dt>0))return;
  const hydration=Math.min(1,wet.get(a.ownerId)??0,wet.get(b.ownerId)??0);
  const conductance=Math.min(a.flowNow??0,b.flowNow??0);
  if(!(hydration>0&&conductance>0))return;
  const bodies=[sources.bodies.get(a.ownerId),sources.bodies.get(b.ownerId)];
  if(bodies.some(v=>!v))return;
  const volume=bodies.map(v=>Math.max(1,v.cells));
  const free=bodies.map(v=>Math.max(0,v.energy-sources.reserveFor(v)));
  const gradient=free[0]/volume[0]-free[1]/volume[1];
  if(!gradient)return;
  const forward=gradient>0,from=forward?0:1,to=1-from;
  const donor=bodies[from],recipient=bodies[to],gate=sources.fresh.get(donor.id);
  if(!(gate?.left>0))return;
  const area=Math.PI*j.radius*j.radius;
  const rate=area*hydration*conductance/(.12+conductance);
  // Upper bound at equal concentration, including the two secretion costs.
  const equal=Math.abs(gradient)/(1.1/volume[from]+1/volume[to]);
  const amount=Math.min(rate*Math.abs(gradient)*dt,equal,gate.left/1.1,free[from]/1.1);
  if(!(amount>0))return;
  // Each living side may secrete at most a tenth of the delivered material.
  // Stop when the outer collar reaches the narrower carrying rib or a solid.
  const limit=capsuleVolume(Math.min(a.radius,b.radius),span);
  let deposit=Math.min(.2*amount,Math.max(0,limit-j.mass));
  const radius=deposit>0?radiusFor(j.mass+deposit,span):j.radius;
  if(deposit>0&&!clear(j.a,j.b,radius))deposit=0;
  const half=deposit*.5,source='energy:'+donor.id,target='energy:'+recipient.id;
  traceTransfer(w,source,target,amount,donor.energy,'junction_transport',j.site,donor.id,recipient.id);
  donor.energy-=amount;recipient.energy+=amount;
  gate.left-=amount+half;
  if(deposit>0){
    for(const [index,body] of bodies.entries()){
      traceTransfer(w,'energy:'+body.id,'wall-junction:'+j.id,half,body.energy,'junction_growth',j.builders[index].site,body.id);
      body.energy-=half;j.builders[index].amount+=half;
    }
    j.mass+=deposit;j.radius=radius;
    j.accreted=(j.accreted??0)+deposit;net.invested+=deposit;
    net.junctionInvestment=(net.junctionInvestment??0)+deposit;
  }
  j.flux=(forward?amount:-amount)/dt;
  j.crossed=(j.crossed??0)+amount;j.netCrossed=(j.netCrossed??0)+(forward?amount:-amount);
}
