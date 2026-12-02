import {membraneClearance} from './membrane-clearance.js';
import {traceTransfer} from './material-trace.js';

const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t});
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const midpoint=e=>e.mid??mix(e.a,e.b,.5);
const onRib=(e,t)=>t<.5?mix(e.a,midpoint(e),2*t):mix(midpoint(e),e.b,2*t-1);
const reach=1.92; // maximum tissue reach of an unsupported frond
const thickness=.036; // same material density as ordinary lamina
function skinGap(p,e){
  const m=midpoint(e);
  function segment(a,b){
    const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z;
    const t=Math.max(0,Math.min(1,((p.x-a.x)*x+(p.y-a.y)*y+(p.z-a.z)*z)/(x*x+y*y+z*z||1)));
    return Math.hypot(p.x-a.x-t*x,p.y-a.y-t*y,p.z-a.z-t*z);
  }
  return Math.min(segment(e.a,m),segment(m,e.b))-e.radius;
}
function triangleArea(a,b,c){
  const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z,u=c.x-a.x,v=c.y-a.y,w=c.z-a.z;
  return .5*Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u);
}
function wallSide(j,id){
  return id===j.edgeA?{t:j.u,p:j.a,other:j.edgeB,u:j.v,q:j.b}:{t:j.v,p:j.b,other:j.edgeA,u:j.u,q:j.a};
}
function frameFor(l,r,spine,edges){
  const a=wallSide(l,spine.id),b=wallSide(r,spine.id),left=edges.get(a.other),right=edges.get(b.other);
  if(!left||!right||left===right||left.ownerId!==right.ownerId||spine.ownerId===left.ownerId)return;
  const tip=[left.a,left.b].find(p=>p===right.a||p===right.b);
  if(!tip)return;
  const span=distance(a.p,b.p);
  if(span>reach||Math.max(distance(a.q,tip),distance(b.q,tip))>reach||span<l.radius+r.radius)return;
  const pos=(u,v)=>{
    const lPos=onRib(left,a.u+(Number(tip===left.b)-a.u)*v);
    const rPos=onRib(right,b.u+(Number(tip===right.b)-b.u)*v);
    const on=mix(lPos,rPos,u),origin=mix(onRib(left,a.u),onRib(right,b.u),u);
    const base=onRib(spine,a.t+(b.t-a.t)*u);
    const p0=onRib(spine,a.t),p1=onRib(spine,b.t);
    const offset=mix({x:a.p.x-p0.x,y:a.p.y-p0.y,z:a.p.z-p0.z},{x:b.p.x-p1.x,y:b.p.y-p1.y,z:b.p.z-p1.z},u);
    return {x:on.x+(1-v)*(base.x+offset.x-origin.x),y:on.y+(1-v)*(base.y+offset.y-origin.y),z:on.z+(1-v)*(base.z+offset.z-origin.z)};
  };
  return {ribs:[spine,left,right],key:[spine.id,left.id,right.id].sort((a,b)=>a-b).join('/'),owners:[spine.ownerId,left.ownerId],
    sites:[spine.site,left.site],joints:[l,r],pos};
}
// Clip the interpolated distance fields at the skins of the three support
// capsules. Faces are connected to the primary skin along actual mesh edges.
// No face spans the unfilled interior ahead of the paid material front.
function mesh(frame,front){
  const n=8,points=frame.samples??=[],faces=[],ribs=frame.ribs;
  if(!points.length)for(let i=0;i<=n;i++)for(let k=0;k<=n;k++){
    const p=frame.pos(i/n,k/n);points[i*(n+1)+k]={p,g:ribs.map(e=>skinGap(p,e))};
  }
  const clipped=(poly,field,end)=>{
    const next=[];let a=poly.at(-1),da=end===null?a.g[field]:end-a.g[field];
    for(const b of poly){
      const db=end===null?b.g[field]:end-b.g[field];
      if((da<0)!==(db<0)){
        const t=da/(da-db);
        next.push({p:mix(a.p,b.p,t),g:a.g.map((v,i)=>v+(b.g[i]-v)*t)});
      }
      if(db>=0)next.push(b);
      a=b;da=db;
    }
    return next;
  };
  function face(a,b,c){
    let poly=[a,b,c];
    for(let i=0;i<3&&poly.length;i++)poly=clipped(poly,i,null);
    if(poly.length)poly=clipped(poly,0,front);
    for(let k=1;k+1<poly.length;k++){
      const vs=[poly[0],poly[k],poly[k+1]],p=vs.map(v=>v.p),area=triangleArea(...p);
      if(area>1e-10)faces.push({a:p[0],b:p[1],c:p[2],area,base:vs.filter(v=>v.g[0]<1e-8).length>=2});
    }
  }
  for(let i=0;i<n;i++)for(let k=0;k<n;k++){
    const p=i*(n+1)+k;
    face(points[p],points[p+1],points[p+n+1]);face(points[p+1],points[p+n+2],points[p+n+1]);
  }
  const index=new Map(),connected=new Set(),pending=[];
  const id=p=>[p.x,p.y,p.z].map(v=>Math.round(v*1e6)).join('/');
  for(const f of faces){
    const keys=[id(f.a),id(f.b),id(f.c)];
    f.links=keys.map((p,i)=>[p,keys[(i+1)%3]].sort().join(':'));
    for(const key of f.links){
      if(!index.has(key))index.set(key,[]);
      index.get(key).push(f);
    }
    if(f.base){connected.add(f);pending.push(f);}
  }
  for(let i=0;i<pending.length;i++)for(const key of pending[i].links)for(const f of index.get(key)){
    if(!connected.has(f)){connected.add(f);pending.push(f);}
  }
  const triangles=[],area=pending.reduce((sum,f)=>{triangles.push({a:f.a,b:f.b,c:f.c});return sum+f.area;},0);
  return {triangles,area};
}
function release(w,net,m,reason){
  let remaining=m.mass;
  for(const payer of m.builders){
    traceTransfer(w,'junction-membrane:'+m.id,'detritus:'+payer.site,payer.amount,remaining,'filament_rupture',payer.site,payer.bodyId);
    remaining-=payer.amount;w.detritus[payer.site]+=payer.amount;
  }
  net.returned+=m.mass;net.membraneReturned=(net.membraneReturned??0)+m.mass;
  net.lastMembraneBreak={id:m.id,time:w.time,returned:m.mass,area:m.area,junctions:m.junctions,builders:m.builders,reason};
  const history=net.membraneBreakHistory??=[];history.push(net.lastMembraneBreak);if(history.length>64)history.shift();
}
export function growJunctionMembranes(w,net,rooted,wet,sources,dt,clear,dist2){
  const old=net.junctionMembranes??[];
  if(!old.length&&(net.wallJunctions?.length??0)<2)return;
  const edges=new Map(net.segments.map(e=>[e.id,e])),pairs=new Map(),byRib=new Map(),live=[];
  for(const j of net.wallJunctions){
    for(const id of [j.edgeA,j.edgeB]){
      const group=byRib.get(id)??[];
      for(const other of group){
        const f=frameFor(other,j,edges.get(id),edges);
        if(f&&!pairs.has(f.key))pairs.set(f.key,f);
      }
      group.push(j);byRib.set(id,group);
    }
  }
  const scars=new Set(),byFrame=new Map();
  const pairKey=f=>f.joints.map(j=>j.id).sort((a,b)=>a-b).join('/');
  const activeIds=new Set(net.wallJunctions.map(j=>j.id));
  for(const key of net.membraneScars??[])if(key.split('/').every(id=>activeIds.has(Number(id))))scars.add(key);
  for(const m of old){
    const f=pairs.get(m.frameKey);
    if(!f||!f.joints.every(j=>m.junctions.includes(j.id))){
      release(w,net,m,'lost_frame');
      if(m.junctions.every(id=>activeIds.has(id)))scars.add([...m.junctions].sort((a,b)=>a-b).join('/'));
    }
    else byFrame.set(m.frameKey,m);
  }
  for(const [key,f] of pairs){
    if(scars.has(pairKey(f)))continue;
    const existing=byFrame.get(key);
    const hydrate=Math.min(...f.owners.map(id=>wet.get(id)??0));
    const flow=Math.min(...f.ribs.map(e=>e.flowNow??0));
    const conducting=hydrate>0&&flow>0&&f.ribs.every(e=>rooted.has(e.id))&&f.joints.every(j=>j.crossed>0&&w.time-j.born>=.65);
    if(existing&&!hydrate){release(w,net,existing,'dry');scars.add(pairKey(f));continue;}
    if(!existing&&!conducting)continue;
    let geometry=existing?mesh(f,existing.front):{triangles:[],area:0};
    const tissueClear=membraneClearance(net,f,live.concat(old.filter(m=>!live.some(x=>x.id===m.id))),dist2);
    function obstruction(g,h){
      for(const t of g.triangles){
        if(!clear(t.a,t.b,t.c,h*.5))return 'mineral';
        if(!tissueClear(t.a,t.b,t.c,h*.5))return 'living_wall';
      }
      return null;
    }
    if(existing){
      const h=existing.mass/geometry.area;
      const reason=h>thickness*2?'pinched':h<thickness*.50?'overstrained':obstruction(geometry,h);
      if(reason){release(w,net,existing,reason);scars.add(pairKey(f));continue;}
    }
    let m=existing,front=m?.front??0;
    const bodies=f.owners.map(id=>sources.bodies.get(id)),funds=f.owners.map(id=>sources.fresh.get(id));
    if(conducting&&bodies.every(Boolean)&&funds.every(a=>a?.left>0)){
      const budget=2*Math.min(...bodies.map((b,i)=>Math.min(.16*funds[i].left,Math.max(0,b.energy-sources.reserveFor(b)))));
      // A front can advance only as far as wet tissue can deposit in this
      // interval. Without fresh feed on both sides its material area stays put.
      let increment=.18*dt*Math.sqrt(hydrate)*flow/(.12+flow);
      for(let attempt=0;attempt<5&&budget>0;attempt++){
        const next=mesh(f,front+increment),cost=(next.area-geometry.area)*thickness;
        if(!(cost>1e-9))break;
        if(cost>budget||obstruction(next,((m?.mass??0)+cost)/next.area)){
          increment*=cost>budget?Math.min(.7,.97*budget/cost):.5;continue;
        }
        m??={id:net.membraneSerial=(net.membraneSerial??0)+1,frameKey:key,junctions:f.joints.map(j=>j.id),owners:f.owners,
          edges:f.ribs.map(e=>e.id),born:w.time,mass:0,builders:f.owners.map((bodyId,i)=>({bodyId,site:f.sites[i],amount:0}))};
        const half=cost/2;
        for(const [i,b] of bodies.entries()){
          traceTransfer(w,'energy:'+b.id,'junction-membrane:'+m.id,half,b.energy,'junction_membrane_growth',m.builders[i].site,b.id);
          b.energy-=half;funds[i].left-=half;m.builders[i].amount+=half;
        }
        m.mass+=cost;net.invested+=cost;front+=increment;geometry=next;break;
      }
    }
    if(!m)continue;
    m.front=front;m.triangles=geometry.triangles;m.area=geometry.area;m.thickness=m.mass/m.area;
    m.capacityArea=mesh(f,reach).area;m.progress=Math.min(1,m.area/(m.capacityArea||m.area));
    net.mass+=m.mass;live.push(m);
  }
  net.junctionMembranes=live;net.membraneScars=scars;
}
