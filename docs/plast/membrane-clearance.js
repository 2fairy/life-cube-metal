import {closestWallSegments} from './wall-junctions.js?v=canopy-1';

const xyz=['x','y','z'];
function bounds(points,pad=0){
  return xyz.flatMap(k=>[Math.min(...points.map(p=>p[k]))-pad,Math.max(...points.map(p=>p[k]))+pad]);
}
const overlap=(a,b)=>a[0]<=b[1]&&a[1]>=b[0]&&a[2]<=b[3]&&a[3]>=b[2]&&a[4]<=b[5]&&a[5]>=b[4];
function pierces(a,b,p,q,r,distance2){
  const ux=q.x-p.x,uy=q.y-p.y,uz=q.z-p.z,vx=r.x-p.x,vy=r.y-p.y,vz=r.z-p.z;
  const x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx;
  const da=x*(a.x-p.x)+y*(a.y-p.y)+z*(a.z-p.z),db=x*(b.x-p.x)+y*(b.y-p.y)+z*(b.z-p.z);
  if(da*db>=0)return false;
  const t=da/(da-db);
  return distance2(a.x+t*(b.x-a.x),a.y+t*(b.y-a.y),a.z+t*(b.z-a.z),p,q,r)<1e-14;
}
function nearFace(a,b,t,h,dist2){
  const {a:p,b:q,c:r}=t,d=h*h;
  return pierces(a,b,p,q,r,dist2)||dist2(a.x,a.y,a.z,p,q,r)<d||dist2(b.x,b.y,b.z,p,q,r)<d||
    closestWallSegments(a,b,p,q).d<h||closestWallSegments(a,b,q,r).d<h||closestWallSegments(a,b,r,p).d<h;
}
// Narrow phase includes edge/edge, vertex/face, and transverse edge/face
// crossings. Two triangles may intersect even when neither centroid is near.
export function membraneClearance(net,frame,oldMembranes,dist2){
  const obstacles=[],skip=new Set(frame.ribs),region=bounds(frame.ribs.flatMap(e=>[e.a,e.mid??e.a,e.b]),.25);
  function add(points,h){
    const box=bounds(points,h);
    if(overlap(region,box))obstacles.push({points,h,box});
  }
  for(const e of net.segments){
    if(skip.has(e)||!e.kind)continue;
    if(e.mid){add([e.a,e.mid],e.radius);add([e.mid,e.b],e.radius);}
    else add([e.a,e.b],e.radius);
  }
  for(const f of net.patches??[]){
    const h=f.thickness/2;
    if(!overlap(region,bounds([f.a,f.b,f.c,...(f.edgeMids??[]),f.center??f.a],h)))continue;
    if(f.center&&f.edgeMids){
      const ring=[f.a,f.edgeMids[0],f.b,f.edgeMids[2],f.c,f.edgeMids[1]];
      for(let i=0;i<6;i++)add([ring[i],ring[(i+1)%6],f.center],h);
    }else add([f.a,f.b,f.c],h);
  }
  for(const m of oldMembranes)if(m.frameKey!==frame.key)for(const t of m.triangles)add([t.a,t.b,t.c],m.thickness/2);
  return (a,b,c,h)=>{
    const t={a,b,c},box=bounds([a,b,c],h);
    for(const o of obstacles){
      if(!overlap(box,o.box))continue;
      const [p,q,r]=o.points,limit=h+o.h;
      if(nearFace(p,q,t,limit,dist2))return false;
      if(r){
        const other={a:p,b:q,c:r};
        if(nearFace(q,r,t,limit,dist2)||nearFace(r,p,t,limit,dist2)||nearFace(a,b,other,limit,dist2)||
           nearFace(b,c,other,limit,dist2)||nearFace(c,a,other,limit,dist2))return false;
      }
    }
    return true;
  };
}
