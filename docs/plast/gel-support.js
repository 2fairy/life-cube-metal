// A gel sphere may transmit load only through a presently grounded paid
// network. Its geological address is never taken as evidence of contact.
import {cellRadius} from './body.js';
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
export function loadBearingGel(w){
  const g=w.colonyGel,p=w.particles;
  if(!g?.beads?.length||!p)return [];
  const living=new Map(w.animals.filter(b=>b.energy>0).map(b=>[b.id,b])),nodes=new Map(),edges=new Map(),queue=[],seen=new Set();
  function touchesMineral(c,r,i){
    if(!(i>=0&&(p.supported?.[i]??p.bound?.[i])&&p.mass[i]>0))return false;
    const d=Math.hypot(c.x-p.x[i],c.y-p.y[i],c.z-p.z[i]);
    return Math.abs(d-p.radius[i]-r)<=.004;
  }
  for(const b of g.beads){
    if(!(b.mass>0&&b.radius>0))continue;
    nodes.set(b.id,b);
    let anchor=touchesMineral(b,b.radius,b.grain);
    const builder=b.attached&&living.get(b.ownerId),foot=builder?.bodyPose?.[b.cell];
    if(!anchor&&foot){
      const r=cellRadius(builder);
      anchor=Math.abs(dist(b,foot)-r-b.radius)<=.004&&builder.bodyPose.some(c=>touchesMineral(c,r,builder.supportGrain));
    }
    if(anchor){queue.push(b.id);seen.add(b.id);}
  }
  for(const neck of g.necks??[]){
    const a=nodes.get(neck.a),b=nodes.get(neck.b);
    if(!(neck.mass>0&&neck.radius>0&&a&&b)||dist(a,b)>a.radius+b.radius+.55*Math.min(a.radius,b.radius))continue;
    for(const [u,v] of [[a.id,b.id],[b.id,a.id]]){
      const row=edges.get(u);if(row)row.push(v);else edges.set(u,[v]);
    }
  }
  for(let i=0;i<queue.length;i++)for(const id of edges.get(queue[i])??[])if(!seen.has(id)){seen.add(id);queue.push(id);}
  return queue.map(id=>nodes.get(id));
}

// Secretion and decay finish after volume projections. A dissolved drop or
// cut neck cannot remain selected as a current support until the next solve.
export function reconcileGelPads(w){
  if(!w.animals.some(b=>b.gelPad||b.crawl?.support?.kind==='gel'||b.crawl?.adhesion?.kind==='gel'))return;
  const byId=new Map(loadBearingGel(w).map(b=>[b.id,b]));
  for(const b of w.animals){
    const c=b.crawl;
    let pad=b.gelPad;if(pad){
      const q=byId.get(pad.id),foot=b.bodyPose?.[pad.foot],r=cellRadius(b);
      const gap=q&&foot?dist(q,foot)-r-q.radius:Infinity;
      if(gap>.00045||gap<-.025*r)b.gelPad=null;
    }
    const grip=c?.support;
    if(grip?.kind==='gel'){
      const q=byId.get(grip.id),foot=b.bodyPose?.[grip.foot],r=cellRadius(b);
      const d=q&&foot?dist(q,foot):Infinity,gap=q?d-r-q.radius:Infinity;
      if(!q||!foot||gap>.00045||gap<-.025*r)c.support=null;
      else{
        const normal={x:(foot.x-q.x)/d,y:(foot.y-q.y)/d,z:(foot.z-q.z)/d};
        c.support={...grip,normal,gap,point:{x:q.x+normal.x*q.radius,y:q.y+normal.y*q.radius,z:q.z+normal.z*q.radius}};
      }
    }
    if(c?.adhesion?.kind==='gel'&&!byId.has(c.adhesion.id))c.adhesion=null;
  }
}
