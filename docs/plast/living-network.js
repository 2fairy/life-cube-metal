import {canopyTransmission} from './tissue-light.js';
// Living mineralizing tissue. Grain-bound food steers growth. The sole mass
// source is the producer's energy pool after root assimilation (nutrition.js).
import {bodyPosition, bodyFrame, randomUnit, rootExchangeSite} from './particle-world.js';
import {traceTransfer} from './material-trace.js';
import {growJunctionMembranes} from './junction-membranes.js';
import {captureJunctionBends,pullWallJunctions,updateWallJunctions} from './wall-junctions.js?v=canopy-1';
import {bodyParts,cellRadius} from './body.js';

const RANGE = 2.8, INTERVAL = .65, MAX_SEGMENTS = 6400, OWNER_LIMIT = 48;
const MAX_RIBS=11500, MAX_PATCHES=6100, TISSUE_REACH=1.92, SHEET_DENSITY=.036;
const GROWERS = 96, SAMPLES_PER_BIN = 12, STEP = .68;
const distance = (a, b) => Math.hypot(a.x-b.x, a.y-b.y, a.z-b.z);
const bucket = (x,y,z) => (x+2048) + 4096*((y+2048) + 4096*(z+2048));

function key(x,y,z,scale) {
  return bucket(Math.floor(x/scale), Math.floor(y/scale), Math.floor(z/scale));
}
function nearby(index, pt, radius, scale, visit) {
  for (let x=Math.floor((pt.x-radius)/scale); x<=Math.floor((pt.x+radius)/scale); x++)
    for (let y=Math.floor((pt.y-radius)/scale); y<=Math.floor((pt.y+radius)/scale); y++)
      for (let z=Math.floor((pt.z-radius)/scale); z<=Math.floor((pt.z+radius)/scale); z++) {
        const bin=index.get(bucket(x,y,z));
        if (bin) for (const item of bin) visit(item);
      }
}
function minerals(w, net) {
  const p=w.particles, index=new Map();
  for (let i=0; i<(p.used??p.count); i++) {
    if (!(p.mass[i]>0 && w.food[p.site[i]]>0)) continue;
    const k=key(p.x[i],p.y[i],p.z[i],RANGE);
    let bin=index.get(k);
    if (!bin) { bin=[]; bin.seen=0; index.set(k,bin); }
    bin.seen++;
    // Reservoir sampling bounds a query even in a densely folded deposit.
    if (bin.length<SAMPLES_PER_BIN) bin.push(i);
    else {
      const slot=Math.floor(randomUnit(net)*bin.seen);
      if (slot<SAMPLES_PER_BIN) bin[slot]=i;
    }
  }
  return index;
}
function indexTip(index, tip) {
  const k=key(tip.x,tip.y,tip.z,STEP);
  if (!index.has(k)) index.set(k,[]);
  index.get(k).push(tip);
}
function target(w, net, grains, claims, node, previous, reach) {
  const p=w.particles;
  let best=-Infinity, goal=null;
  nearby(grains,node,reach,RANGE,i=>{
    const x=p.x[i]-node.x,y=p.y[i]-node.y,z=p.z[i]-node.z;
    const d=Math.hypot(x,y,z), gap=d-p.radius[i];
    if (d<.20 || d>reach || gap<-.12) return;
    const site=p.site[i], food=w.food[site];
    const weight=food/(food+.5) * p.radius[i]/(.09+p.radius[i]);
    let alignment=1;
    if (previous) {
      const dot=(x*(node.x-previous.x)+y*(node.y-previous.y)+z*(node.z-previous.z)) /
        (d*Math.max(.001,distance(node,previous)));
      alignment=.65+.35*dot;
    }
    const score=weight*alignment*(.55+.45*randomUnit(net))/
      ((.6+Math.max(0,gap))*(1+(claims.get(site)??0)));
    if (score>best) { best=score; goal={x,y,z,d,site,grain:i}; }
  });
  return goal;
}
function grow(w, net, owner, body, allowance, edges, tips, grains, claims) {
  if (edges.length>=OWNER_LIMIT || net.segments.length>=MAX_SEGMENTS) return;
  // Random access to older junctions lets unclaimed food start lateral growth.
  const source=edges.length && randomUnit(net)>.12
    ? edges[randomUnit(net)<.5 ? edges.length-1 : Math.floor(randomUnit(net)*edges.length)] : null;
  const a=source?.b??owner.root;
  // A well-fed root can sustain a longer search into uncolonized material.
  const reach=RANGE*(.55+.45*Math.min(1,owner.credit/.06));
  const goal=target(w,net,grains,claims,a,source?.a,reach);
  if (!goal) return;
  const density=.044;
  const length=Math.min(STEP, goal.d, allowance/density);
  if (length<.11) return;
  const f=length/goal.d;
  let b={x:a.x+goal.x*f,y:a.y+goal.y*f,z:a.z+goal.z*f};
  let contact=null, nearest=.12;
  nearby(tips,b,nearest,STEP,tip=>{
    const gap=distance(tip,b);
    if (gap<nearest) {nearest=gap; contact=tip;}
  });
  if (contact) {
    if (distance(contact,a)<.10 || edges.some(e=>
      (e.a===a && e.b===contact) || (e.a===contact && e.b===a))) return;
    b=contact;
  }
  const span=distance(a,b), mass=density*span;
  if (mass>allowance+1e-12) return;
  if (!contact) {
    b.id=++net.nodeSerial;
    const i=goal.grain,p=w.particles;
    if(goal.d-span<=p.radius[i]+.04){
      b.anchor={grain:i,x:p.x[i],y:p.y[i],z:p.z[i]};
    }
    indexTip(tips,b);
  }
  const edge={id:++net.serial,ownerId:body.id,family:owner.family,site:goal.site,a,b,
    mass,restLength:span,radius:Math.sqrt(mass/(Math.PI*span)),joined:!!contact};
  traceTransfer(w,`energy:${body.id}`,`filament:${edge.id}`,mass,body.energy,
    'filament_growth',goal.site,body.id,body.id);
  body.energy-=mass; net.invested+=mass; net.mass+=mass;
  net.segments.push(edge); edges.push(edge);
  claims.set(goal.site,(claims.get(goal.site)??0)+1);
}

const vector=(a,b)=>({x:b.x-a.x,y:b.y-a.y,z:b.z-a.z});
const dot=(a,b)=>a.x*b.x+a.y*b.y+a.z*b.z;
const cross=(a,b)=>({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x});
const unit=v=>{
  const length=Math.hypot(v.x,v.y,v.z)||1;
  return {x:v.x/length,y:v.y/length,z:v.z/length};
};
const offset=(p,v,d)=>({x:p.x+d*v.x,y:p.y+d*v.y,z:p.z+d*v.z});
const blend=(u,wa,v,wb)=>({x:wa*u.x+wb*v.x,y:wa*u.y+wb*v.y,z:wa*u.z+wb*v.z});
const middle=(a,b)=>({x:(a.x+b.x)*.5,y:(a.y+b.y)*.5,z:(a.z+b.z)*.5});
const areaOf=(a,b,c)=>{const n=cross(vector(a,b),vector(a,c));return .5*Math.hypot(n.x,n.y,n.z);};

function segmentDistanceSquared(px,py,pz,a,b){
  const u=b.x-a.x,v=b.y-a.y,z=b.z-a.z, x=px-a.x,y=py-a.y,w=pz-a.z;
  const t=Math.max(0,Math.min(1,(x*u+y*v+w*z)/(u*u+v*v+z*z||1)));
  return (x-t*u)**2+(y-t*v)**2+(w-t*z)**2;
}

// Orthogonally project the sphere centre onto the facet. If it is outside
// the triangle, the closest point belongs to one of the three finite edges.
export function triangleDistanceSquared(px,py,pz,a,b,c) {
  const ux=b.x-a.x,uy=b.y-a.y,uz=b.z-a.z,vx=c.x-a.x,vy=c.y-a.y,vz=c.z-a.z;
  const wx=px-a.x,wy=py-a.y,wz=pz-a.z,uu=ux*ux+uy*uy+uz*uz,vv=vx*vx+vy*vy+vz*vz;
  const uv=ux*vx+uy*vy+uz*vz,wu=wx*ux+wy*uy+wz*uz,wv=wx*vx+wy*vy+wz*vz;
  const denom=uu*vv-uv*uv;
  if(denom>1e-14){
    const u=(wu*vv-wv*uv)/denom,v=(wv*uu-wu*uv)/denom;
    if(u>=0&&v>=0&&u+v<=1)return (wx-u*ux-v*vx)**2+(wy-u*uy-v*vy)**2+(wz-u*uz-v*vz)**2;
  }
  return Math.min(segmentDistanceSquared(px,py,pz,a,b),segmentDistanceSquared(px,py,pz,b,c),segmentDistanceSquared(px,py,pz,c,a));
}

// Every material sphere occupies its complete grid footprint. Optical grain
// samples never participate in tests. No maximum grain radius is assumed.
export function solidIndex(p){
  const scale=1.6,bins=new Map();
  for(let i=0;i<(p.used??p.count);i++){
    if(!(p.mass[i]>0))continue;
    const r=p.radius[i];
    for(let x=Math.floor((p.x[i]-r)/scale);x<=Math.floor((p.x[i]+r)/scale);x++)
      for(let y=Math.floor((p.y[i]-r)/scale);y<=Math.floor((p.y[i]+r)/scale);y++)
        for(let z=Math.floor((p.z[i]-r)/scale);z<=Math.floor((p.z[i]+r)/scale);z++){
          const k=bucket(x,y,z),list=bins.get(k);
          if(list)list.push(i);else bins.set(k,[i]);
        }
  }
  return {p,bins,scale,marks:new Uint32Array(p.used??p.count),visit:0};
}

function intersectsSolid(index,a,b,c,margin){
  const {p,scale,bins,marks}=index,stamp=++index.visit;
  const t=c??a;
  const x0=Math.floor((Math.min(a.x,b.x,t.x)-margin)/scale),x1=Math.floor((Math.max(a.x,b.x,t.x)+margin)/scale);
  const y0=Math.floor((Math.min(a.y,b.y,t.y)-margin)/scale),y1=Math.floor((Math.max(a.y,b.y,t.y)+margin)/scale);
  const z0=Math.floor((Math.min(a.z,b.z,t.z)-margin)/scale),z1=Math.floor((Math.max(a.z,b.z,t.z)+margin)/scale);
  for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(let z=z0;z<=z1;z++){
    const list=bins.get(bucket(x,y,z));if(!list)continue;
    for(const i of list){
      if(marks[i]===stamp)continue;marks[i]=stamp;
      const d=c?triangleDistanceSquared(p.x[i],p.y[i],p.z[i],a,b,c):segmentDistanceSquared(p.x[i],p.y[i],p.z[i],a,b);
      if(d<(p.radius[i]+margin)**2-1e-9)return true;
    }
  }
  return false;
}

// Sense the nearest actual surface at the meristem. A moisture gradient can
// steer lateral growth even when two adjacent fronts have the same root.
function frontierGrain(index,point,range){
  const {p,scale,marks,bins}=index,stamp=++index.visit;
  let nearest=-1,best=range;
  for(let x=Math.floor((point.x-range)/scale);x<=Math.floor((point.x+range)/scale);x++)
    for(let y=Math.floor((point.y-range)/scale);y<=Math.floor((point.y+range)/scale);y++)
      for(let z=Math.floor((point.z-range)/scale);z<=Math.floor((point.z+range)/scale);z++){
        const list=bins.get(bucket(x,y,z));if(!list)continue;
        for(const i of list){
          if(marks[i]===stamp)continue;marks[i]=stamp;
          const gap=Math.hypot(point.x-p.x[i],point.y-p.y[i],point.z-p.z[i])-p.radius[i];
          if(gap<best){best=gap;nearest=i;}
        }
      }
  return nearest;
}

function rootEnvironment(w,body){
  const p=w.particles,grain=body.supportGrain??body.root;
  if(!(p.mass[grain]>0))return {site:body.root,wet:0,light:0};
  const source=p.starterSites?rootExchangeSite(p,grain):p.site[grain];
  const site=source>=0?source:p.site[grain];
  return {site,wet:Math.min(1,p.water[grain]/(.035+.22*p.mass[grain])),
    light:w.sun[site]*(1-.45*(w.cloud?.[site]??0))*(body.tissueLight??1)};
}
function tissueFrame(w,body){
  const f=bodyFrame(w,body);
  const outward={x:f.ux,y:f.uy,z:f.uz},east={x:f.ex,y:f.ey,z:f.ez},north={x:f.nx,y:f.ny,z:f.nz};
  const angle=body.angle??0,along=blend(east,Math.cos(angle),north,Math.sin(angle));
  return {outward,along,side:unit(cross(outward,along)),...rootEnvironment(w,body)};
}
const contactTolerance=.0002;
const secretion=(r,wet,light,adhesion)=>4*Math.PI*r**2*(.12+.92*wet)*(.18+.82*light)*(.22+.78*adhesion);
const reserveFor=b=>b.genes?.adhesion>.42&&b.age>6&&b.bud>.24&&b.cells<6?6.65:.58;

// Each real cell is a secretion site; attached daughters draw on their body's
// shared reserve. A site may supply several colonies only within one flux budget.
function contactBuilders(w,net,elapsed){
  const receivers=new Map(),index=new Map(),pitch=1.4;
  receivers.founders=new Map();receivers.cells=[];
  let maxRadius=0;
  if(!net.segments.length)return receivers;
  for(const body of w.animals){
    if(body.type!=='plant'||!(body.energy>0))continue;
    const pos=bodyPosition(w,body),frame=bodyFrame(w,body);
    const cos=Math.cos(body.angle??0),sin=Math.sin(body.angle??0),parts=bodyParts(body);
    const {wet,light}=tissueFrame(w,body);
    const assimilated=body.diet?.nutrient??0;
    for(let i=0;i<parts.length;i++){
      const part=parts[i],e=cos*part.x-sin*part.y,n=sin*part.x+cos*part.y,u=part.z??0;
      const cell={body,i,token:body.id+'/'+i,r:part.r,
        x:pos.x+e*frame.ex+n*frame.nx+u*frame.ux,
        y:pos.y+e*frame.ey+n*frame.ny+u*frame.uy,
        z:pos.z+e*frame.ez+n*frame.nz+u*frame.uz,
        remaining:Math.min(assimilated/parts.length,Math.max(0,body.energy-reserveFor(body))/parts.length,
          elapsed*secretion(part.r,wet,light,body.genes?.adhesion??.5))};
      receivers.cells.push(cell);
      if(i===0)receivers.founders.set(body.id,cell);
      maxRadius=Math.max(maxRadius,cell.r);
      const k=key(cell.x,cell.y,cell.z,pitch);
      if(!index.has(k))index.set(k,[]);index.get(k).push(cell);
    }
  }
  for(const edge of net.segments){
    if(!edge.kind||!edge.mass)continue;
    let sites=receivers.get(edge.ownerId);
    if(!sites){sites=new Map();receivers.set(edge.ownerId,sites);}
    const mid=edge.mid??middle(edge.a,edge.b);
    const reach=Math.max(distance(edge.a,mid),distance(edge.b,mid))+edge.radius+maxRadius+contactTolerance;
    nearby(index,mid,reach,pitch,cell=>{
      const d=Math.sqrt(Math.min(segmentDistanceSquared(cell.x,cell.y,cell.z,edge.a,mid),
        segmentDistanceSquared(cell.x,cell.y,cell.z,mid,edge.b)));
      const gap=d-edge.radius-cell.r;
      if(gap>contactTolerance)return;
      const prev=sites.get(cell.token);
      if(!prev||gap<prev.gap)sites.set(cell.token,{cell,entry:edge.id,gap,chainGap:0,hops:0,chain:[cell.token]});
    });
  }
  for(const [id,sites] of receivers){
    // Crossing a cell membrane requires actual sphere contact; diffusion
    // decays at each junction. The same cell reached twice contributes once.
    const frontier=[...sites.values()];
    for(let j=0;j<frontier.length;j++){
      const row=frontier[j],source=row.cell;
      if(row.hops>=3)continue;
      nearby(index,source,source.r+maxRadius+contactTolerance,pitch,cell=>{
        if(sites.has(cell.token))return;
        if(source.body!==cell.body&&Math.min(source.body.genes?.adhesion??.5,cell.body.genes?.adhesion??.5)<.31)return;
        const gap=distance(source,cell)-source.r-cell.r;if(gap>contactTolerance)return;
        const next={cell,entry:row.entry,gap:row.gap,chainGap:Math.max(row.chainGap,gap),hops:row.hops+1,
          chain:[...row.chain,cell.token]};
        frontier.push(next);sites.set(cell.token,next);
      });
    }
    receivers.set(id,frontier.filter(row=>(row.cell.body.id!==id||row.cell.i!==0)&&row.cell.remaining>.0002));
  }
  return receivers;
}

// A dead founder keeps its material and compartment identities. Attached kin
// can replace lost wall at the point of contact and along its unbroken ribs.
// Only recently assimilated material in the donor's actual reserve is eligible.
function kinRenewal(w,net,builders,fresh,severed,solids){
  const plans=new Map(),families=new Set();
  for(const owner of net.owners.values())if(!owner.present)families.add(owner.family);
  if(!families.size||!fresh.size)return plans;
  const donors=new Map(),fedFamilies=new Set(),pitch=1.4,p=w.particles;
  let maxRadius=0;
  for(const cell of builders.cells){
    const b=cell.body,family=b.lineageId??b.id;
    if(!families.has(family)||!fresh.has(b.id)||!(cell.remaining>0))continue;
    const support=b.supportGrain??b.root;
    if(!(p.mass[support]>0))continue;
    if(b.supportGrain===undefined){
      const rootCell=builders.founders.get(b.id),root=b.bodyPose?.[0]??rootCell;
      if(Math.hypot(root.x-p.x[support],root.y-p.y[support],root.z-p.z[support])>
        rootCell.r+p.radius[support]+contactTolerance)continue;
    }
    const point=b.bodyPose?.[cell.i]??cell,k=key(point.x,point.y,point.z,pitch);
    if(!donors.has(k))donors.set(k,[]);
    donors.get(k).push({point,cell});fedFamilies.add(family);maxRadius=Math.max(maxRadius,cell.r);
  }
  if(!donors.size)return plans;
  const links=new Map(),byRib=new Map(),faces=new Map();
  for(const e of net.segments){
    if(!fedFamilies.has(e.family)||net.owners.get(e.ownerId)?.present||severed.has(e.id)||!(e.mass>0)||
      (e.kind&&(e.mid?e.encroached:intersectsSolid(solids,e.a,e.b,null,e.radius))))continue;
    byRib.set(e.id,e);
    for(const node of [e.a,e.b]){
      if(!links.has(node))links.set(node,[]);links.get(node).push(e);
    }
  }
  for(const f of net.patches){
    if(f.encroached||!f.ribs.every(id=>byRib.has(id)))continue;
    const head=f.ribs[0];if(!faces.has(head))faces.set(head,[]);faces.get(head).push(f);
  }
  const seen=new Set();
  for(const first of byRib.values()){
    if(seen.has(first))continue;
    const queue=[first],parts=[],contacts=new Map();seen.add(first);
    function probe(part,centre,radius,gapAt){
      nearby(donors,centre,radius+maxRadius+contactTolerance,pitch,({point,cell})=>{
        if((cell.body.lineageId??cell.body.id)!==first.family)return;
        const gap=gapAt(point)-cell.r;
        if(gap>contactTolerance)return;
        const previous=contacts.get(cell.token);
        if(!previous||gap<previous.gap)contacts.set(cell.token,{cell,gap,entry:part.id,lamina:!!part.ribs});
      });
    }
    for(let i=0;i<queue.length;i++){
      const e=queue[i];parts.push(e);
      for(const node of [e.a,e.b])for(const next of links.get(node)){
        if(seen.has(next)||next.ownerId!==first.ownerId)continue;
        seen.add(next);queue.push(next);
      }
      const m=e.mid??middle(e.a,e.b);
      probe(e,m,Math.max(distance(m,e.a),distance(m,e.b))+e.radius,c=>Math.sqrt(Math.min(
        segmentDistanceSquared(c.x,c.y,c.z,e.a,m),segmentDistanceSquared(c.x,c.y,c.z,m,e.b)))-e.radius);
      for(const f of faces.get(e.id)??[]){
        parts.push(f);
        const ring=f.center&&f.edgeMids?triangleFan(f):[f.a,f.b,f.c],centre=f.center??f.a;
        const reach=Math.max(...ring.map(v=>distance(v,centre)))+.5*f.thickness;
        probe(f,centre,reach,c=>{
          let d=triangleDistanceSquared(c.x,c.y,c.z,f.a,f.b,f.c);
          if(f.center&&f.edgeMids){
            d=Infinity;
            for(let j=0;j<6;j++)d=Math.min(d,triangleDistanceSquared(c.x,c.y,c.z,ring[j],ring[(j+1)%6],centre));
          }
          return Math.sqrt(d)-.5*f.thickness;
        });
      }
    }
    if(!contacts.size)continue;
    const rows=[...contacts.values()],total=parts.reduce((v,part)=>v+part.mass,0);
    for(const part of parts)plans.set(part,{rows,share:part.mass/total});
  }
  return plans;
}
// A hydrated producer turns over material to maintain turgor and repair its
// cell walls even between meals. Exposed area determines leakage; wall mass
// adds a basal demand. Disconnected compartments cannot draw on this reserve.
function maintainRootedWalls(w,net,elapsed,bodies,severed,solids){
  const links=new Map(),fed=new Set(),expenses=new Map();
  for(const e of net.segments){
    if(!bodies.has(e.ownerId)||severed.has(e.id)||!(e.mass>0)||
      (e.kind&&(e.mid?e.encroached:intersectsSolid(solids,e.a,e.b,null,e.radius))))continue;
    for(const n of [e.a,e.b]){
      if(!links.has(n))links.set(n,[]);links.get(n).push(e);
    }
  }
  for(const [id,b] of bodies){
    const owner=net.owners.get(id),root=owner.root;
    if(!links.has(root))continue;
    const queue=[root],seen=new Set(queue),expense={rate:0,b,owner};expenses.set(id,expense);
    for(let i=0;i<queue.length;i++)for(const e of links.get(queue[i])??[]){
      if(e.ownerId!==id||fed.has(e.id))continue;
      fed.add(e.id);
      expense.rate+=.015*e.mass+.0008*(2*Math.PI*e.radius*e.restLength);
      for(const n of [e.a,e.b])if(!seen.has(n)){seen.add(n);queue.push(n);}
    }
  }
  for(const f of net.patches){
    if(!f.encroached&&f.ribs.every(id=>fed.has(id))){
      const area=f.surfaceArea??areaOf(f.a,f.b,f.c),relaxed=f.relaxedArea??f.restArea;
      if(area>=.018&&area<=2.8*relaxed)expenses.get(f.ownerId).rate+=.015*f.mass+.0008*2*area;
    }
  }
  for(const {b,owner,rate} of expenses.values()){
    const demand=rate*elapsed;if(!(demand>0))continue;
    const env=rootEnvironment(w,b),water=env.wet/(.08+env.wet);
    const paid=Math.min(demand*water,Math.max(0,b.energy-.4));
    const supported=paid/demand;
    // Unpaid and dehydrated wall lies between viable tissue and basal decay.
    owner.loss=-Math.expm1(-.16*elapsed)*(1-supported);
    owner.supply=Math.min(1,(owner.supply??0)+supported);
    if(!(paid>0))continue;
    traceTransfer(w,'energy:'+b.id,'detritus:'+env.site,paid,b.energy,'metabolic_waste',env.site,b.id);
    b.energy-=paid;w.detritus[env.site]+=paid;net.wallUpkeep=(net.wallUpkeep??0)+paid;
  }
  return fed;
}

function replaceWall(w,net,part,pool,loss,plan,fresh){
  if(!plan)return;
  for(const row of plan.rows){
    const c=row.cell,b=c.body,account=fresh.get(b.id);
    // Each compartment receives at most its proportional share. A real cell
    // touching two unconnected fragments still shares one finite source.
    const paid=Math.min(loss,c.remaining,Math.max(0,b.energy-reserveFor(b)),account.left,account.flow*plan.share);
    if(!(paid>1e-10))continue;
    traceTransfer(w,'energy:'+b.id,pool,paid,b.energy,'filament_growth',part.site,b.id,part.ownerId);
    b.energy-=paid;c.remaining-=paid;account.left-=paid;part.mass+=paid;net.invested+=paid;
    const owner=net.owners.get(b.id);owner.credit=Math.max(0,owner.credit-paid);
    if(!c.i)owner.wallCredit=Math.max(0,owner.wallCredit-paid);
    net.kinInvestment=(net.kinInvestment??0)+paid;
    net.lastRenewal={time:w.time,ownerId:part.ownerId,donorId:b.id,cell:c.i,entry:row.entry,
      entryKind:row.lamina?'lamina':'rib',gap:row.gap,pool,amount:paid};
    loss-=paid;if(loss<=1e-10)break;
  }
}
// Follow only surviving edges from the contacted vessel to the selected front.
// Hydraulic attenuation limits the amount that can be delivered this step.
function cooperationPlan(edges,front,rows){
  const neighbors=new Map(),routes=new Map([[front.id,{len:0,prev:null}]]),queue=[front];
  for(const e of edges)for(const n of [e.a,e.b]){
    if(!neighbors.has(n))neighbors.set(n,[]);neighbors.get(n).push(e);
  }
  for(let i=0;i<queue.length;i++){
    const e=queue[i];
    for(const n of [e.a,e.b])for(const next of neighbors.get(n)){
      if(routes.has(next.id))continue;
      routes.set(next.id,{len:routes.get(e.id).len+.5*(e.restLength+next.restLength),prev:e.id});queue.push(next);
    }
  }
  let available=0;const payments=[],bodyBudget=new Map();
  for(const row of rows){
    const route=routes.get(row.entry);if(!route)continue;
    const {cell}=row,b=cell.body;
    const reserve=bodyBudget.get(b)??Math.max(0,b.energy-reserveFor(b));
    const amount=Math.min(reserve,cell.remaining/(1+.24*route.len+.36*row.hops));
    if(amount<=.0002)continue;
    const path=[];
    for(let id=row.entry;id!=null;id=routes.get(id).prev)path.push(id);
    payments.push({...row,amount,path});bodyBudget.set(b,reserve-amount);available+=amount;
  }
  return {available,payments};
}

function investTissue(w,net,owner,body,compartment,pool,amount,plan){
  if(plan){
    compartment.builders=[];
    for(const row of plan.payments){
      const cell=row.cell,donor=cell.body,paid=amount*row.amount/plan.available;
      traceTransfer(w,'energy:'+donor.id,pool,paid,donor.energy,'filament_growth',compartment.site,donor.id,body.id);
      donor.energy-=paid;cell.remaining=Math.max(0,cell.remaining-paid);
      const donorOwner=net.owners.get(donor.id);
      if(cell.i===0&&donorOwner)donorOwner.wallCredit=Math.max(0,donorOwner.wallCredit-paid);
      compartment.builders.push({bodyId:donor.id,cell:cell.i,amount:paid,entryEdge:row.entry,path:row.path,
        cellPath:row.chain,gap:row.gap,chainGap:row.chainGap});
      net.sharedInvestment=(net.sharedInvestment??0)+paid;
    }
  }else{
    traceTransfer(w,'energy:'+body.id,pool,amount,body.energy,'filament_growth',compartment.site,body.id,body.id);
    body.energy-=amount;
  }
  net.mass+=amount;net.invested+=amount;
}

const ribMass=(span,radius)=>span*Math.PI*radius*radius;
function addRib(w,net,owner,body,edges,tips,a,b,radius,kind,joined=false,plan=null){
  const span=distance(a,b),mass=ribMass(span,radius);
  const e={id:++net.serial,ownerId:body.id,family:owner.family,site:rootEnvironment(w,body).site,a,b,kind,
    mass,restLength:span,radius,joined,adjacent:0};
  investTissue(w,net,owner,body,e,'filament:'+e.id,mass,plan);
  edges.push(e);net.segments.push(e);indexTip(tips,b);
  return e;
}

const neighboursInSheet=[[1,0],[0,1],[-1,1],[-1,0],[0,-1],[1,-1]];
function vacantFacet(owner,edge){
  const A=owner.coordinates.get(edge.a.id),B=owner.coordinates.get(edge.b.id);
  if(!A||!B)return null;
  const old=owner.coordinates.get(edge.opposite?.id);
  for(const [du,dv] of neighboursInSheet){
    const u=A.u+du,v=A.v+dv;
    if(old&&u===old.u&&v===old.v)continue;
    if(neighboursInSheet.some(([x,y])=>B.u+x===u&&B.v+y===v))return {u,v};
  }
  return null;
}

// Pick a real, thickened fork that is supplying two distal routes. A wet
// photosynthetic wall can finance its new stalk from the owner's free pool.
function sproutAxil(w,net,owner,body,edges,tips,solids,env,budget,radius){
  if(env.light<=.04||env.wet<=.04||budget<.065)return false;
  const forks=new Map(),claimed=new Set(edges.filter(e=>e.sheet&&e.petiole).map(e=>e.a));
  for(const e of edges)if(e.conducted&&e.flowNow>0&&e.mass>0){
    for(const n of [e.a,e.b]){
      if(claimed.has(n)||n===owner.root)continue;
      let list=forks.get(n);if(!list)forks.set(n,list=[]);list.push(e);
    }
  }
  let best=null,score=0;
  for(const [a,arms] of forks){
    if(arms.length<3)continue;
    const r=arms.slice().sort((x,y)=>y.flowNow-x.flowNow);
    // The third-largest flow measures split supply, without counting return
    // through the incoming conduit as an independent source.
    const flux=r[2].flowNow,pressure=flux*(r[1].radius+r[2].radius)*env.wet;
    if(pressure<=score||pressure<.00015)continue;
    const face=net.patches.find(f=>f.ownerId===body.id&&(f.a===a||f.b===a||f.c===a));
    if(!face)continue;
    const grain=frontierGrain(solids,a,1.9),site=grain<0?env.site:w.particles.site[grain];
    const light=w.sun[site]*(1-.45*(w.cloud?.[site]??0));
    if(light<=.04)continue;
    const other=e=>e.a===a?e.b:e.a;
    const parent=unit(vector(other(r[0]),a)),tip=unit(vector(a,other(r[1])));
    let normal=unit(cross(vector(face.a,face.b),vector(face.a,face.c)));
    if(dot(normal,env.outward)<0)normal=blend(normal,-1,env.outward,0);
    const dir=unit(blend(normal,.7+.6*light,tip,.45));
    const span=Math.min(1.38,.55+.85*Math.sqrt(flux)+.45*env.wet);
    const b=offset(a,dir,span);
    if(intersectsSolid(solids,a,b,null,radius))continue;
    // The paid petiole leaves its own wall on the illuminated side. Other
    // walls may occlude the finite span and deny the bud its light window.
    const exposed=offset(b,env.outward,.55);
    if(intersectsSolid(solids,b,exposed,null,radius))continue;
    let blocked=false;
    for(const f of net.patches){
      if(f.a===a||f.b===a||f.c===a)continue;
      if(distance(a,f.a)>5)continue;
      if(throughFace(a,b,f,radius)||throughFace(b,exposed,f,radius)){blocked=true;break;}
    }
    if(!blocked){score=pressure;best={a,b,dir,parent,face,flux};}
  }
  if(!best)return false;
  const {a,b,dir,parent,face,flux}=best;
  b.id=++net.nodeSerial;const e=addRib(w,net,owner,body,edges,tips,a,b,radius,'rib');
  e.petiole=true;e.sheet=e.id;e.parentSheet=face.sheet??0;e.birthFlux=flux;
  e.axis=unit(blend(parent,.65,dir,.70));e.along=dir;
  return true;
}
function throughFace(a,b,f,r){
  const ring=f.edgeMids&&f.center?triangleFan(f):[f.a,f.b,f.c];
  const center=f.center??{x:(f.a.x+f.b.x+f.c.x)/3,y:(f.a.y+f.b.y+f.c.y)/3,z:(f.a.z+f.b.z+f.c.z)/3};
  const len=distance(a,b),steps=Math.max(1,Math.ceil(len/.12));
  const guard=(r+f.thickness*.5+len/(2*steps))**2;
  for(let i=0;i<steps;i++){
    const t=(i+.5)/steps,x=a.x+(b.x-a.x)*t,y=a.y+(b.y-a.y)*t,z=a.z+(b.z-a.z)*t;
    for(let j=0;j<ring.length;j++)
      if(triangleDistanceSquared(x,y,z,ring[j],ring[(j+1)%ring.length],center)<guard)return true;
  }
  return false;
}

function growSheet(w,net,owner,body,allEdges,tips,solids,builders=null){
  if(allEdges.length>=185||net.segments.length+2>MAX_RIBS||net.patches.length>=MAX_PATCHES)return false;
  const env=tissueFrame(w,body);
  const capacity=builders?builders.reduce((v,r)=>v+r.cell.remaining,0):owner.credit;
  const vigor=Math.min(1,capacity/.22),radius=.038+.055*vigor*(.6+.4*env.wet);
  // Structural division has first claim on accumulated reserves once a
  // high-adhesion producer is budding. Lamina may use only the surplus.
  const reproductive=body.genes?.adhesion>.42 && body.age>6 && body.bud>.24 && body.cells<6;
  let budget=builders?capacity:Math.min(owner.wallCredit,owner.credit-(owner.cambiumBudget??0),body.energy-(reproductive?6.65:.58));
  if(budget<.022||builders&&!allEdges.some(e=>e.midrib))return false;
  if(!allEdges.length){
    // A shoot emerges on the exposed side of its own mineral. Failed directions
    // cost no biomass. Initial direction depends on the local free face and genes.
    for(let trial=0;trial<5;trial++){
      const tangent=blend(env.along,Math.cos(trial*2.4),env.side,Math.sin(trial*2.4));
      const dir=unit(blend(env.outward,.8+env.light,tangent,.25+.65*(body.genes?.elongation??.5)));
      const a=owner.root,span=Math.min(.8+.55*vigor,budget/(Math.PI*radius*radius));
      const b=offset(a,dir,span);
      if(span<.19||intersectsSolid(solids,a,b,null,radius))continue;
      b.id=++net.nodeSerial;
      const stalk=addRib(w,net,owner,body,allEdges,tips,a,b,radius,'rib');
      stalk.petiole=true;return true;
    }
    return false;
  }
  // An edge with at most one live facet is a physical growth front. Straight,
  // exposed ribs continue when supplied. Free lateral seams can advance or
  // fuse, leaving real unfilled gaps where supply/clearance is insufficient.
  owner.coordinates??=new Map();
  if(!builders&&sproutAxil(w,net,owner,body,allEdges,tips,solids,env,budget,radius))return true;
  const stalks=allEdges.filter(e=>e.petiole);
  if(!stalks.length)return false;
  let stalk=stalks[0];
  if(stalks.length>1){
    const sizes=new Map();
    for(const e of allEdges)sizes.set(e.sheet??0,(sizes.get(e.sheet??0)??0)+1);
    const demand=stalks.map(s=>(.08+(s.supply??0))/(1+.035*sizes.get(s.sheet??0)));
    let choice=randomUnit(net)*demand.reduce((x,y)=>x+y,0);
    for(let i=0;i<stalks.length;i++){choice-=demand[i];if(choice<=0){stalk=stalks[i];break;}}
  }
  const sheet=stalk.sheet??0,edges=stalks.length===1&&!sheet?allEdges:allEdges.filter(e=>(e.sheet??0)===sheet);
  const axis=stalk.axis??unit(blend(env.outward,.90+.33*env.light,env.along,.52+.24*(body.genes?.elongation??.5)));
  const lateral=unit(cross(axis,stalk.along??env.along)),bladeNormal=unit(cross(axis,lateral));
  const neighbours=stalks.length>1?net.patches.filter(f=>f.ownerId===body.id&&(f.sheet??0)!==sheet):[];
  function obstructed(a,b,r){return neighbours.some(f=>distance(a,f.a)<5&&throughFace(a,b,f,r));}
  function otherWallInside(a,b,c,thickness){
    if(!neighbours.length)return false;
    const face={a,b,c,thickness};
    return neighbours.some(f=>{
      if(distance(a,f.a)>5)return false;
      const ring=f.edgeMids&&f.center?triangleFan(f):[f.a,f.b,f.c];
      return ring.some((n,i)=>throughFace(n,ring[(i+1)%ring.length],face,.5*f.thickness)||
        (f.center&&throughFace(n,f.center,face,.5*f.thickness)));
    });
  }
  let midrib=edges.find(e=>e.midrib);
  if(!midrib){
    const a=stalk.b,span=Math.min(1.3,budget/(Math.PI*radius**2));
    if(span<.34||builders)return false;
    const b=offset(a,axis,span);
    if(intersectsSolid(solids,a,b,null,radius)||obstructed(a,b,radius))return false;
    b.id=++net.nodeSerial;owner.coordinates.set(a.id,{u:0,v:0});owner.coordinates.set(b.id,{u:1,v:0});midrib=addRib(w,net,owner,body,allEdges,tips,a,b,radius,'rib');midrib.midrib=true;midrib.sheet=sheet;return true;
  }
  // Intrinsic neighbours record which cellular sites are already present.
  // The graph has no silhouette or filled mask. A missing site is built only
  // by a growing physical front and solvent can reopen it after resorption.
  const occupied=new Map();
  for(const e of edges)for(const p of [e.a,e.b]){
    if(p===stalk.a)continue;const uv=owner.coordinates.get(p.id);if(uv)occupied.set(uv.u+','+uv.v,p);
  }
  const fronts=edges.filter(e=>!e.petiole && (e.adjacent===1 || e.midrib&&e.adjacent===0));
  if(!fronts.length)return false;
  // Pressure declines along narrow paths. Fronts close to the conducting
  // midrib receive more sap, which fills neighbouring faces into one blade.
  let chosen=null,best=-Infinity;
  for(let n=0;n<Math.min(14,fronts.length);n++){
    const edge=fronts[Math.floor(randomUnit(net)*fronts.length)],m=middle(edge.a,edge.b);
    const v=vector(stalk.b,m),axial=dot(v,axis),span=Math.hypot(v.x,v.y,v.z);
    const supply=edge.supply??owner.supply??0;
    const vacancy=vacantFacet(owner,edge);
    if(!vacancy)continue;
    let supportCount=0;
    for(const [du,dv] of neighboursInSheet)if(occupied.has((vacancy.u+du)+','+(vacancy.v+dv)))supportCount++;
    // A growing tip exports demand upstream. Its lateral neighbours can
    // intercept that supply without all fronts chasing the same distal node.
    const tipFlow=Math.max(edge.a.marginFlow??0,edge.b.marginFlow??0);
    const score=.35*Math.min(4,supportCount)+.60*supply+.40*tipFlow+
      .44*axial/Math.max(1,span)-.10*span+.48/(1+(edge.failed??0))+.52*randomUnit(net);
    if(score>best){best=score;chosen=edge;}
  }
  if(!chosen)return false;
  const plan=builders?cooperationPlan(allEdges,chosen,builders):null;
  if(plan){budget=plan.available;if(budget<.022)return false;}
  const vacancy=vacantFacet(owner,chosen),recorded=occupied.get(vacancy.u+','+vacancy.v);
  const a=chosen.a,b=chosen.b,m=middle(a,b),edgeAxis=unit(vector(a,b));
  const grain=frontierGrain(solids,m,1.9),p=w.particles;
  const site=grain<0?env.site:p.site[grain];
  const localWet=grain<0?0:Math.min(1,p.water[grain]/(.035+.22*p.mass[grain]));
  const waterFront=grain<0?null:unit({x:p.x[grain]-m.x,y:p.y[grain]-m.y,z:p.z[grain]-m.z});
  const opposite=chosen.opposite;
  let oldNormal=opposite?unit(cross(edgeAxis,vector(a,opposite))):bladeNormal;
  if(dot(oldNormal,bladeNormal)<0)oldNormal=blend(oldNormal,-1,bladeNormal,0);
  // Mechanical polarity is inherited across the shared side. A new facet
  // can fold against a loaded rib but cannot turn into an arbitrary spike.
  const sheetNormal=unit(blend(oldNormal,.74,bladeNormal,.26));
  let direction=unit(cross(sheetNormal,edgeAxis));
  if(opposite && dot(direction,vector(opposite,m))<0)direction=blend(direction,-1,axis,0);
  if(!opposite && dot(direction,lateral)<0)direction=blend(direction,-1,axis,0);
  const oldSpan=distance(a,b),load=oldSpan/chosen.restLength-1;
  const length=Math.min(1.34,Math.max(.5,oldSpan*(.86+.15*vigor)));
  const sign=chosen.crease??(dot(sheetNormal,env.outward)>=0?1:-1);
  // Short-range tension, hydraulic difference and differential rib growth
  // control curvature. Bound inclination keeps consecutive lamina continuous.
  const fold=sign*Math.max(-.25,Math.min(.25,.07+.5*load+.18*(env.wet-localWet)+.16*(1-(chosen.supply??0))));
  for(let trial=0;trial<4;trial++){
    let dir=blend(direction,1,sheetNormal,fold+(trial?(.045*trial)*(trial%2?1:-1):0));
    if(waterFront){
      const inPlane=blend(waterFront,1,sheetNormal,-dot(waterFront,sheetNormal));
      dir=blend(dir,1,inPlane,.14*(localWet-env.wet));
    }
    dir=unit(blend(dir,1,axis,.14+.14*w.sun[site]));
    let c=offset(m,dir,length);
    const branch=unit(vector(owner.root,c));
    // Widely separated, nearly parallel advancing fronts form independent ribs.
    const apical=unit(blend(axis,.38,branch,.62));
    const alignmentA=Math.abs(dot(unit(vector(a,c)),apical)),alignmentB=Math.abs(dot(unit(vector(b,c)),apical));
    const strongA=alignmentA>=alignmentB;
    const ribRadius=radius*(strongA?.40+.82*alignmentA**2:.22+.18*alignmentA);
    const seamRadius=radius*(strongA?.22+.18*alignmentB:.40+.82*alignmentB**2);
    let closeTip=null,closest=ribRadius+seamRadius;
    nearby(tips,c,closest,STEP,t=>{
      if(t===a||t===b||t===opposite)return;
      if(neighbours.length&&owner.coordinates.has(t.id)&&!edges.some(e=>e.a===t||e.b===t))return;
      const gap=distance(t,c);if(gap<closest){closest=gap;closeTip=t;}
    });
    let anchor=-1;
    if(recorded){
      // A neighbouring front can bend into an existing cellular site only
      // while both new finite ribs physically reach it in the current world.
      if(distance(recorded,c)>.58*oldSpan)continue;
      closeTip=recorded;
    }else if(closeTip&&owner.coordinates.has(closeTip.id)){
      const uv=owner.coordinates.get(closeTip.id);
      if(uv.u!==vacancy.u || uv.v!==vacancy.v)continue;
    }
    if(closeTip)c=closeTip;
    else{
      const mineral=frontierGrain(solids,c,.42);
      if(mineral>=0){
        const center={x:p.x[mineral],y:p.y[mineral],z:p.z[mineral]},d=distance(center,c);
        const outer=p.radius[mineral]+Math.max(ribRadius,seamRadius)+.002;
        // A wet endpoint can adhere across a pore smaller than its capillary
        // sheath. Snap onto the first solid's exterior; the swept ribs and
        // complete prospective facet still have to pass the clearance test.
        if(d>0 && Math.abs(outer-d)<.10+.12*env.wet){
          const adjusted=offset(center,unit(vector(center,c)),outer);
          if(!intersectsSolid(solids,c,adjusted,null,0)){c=adjusted;anchor=mineral;}
        }
      }
    }
    const spanA=distance(a,c),spanB=distance(b,c);
    if(spanA>TISSUE_REACH||spanB>TISSUE_REACH||spanA<.2||spanB<.2)continue;
    const faceArea=areaOf(a,b,c),quality=4*Math.sqrt(3)*faceArea/(oldSpan**2+spanA**2+spanB**2);
    const faceNormal=unit(cross(edgeAxis,vector(a,c)));
    if(faceArea<.10 || quality<.68 || Math.abs(dot(faceNormal,oldNormal))<.88 ||
       Math.abs(dot(faceNormal,bladeNormal))<.78)continue;
    const otherA=edges.find(e=>e.kind&&((e.a===a&&e.b===c)||(e.a===c&&e.b===a)));
    const otherB=edges.find(e=>e.kind&&((e.a===b&&e.b===c)||(e.a===c&&e.b===b)));
    if(otherA?.adjacent>=2||otherB?.adjacent>=2||(otherA&&otherB))continue;
    const thickness=SHEET_DENSITY*(.65+.54*env.wet+.22*vigor);
    // New mesophyll has more relaxed area than the relatively stiff support
    // polygon when hydrated and fed. This extra tissue is bought at formation.
    const expansion=(.04+.72*env.wet)*(.18+.82*vigor);
    const relaxedArea=faceArea*(1+expansion),lamina=relaxedArea*thickness;
    const cost=lamina+(otherA?0:ribMass(spanA,ribRadius))+(otherB?0:ribMass(spanB,seamRadius));
    if(cost>budget)continue;
    if(obstructed(a,c,ribRadius)||obstructed(b,c,seamRadius)||otherWallInside(a,b,c,thickness)||intersectsSolid(solids,a,c,null,ribRadius)||intersectsSolid(solids,b,c,null,seamRadius)||
       intersectsSolid(solids,a,b,c,thickness*.5))continue;
    if(closeTip&&!recorded)c.fused=true;
    if(!closeTip){
      c.id=++net.nodeSerial;
      if(anchor>=0){
        c.anchor={grain:anchor,x:p.x[anchor],y:p.y[anchor],z:p.z[anchor]};
        net.mineralAnchors=(net.mineralAnchors??0)+1;
      }
    }else net.frontFusions=(net.frontFusions??0)+1;
    owner.coordinates.set(c.id,vacancy);
    const rib=otherA??addRib(w,net,owner,body,allEdges,tips,a,c,ribRadius,strongA?'rib':'seam',!!closeTip,plan);
    const seam=otherB??addRib(w,net,owner,body,allEdges,tips,b,c,seamRadius,strongA?'seam':'rib',!!closeTip,plan);
    rib.sheet=seam.sheet=sheet;
    const patch={sheet,id:++net.patchSerial,ownerId:body.id,family:owner.family,site,a,b,c,mass:lamina,
      restArea:faceArea,relaxedArea,polarity:bladeNormal,thickness,ribs:[chosen.id,rib.id,seam.id]};
    investTissue(w,net,owner,body,patch,'lamina:'+patch.id,lamina,plan);
    if(plan){
      net.sharedPatches=(net.sharedPatches??0)+1;
      net.lastCooperation={time:w.time,ownerId:body.id,patch:patch.id,front:chosen.id,builders:patch.builders};
    }
    net.patches.push(patch);
    for(const [e,op] of [[chosen,c],[rib,b],[seam,a]]){e.adjacent++;e.opposite=op;}
    // A longitudinal rib carries its previous crease; lateral growth departs
    // from that flank in the opposite direction when a new meristem is fed.
    rib.crease=sign;seam.crease=-sign;chosen.failed=0;
    return true;
  }
  chosen.failed=Math.min(8,(chosen.failed??0)+1);return false;
}

// Exposed, photosynthetic margin sites draw fluid from a single petiole. The
// previous flux lowers the path resistance only by reinforcing actual vessels.
// Distinct sinks inhibit their immediate neighbours in proportion to hydration.
function conductMargin(owner,edges,body,wet){
  const stalk=edges.find(e=>e.petiole&&!e.sheet);
  if(!stalk){
    owner.marginSinks=[];
    for(const e of edges){e.flowNow=0;e.flux=(e.flux??0)*.64;e.vascular=!!(e.conducted&&e.radius>.087);}
    return edges.filter(e=>e.vascular);
  }
  const root=stalk.b,links=new Map(),border=new Set();
  for(const e of edges){
    e.flowNow=0;
    for(const n of [e.a,e.b]){
      if(!links.has(n))links.set(n,[]);
      links.get(n).push(e);n.marginFlow=0;
      if(e.adjacent===1)border.add(n);
    }
  }
  const paths=new Map([[root,{cost:0}]]),pending=new Set([root]);
  while(pending.size){
    let here=null,lowest=Infinity;
    for(const n of pending){const c=paths.get(n).cost;if(c<lowest){lowest=c;here=n;}}
    pending.delete(here);
    for(const e of links.get(here)){
      const n=e.a===here?e.b:e.a;
      if(n===owner.root)continue;
      const length=distance(here,n);
      // A mature lumen has higher conductance. Short radial pathways reach a
      // new margin before a long path going back through the same tissue.
      const resistance=length/(.36+3.1*e.radius+.52*(e.flux??0));
      const cost=lowest+resistance;
      if(cost<(paths.get(n)?.cost??Infinity)){
        paths.set(n,{cost,via:e,from:here});pending.add(n);
      }
    }
  }
  const candidates=[];
  for(const n of border){
    const span=distance(root,n);
    if(span<.7||!paths.has(n))continue;
    const direction=unit(vector(root,n)),score=span*(1+.17*(n.pastSink??0));
    candidates.push({n,span,direction,score});
  }
  candidates.sort((a,b)=>b.score-a.score||a.n.id-b.n.id);
  const sinks=[];
  for(const c of candidates){
    // A receiving meristem depletes a local angle and distance of the margin.
    if(sinks.some(s=>distance(c.n,s.n)<1.40 ||
      dot(c.direction,s.direction)>.62+.23*wet))continue;
    sinks.push(c);
  }
  const live=body && owner.supply>0,flux=live?owner.supply:0;
  let total=0;
  for(const s of sinks)total+=Math.sqrt(s.span);
  for(const {n,span} of sinks){
    const flow=flux*Math.sqrt(span)/total;
    n.marginFlow=flux;n.pastSink=Math.min(1,(n.pastSink??0)+.22);
    for(let path=paths.get(n);path?.via;path=paths.get(path.from))path.via.flowNow+=flow;
  }
  stalk.flowNow=flux;
  for(const e of edges){
    e.flux=(e.flux??0)*.64+.36*e.flowNow;
    if(e.flowNow>0)e.conducted=true;
    e.vascular=!!(e.petiole||e.midrib||e.flowNow>0||e.conducted&&e.radius>.087);
    e.conductance=Math.PI*e.radius**2/Math.max(.05,e.restLength);
  }
  owner.marginSinks=sinks.map(s=>s.n.id);
  return edges.filter(e=>e.vascular);
}

function reinforceVeins(w,net,owner,body,veins,solids,elapsed){
  if(!body||!veins.length)return;
  const reproductive=body.genes?.adhesion>.42&&body.age>6&&body.bud>.24&&body.cells<6;
  let budget=Math.min(owner.wallCredit,owner.credit,owner.cambiumBudget??0,body.energy-(reproductive?6.65:.58));
  if(budget<=.001)return;
  const requests=[];
  for(const e of veins){
    if(!(e.flowNow>0))continue;
    // At fixed velocity cross-sectional lumen area is proportional to flow.
    const span=distance(e.a,e.b),target=.060+.28*Math.sqrt(e.flowNow);
    const needed=ribMass(span,target)-e.mass;
    if(needed>.001)requests.push({e,span,amount:needed*(-Math.expm1(-.84*elapsed))});
  }
  const total=requests.reduce((s,v)=>s+v.amount,0),share=Math.min(1,budget/(total||1));
  for(const {e,span,amount} of requests){
    const mass=amount*share,radius=Math.sqrt((mass+e.mass)/(Math.PI*span));
    if(intersectsSolid(solids,e.a,e.b,null,radius))continue;
    traceTransfer(w,`energy:${body.id}`,`filament:${e.id}`,mass,body.energy,'filament_growth',e.site,body.id,body.id);
    body.energy-=mass;owner.credit-=mass;owner.wallCredit-=mass;e.mass+=mass;net.mass+=mass;net.invested+=mass;
    e.radius=radius;e.conductance=Math.PI*radius**2/span;
  }
}

function triangleFan(f){
  return [f.a,f.edgeMids[0],f.b,f.edgeMids[2],f.c,f.edgeMids[1]];
}

// The buckling strain is the surplus slant length over the constrained chord.
// Pressure on one side resolves the two elastic solutions. Support distance
// comes from the current three-dimensional vascular tree, never texture UVs.
// A bowed rib can unload a grazing contact while both endpoints stay fixed.
// Its paid volume is preserved while the cord and attached panels move.
export function tryReleaseBend(e, index, incident=[]) {
  if (!e.mid || (e.adjacent??0)!==incident.length || e.petiole) return false;
  const target=middle(e.a,e.b), shift=vector(e.mid,target);
  if(dot(shift,shift)<1e-8) return false;
  const radius=Math.sqrt(e.mass/(Math.PI*Math.max(.01,distance(e.a,e.b))));
  if(intersectsSolid(index,e.a,e.b,null,radius)) return false;
  const margin=Math.max(radius,e.radius), {p,scale,bins}=index;
  const nodes=[e.a,e.b,e.mid,target], lo={}, hi={};
  for(const d of ['x','y','z']){
    lo[d]=Math.floor((Math.min(...nodes.map(n=>n[d]))-margin)/scale);
    hi[d]=Math.floor((Math.max(...nodes.map(n=>n[d]))+margin)/scale);
  }
  const touched=new Set();
  for(let x=lo.x;x<=hi.x;x++)for(let y=lo.y;y<=hi.y;y++)for(let z=lo.z;z<=hi.z;z++)
    for(const i of bins.get(bucket(x,y,z))??[])touched.add(i);
  for(const i of touched){
    const g={x:p.x[i],y:p.y[i],z:p.z[i]};
    for(const end of [e.a,e.b]){
      if(triangleDistanceSquared(g.x,g.y,g.z,end,e.mid,target)>=(p.radius[i]+margin)**2)continue;
      const v=vector(end,e.mid), t=Math.max(0,Math.min(1,dot(vector(end,g),v)/(dot(v,v)||1)));
      const on=offset(end,v,t), normal=vector(g,on), gap=Math.sqrt(dot(normal,normal))-p.radius[i]-e.radius;
      // Free material on this side would newly enter the swept tube, or
      // the contacting wall would drive the cord inward or crush its core.
      if(gap>=0 || gap < -.5*e.radius || dot(shift,normal)<=0)return false;
    }
  }
  // A loaded wall may relax only as a connected piece. Sweep BOTH triangles
  // adjacent to the moving rim sample. The distance function of a moving
  // triangle is 1-Lipschitz in the maximum vertex displacement, so the
  // half-step margin covers every continuous intermediate position.
  const length=Math.sqrt(dot(shift,shift)),steps=Math.max(1,Math.ceil(length/.045));
  for(const f of incident){
    if(!f.center||!f.edgeMids)return false;
    const ring=triangleFan(f),at=ring.indexOf(e.mid);if(at<0)return false;
    for(const fixed of [ring[(at+5)%6],ring[(at+1)%6]]){
      const base=vector(fixed,f.center),normal=cross(base,vector(fixed,e.mid)),future=cross(base,vector(fixed,target));
      if(dot(normal,future)<.25*dot(normal,normal))return false;
      for(let j=0;j<steps;j++){
        const sample=offset(e.mid,shift,(j+.5)/steps);
        if(intersectsSolid(index,fixed,sample,f.center,.5*f.thickness+length/(2*steps)))return false;
      }
    }
  }
  Object.assign(e.mid,target);
  e.radius=radius;
  return true;
}

function contactOnPatch(f,solids){
  const ring=triangleFan(f);
  for(let i=0;i<6;i++)if(intersectsSolid(solids,ring[i],ring[(i+1)%6],f.center,f.thickness*.5))return true;
  return false;
}

// The free boundary is a hydrated, tension-bearing cord. At a junction the
// two line tensions pull along their tangents. The in-plane component rounds
// the rim while leaving the computed transverse buckling strain intact.
function relaxRim(faces,edges,points,solids,wet){
  const border=new Map(),braces=new Map(),fixed=new Set(),moves=[];
  function link(a,b){
    if(!border.has(a))border.set(a,[]);border.get(a).push(b);
  }
  for(const e of edges){
    for(const n of [e.a,e.mid,e.b]){
      if(!n)continue;
      if(e.petiole||n.anchor||n.fused)fixed.add(n);
      if(e.vascular){
        if(!braces.has(n))braces.set(n,[]);
        const other=n===e.a?e.b:e.a;
        braces.get(n).push({axis:unit(vector(n,other)),r:e.radius});
      }
    }
    if(e.adjacent===1&&e.mid){
      link(e.a,e.mid);link(e.mid,e.a);link(e.mid,e.b);link(e.b,e.mid);
    }
  }
  for(const [n,rim] of border){
    const q=points.get(n);if(!q||fixed.has(n)||rim.length!==2)continue;
    const a=vector(n,rim[0]),b=vector(n,rim[1]);
    const la=Math.hypot(a.x,a.y,a.z),lb=Math.hypot(b.x,b.y,b.z);if(Math.min(la,lb)<.001)continue;
    const t=blend(a,1/la,b,1/lb),normal=unit({x:q.nx,y:q.ny,z:q.nz});
    const lateral=blend(t,1,normal,-.28*dot(t,normal)),span=2*Math.min(la,lb);
    // A rib resists axial compression much more than transverse bending.
    // Normalize its axial rigidity (EA) and cantilever bending rigidity
    // (3EI/L²) by the cross section of the incident living wall strip.
    const direction=unit(lateral),section=Math.max(.0001,q.thickness/q.count*span);
    let stiffness=1;
    for(const {axis,r} of braces.get(n)??[]){
      const axial=dot(direction,axis)**2,bending=.75*r*r/(span*span);
      stiffness+=Math.PI*r*r*(axial+(1-axial)*bending)/section;
    }
    const gain=.15*span*(.18+.82*wet)/stiffness;
    if(Math.hypot(lateral.x,lateral.y,lateral.z)*gain>.00001)moves.push({q,n,from:{x:n.x,y:n.y,z:n.z},lateral,gain,fraction:1});
  }
  if(!moves.length)return;
  // A passive rest-length correction must not leave the free cord with more
  // bending energy. This also covers corners next to immovable anchors.
  function bendingEnergy(){
    let energy=0;
    for(const [n,pair] of border)if(pair.length===2){
      const u=vector(pair[0],n),v=vector(n,pair[1]);
      const a=Math.hypot(u.x,u.y,u.z),b=Math.hypot(v.x,v.y,v.z);
      if(Math.min(a,b)<.00001)continue;
      const turn=Math.acos(Math.max(-1,Math.min(1,dot(u,v)/(a*b))));
      energy+=2*turn*turn/(a+b);
    }
    return energy;
  }
  const initialEnergy=bendingEnergy();
  const byPoint=new Map(moves.map(m=>[m.n,m])),panels=[],struts=[];
  for(const f of faces){
    if(!f.edgeMids||!f.center)continue;
    const ring=triangleFan(f);
    for(let i=0;i<6;i++){
      const a=ring[i],b=ring[(i+1)%6],c=f.center;if(!byPoint.has(a)&&!byPoint.has(b))continue;
      panels.push({a,b,c,face:f,normal:cross(vector(a,b),vector(a,c))});
    }
  }
  for(const e of edges)if(byPoint.has(e.a)||byPoint.has(e.b)||byPoint.has(e.mid))struts.push(e);
  function place(m,fraction){
    const {n,from,lateral,gain}=m,step=gain*fraction;
    n.x=from.x+step*lateral.x;n.y=from.y+step*lateral.y;n.z=from.z+step*lateral.z;
  }
  for(let pass=0;pass<6;pass++){
    for(const m of moves)place(m,m.fraction);
    const blocked=new Set();
    function stop(n){const m=byPoint.get(n);if(m)blocked.add(m);}
    for(const item of panels){
      const {a,b,c,face,normal}=item,now=cross(vector(a,b),vector(a,c));
      // Keep at least one quarter of each material element's previous signed
      // projected area. This guards compression as well as local inversion.
      if(dot(normal,now)<.25*dot(normal,normal)||intersectsSolid(solids,a,b,c,face.thickness*.5)){
        stop(a);stop(b);
      }
    }
    for(const e of struts){
      const span=distance(e.a,e.mid)+distance(e.mid,e.b),r=Math.sqrt(e.mass/(Math.PI*Math.max(.01,span)));
      // Relaxing a free rim must respect the same reach as buckling it.
      if(distance(e.a,e.b)>1.99||intersectsSolid(solids,e.a,e.mid,null,r)||intersectsSolid(solids,e.mid,e.b,null,r)){
        stop(e.a);stop(e.mid);stop(e.b);
      }
    }
    if(!blocked.size)break;
    // The accepted buckling configuration is a known feasible fallback.
    if(pass===5){for(const m of moves){m.fraction=0;place(m,0);}break;}
    for(const m of blocked)m.fraction*=.5;
  }
  if(bendingEnergy()>initialEnergy){
    for(const m of moves)place(m,0);
    return;
  }
  for(const m of moves)if(m.fraction>0)m.q.rimMoved=true;
}

function buckleLamina(faces,edges,veins,solids,wet){
  if(!faces.length)return;
  const byId=new Map(edges.map(e=>[e.id,e])),pinned=new Set(),points=new Map();
  for(const e of veins){pinned.add(e.a);pinned.add(e.b);}
  for(const e of edges){
    const m=middle(e.a,e.b);e.mid??={};Object.assign(e.mid,m);
    if(e.vascular)pinned.add(e.mid);
  }
  function load(n,normal,slope,thickness){
    let q=points.get(n);if(!q){q={n,base:{x:n.x,y:n.y,z:n.z},nx:0,ny:0,nz:0,slope:0,thickness:0,count:0};points.set(n,q);}
    q.nx+=normal.x;q.ny+=normal.y;q.nz+=normal.z;q.slope+=slope;q.thickness+=thickness;q.count++;
  }
  for(const f of faces){
    const ribs=f.ribs.map(id=>byId.get(id));if(ribs.some(e=>!e))continue;
    f.edgeMids=ribs.map(e=>e.mid);
    f.center??={};Object.assign(f.center,{x:(f.a.x+f.b.x+f.c.x)/3,y:(f.a.y+f.b.y+f.c.y)/3,z:(f.a.z+f.b.z+f.c.z)/3});
    let normal=unit(cross(vector(f.a,f.b),vector(f.a,f.c)));
    if(f.polarity&&dot(normal,f.polarity)<0)normal=blend(normal,-1,normal,0);
    const rest=f.relaxedArea??f.restArea;
    const retained=Math.min(1,f.mass/(.032*rest));
    const stretch=1+Math.max(0,rest/f.restArea-1)*retained*(.18+.82*wet);
    const slope=Math.sqrt(stretch**2-1);
    for(const n of [...triangleFan(f),f.center])load(n,normal,slope,f.thickness);
  }
  function place(q,fraction){
    const {n,base}=q;n.x=base.x+q.dx*fraction;n.y=base.y+q.dy*fraction;n.z=base.z+q.dz*fraction;q.fraction=fraction;
  }
  for(const q of points.values()){
    const n=q.n;let d2=Infinity;
    if(veins.length&&!pinned.has(n)&&!n.anchor&&!n.fused){
      for(const e of veins)d2=Math.min(d2,segmentDistanceSquared(n.x,n.y,n.z,e.a,e.b));
    }else d2=0;
    const norm=Math.hypot(q.nx,q.ny,q.nz)||1;
    // A free margin can curl, but long unsupported sheets lose turgor.
    const depth=q.slope/q.count*Math.sqrt(d2)/(1+.20*Math.sqrt(d2));
    q.dx=-depth*q.nx/norm;q.dy=-depth*q.ny/norm;q.dz=-depth*q.nz/norm;
  }
  for(const q of points.values()){
    place(q,1);
    if(intersectsSolid(solids,q.base,q.n,null,0))place(q,0);
  }
  // Restrict displacement of all incident mesh points at a real obstacle.
  // Shared samples move only toward the stress-free carrier, never through it.
  for(let pass=0;pass<3;pass++){
    const blocked=new Set();
    for(const e of edges){
      if(!e.mid)continue;
      if(distance(e.a,e.b)>1.99||intersectsSolid(solids,e.a,e.mid,null,e.radius)||intersectsSolid(solids,e.mid,e.b,null,e.radius))
        for(const n of [e.a,e.mid,e.b])if(points.get(n)?.fraction>0)blocked.add(n);
    }
    for(const f of faces){
      if(!f.edgeMids)continue;
      const ring=triangleFan(f);
      for(let j=0;j<6;j++){
        const a=ring[j],b=ring[(j+1)%6];
        if(intersectsSolid(solids,a,b,f.center,f.thickness*.5))
          for(const n of [a,b,f.center])if(points.get(n)?.fraction>0)blocked.add(n);
      }
    }
    if(!blocked.size)break;
    for(const n of blocked){const q=points.get(n);place(q,pass===0?.35*q.fraction:0);}
  }
  relaxRim(faces,edges,points,solids,wet);
  for(const q of points.values()){
    const n=q.n;
    if(n.id!==undefined&&(q.fraction||q.rimMoved))n.elastic=vector(q.base,n);
    n.foldDepth=distance(q.base,n);
  }
  for(const e of edges){
    e.physicalLength=distance(e.a,e.mid)+distance(e.mid,e.b);
    e.radius=Math.sqrt(e.mass/(Math.PI*Math.max(.01,e.physicalLength)));
    e.conductance=Math.PI*e.radius**2/Math.max(.05,e.physicalLength);
  }
  for(const f of faces){
    if(!f.edgeMids)continue;
    const ring=triangleFan(f);let area=0;
    for(let j=0;j<6;j++)area+=areaOf(ring[j],ring[(j+1)%6],f.center);
    f.surfaceArea=area;f.thickness=f.mass/Math.max(.015,area);
    f.foldDepth=f.center.foldDepth;
  }
}

function developVeinsAndLamina(w,net,solids,elapsed){
  const beds=new Map(),bodies=new Map(w.animals.filter(b=>b.type==='plant').map(b=>[b.id,b]));
  for(const e of net.segments){
    if(!e.kind)continue;
    let bed=beds.get(e.ownerId);
    if(!bed){bed={edges:[],faces:[]};beds.set(e.ownerId,bed);}
    bed.edges.push(e);
  }
  for(const f of net.patches)beds.get(f.ownerId)?.faces.push(f);
  for(const [id,{edges,faces}] of beds){
    const owner=net.owners.get(id),body=bodies.get(id),wet=body?tissueFrame(w,body).wet:0;
    const veins=conductMargin(owner,edges,body,wet);
    reinforceVeins(w,net,owner,body,veins,solids,elapsed);
    buckleLamina(faces,edges,veins,solids,wet);
  }
}

function ruptureSpan(edge){
  return edge.kind?Math.min(2,1.42*edge.restLength+.04):1.8*edge.restLength+.06;
}

// Integrate tensile displacements on the actual graph. Endpoints of different
// colonies exchange load through a shared node or a cured two-wall collar.
// An overstrained edge is removed from this solve before it can pull anything.
export function relaxLivingRibs(net,solids=null,bends=null){
  const fixed=new Set(),broken=new Set(),forces=new Map();
  for(const owner of net.owners.values())if(owner.present!==false)fixed.add(owner.root.id);
  for(const e of net.segments){
    if(e.a.anchor)fixed.add(e.a.id);if(e.b.anchor)fixed.add(e.b.id);
    e.restLength??=e.mass/(Math.PI*Math.max(.00001,e.radius**2));
    const span=distance(e.a,e.b);e.tension=0;
    if(span>ruptureSpan(e))broken.add(e.id);
  }
  const jointEdges=net.wallJunctions?.length?new Map(net.segments.map(e=>[e.id,e])):null;
  if(jointEdges)for(const j of net.wallJunctions)j.tension=0;
  function pull(node,dx,dy,dz,radius){
    let f=forces.get(node.id);
    if(!f){f={node,x:0,y:0,z:0,count:0,radius:0};forces.set(node.id,f);}
    f.x+=dx;f.y+=dy;f.z+=dz;f.count++;f.radius=Math.max(f.radius,radius);
  }
  for(let pass=0;pass<4;pass++){
    forces.clear();
    for(const e of net.segments){
      if(broken.has(e.id))continue;
      const dx=e.b.x-e.a.x,dy=e.b.y-e.a.y,dz=e.b.z-e.a.z,span=Math.hypot(dx,dy,dz);
      const extension=span-e.restLength;
      if(extension<=.0002)continue;
      const modulus=e.kind==='seam'?.65:1.10;
      const force=modulus*e.mass*extension/(e.restLength*e.restLength);
      e.tension=Math.max(e.tension,force);
      const mobility=(fixed.has(e.a.id)||fixed.has(e.b.id))?.68:.34;
      const scale=mobility*Math.min(.25,modulus*extension)/span;
      if(!fixed.has(e.a.id))pull(e.a,dx*scale,dy*scale,dz*scale,e.radius);
      if(!fixed.has(e.b.id))pull(e.b,-dx*scale,-dy*scale,-dz*scale,e.radius);
    }
    if(jointEdges)pullWallJunctions(net,jointEdges,broken,fixed,pull,bends);
    for(const f of forces.values()){
      const n=f.node,to={x:n.x+f.x/f.count,y:n.y+f.y/f.count,z:n.z+f.z/f.count};
      if(solids && intersectsSolid(solids,n,to,null,f.radius))continue;
      n.x=to.x;n.y=to.y;n.z=to.z;
    }
  }
  return broken;
}


// Call once after feeding and mortality. Add only net.mass to the world budget.
// net.owners maps body IDs to roots; segment a/b share stable XYZ nodes even
// across structuredClone. credit limits future spending and carries no mass.
export function advanceLivingNetwork(w,dt) {
  if (!w.particles || !(dt>0) || !Number.isFinite(dt)) return;
  const net=w.livingNetwork??={owners:new Map(),segments:[],mass:0,invested:0,returned:0,
    serial:0,nodeSerial:0,cursor:0,clock:0,rng:((w.seed??1)^0x39584d77)>>>0};
  net.clock+=dt;
  const revision=w.particles.revision;
  if(net.clock<INTERVAL && (revision===undefined||net.materialRevision===revision))return;
  net.materialRevision=revision;
  const elapsed=net.clock; net.clock=0;
  const sheets=!!(w.particles.ux && w.particles.water && w.sun);
  const solids=sheets?solidIndex(w.particles):null;
  net.patches??=[];net.patchSerial??=0;
  // Unload the previous elastic displacement into the reference configuration
  // before moving anchors or laying down new tissue. Integer IDs survive clone.
  const bends=captureJunctionBends(net),priorSerial=net.serial;
  const builders=sheets?contactBuilders(w,net,elapsed):null;
  if(sheets){
    for(const f of net.patches)if(f.center)f.encroached=contactOnPatch(f,solids);
    for(const e of net.segments)if(e.mid)e.encroached=intersectsSolid(solids,e.a,e.mid,null,e.radius)||
      intersectsSolid(solids,e.mid,e.b,null,e.radius);
    const adjacent=new Map();
    for(const f of net.patches)for(const id of f.ribs){if(!adjacent.has(id))adjacent.set(id,[]);adjacent.get(id).push(f);}
    for(const e of net.segments)if(e.encroached&&tryReleaseBend(e,solids,adjacent.get(e.id)??[])){
      e.encroached=false;
      net.releasedBends=(net.releasedBends??0)+1;
      net.bendProtectedMass=(net.bendProtectedMass??0)+e.mass;
    }
  }
  if(sheets)for(const e of net.segments)for(const n of [e.a,e.b]){
    if(n.elastic){n.x-=n.elastic.x;n.y-=n.elastic.y;n.z-=n.elastic.z;delete n.elastic;}
  }
  const founderArea=new Map();
  if(sheets)for(const f of net.patches)if(!f.builders?.length)
    founderArea.set(f.ownerId,(founderArea.get(f.ownerId)??0)+(f.surfaceArea??f.restArea));
  const active=[],fresh=new Map(),liveGrowers=new Map(),wallMoisture=new Map();
  const attenuation=canopyTransmission(net,w.sunDirection);
  for (const body of w.animals) {
    if (body.type!=='plant' || !(body.energy>0)) continue;
    let owner=net.owners.get(body.id);
    const total=body.diet?.nutrient??0;
    if (!owner) {
      if (!(total>0)) continue;
      const root=bodyPosition(w,body); root.id=++net.nodeSerial;
      owner={id:body.id,family:body.lineageId??body.id,root,
        absorbed:Math.max(0,total-(body.uptake??0)),credit:0};
      net.owners.set(body.id,owner);
    }
    const flow=Math.max(0,total-owner.absorbed);
    if(flow>0)fresh.set(body.id,{flow,left:flow});
    owner.absorbed=total;
    if(sheets){
      liveGrowers.set(body.id,body);
      body.tissueLight=attenuation(bodyPosition(w,body),cellRadius(body),body.id);
      const {wet,light}=rootEnvironment(w,body);
      wallMoisture.set(body.id,wet);
      owner.supply=Math.min(1,4.7*flow/elapsed)*(.18+.82*wet);
      // A single cell has finite membrane area. Maintaining its previous
      // lamina occupies secretion sites. Additional contacting cells bring
      // their own working surfaces and independently debited body reserves.
      const r=cellRadius(body);
      const rate=Math.max(0,secretion(r,wet,light,body.genes?.adhesion??.5)-.021*(founderArea.get(body.id)??0));
      owner.wallCredit=Math.min(.12+4*Math.PI*r*r,(owner.wallCredit??0)+elapsed*rate);
      const activation=flow/(.012+flow),reserve=Math.max(0,body.energy-1.15);
      // A recent meal and water permit mobilisation of stored biomass. Credit
      // is only spending permission; every rib and facet separately debits it.
      owner.credit=Math.min(1.35,owner.credit*Math.exp(-elapsed*.52)+
        1.55*flow+reserve*.21*activation*(.28+.72*wet)*(.3+.7*light));
    }else owner.credit=Math.min(.10,owner.credit*Math.exp(-elapsed*.3)+.23*flow);
    const oldX=owner.root.x,oldY=owner.root.y,oldZ=owner.root.z;
    bodyPosition(w,body,owner.root);
    owner.dx=owner.root.x-oldX;owner.dy=owner.root.y-oldY;owner.dz=owner.root.z-oldZ;
    if ((owner.credit>.00484 || builders?.get(body.id)?.length) && body.energy>.405) active.push(body);
    owner.loss=flow>0 ? 0 : -Math.expm1(-.16*elapsed);
    owner.present=true;
  }
  const groups=new Map(), claims=new Map(), tips=new Map(), indexed=new Set();
  const moved=new Set(),fedNodes=new Map(),pressures=new Map();
  const kept=[],remainingOwners=new Set();
  for (const edge of net.segments) {
    const owner=net.owners.get(edge.ownerId);
    // A free tip follows its living support. An adsorbed tip travels with
    // its actual grain. A shared node is advanced only once per update.
    const tip=edge.b, anchor=tip.anchor;
    if(!moved.has(tip.id)){
      moved.add(tip.id);
      if(anchor){
        const p=w.particles,i=anchor.grain;
        tip.x+=p.x[i]-anchor.x;tip.y+=p.y[i]-anchor.y;tip.z+=p.z[i]-anchor.z;
        anchor.x=p.x[i];anchor.y=p.y[i];anchor.z=p.z[i];
      }
    }
  }
  for(const j of net.wallJunctions??[]){
    if(!wallMoisture.has(j.ownerA)||!wallMoisture.has(j.ownerB))j.breakReason='owner_lost';
    else if(!wallMoisture.get(j.ownerA)||!wallMoisture.get(j.ownerB))j.breakReason='dry';
  }
  const severed=relaxLivingRibs(net,solids,bends);
  const connected=sheets?maintainRootedWalls(w,net,elapsed,liveGrowers,severed,solids):null;
  const renewals=sheets?kinRenewal(w,net,builders,fresh,severed,solids):null;
  for(const edge of net.segments){
    const owner=net.owners.get(edge.ownerId),tip=edge.b;
    let reachable=fedNodes.get(owner.id);
    if(!reachable){reachable=new Set([owner.root.id]);fedNodes.set(owner.id,reachable);}
    const span=distance(edge.a,tip);
    edge.restLength??=edge.mass/(Math.PI*Math.max(.00001,edge.radius**2));
    edge.previouslyAdjacent=edge.adjacent??0;edge.adjacent=0;edge.opposite=null;
    const torn=severed.has(edge.id)||span>ruptureSpan(edge);
    const occluded=solids&&edge.kind&&(edge.mid?edge.encroached:intersectsSolid(solids,edge.a,tip,null,edge.radius));
    if(occluded)net.contactBreaks=(net.contactBreaks??0)+1;
    // The second rib of a triangle can bring sap from its other end.
    const supplied=connected?connected.has(edge.id):(reachable.has(edge.a.id)||(edge.kind&&reachable.has(tip.id)))&&!torn&&!occluded;
    if(supplied){reachable.add(tip.id);reachable.add(edge.a.id);}
    if(edge.kind){
      let pressure=pressures.get(owner.id);
      if(!pressure){pressure=new Map([[owner.root.id,owner.supply??0]]);pressures.set(owner.id,pressure);}
      // Wider, shorter veins lose less head. A welded seam can receive fluid
      // from its second end. Dead and mechanically isolated tissue gets none.
      edge.supply=owner.present&&supplied ? Math.max(pressure.get(edge.a.id)??0,pressure.get(tip.id)??0)/
        (1+.028*span/Math.max(.015,edge.radius)) : 0;
      pressure.set(tip.id,Math.max(pressure.get(tip.id)??0,edge.supply));
    }
    const stranded=edge.kind&&!edge.petiole&&!edge.midrib&&!edge.previouslyAdjacent&&!edge.joined&&!edge.b.anchor;
    const rate=torn||occluded?1:owner.present&&supplied?Math.max(owner.loss,stranded?-Math.expm1(-.32*elapsed):0):-Math.expm1(-.48*elapsed);
    if(torn)net.strainBreaks=(net.strainBreaks??0)+1;
    if (rate>0) {
      const released=edge.mass*(1-rate)<.00015 ? edge.mass : edge.mass*rate;
      traceTransfer(w,`filament:${edge.id}`,`detritus:${edge.site}`,released,edge.mass,
        torn||occluded?'filament_rupture':'filament_decay',edge.site,edge.ownerId);
      edge.mass-=released; w.detritus[edge.site]+=released; net.returned+=released;
      if(!torn&&!occluded)replaceWall(w,net,edge,'filament:'+edge.id,released,renewals?.get(edge),fresh);
    }
    if (!edge.mass) continue;
    edge.radius=Math.sqrt(edge.mass/(Math.PI*Math.max(.01,distance(edge.a,edge.b))));
    kept.push(edge);remainingOwners.add(edge.ownerId);
    if (supplied){
      if (!groups.has(edge.ownerId)) groups.set(edge.ownerId,[]);
      groups.get(edge.ownerId).push(edge);
    }
    claims.set(edge.site,(claims.get(edge.site)??0)+1);
    if (!indexed.has(edge.b.id)) {indexTip(tips,edge.b); indexed.add(edge.b.id);}
  }
  net.segments=kept; net.mass=kept.reduce((sum,e)=>sum+e.mass,0);
  if(net.patches.length){
    const material=new Map(kept.map(edge=>[edge.id,edge])),intact=[];
    for(const patch of net.patches){
      const owner=net.owners.get(patch.ownerId), ribs=patch.ribs.map(id=>material.get(id));
      const area=patch.surfaceArea??areaOf(patch.a,patch.b,patch.c),relaxed=patch.relaxedArea??patch.restArea;
      const torn=ribs.some(r=>!r)||area<.018||area>2.8*relaxed||
        (solids&&(patch.center?patch.encroached:intersectsSolid(solids,patch.a,patch.b,patch.c,patch.thickness*.5)));
      // Photosynthetic lamina loses water across its area. Thin distal cells
      // between working ribs can lyse under local hydraulic deficit. The
      // vascular loop remains as a physical pore until it too tears or dries.
      const support=torn?0:ribs.reduce((q,r)=>q+(r.supply??0),0)/3;
      const demand=.045+.17*(w.sun?.[patch.site]??0)+.20*Math.max(0,area/relaxed-1);
      const deficit=Math.max(0,1-support/demand);
      const interior=ribs.filter(r=>(r?.previouslyAdjacent??0)>1).length>=2;
      const loss=owner?.present&&patch.ribs.every(id=>connected?.has(id))?Math.max(owner.loss,-Math.expm1(-(interior?.20:.022)*elapsed*deficit)):-Math.expm1(-.48*elapsed);
      const starved=interior && owner?.present && !torn && deficit>.15 && patch.mass/Math.max(.01,area)<.017;
      const rate=torn||starved?1:loss;
      if(rate>0){
        const released=patch.mass*(1-rate)<.00015?patch.mass:patch.mass*rate;
        traceTransfer(w,`lamina:${patch.id}`,`detritus:${patch.site}`,released,patch.mass,
          torn?'filament_rupture':'filament_decay',patch.site,patch.ownerId);
        patch.mass-=released;w.detritus[patch.site]+=released;net.returned+=released;
        if(!torn&&!starved)replaceWall(w,net,patch,'lamina:'+patch.id,released,renewals?.get(patch),fresh);
      }
      if(!(patch.mass>0)){
        if(torn)net.tornPatches=(net.tornPatches??0)+1;
        if(starved){
          net.openedPores=(net.openedPores??0)+1;
          net.lastPore={time:w.time,ownerId:patch.ownerId,site:patch.site,patch:patch.id,ribs:patch.ribs,supply:support,demand};
        }
        continue;
      }
      patch.thickness=patch.mass/area;net.mass+=patch.mass;intact.push(patch);remainingOwners.add(patch.ownerId);
      for(const [rib,op] of [[ribs[0],patch.c],[ribs[1],patch.b],[ribs[2],patch.a]]){
        rib.adjacent++;rib.opposite=op;
      }
    }
    net.patches=intact;
  }
  for (const [id,owner] of net.owners) {
    if (!owner.present && !remainingOwners.has(id)) net.owners.delete(id);
    owner.present=false;
  }
  if(sheets){
    
    const candidates=[];
    for(const body of active){
      const owner=net.owners.get(body.id),ribCount=groups.get(body.id)?.length??0;
      if((owner.credit<.045&&!builders.get(body.id)?.length)||body.energy<.60||ribCount>=185)continue;
      const strength=owner.credit*(.55+body.genes.adhesion)+.50*Math.log1p(ribCount);
      candidates.push({body,owner,strength,ribCount});
    }
    // Open margins of nearby colonies can both grow. Only intervening
    // tissue intercepts direct light; growth still pays local reserves.
    candidates.sort((a,b)=>b.strength-a.strength||a.body.id-b.body.id);
    let visited=0;
    for(const {body,owner} of candidates){
      visited++;
      const edges=groups.get(body.id)??[];
      owner.cambiumBudget=edges.length>3?.30*owner.credit:0;
      for(let work=0;work<12;work++){
        const before=body.energy;
        if(!growSheet(w,net,owner,body,edges,tips,solids))break;
        owner.credit=Math.max(0,owner.credit-(before-body.energy));
        owner.wallCredit=Math.max(0,owner.wallCredit-(before-body.energy));
        const source=builders.founders.get(body.id);
        if(source)source.remaining=Math.max(0,source.remaining-(before-body.energy));
      }
      const helpers=builders.get(body.id);
      if(helpers?.length)for(let visit=0;visit<helpers.length;visit++){
        if(!growSheet(w,net,owner,body,edges,tips,solids,helpers))break;
      }
      if(visited>=GROWERS)break;
    }
    developVeinsAndLamina(w,net,solids,elapsed);
    // Newly secreted walls grew directly from a supplied front in this step.
    for(const e of net.segments)if(e.id>priorSerial)connected.add(e.id);
    const sources={bodies:liveGrowers,fresh,reserveFor};
    updateWallJunctions(w,net,connected,wallMoisture,(a,b,r)=>!intersectsSolid(solids,a,b,null,r),elapsed,sources);
    growJunctionMembranes(w,net,connected,wallMoisture,sources,elapsed,
      (a,b,c,r)=>!intersectsSolid(solids,a,b,c,r),triangleDistanceSquared);
    return;
  }
  if (!active.length || kept.length>=MAX_SEGMENTS) return;
  const grains=minerals(w,net);
  const visits=Math.min(active.length,GROWERS);
  for (let n=0;n<visits;n++) {
    const body=active[(net.cursor+n)%active.length], owner=net.owners.get(body.id);
    const before=body.energy;
    grow(w,net,owner,body,Math.min(owner.credit,before-.4),groups.get(body.id)??[],
      tips,grains,claims);
    owner.credit-=before-body.energy;
  }
  net.cursor=(net.cursor+visits)%active.length;
}
