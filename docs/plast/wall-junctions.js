// Collars weld material points on two independently grown ribs. The centre
// line of a curved rib follows a -> mid -> b, exactly as its visible wall.
import {traceTransfer} from './material-trace.js';
import {exchangeAcrossJunction} from './junction-exchange.js';

const clamp=x=>Math.max(0,Math.min(1,x));
const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
const delta=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
const lerp=(a,b,t)=>({x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y),z:a.z+t*(b.z-a.z)});
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const mid=(a,b)=>lerp(a,b,.5);
const midpoint=e=>e.mid??mid(e.a,e.b);
const sameNode=(a,b)=>a.a===b.a||a.a===b.b||a.b===b.a||a.b===b.b;
const signature=(a,b)=>a.id+':'+b.id;

// Closest points on two finite segments, including parallel and zero lengths.
function closest(a,b,c,d){
  const u=delta(b,a),v=delta(d,c),w=delta(a,c),uu=dot(u,u),uv=dot(u,v),vv=dot(v,v),uw=dot(u,w),vw=dot(v,w);
  let s=0,t=0;
  if(uu<=1e-14){if(vv>1e-14)t=clamp(vw/vv);}
  else if(vv<=1e-14)s=clamp(-uw/uu);
  else{
    const det=uu*vv-uv*uv;
    if(det>1e-12*uu*vv)s=clamp((uv*vw-vv*uw)/det);
    t=(uv*s+vw)/vv;
    if(t<0){t=0;s=clamp(-uw/uu);}
    else if(t>1){t=1;s=clamp((uv-uw)/uu);}
  }
  return {s,t,d:dist(lerp(a,b,s),lerp(c,d,t))};
}

export function contactingRibs(segments){
  const bins=new Map(),rows=[];
  for(const e of segments){
    if(!(e.mass>0&&e.radius>0)||!e.kind)continue;
    const points=[e.a,midpoint(e),e.b],r=e.radius;
    const lo=axis=>Math.floor((Math.min(...points.map(p=>p[axis]))-r)/1.4);
    const hi=axis=>Math.floor((Math.max(...points.map(p=>p[axis]))+r)/1.4);
    const x0=lo('x'),x1=hi('x'),y0=lo('y'),y1=hi('y'),z0=lo('z'),z1=hi('z');
    const seen=new Set(),row={e,points};
    for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++){
      const index=x+4096*y+16777216*z;let bin=bins.get(index);
      if(!bin){bin=[];bins.set(index,bin);}
      for(const other of bin){
        const f=other.e;if(f.ownerId===e.ownerId||seen.has(f.id)||sameNode(e,f))continue;seen.add(f.id);
        let best;
        for(let i=0;i<2;i++)for(let j=0;j<2;j++){
          const hit=closest(points[i],points[i+1],other.points[j],other.points[j+1]);
          if(!best||hit.d<best.d)best={u:(i+hit.s)/2,v:(j+hit.t)/2,d:hit.d};
        }
        const gap=best.d-r-f.radius;
        if(gap>1e-8)continue;
        rows.push(e.id<f.id?{a:e,b:f,u:best.u,v:best.v,gap}:{a:f,b:e,u:best.v,v:best.u,gap});
      }
      bin.push(row);
    }
  }
  return rows.sort((a,b)=>a.gap-b.gap||a.a.id-b.a.id||a.b.id-b.b.id);
}

const scale=(v,s)=>({x:v.x*s,y:v.y*s,z:v.z*s});
const add=(a,b)=>({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
const cross=(a,b)=>({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x});
const unit=v=>scale(v,1/(Math.hypot(v.x,v.y,v.z)||1));

function wallFrame(e,t,bend){
  const m=bend?add(mid(e.a,e.b),bend):midpoint(e);
  const a=t<.5?e.a:m,b=t<.5?m:e.b;
  return {p:lerp(a,b,t<.5?2*t:2*t-1),dir:unit(delta(b,a))};
}
// Follow a fixed material point when its carrier turns. Do not search anew
// for the nearest point after curing: that would eliminate tangential strain.
function anchor(e,t,binding,bend){
  const frame=wallFrame(e,t,bend),v=binding.offset;
  const axis=cross(binding.dir,frame.dir),cos=Math.max(-1,Math.min(1,dot(binding.dir,frame.dir)));
  if(cos<-.99999){
    const perpendicular=unit(cross(binding.dir,Math.abs(binding.dir.x)<.8?{x:1,y:0,z:0}:{x:0,y:1,z:0}));
    return add(frame.p,delta(scale(perpendicular,2*dot(perpendicular,v)),v));
  }
  const first=cross(axis,v),second=scale(cross(axis,first),1/(1+cos));
  return add(frame.p,add(v,add(first,second)));
}
function capsuleRadius(volume,length){
  let r=Math.cbrt(.75*volume/Math.PI);
  for(let i=0;i<6;i++)r-=(Math.PI*r*r*(length+4*r/3)-volume)/(2*Math.PI*r*(length+2*r));
  return r;
}
export function captureJunctionBends(net){
  if(!net.wallJunctions?.length)return null;
  const ids=new Set(net.wallJunctions.flatMap(j=>[j.edgeA,j.edgeB])),bends=new Map();
  for(const e of net.segments)if(e.mid&&ids.has(e.id))bends.set(e.id,delta(e.mid,mid(e.a,e.b)));
  return bends;
}
function pose(j,a,b,bends){
  j.a=anchor(a,j.u,j.bindingA,bends?.get(a.id));
  j.b=anchor(b,j.v,j.bindingB,bends?.get(b.id));
  const span=dist(j.a,j.b);
  j.radius=capsuleRadius(j.mass,span);
  j.strain=span/j.gauge;
  return span;
}
// Position-based tensile solve. Each side acts on the two nodes of its own
// carrier in proportion to its material coordinate along the rib.
export function pullWallJunctions(net,edges,broken,fixed,pull,bends){
  for(const j of net.wallJunctions??[]){
    if(j.breakReason)continue;
    const a=edges.get(j.edgeA),b=edges.get(j.edgeB);
    if(!a||!b||a.encroached||b.encroached||broken.has(a.id)||broken.has(b.id)){j.breakReason='lost_wall';continue;}
    const span=pose(j,a,b,bends);
    if(j.strain>j.yieldStrain){j.breakReason='strain';continue;}
    j.tension=Math.max(j.tension,1.1*Math.PI*j.radius**2*j.strain);
    net.peakJunctionLoad=Math.max(net.peakJunctionLoad??0,j.tension);
    if(span<1e-8)continue;
    const ends=[[a.a,1-j.u],[a.b,j.u],[b.a,-(1-j.v)],[b.b,-j.v]];
    let weights=0;for(const [n,t] of ends)if(!fixed.has(n.id))weights+=t*t;
    if(!weights)continue;
    const compliance=Math.min(.46,2*j.radius*j.radius/(a.radius*a.radius+b.radius*b.radius));
    const shift=scale(delta(j.b,j.a),compliance/weights);
    for(const [n,t] of ends)if(Math.abs(t)>1e-7&&!fixed.has(n.id))pull(n,shift.x*t,shift.y*t,shift.z*t,j.radius);
  }
}

function release(w,net,j,reason){
  let left=j.mass;
  for(const source of j.builders){
    const amount=Math.min(left,source.amount);
    traceTransfer(w,'wall-junction:'+j.id,'detritus:'+source.site,amount,left,'filament_rupture',source.site,source.bodyId);
    w.detritus[source.site]+=amount;left-=amount;
  }
  net.returned+=j.mass;net.junctionReturned=(net.junctionReturned??0)+j.mass;
  net.junctionsBroken=(net.junctionsBroken??0)+1;
  net.lastJunctionBreak={id:j.id,time:w.time,edgeA:j.edgeA,edgeB:j.edgeB,ownerA:j.ownerA,ownerB:j.ownerB,
    a:{...j.a},b:{...j.b},site:j.site,returned:j.mass,reason,strain:j.strain,
    crossed:j.crossed??0,netCrossed:j.netCrossed??0,accreted:j.accreted??0,
    builders:j.builders.map(source=>({...source}))};
  const history=net.junctionBreakHistory??=[];
  history.push(net.lastJunctionBreak);if(history.length>64)history.shift();
}

export function updateWallJunctions(w,net,rooted,wet,clear,elapsed,sources){
  const all=new Map(net.segments.map(e=>[e.id,e])),live=[],existing=new Set();
  const scars=net.junctionScars??new Map(),nextScars=new Map();
  for(const j of net.wallJunctions??[]){
    const a=all.get(j.edgeA),b=all.get(j.edgeB);let reason=j.breakReason;
    if(!reason&&(!a||!b||(!rooted.has(a.id)&&!rooted.has(b.id))))reason='lost_wall';
    if(!reason&&(!wet.has(j.ownerA)||!wet.has(j.ownerB)))reason='owner_lost';
    if(!reason&&(wet.get(j.ownerA)<=0||wet.get(j.ownerB)<=0))reason='dry';
    if(!reason){
      pose(j,a,b);
      if(j.strain>j.yieldStrain)reason='strain';
      else if(!clear(j.a,j.b,j.radius))reason='lost_wall';
    }
    const key=j.edgeA+':'+j.edgeB;
    if(reason){
      release(w,net,j,reason);
      scars.set(key,{u:j.u,v:j.v,span:j.gauge});continue;
    }
    exchangeAcrossJunction(w,net,j,a,b,sources,wet,rooted,dist(j.a,j.b),elapsed,clear,capsuleRadius);
    existing.add(key);live.push(j);net.mass+=j.mass;
  }
  // An intact wet wall from a living owner can graft to an independently
  // rooted wall even if its own petiole was severed. The local collar then
  // carries mechanical load; it does not give the orphan wall a food source.
  const previous=net.wallContacts??new Map(),next=new Map();
  for(const hit of contactingRibs(net.segments)){
    const {a,b,u,v}=hit,key=signature(a,b);
    if(existing.has(key))continue;
    const scar=scars.get(key);
    // A sliding intersection is not a fresh purchase on a just-torn patch.
    // The pair must separate, or expose fresh material on both sides.
    if(scar&&(Math.abs(scar.u-u)*a.restLength<scar.span||Math.abs(scar.v-v)*b.restLength<scar.span)){
      nextScars.set(key,scar);continue;
    }
    if(!(wet.get(a.ownerId)>0&&wet.get(b.ownerId)>0)||!rooted.has(a.id)&&!rooted.has(b.id))continue;
    const ca=wallFrame(a,u),cb=wallFrame(b,v),spot=lerp(ca.p,cb.p,a.radius/(a.radius+b.radius));
    const patch=Math.min(a.radius,b.radius),older=previous.get(key);
    // Two samples of the same touching patch must persist before it can cure.
    // Nearby edges at one vertex cannot purchase multiple collars for it.
    if(!older||Math.abs(older.u-u)*a.restLength>1.5*patch||Math.abs(older.v-v)*b.restLength>1.5*patch){
      next.set(key,{u,v,age:0});continue;
    }
    const age=older.age+elapsed;
    if(age<.32){next.set(key,{u,v,age});continue;}
    if(live.some(j=>(j.ownerA===a.ownerId&&j.ownerB===b.ownerId||j.ownerB===a.ownerId&&j.ownerA===b.ownerId)&&
      dist(mid(j.a,j.b),spot)<2*(j.radius+patch)))continue;
    const moisture=Math.min(1,wet.get(a.ownerId),wet.get(b.ownerId));
    const r=patch*(.35+.40*Math.sqrt(moisture));
    const amount=Math.min(4*Math.PI*r**3/3,.08*a.mass,.08*b.mass);
    if(!(amount>1e-8))continue;
    const radius=capsuleRadius(amount,0);if(!clear(spot,spot,radius))continue;
    net.junctionSerial=(net.junctionSerial??0)+1;
    const j={id:net.junctionSerial,edgeA:a.id,edgeB:b.id,ownerA:a.ownerId,ownerB:b.ownerId,
      u,v,a:{...spot},b:{...spot},bindingA:{dir:ca.dir,offset:delta(spot,ca.p)},bindingB:{dir:cb.dir,offset:delta(spot,cb.p)},
      restLength:0,gauge:2*radius,radius,mass:amount,site:a.site,born:w.time,tension:0,strain:0,
      yieldStrain:.70+.65*moisture,builders:[]};
    for(const e of [a,b]){
      const paid=amount*.5,old=e.mass;
      traceTransfer(w,'filament:'+e.id,'wall-junction:'+j.id,paid,old,'filament_growth',e.site,e.ownerId);
      e.mass-=paid;e.radius*=Math.sqrt(e.mass/old);j.builders.push({bodyId:e.ownerId,edgeId:e.id,site:e.site,amount:paid});
    }
    // Both debits and the new collar belong to net.mass. No external
    // synthesis or extra net.invested entry is involved at the weld.
    live.push(j);existing.add(key);net.junctionsFormed=(net.junctionsFormed??0)+1;
    net.junctionInvestment=(net.junctionInvestment??0)+amount;
  }
  net.wallContacts=next;net.wallJunctions=live;net.junctionScars=nextScars;
}

export {closest as closestWallSegments};
