// Excluded volumes share the same Cartesian frame as the rasterizer. Logical
// addresses remain attached to the substrate while a stem bends or a body slides.
import {bodyParts} from './body.js';
import {physicalGrip,recordCrawlPose} from './surface-crawl.js';
import {bodyFrame,bodyPosition} from './particle-world.js';

const pitch=2, bucket=v=>Math.floor(v/pitch);
const key=(x,y,z)=>x+2048*(y+2048*z);
const fixed={weight:0,x:0,y:0,z:0};
const tolerance=.0002;

function add(bins,x,y,z,value) {
  const k=key(bucket(x),bucket(y),bucket(z));
  let list=bins.get(k);
  if(!list)bins.set(k,list=[]);
  list.push(value);
}

// A sweep can run diagonally across many bins after a hop. Visit its narrow
// corridor instead of filling the box between its two ends.
function path(x,y,z,prev,visit) {
  const dx=x-prev.x,dy=y-prev.y,dz=z-prev.z;
  const n=Math.ceil(Math.max(Math.abs(dx),Math.abs(dy),Math.abs(dz))/(pitch*.75));
  if(!n){visit(x,y,z);return;}
  for(let i=0;i<=n;i++)visit(prev.x+dx*i/n,prev.y+dy*i/n,prev.z+dz*i/n);
}

function surfaceNormal(c,q,dx,dy,dz,d) {
  if(d>1e-8)return [dx/d,dy/d,dz/d];
  const vx=c.prev.x-q.prev.x,vy=c.prev.y-q.prev.y,vz=c.prev.z-q.prev.z;
  const old=Math.hypot(vx,vy,vz);
  if(old>1e-8)return [vx/old,vy/old,vz/old];
  // Deterministic normal for perfectly coincident centres.
  const phase=c.id*2.39996323+q.id*.75487767;
  return [Math.cos(phase)*.8,Math.sin(phase)*.8,.6];
}

function contact(c,q,swept) {
  const dx=c.x+c.body.x-q.x-q.body.x,dy=c.y+c.body.y-q.y-q.body.y,dz=c.z+c.body.z-q.z-q.body.z;
  const r=c.r+q.r,d2=dx*dx+dy*dy+dz*dz;
  if(swept){
    const x=c.prev.x-q.prev.x,y=c.prev.y-q.prev.y,z=c.prev.z-q.prev.z;
    const vx=dx-x,vy=dy-y,vz=dz-z;
    const a=vx*vx+vy*vy+vz*vz,b=x*vx+y*vy+z*vz,start=x*x+y*y+z*z-r*r;
    if(start>=-tolerance&&b<0&&a>1e-10){
      const discriminant=b*b-a*start;
      if(discriminant>=0){
        const t=Math.max(0,(-b-Math.sqrt(discriminant))/a);
        if(t<=1){
          const nx=(x+t*vx)/r,ny=(y+t*vy)/r,nz=(z+t*vz)/r;
          const depth=r-(dx*nx+dy*ny+dz*nz);
          if(depth>0)return {nx,ny,nz,depth,t,swept:d2>r*r||(dx*nx+dy*ny+dz*nz)<0};
        }
      }
    }
  }
  if(d2>(r+tolerance)*(r+tolerance))return null;
  const d=Math.sqrt(d2),[nx,ny,nz]=surfaceNormal(c,q,dx,dy,dz,d);
  return {nx,ny,nz,depth:Math.max(0,r-d),swept:false};
}

function separate(a,b,h) {
  const sum=a.weight+b.weight;
  if(!sum||h.depth<=tolerance)return;
  const scale=(h.depth-tolerance*.5)/sum;
  const u=scale*a.weight,v=scale*b.weight;
  a.x+=h.nx*u;a.y+=h.ny*u;a.z+=h.nz*u;
  b.x-=h.nx*v;b.y-=h.ny*v;b.z-=h.nz*v;
}

// bodyPose is persisted with the world so an epoch worker or structured clone
// sees the same sweep. Feeding happens once per touching body pair per step.
function indexGrains(p,previous){
  const groups=[{bins:new Map(),radius:0},{bins:new Map(),radius:0}];
  for(let i=0;i<(p.used??p.count);i++){
    const r=p.radius[i];
    if(!(p.mass[i]>0) || !(r>0))continue;
    const x=p.x[i],y=p.y[i],z=p.z[i];
    const wet=Math.cbrt(r**3+3*(p.water?.[i]??0)/(4*Math.PI))-r;
    const prev=previous&&i<previous.used?{x:previous.x[i],y:previous.y[i],z:previous.z[i]}:{x,y,z};
    const travel=Math.hypot(x-prev.x,y-prev.y,z-prev.z),moving=travel>.001;
    const grain={x,y,z,prev,r,wet,id:i,body:fixed,stamp:0,moving,travel};
    const group=groups[r>.65?1:0];
    group.radius=Math.max(group.radius,r);
    if(moving)path(x,y,z,prev,(a,b,c)=>add(group.bins,a,b,c,grain));
    else add(group.bins,x,y,z,grain);
  }
  return {groups,stamp:0};
}

// A pair of opposed contact normals can trap a body in a narrow pore. Search
// tangential slip directions only for bodies still compressed after projection.
const slipDirections=Array.from({length:36},(_,i)=>{
  const z=(i+.5)/18-1, r=Math.sqrt(1-z*z), a=i*2.39996323;
  return [r*Math.cos(a),r*Math.sin(a),z];
});

function slipCrowdedBodies(cells,constraints,material,cellRadius,settling){
  const crowded=new Set();
  for(const {c,q,mineral} of constraints){
    const dx=c.x+c.body.x-q.x-q.body.x,dy=c.y+c.body.y-q.y-q.body.y,dz=c.z+c.body.z-q.z-q.body.z;
    const r=c.r+q.r-.072*Math.min(c.r,mineral?c.r:q.r);
    if(dx*dx+dy*dy+dz*dz>=r*r)continue;
    if(c.body.weight)crowded.add(c.body);
    if(!mineral&&q.body.weight)crowded.add(q.body);
  }
  // Corrections larger than half the contact skin can reach a pair absent
  // from the original neighbour list. Look around its attained position too.
  for(const c of cells){
    const b=c.body;
    if(b.weight&&b.x*b.x+b.y*b.y+b.z*b.z>.16*.16)crowded.add(b);
  }
  if(!crowded.size)return 0;
  const bins=new Map(),parts=new Map();
  for(const c of cells){
    const b=c.body;
    add(bins,c.x+b.x,c.y+b.y,c.z+b.z,c);
    if(!crowded.has(b))continue;
    if(!parts.has(b))parts.set(b,[]);
    parts.get(b).push(c);
  }
  let moved=0;
  for(const [b,tissue] of parts){
    const limit=(settling?6:3)*tissue[0].r,blockers=[];
    let pressure=0;
    for(const c of tissue){
      const x=c.x+b.x,y=c.y+b.y,z=c.z+b.z,seen=new Set();
      function neighbours(bins,radius){
        const h=limit+c.r+radius;
        const x1=bucket(x+h),y1=bucket(y+h),z1=bucket(z+h);
        for(let iz=bucket(z-h);iz<=z1;iz++)for(let iy=bucket(y-h);iy<=y1;iy++)
          for(let ix=bucket(x-h);ix<=x1;ix++){
            const list=bins.get(key(ix,iy,iz));if(!list)continue;
            for(const q of list){
              if(q.body===b||seen.has(q))continue;
              seen.add(q);
              const dx=x-q.x-q.body.x,dy=y-q.y-q.body.y,dz=z-q.z-q.body.z;
              const rr=c.r+q.r,d2=dx*dx+dy*dy+dz*dz;
              if(d2>(rr+limit)**2)continue;
              const depth=Math.max(0,rr-Math.sqrt(d2));
              pressure+=depth*depth;
              blockers.push({dx,dy,dz,d2,r:rr,depth,k:d2-rr*rr});
            }
          }
      }
      neighbours(bins,cellRadius);
      for(const group of material.groups)if(group.radius)neighbours(group.bins,group.radius);
    }
    if(pressure<(.035*tissue[0].r)**2)continue;
    const directions=[];
    if(!settling){
      // A three-dimensional corner can leave an arbitrarily thin open cone.
      // Its boundary runs along the intersection of two contact tangent planes.
      const contacts=blockers.filter(q=>q.depth>tolerance||q.k<.15*tissue[0].r*q.r)
        .sort((a,b)=>a.k/a.r-b.k/b.r).slice(0,8);
      const normals=contacts.map(q=>{const n=Math.sqrt(q.d2)||1;return [q.dx/n,q.dy/n,q.dz/n];});
      const collect=(x,y,z)=>{const length=Math.hypot(x,y,z);if(length>.0001)directions.push([x/length,y/length,z/length]);};
      for(let i=0;i<normals.length;i++){
        const [x,y,z]=normals[i];directions.push(normals[i]);
        for(let j=0;j<i;j++){
          const [u,v,w]=normals[j],dot=x*u+y*v+z*w;
          collect(u-dot*x,v-dot*y,w-dot*z);
          const cx=y*w-z*v,cy=z*u-x*w,cz=x*v-y*u;
          collect(cx,cy,cz);collect(-cx,-cy,-cz);
        }
      }
    }
    let best=null,lowest=pressure;
    for(const [nx,ny,nz] of directions.concat(slipDirections)){
      let exit=0,clear=limit;
      for(const q of blockers){
        const proj=q.dx*nx+q.dy*ny+q.dz*nz;
        const disc=proj*proj-q.k;
        if(disc<=0)continue;
        if(q.depth>tolerance){
          exit=Math.max(exit,-proj+Math.sqrt(disc)+tolerance);
          // Never drive an already embedded cell further through the grain.
          if(!settling&&proj<0&&q.d2-proj*proj<(Math.max(0,q.r-q.depth-Math.min(.45*tissue[0].r,2*q.depth)-.012*tissue[0].r))**2){
            clear=0;break;
          }
        }else if(!settling&&proj<0)clear=Math.min(clear,Math.max(0,-proj-Math.sqrt(disc)));
      }
      if(settling&&exit&&exit<=limit){
        // A founder has no previous pose. Seed at the nearest free endpoint
        // on this ray, merging any overlapping excluded intervals there.
        let prior;
        do{
          prior=exit;
          for(const q of blockers){
            const proj=q.dx*nx+q.dy*ny+q.dz*nz;
            if(exit*exit+2*proj*exit+q.k<0)
              exit=-proj+Math.sqrt(proj*proj-q.k)+tolerance;
          }
        }while(exit>prior&&exit<=limit);
      }
      const step=Math.min(clear,exit);
      if(step<=tolerance)continue;
      let cost=.00001*step*step;
      for(const q of blockers){
        if(!settling&&!q.depth)continue;
        const x=q.dx+nx*step,y=q.dy+ny*step,z=q.dz+nz*step;
        const d=Math.max(0,q.r-Math.sqrt(x*x+y*y+z*z));
        cost+=d*d;
      }
      if(cost<lowest){lowest=cost;best=[nx*step,ny*step,nz*step];}
      if(!settling&&cost<.00002*tissue[0].r**2)break;
    }
    if(!best||lowest>pressure*.98)continue;
    b.x+=best[0];b.y+=best[1];b.z+=best[2];moved++;
    for(const c of tissue)add(bins,c.x+b.x,c.y+b.y,c.z+b.z,c);
  }
  return moved;
}

export function resolveVolumeContacts(w,dt,onContact,passes=12,previousMinerals=null){
  const material=indexGrains(w.particles,previousMinerals);
  const displaced=new Set();
  const stats=projectVolumes(w,dt,onContact,passes,material,null,displaced);
  if(onContact&&displaced.size){
    // Feeding changes cell radius and its height on the supporting mineral.
    // Rebuild local pairs using the final poses without feeding a second time.
    const refinement=projectVolumes(w,0,null,12,material,displaced);
    stats.refinedMineralContacts=refinement.mineralCorrections;
    stats.localSlips=refinement.localSlips;
    stats.refinedBodies=displaced.size;
  }
  w.contactStats=stats;
  return stats;
}
function projectVolumes(w,dt,onContact,passes,material,subset,displaced){
  const firstPlacement=dt===0&&!subset&&w.time===0;
  const cells=[],bodies=[];
  let cellRadius=0;
  for(const a of w.animals){
    if(!(a.energy>0))continue;
    const off=a.contactOffset??={x:0,y:0,z:0};
    // Restoring force belongs to the root or locomotor support. Contact
    // projections below have priority over this compliant attachment.
    const displacement=Math.hypot(off.x,off.y,off.z);
    const approach=a.crawl?0:a.type==='plant'?Math.min(displacement,dt*.35):Math.min(displacement*(-Math.expm1(-dt*1.6)),dt*.16);
    const recoil=displacement?1-approach/displacement:1;
    off.x*=recoil;off.y*=recoil;off.z*=recoil;
    const centre=bodyPosition(w,a),f=bodyFrame(w,a),parts=bodyParts(a);
    const b={x:0,y:0,z:0,nearestGap:Infinity,support:-1,weight:(a.type==='plant'?.28:1)/(1.5*parts.length+.48*a.energy),animal:a,initialEnergy:a.energy};
    if(subset&&!subset.has(a))b.weight=0;
    bodies.push(b);
    const co=Math.cos(a.angle??0),si=Math.sin(a.angle??0);
    for(let i=0;i<parts.length;i++){
      const part=parts[i],e=part.x*co-part.y*si,n=part.x*si+part.y*co,u=part.z??0;
      const x=centre.x+e*f.ex+n*f.nx+u*f.ux,y=centre.y+e*f.ey+n*f.ny+u*f.uy,z=centre.z+e*f.ez+n*f.nz+u*f.uz;
      const prev=a.bodyPose?.[i]??{x,y,z};
      cells.push({x,y,z,prev,r:part.r,body:b,id:cells.length,index:i,stamp:0});
      cellRadius=Math.max(cellRadius,part.r);
    }
  }
  let stamp=material.stamp;
  const fed=new Set(),stats={cellPairs:0,mineralCorrections:0,sweptStops:0,passes};
  const constraints=[],bins=new Map();
  // Generate the local contact neighbourhood once. A skin includes nearby
  // particles that can meet during the projection iterations.
  const skin=.32;
  if(subset)for(const c of cells)add(bins,c.x,c.y,c.z,c);
  for(const c of cells){
    if(subset&&!c.body.weight)continue;
    const owner=c.body;
    ++stamp;
    const dx=c.x-c.prev.x,dy=c.y-c.prev.y,dz=c.z-c.prev.z;
    const moving=!subset&&(dx*dx+dy*dy+dz*dz>.0001);
    function candidates(bins,radius,mineral){
      const reach=c.r+radius+skin, check=(sx,sy,sz)=>{
        const x1=bucket(sx+reach),y1=bucket(sy+reach),z1=bucket(sz+reach);
        for(let iz=bucket(sz-reach);iz<=z1;iz++)for(let iy=bucket(sy-reach);iy<=y1;iy++)
          for(let ix=bucket(sx-reach);ix<=x1;ix++){
            const list=bins.get(key(ix,iy,iz));if(!list)continue;
            for(const q of list){
              if(q.stamp===stamp||q.body===owner)continue;
              if(subset&&!mineral&&q.body.weight&&q.id>c.id)continue;
              q.stamp=stamp;
              const range=c.r+q.r+skin;
              const x=c.x-q.x,y=c.y-q.y,z=c.z-q.z;
              const near=x*x+y*y+z*z<range*range;
              let h;
              if(!subset&&(moving||q.moving)){
                // Only a sweep long enough to cross the current separation
                // can produce an extra contact beyond the neighbourhood skin.
                const maxReach=range+(c.travel??0)+(q.travel??0);
                if(!near && (Math.abs(x)>maxReach||Math.abs(y)>maxReach||Math.abs(z)>maxReach))continue;
                h=contact(c,q,true);
                // Stop translational hops at their first solid intercept. In a
                // packed fold a set of infinite impact planes cannot describe
                // the route past several consecutive mineral grains.
                if(mineral&&!q.moving&&h?.t<(owner.impact?.t??1)&&c.travel>.6*c.r
                    &&h.depth>.12*c.r){
                  const f=h.t-1;
                  owner.impact={t:h.t,x:dx*f,y:dy*f,z:dz*f};
                }
              }
              if(near||h)constraints.push({c,q,mineral,sweep:h?.swept?h:null});
            }
          }
      };
      if(moving)path(c.x,c.y,c.z,c.prev,check);else check(c.x,c.y,c.z);
    }
    c.moving=moving;c.travel=moving?Math.hypot(dx,dy,dz):0;
    for(const group of material.groups)if(group.radius)candidates(group.bins,group.radius,true);
    candidates(bins,cellRadius,false);
    if(!subset){
      if(moving)path(c.x,c.y,c.z,c.prev,(x,y,z)=>add(bins,x,y,z,c));
      else add(bins,c.x,c.y,c.z,c);
    }
  }
  let clipped=false;
  for(const b of bodies)if(b.impact){
    b.x=b.impact.x;b.y=b.impact.y;b.z=b.impact.z;clipped=true;
    stats.sweptStops++;
  }
  if(clipped)for(const row of constraints)if(row.sweep&&(row.c.body.impact||row.q.body.impact)){
    const hit=contact(row.c,row.q,true);
    row.sweep=hit?.swept?hit:null;
  }
  let observed=null;
  for(let pass=0;pass<passes;pass++){
    const reverse=pass%2===1;
    for(let i=0;i<constraints.length;i++){
      const row=constraints[reverse?constraints.length-1-i:i],{c,q}=row;
      let h;
      if(row.sweep){
        const {nx,ny,nz}=row.sweep;
        const x=c.x+c.body.x-q.x-q.body.x,y=c.y+c.body.y-q.y-q.body.y,z=c.z+c.body.z-q.z-q.body.z;
        const depth=c.r+q.r-(x*nx+y*ny+z*nz);
        if(depth<=0)continue;
        h={nx,ny,nz,depth};
        if(!pass)stats.sweptStops++;
      }else h=contact(c,q,false);
      if(!h)continue;
      if(!observed&&!pass&&h.depth>.12*c.r)observed={c,q,h,mineral:row.mineral};
      separate(c.body,q.body,h);
      if(row.mineral){
        if(!pass&&h.depth>tolerance)stats.mineralCorrections++;
      }
    }
  }
  if(!onContact)stats.localSlips=slipCrowdedBodies(cells,constraints,material,cellRadius,firstPlacement);
  // Choose an actual contacted carrier for substrate feeding. Prefer the
  // nearest surface to any cell of the body, even if it is in another fold.
  for(const {c,q,mineral} of constraints){
    const b=c.body,dx=c.x+b.x-q.x-q.body.x,dy=c.y+b.y-q.y-q.body.y,dz=c.z+b.z-q.z-q.body.z;
    const gap=Math.sqrt(dx*dx+dy*dy+dz*dz)-q.r-c.r;
    if(displaced&&gap<-.02*c.r){
      displaced.add(b.animal);if(!mineral)displaced.add(q.body.animal);
    }
    if(gap<=.00045&&gap>=-.025*Math.min(c.r,q.r)){
      const grip=(a,e,target,carrier)=>{
        if(!a.animal.crawl)return;
        const kind=carrier?'grain':'cell',id=carrier?target.id:target.body.animal.id,part=carrier?0:target.index;
        const previous=a.animal.crawl.last?.end??a.animal.crawl.support;
        const score=(kind==='cell'?1.5:0)+(previous?.kind===kind&&previous?.id===id&&previous.part===part?1:0)-Math.abs(gap);
        if(score<=(a.gripScore??-Infinity))return;
        a.gripScore=score;
        a.grip=physicalGrip({x:target.x+target.body.x,y:target.y+target.body.y,z:target.z+target.body.z,r:target.r,
          kind,id,part,site:carrier?w.particles.site[id]:target.body.animal.crawl?.site??target.body.animal.root},
          {x:e.x+a.x,y:e.y+a.y,z:e.z+a.z,r:e.r},e.index);
      };
      grip(b,c,q,mineral);if(!mineral)grip(q.body,q,c,false);
    }
    if(!mineral){
      // A predicted sweep may be blocked by another solid. Transfer only at
      // an attained surface contact after the constraints have been resolved.
      if(gap>tolerance*2||gap<-.025*Math.min(c.r,q.r))continue;
      const a=b.animal,other=q.body.animal;
      const pair=Math.min(a.id,other.id)*0x100000000+Math.max(a.id,other.id);
      if(!fed.has(pair)){
        fed.add(pair);stats.cellPairs++;
        if(a.energy>0&&other.energy>0)onContact?.(a,other,dt);
      }
      continue;
    }
    if(gap>=-.025*c.r&&gap<=q.wet+.004&&Math.abs(gap)<b.nearestGap){
      b.nearestGap=Math.abs(gap);b.support=q.id;
    }
  }
  for(const b of bodies){
    const a=b.animal,o=a.contactOffset;
    if(subset&&!b.weight)continue;
    if(displaced&&(Math.abs(a.energy-b.initialEnergy)>.05||b.x*b.x+b.y*b.y+b.z*b.z>.25*skin*skin))displaced.add(a);
    a.supportGrain=b.support;
    if(a.crawl){
      a.crawl.support=b.grip??null;
      if(b.grip)a.crawl.adhesion=b.grip;
    }
    o.x+=b.x;o.y+=b.y;o.z+=b.z;
    if(a.crawl)recordCrawlPose(w,a);
    a.bodyPose??=[];
  }
  for(const c of cells){
    const b=c.body,pose=b.animal.bodyPose[c.index]??={};
    pose.x=c.x+b.x;pose.y=c.y+b.y;pose.z=c.z+b.z;
  }
  if(observed){
    const {c,q,h,mineral}=observed,dx=c.x+c.body.x-q.x-q.body.x,
      dy=c.y+c.body.y-q.y-q.body.y,dz=c.z+c.body.z-q.z-q.body.z;
    stats.example={organism:c.body.animal.id,cell:c.index,
      otherOrganism:mineral?null:q.body.animal.id,otherGrain:mineral?q.id:null,
      initialPenetration:h.depth,remainingPenetration:Math.max(0,c.r+q.r-Math.hypot(dx,dy,dz))};
  }
  material.stamp=stamp;
  return stats;
}
