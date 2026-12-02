// The mesh encloses the paid sheet volume as triangular prisms. Integrate
// the occupied intervals of a camera ray once, including overlaps at a fold.
export function paintMembrane(m,id,ink,{project,scale,cols,rows,pixels,depth,ids,inkOver}){
  if(!(m.mass>0&&m.area>0&&m.thickness>0))return;
  const samples=4,half=m.thickness*scale/2,rays=new Map();
  for(const triangle of m.triangles){
    const [a,b,c]=[triangle.a,triangle.b,triangle.c].map(p=>project(p.x,p.y,p.z));
    const ux=b.x-a.x,uy=b.y-a.y,uz=b.z-a.z,vx=c.x-a.x,vy=c.y-a.y,vz=c.z-a.z;
    let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
    const norm=Math.hypot(nx,ny,nz);if(norm<1e-9)continue;
    nx/=norm;ny/=norm;nz/=norm;
    // Each plane admits its inward half-space. At fixed x,y the intersection
    // with all five half-spaces is one interval in camera depth.
    const planes=[[nx,ny,nz,a,half],[-nx,-ny,-nz,a,half]];
    for(const [p,q] of [[a,b],[b,c],[c,a]]){
      const x=q.x-p.x,y=q.y-p.y,z=q.z-p.z;
      planes.push([ny*z-nz*y,nz*x-nx*z,nx*y-ny*x,p,0]);
    }
    const x0=Math.max(0,Math.ceil(Math.min(a.x,b.x,c.x)-half*Math.abs(nx)-.5));
    const x1=Math.min(cols-1,Math.floor(Math.max(a.x,b.x,c.x)+half*Math.abs(nx)+.5));
    const y0=Math.max(0,Math.ceil(Math.min(a.y,b.y,c.y)-half*Math.abs(ny)-.5));
    const y1=Math.min(rows-1,Math.floor(Math.max(a.y,b.y,c.y)+half*Math.abs(ny)+.5));
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      const pixel=y*cols+x;
      for(let sy=0;sy<samples;sy++)for(let sx=0;sx<samples;sx++){
        const px=x+(sx+.5)/samples-.5,py=y+(sy+.5)/samples-.5;
        let lo=depth[pixel],hi=Infinity;
        for(const [ex,ey,ez,base,offset] of planes){
          const signed=ex*(px-base.x)+ey*(py-base.y)+offset;
          if(Math.abs(ez)<1e-12){if(signed<0){hi=-Infinity;break;}}
          else if(ez>0)lo=Math.max(lo,base.z-signed/ez);
          else hi=Math.min(hi,base.z-signed/ez);
          if(lo>=hi)break;
        }
        if(hi<=lo)continue;
        const key=pixel*samples*samples+sy*samples+sx,list=rays.get(key);
        if(list)list.push([lo,hi]);else rays.set(key,[[lo,hi]]);
      }
    }
  }
  const coverage=new Map();
  for(const [key,list] of rays){
    list.sort((a,b)=>a[0]-b[0]);
    let [near,far]=list[0],length=0;
    for(let i=1;i<list.length;i++){
      const [a,b]=list[i];if(a>far){length+=far-near;near=a;}
      far=Math.max(far,b);
    }
    length+=far-near;
    const at=Math.floor(key/(samples*samples)),alpha=-Math.expm1(-38*length/scale)/(samples*samples);
    const old=coverage.get(at);
    if(old){old.alpha+=alpha;old.front=Math.max(old.front,far);}
    else coverage.set(at,{alpha,front:far});
  }
  for(const [at,{alpha,front}] of coverage){
    pixels[at]=inkOver(pixels[at],ink,Math.min(1,alpha));
    if(alpha>=.13){depth[at]=front;ids[at]=id;}
  }
}
