import {traceTransfer} from './material-trace.js';
import {loadBearingGel} from './gel-support.js';
// Motor coordinates live in physical space. Logical atlas addresses describe
// the contacted carrier. They never determine the next Cartesian position.
import {bodyParts} from './body.js';
import {bodyFrame,bodyPosition} from './particle-world.js';
import {canMoveTo} from './ecology.js';

const tolerance=.00045,pitch=1.5;
const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
const sub=(a,b)=>({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z});
const plus=(a,b,k)=>({x:a.x+k*b.x,y:a.y+k*b.y,z:a.z+k*b.z});
const norm=v=>Math.hypot(v.x,v.y,v.z);
const unit=v=>{const d=norm(v);return d>1e-10?{x:v.x/d,y:v.y/d,z:v.z/d}:null;};
const key=(x,y,z)=>x+2048*(y+2048*z);
const same=(a,b)=>a&&b&&a.kind===b.kind&&a.id===b.id&&a.part===b.part;
function insert(group,q){
  const k=key(Math.floor(q.x/pitch),Math.floor(q.y/pitch),Math.floor(q.z/pitch));
  const bin=group.bins.get(k);if(bin)bin.push(q);else group.bins.set(k,[q]);
  group.radius=Math.max(group.radius,q.r);
}
function adjacent(ctx,foot,travel,owner){
  const result=[];
  for(const g of ctx.groups){
    const R=foot.r+g.radius+travel+tolerance;
    for(let i=Math.floor((foot.x-R)/pitch);i<=Math.floor((foot.x+R)/pitch);i++)
      for(let j=Math.floor((foot.y-R)/pitch);j<=Math.floor((foot.y+R)/pitch);j++)
        for(let k=Math.floor((foot.z-R)/pitch);k<=Math.floor((foot.z+R)/pitch);k++){
          const bin=g.bins.get(key(i,j,k));if(!bin)continue;
          for(const q of bin){
            if(q.kind==='cell'&&q.id===owner||q.attachedOwner===owner)continue;
            const h=foot.r+q.r+travel+tolerance;
            if((foot.x-q.x)**2+(foot.y-q.y)**2+(foot.z-q.z)**2<=h*h)result.push(q);
          }
        }
  }
  return result;
}

export function prepareSurfaceCrawl(w){
  const ctx={groups:Array.from({length:3},()=>({bins:new Map(),radius:0})),feet:new Map(),allCells:[],reactions:new Map()};
  const p=w.particles;
  for(let i=0;i<(p.used??p.count);i++){
    if(!(p.mass[i]>0&&p.radius[i]>0))continue;
    const q={x:p.x[i],y:p.y[i],z:p.z[i],r:p.radius[i],kind:'grain',id:i,part:0,site:p.site[i]};
    insert(ctx.groups[q.r>.65?1:0],q);
  }
  for(const bead of loadBearingGel(w)){
    const q={x:bead.x,y:bead.y,z:bead.z,r:bead.radius,kind:'gel',id:bead.id,part:0,site:bead.site,ownerId:bead.ownerId,
      attachedOwner:bead.attached?bead.ownerId:null};
    insert(ctx.groups[q.r>.65?1:0],q);
  }
  for(const b of w.animals){
    if(!(b.energy>0))continue;
    const pos=bodyPosition(w,b),f=bodyFrame(w,b),parts=bodyParts(b),feet=[];
    if(b.type!=='plant'&&!b.crawl){
      const o=b.contactOffset??{x:0,y:0,z:0};
      b.crawl={position:sub(pos,o),frame:{...f},site:b.root,distance:0,liveDistance:0,handoffs:0};
    }
    const co=Math.cos(b.angle??0),si=Math.sin(b.angle??0);
    for(let i=0;i<parts.length;i++){
      const part=parts[i],e=part.x*co-part.y*si,n=part.x*si+part.y*co,u=part.z??0;
      const q={x:pos.x+e*f.ex+n*f.nx+u*f.ux,y:pos.y+e*f.ey+n*f.ny+u*f.uy,
        z:pos.z+e*f.ez+n*f.nz+u*f.uz,r:part.r,kind:'cell',id:b.id,part:i,body:b,site:b.crawl?.site??b.root};
      insert(ctx.groups[2],q);ctx.allCells.push(q);feet.push(q);
    }
    if(b.crawl)ctx.feet.set(b,feet);
  }
  retainSurfaceGrip(w,ctx);
  return ctx;
}

export function physicalGrip(q,foot,index){
  const d=sub(foot,q),length=norm(d),normal=unit(d);
  if(!normal)return null;
  return {kind:q.kind,id:q.id,part:q.part??0,foot:index,site:q.site,...(q.kind==='gel'?{ownerId:q.ownerId}:{}),
    point:plus(q,normal,q.r),normal,gap:length-q.r-foot.r};
}
const touching=(g,r)=>g&&g.gap<=tolerance&&g.gap>=-.025*r;

// A previously closed adhesion pad can carry its material contact point as
// the same cell translates or its radius changes. A never-touched target
// cannot exert this pull. Detachment clears the tether immediately.
function retainSurfaceGrip(w,ctx){
  const moves=[];
  for(const [b,feet] of ctx.feet){
    const c=b.crawl,old=c.adhesion;
    c.carried=0;
    if(!old)continue;
    const foot=feet[old.foot];
    if(!foot){c.adhesion=null;continue;}
    const reach=foot.r*(.10+.55*(b.genes?.adhesion??.5));
    const near=adjacent(ctx,foot,reach,b.id),q=near.find(v=>same(v,old));
    if(!q){c.adhesion=null;continue;}
    const grip=physicalGrip(q,foot,foot.part);
    if(!grip||grip.gap>reach||grip.gap<-.12*foot.r){c.adhesion=null;continue;}
    // Updating the old normal keeps the same material point on the moving
    // support, including its tangential carriage; there is no pull to a site.
    const dest=plus(q,old.normal,q.r+foot.r),delta=sub(dest,foot),length=norm(delta);
    if(length>reach){c.adhesion=null;continue;}
    if(length<=.00005)continue;
    let blocked=false;
    for(const f of feet){
      for(const other of adjacent(ctx,f,length,b.id)){
        if(f===foot&&same(q,other))continue;
        const d=sub(f,other),start=dot(d,d),approach=dot(d,delta);
        if(approach>=0)continue;
        const t=Math.min(1,-approach/(length*length));
        const nearest=start+2*t*approach+t*t*length*length;
        if(nearest<Math.min(start,(f.r+other.r)**2)-.00002){blocked=true;break;}
      }
      if(blocked)break;
    }
    if(blocked){c.adhesion=null;continue;}
    moves.push({c,feet,delta,length});
  }
  if(!moves.length)return;
  for(const {c,feet,delta,length} of moves){
    c.carried=length;
    for(const axis of ['x','y','z']){
      c.position[axis]+=delta[axis];for(const f of feet)f[axis]+=delta[axis];
    }
  }
  const group=ctx.groups[2];group.bins.clear();group.radius=0;
  for(const q of ctx.allCells)insert(group,q);
}

// First entering intersection of the actual circular foot trajectory on one
// sphere with the excluded surface of another. Both contact distances are
// zero at the hand-off. A nearby centre in the same projection is insufficient.
function firstArcHit(s,n,t,R,maxTheta,others,r){
  let angle=maxTheta+1,hit=null;
  for(const q of others){
    if(q===s)continue;
    const d=sub(q,s),a=dot(d,n),b=dot(d,t),amplitude=Math.hypot(a,b);
    if(amplitude<1e-10)continue;
    const k=(dot(d,d)+R*R-(q.r+r)**2)/(2*R*amplitude);
    if(k< -1||k>1)continue;
    let theta=Math.atan2(b,a)-Math.acos(k);
    if(theta<-.00001)theta+=Math.PI*2;
    if(theta<0)theta=0;
    if(theta<=maxTheta && theta<angle){angle=theta;hit=q;}
  }
  return {hit,angle:hit?angle:maxTheta};
}

export function crawlOnSurface(w,ctx,b,heading,desired,dt){
  const state=b.crawl,feet=ctx.feet.get(b);
  if(!state||!feet?.length||!(dt>0&&desired>0))return false;
  const speedLimit=2*feet[0].r*(.58+.58*(b.genes?.agility??.5));
  const limit=Math.min(desired*.70*feet[0].r,dt*speedLimit);
  let foot=null,support=null,candidates=null,startGrip=null,rank=-Infinity;
  for(const f of feet){
    const options=adjacent(ctx,f,limit+.002,b.id);
    for(const q of options){
      const g=physicalGrip(q,f,f.part);if(!touching(g,f.r))continue;
      const score=(same(g,state.support)?1:0)+(q.kind==='cell'?1.5:q.kind==='gel'?.6:0)-Math.abs(g.gap);
      if(score>rank){rank=score;support=q;foot=f;candidates=options;startGrip=g;}
    }
  }
  const from=bodyPosition(w,b);
  state.last={time:w.time,from,to:{...from},requested:limit,travel:0,liveTravel:0,gelTravel:0,gelCost:0,changes:[],start:startGrip,end:startGrip};
  if(!support){state.support=null;return false;}
  const canEnter=q=>!w.height||canMoveTo(b.ecotype,w.height[state.site],w.height[q.site],w.sea);
  if(!canEnter(support))return false;
  let point={x:foot.x,y:foot.y,z:foot.z},remaining=limit,grip=startGrip;
  const recoil={x:0,y:0,z:0};
  const visited=new Set([support]);
  for(let pass=0;pass<24&&remaining>1e-5;pass++){
    const n=unit(sub(point,support));if(!n)break;
    let tangent=unit(plus(heading,n,-dot(heading,n)));if(!tangent)break;
    // At a two-surface crease the admissible tangent cannot re-enter either
    // obstacle. Slide along the crease or climb out onto the new carrier.
    for(const q of candidates){
      if(q===support)continue;
      const towards=sub(point,q),d=norm(towards);
      if(!d||d>q.r+foot.r+tolerance)continue;
      const away=unit(towards),perp=plus(away,n,-dot(away,n));
      const into=dot(tangent,away),a=dot(perp,perp);
      if(into<0&&a>.0001){
        const slide=plus(tangent,perp,-into/a);
        tangent=norm(slide)>.15?unit(slide):unit(perp);
      }
    }
    // Drag across wet polymer scales with the finite contact pad area.
    // The existing motor's speed bound and the remaining energy both apply.
    const drag=support.kind==='gel'?.18*foot.r**2*(1+.5*(b.genes?.adhesion??.5)):0;
    const available=drag?Math.min(remaining,(b.energy-state.last.gelCost)/drag):remaining;
    if(available<=.00001)break;
    const R=support.r+foot.r,theta=Math.min(.18,available/R);
    const {hit,angle}=firstArcHit(support,n,tangent,R,theta,candidates,foot.r);
    const normal=plus({x:n.x*Math.cos(angle),y:n.y*Math.cos(angle),z:n.z*Math.cos(angle)},tangent,Math.sin(angle));
    // Preserve the measured start separation instead of spending unbounded
    // displacement on a snap to the mathematical contact sphere.
    const before=point,next=plus(support,normal,R);
    const paid=Math.max(R*angle,norm(sub(next,before)));
    if(paid>available+.000001)break;
    point=next;remaining-=paid;state.last.travel+=paid;
    if(drag){state.last.gelTravel+=paid;state.last.gelCost+=paid*drag;}
    if(support.kind==='cell'){
      state.last.liveTravel+=paid;
      const other=support.body;
      // A rooted neighbour transmits traction to its substrate. Two free
      // neighbours countertranslate in inverse proportion to their masses.
      if(other?.crawl&&!(other.supportGrain>=0)){
        const ma=1.5*(b.cells??1)+.48*b.energy,mb=1.5*(other.cells??1)+.48*other.energy;
        const change=sub(next,before),fraction=ma/(ma+mb);
        const reaction=ctx.reactions.get(other)??{x:0,y:0,z:0};
        for(const a of ['x','y','z']){recoil[a]-=fraction*change[a];reaction[a]-=fraction*change[a];}
        ctx.reactions.set(other,reaction);
      }
    }
    grip=physicalGrip(support,{...point,r:foot.r},foot.part);
    if(!hit)continue;
    if(visited.has(hit)||!canEnter(hit))break;
    visited.add(hit);
    const nextGrip=physicalGrip(hit,{...point,r:foot.r},foot.part);
    if(!touching(nextGrip,foot.r))break;
    state.last.changes.push({from:grip,to:nextGrip});state.handoffs++;
    support=hit;grip=nextGrip;
  }
  if(!(state.last.travel>1e-5))return false;
  const displacement=plus(sub(point,foot),recoil,1);
  for(const a of ['x','y','z'])state.position[a]+=displacement[a];
  state.distance+=state.last.travel;state.liveDistance+=state.last.liveTravel;
  state.last.to=plus(from,displacement,1);state.last.end=grip;state.support=grip;
  if(state.last.gelCost){
    const cost=Math.min(b.energy,state.last.gelCost),site=grip.site;
    traceTransfer(w,'energy:'+b.id,'detritus:'+site,cost,b.energy,'metabolic_waste',site,b.id);
    b.energy-=cost;w.detritus[site]+=cost;state.last.gelCost=cost;
  }
  state.site=grip.site;
  return true;
}

export function applySurfaceReactions(ctx){
  for(const [b,force] of ctx.reactions){
    for(const a of ['x','y','z'])b.crawl.position[a]+=force[a];
    b.crawl.lastReaction={...force};
  }
}

// Keep the achieved component separate from motion imposed by a neighbour,
// attached substrate or a collision projection. May run twice on refinement.
export function recordCrawlPose(w,b){
  const c=b.crawl,last=c?.last;
  if(!last||last.time!==w.time||!last.travel)return;
  const p=bodyPosition(w,b),asked=sub(last.to,last.from),actual=sub(p,last.from);
  const a=dot(asked,asked),fraction=a>1e-14?Math.max(0,Math.min(1,dot(actual,asked)/a)):0;
  const attained=last.travel*fraction,live=last.liveTravel*fraction;
  c.attainedDistance=(c.attainedDistance??0)+attained-(last.attainedTravel??0);
  c.attainedLiveDistance=(c.attainedLiveDistance??0)+live-(last.attainedLiveTravel??0);
  const gel=(last.gelTravel??0)*fraction;
  c.attainedGelDistance=(c.attainedGelDistance??0)+gel-(last.attainedGelTravel??0);
  last.actual=p;last.attainedTravel=attained;last.attainedLiveTravel=live;last.attainedGelTravel=gel;
  last.correction=norm(sub(p,last.to));
}
