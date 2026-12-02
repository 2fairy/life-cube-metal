// Project the actual paid, folded tissue onto a plane perpendicular to the
// current sun. A short ray bundle samples the area of each producer cell.
export function canopyTransmission(net,sun){
  if(!sun||!net.patches?.length)return ()=>1;
  const [sx,sy,sz]=sun,h=Math.hypot(sx,sz),rx=h>1e-9?sz/h:1,rz=h>1e-9?-sx/h:0;
  const ux=sy*rz,uy=sz*rx-sx*rz,uz=-sy*rx;
  const grid=new Map(),pitch=2;
  const project=p=>[p.x*rx+p.z*rz,p.x*ux+p.y*uy+p.z*uz,p.x*sx+p.y*sy+p.z*sz];
  for(const patch of net.patches){
    if(!(patch.mass>0))continue;
    const vertices=patch.center&&patch.edgeMids?
      [patch.a,patch.edgeMids[0],patch.b,patch.edgeMids[2],patch.c,patch.edgeMids[1]].map(project):
      [patch.a,patch.b,patch.c].map(project);
    const centre=patch.center?project(patch.center):vertices[0].map((_,i)=>(vertices[0][i]+vertices[1][i]+vertices[2][i])/3);
    for(let i=0;i<vertices.length;i++){
      const a=centre,b=vertices[i],c=vertices[(i+1)%vertices.length];
      const bx=b[0]-a[0],by=b[1]-a[1],bz=b[2]-a[2],cx=c[0]-a[0],cy=c[1]-a[1],cz=c[2]-a[2];
      const det=bx*cy-by*cx;
      if(Math.abs(det)<1e-10)continue;
      const incidence=Math.abs(det)/Math.hypot(det,by*cz-bz*cy,bz*cx-bx*cz);
      const facet={a,bx,by,bz,cx,cy,cz,det,id:patch.id,owner:patch.ownerId,
        attenuation:Math.exp(-35*(patch.thickness??patch.mass/(patch.surfaceArea??patch.restArea))/Math.max(.01,incidence))};
      const x0=Math.floor(Math.min(a[0],b[0],c[0])/pitch),x1=Math.floor(Math.max(a[0],b[0],c[0])/pitch);
      const y0=Math.floor(Math.min(a[1],b[1],c[1])/pitch),y1=Math.floor(Math.max(a[1],b[1],c[1])/pitch);
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){
        const key=x+4096*y,list=grid.get(key);if(list)list.push(facet);else grid.set(key,[facet]);
      }
    }
  }
  return (point,r,owner)=>{
    const [x,y,z]=project(point),q=r*.58;
    function ray(px,py){
      const list=grid.get(Math.floor(px/pitch)+4096*Math.floor(py/pitch));if(!list)return 1;
      let transmitted=1,last;
      for(const f of list){
        if(f.owner===owner||last===f.id)continue;
        const dx=px-f.a[0],dy=py-f.a[1];
        const u=(dx*f.cy-dy*f.cx)/f.det,v=(dy*f.bx-dx*f.by)/f.det;
        if(u<0||v<0||u+v>1||f.a[2]+u*f.bz+v*f.cz<=z)continue;
        transmitted*=f.attenuation;last=f.id;
      }
      return transmitted;
    }
    return (ray(x,y)+ray(x-q,y-q)+ray(x+q,y-q)+ray(x-q,y+q)+ray(x+q,y+q))/5;
  };
}
