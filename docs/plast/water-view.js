// Surface storage and the common free-water basin are separate from the water
// held in a grain. Reconstruct their exposed part in world coordinates. A
// finite-volume cell has one capacity even when many wet parcels meet there.
import {area} from './surface.js?v=geodesic2';
import {materialContact} from './particle-world.js';
import {reconstructPoreWater} from './pore-water.js';

const PI=Math.PI,unitSphere=4*PI/3;
const pitch=.48,capacity=pitch**3;
const key=(x,y,z)=>x+2048*y+4194304*z;
const near=[1,-1,2048,-2048,4194304,-4194304];
const direction=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const normalise=(x,y,z)=>{const s=Math.hypot(x,y,z)||1;return [x/s,y/s,z/s];};
const bary=(a,b,t)=>a.map((v,k)=>(1-t)*v+t*b[k]);
const separation=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const site=(p,k)=>[p.x[k],p.y[k],p.z[k]];
const wall=(p,k)=>normalise(p.ux?.[k]??p.bedX[k],p.uy?.[k]??p.bedY[k],p.uz?.[k]??p.bedZ[k]);
const add=(a,n,d)=>[a[0]+n[0]*d,a[1]+n[1]*d,a[2]+n[2]*d];

function grainVoxels(p){
  const solid=new Set();
  for(let i=0;i<(p.used??p.mass.length);i++){
    if(!(p.mass[i]>0))continue;
    const x=p.x[i]/pitch,y=p.y[i]/pitch,z=p.z[i]/pitch;
    const r=p.radius[i]/pitch,rr=r*r;
    for(let dz=Math.ceil(z-r-.5);dz<=Math.floor(z+r+.5);dz++){
      const cz=Math.max(0,Math.abs(dz-z)-.5);
      for(let dy=Math.ceil(y-r-.5);dy<=Math.floor(y+r+.5);dy++){
        const cy=Math.max(0,Math.abs(dy-y)-.5),row=rr-cy*cy-cz*cz;
        if(row<0)continue;
        const span=Math.sqrt(row)+.5;
        for(let dx=Math.ceil(x-span);dx<=Math.floor(x+span);dx++)solid.add(key(dx,dy,dz));
      }
    }
  }
  return solid;
}

// True joint between the two spheres (or their wet envelopes), approached
// over both grain walls. The camera and projected separation never enter.
function runoffPath(p,i,j){
  if(!(p.mass[i]>0&&p.mass[j]>0)||!materialContact(p,i,j))return;
  const a=site(p,i),b=site(p,j),d=separation(a,b);
  if(d<1e-6)return;
  const u=b.map((v,k)=>(v-a[k])/d),n=wall(p,i),m=wall(p,j);
  // The flow runs around the wet throat instead of through the zero-area
  // point where two dry spheres touch. A detached shell bears no open river.
  const wetted=k=>Math.cbrt(p.radius[k]**3+(p.film?.[k]??p.water?.[k]??0)/unitSphere);
  const ri=wetted(i),rj=wetted(j);
  if(d>ri+rj+1e-7||d<=Math.abs(ri-rj))return;
  const ax=(d*d+ri*ri-rj*rj)/(2*d),rr=Math.sqrt(Math.max(0,ri*ri-ax*ax));
  const mid=add(a,u,ax),up=n.map((v,k)=>v+m[k]),along=up.reduce((s,v,k)=>s+v*u[k],0);
  const tangent=normalise(...up.map((v,k)=>v-along*u[k]));
  if(rr>0&&Math.hypot(...tangent)<.5)return;
  const joint=add(mid,tangent,rr);
  function arc(c,w,r){
    const toward=normalise(...joint.map((v,k)=>v-c[k]));
    const out=[];
    for(const t of [0,.33,.67])out.push(add(c,normalise(...bary(w,toward,t)),r));
    return out;
  }
  return [...arc(a,n,p.radius[i]),joint,...arc(b,m,p.radius[j]).reverse()];
}

function surfaceMesh(cells){
  // Surface nets average the .5-capacity edge crossings. Each connected
  // deposit gets one outer surface; there are no internal clast boundaries.
  const vertices=[],normals=[],faces=[];
  if(!cells.size)return {vertices,normals,faces};
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
  for(const c of cells.values()){
    x0=Math.min(x0,c.x);y0=Math.min(y0,c.y);z0=Math.min(z0,c.z);
    x1=Math.max(x1,c.x);y1=Math.max(y1,c.y);z1=Math.max(z1,c.z);
  }
  x0-=2;y0-=2;z0-=2;
  const row=x1-x0+3,plane=row*(y1-y0+3),size=plane*(z1-z0+3);
  // A distant detached body must not allocate an enormous empty bounding box.
  const dense=size<=4000000;
  const values=dense?new Float32Array(size):new Map();
  const nodes=dense?new Int32Array(size):new Map();
  const get=idx=>dense?values[idx]:values.get(idx)??0;
  const node=idx=>dense?nodes[idx]:nodes.get(idx)??0;
  const corner=[0,1,row,row+1,plane,plane+1,plane+row,plane+row+1];
  const axis=[1,row,plane],adjacent=[1,-1,row,-row,plane,-plane],boundary=[];
  for(const c of cells.values()){
    c.index=(c.x-x0)+(c.y-y0)*row+(c.z-z0)*plane;
    if(dense)values[c.index]=c.v/capacity;else values.set(c.index,c.v/capacity);
  }
  const f=new Float64Array(8);
  for(const c of cells.values()){
    if(c.v<capacity*.5)continue;
    const id=c.index;
    if(adjacent.every(d=>get(id+d)>=.5))continue;
    boundary.push(c);
    for(let s=0;s<8;s++){
      const at=id-corner[s];if(node(at))continue;
      for(let j=0;j<8;j++)f[j]=get(at+corner[j]);
      let xx=0,yy=0,zz=0,hits=0;
      for(let k=0;k<8;k++)for(let ax=0;ax<3;ax++){
        const bit=1<<ax;if(k&bit)continue;
        const from=f[k],to=f[k+bit];if((from>=.5)===(to>=.5))continue;
        const t=(.5-from)/(to-from);
        xx+=(k&1)+(ax===0?t:0);yy+=((k>>1)&1)+(ax===1?t:0);zz+=(k>>2)+(ax===2?t:0);hits++;
      }
      if(!hits)continue;
      const i=vertices.length+1;if(dense)nodes[at]=i;else nodes.set(at,i);
      vertices.push([(c.x-(s&1)+xx/hits)*pitch,(c.y-((s>>1)&1)+yy/hits)*pitch,(c.z-(s>>2)+zz/hits)*pitch]);
      normals.push(normalise(f[0]+f[2]+f[4]+f[6]-f[1]-f[3]-f[5]-f[7],
        f[0]+f[1]+f[4]+f[5]-f[2]-f[3]-f[6]-f[7],f[0]+f[1]+f[2]+f[3]-f[4]-f[5]-f[6]-f[7]));
    }
  }
  for(const c of boundary)for(let j=0;j<6;j++){
    if(get(c.index+adjacent[j])>=.5)continue;
    const ax=j>>1,base=j%2?c.index-axis[ax]:c.index;
    const a=axis[(ax+1)%3],b=axis[(ax+2)%3];
    const A=node(base)-1,B=node(base-a)-1,C=node(base-a-b)-1,D=node(base-b)-1;
    if(Math.min(A,B,C,D)<0)continue;
    faces.push(j%2?[D,C,B,A,c.owner]:[A,B,C,D,c.owner]);
  }
  return {vertices,normals,faces};
}

export function collectSurfaceWater(w){
  const p=w.particles,n=Math.min(w.height.length,p.substrateCount??w.height.length);
  const basin=new Float64Array(n),cells=new Map(),streams=[];
  const ocean=Math.max(0,w.freeWater);
  let sumBasin=0,pool=0,channel=0,surface=0,maxRadius=0;
  for(let k=0;k<n;k++){
    basin[k]=Math.max(0,w.sea-w.height[k])*(w.parcelArea?.[k]??area[k]);
    sumBasin+=basin[k];
  }
  const seaShare=sumBasin>0?ocean/sumBasin:0;
  let solid;
  for(let k=0;k<n;k++){
    const stock=Math.max(0,w.surfaceWater?.[k]??0),sea=basin[k]*seaShare;
    surface+=stock;
    if(!(p.mass[k]>0)||!(stock+sea>0))continue;
    let v=stock+sea;
    const target=w.riverTo?.[k]??-1,flux=w.riverFlux?.[k]??0;
    if(stock>0&&flux>0&&target>=0&&target<n){
      const path=runoffPath(p,k,target);
      if(path){
        let d=0;for(let j=1;j<path.length;j++)d+=separation(path[j-1],path[j]);
        const volume=Math.min(stock,flux);
        if(d>1e-6){
          const radius=Math.sqrt(volume/(PI*d));
          streams.push({i:k,j:target,path,radius,volume});channel+=volume;v-=volume;
        }
      }
    }
    // A sub-resolution residual stays in its parcel, available to the next
    // hydraulic step; it cannot buy a full droplet at every address.
    if(v<capacity*.12)continue;
    solid??=grainVoxels(p);
    const a=site(p,k),nrm=wall(p,k),r=p.radius[k],rd=Math.cbrt(v/unitSphere);
    const origin=add(a,nrm,r+.64*pitch),center=add(a,nrm,r+Math.max(.7*pitch,.64*rd));
    const [ox,oy,oz]=origin.map(x=>Math.round(x/pitch));
    let seed=null,best=Infinity;
    for(let dz=-1;dz<=1;dz++)for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const x=ox+dx,y=oy+dy,z=oz+dz,at=key(x,y,z);
      if(solid.has(at))continue;
      const pos=[x*pitch,y*pitch,z*pitch],gap=separation(pos,a)-r;
      if(gap>1.45*pitch)continue;
      const d=separation(pos,origin);if(d<best){seed={x,y,z,at};best=d;}
    }
    if(!seed)continue;
    const queue=[seed],seen=new Set([seed.at]);
    const limit=1.9*rd+1.2*pitch;
    const score=c=>(c.x*pitch-center[0])**2+(c.y*pitch-center[1])**2+(c.z*pitch-center[2])**2;
    let available=v;
    while(available>1e-10&&queue.length){
      let nearest=0;
      for(let j=1;j<queue.length;j++)if(queue[j].distance<queue[nearest].distance)nearest=j;
      const c=queue[nearest];queue[nearest]=queue[queue.length-1];queue.pop();
      let cell=cells.get(c.at);
      if(!cell){cell={x:c.x,y:c.y,z:c.z,v:0,owner:k};cells.set(c.at,cell);}
      const added=Math.min(capacity-cell.v,available);
      cell.v+=added;pool+=added;available-=added;
      if(available<1e-10)break;
      for(let j=0;j<6;j++){
        const at=c.at+near[j];if(seen.has(at)||solid.has(at))continue;
        seen.add(at);const d=direction[j],next={x:c.x+d[0],y:c.y+d[1],z:c.z+d[2],at};
        next.distance=score(next);if(next.distance<=limit*limit)queue.push(next);
      }
    }
    maxRadius=Math.max(maxRadius,Math.cbrt((v-available)/unitSphere));
  }
  return {...surfaceMesh(cells),streams,pool,channel,surface,ocean,
    unresolved:Math.max(0,surface+ocean-pool-channel),maxRadius,voxel:pitch};
}

// Keep the transferable boundary separate from the authoritative simulation.
// Doubles retain mesh vertices exactly, including pixel-edge intersections.
const streamStride=25; // Two carrier IDs, radius, volume, seven xyz points.
const reconstructions=new WeakMap();
export function prepareWaterView(w){
  const water=collectSurfaceWater(w),pore=reconstructPoreWater(w.particles);
  const vertices=new Float64Array(4*water.vertices.length);
  for(let i=0;i<water.vertices.length;i++){
    const xyz=water.vertices[i],n=water.normals[i],j=i*4;
    vertices[j]=xyz[0];vertices[j+1]=xyz[1];vertices[j+2]=xyz[2];
    vertices[j+3]=.5+.5*(-.40*n[0]+.68*n[1]+.60*n[2]);
  }
  const faces=new Uint32Array(5*water.faces.length);
  for(let i=0;i<water.faces.length;i++)faces.set(water.faces[i],5*i);
  const streams=new Float64Array(streamStride*water.streams.length);
  for(let i=0;i<water.streams.length;i++){
    const e=water.streams[i],j=i*streamStride;
    streams[j]=e.i;streams[j+1]=e.j;streams[j+2]=e.radius;streams[j+3]=e.volume;
    for(let k=0;k<e.path.length;k++)streams.set(e.path[k],j+4+3*k);
  }
  const stats={ocean:water.ocean,surface:water.surface,pooled:water.pool,channel:water.channel,
    unresolved:water.unresolved,streams:water.streams.length,facets:water.faces.length,pore:pore.volume,voxel:water.voxel};
  return {vertices,faces,streams,poreXYZ:pore.xyz.slice(),poreCarrier:pore.carrier.slice(),stats,
    seed:w.seed,time:w.time,tick:Math.floor(w.time+1e-8),revision:w.particles.revision};
}
export function attachWaterView(w,packet){
  if(packet&&packet.seed===w.seed&&packet.time===w.time&&packet.revision===w.particles?.revision)
    reconstructions.set(w.particles,packet);
}
function waterView(w){
  const p=w.particles,tick=Math.floor(w.time+1e-8);
  let packet=reconstructions.get(p);
  if(!packet||packet.revision!==p.revision||packet.tick!==tick){
    packet=prepareWaterView(w);reconstructions.set(p,packet);
  }
  return packet;
}
export function strongestSurfaceStream(w){
  const a=waterView(w).streams;if(!a.length)return null;
  let best=0;
  for(let i=streamStride;i<a.length;i+=streamStride)if(a[i+3]>a[best+3])best=i;
  const path=[];
  for(let i=best+4;i<best+streamStride;i+=3)path.push([a[i],a[i+1],a[i+2]]);
  return {i:a[best],j:a[best+1],radius:a[best+2],volume:a[best+3],path};
}

function waterInk(light,transmission){
  const glint=28*Math.max(0,(light-.76)/.24)**3;
  const r=Math.round(3+4*light+glint),g=Math.round(55+34*light+28*transmission+glint),b=Math.round(100+40*light+16*transmission+glint);
  return (255<<24)|(b<<16)|(g<<8)|r;
}

const buffers=new WeakMap();
function shadePools(packet,{project,visible,scale,cols,rows,pixels,depth,ids,inkOver}){
  let scratch=buffers.get(depth);
  if(!scratch){
    scratch={front:new Float32Array(depth.length),span:new Float32Array(depth.length),
      light:new Float32Array(depth.length),owner:new Int32Array(depth.length),touched:[],screen:[],pocket:[]};
    buffers.set(depth,scratch);
  }
  const {front,span,light,owner,touched}=scratch;
  front.fill(-Infinity);span.fill(0);touched.length=0;
  let floor=Infinity;
  const {screen,pocket}=scratch,{vertices,faces,poreXYZ,poreCarrier}=packet;
  for(let i=0,j=0;i<vertices.length;i+=4,j++){
    const q=project(vertices[i],vertices[i+1],vertices[i+2],screen[j]??={});
    q.l=vertices[i+3];floor=Math.min(floor,q.z);
  }
  for(let i=0,j=0;i<poreXYZ.length;i+=3,j++){
    const q=project(poreXYZ[i],poreXYZ[i+1],poreXYZ[i+2],pocket[j]??={});
    q.l=.53;floor=Math.min(floor,q.z);
  }
  // Sum signed boundary intersections in front of the nearest actual opaque
  // surface. Even for a concave pool the sum gives the liquid ray length.
  // Half-open barycentric edges count a shared cell diagonal exactly once.
  function sample(a,b,c,grain){
    const dx=b.x-a.x,dy=b.y-a.y,ex=c.x-a.x,ey=c.y-a.y,det=dx*ey-dy*ex;
    if(Math.abs(det)<.00001)return;
    const sign=Math.sign(det),inv=1/det;
    const top=Math.max(0,Math.ceil(Math.min(a.y,b.y,c.y))),bottom=Math.min(rows-1,Math.floor(Math.max(a.y,b.y,c.y)));
    const left=Math.max(0,Math.ceil(Math.min(a.x,b.x,c.x))),right=Math.min(cols-1,Math.floor(Math.max(a.x,b.x,c.x)));
    const open=(x,y)=>sign*y>0||y===0&&sign*x<0;
    const ab=open(dx,dy),bc=open(ex-dx,ey-dy),ca=open(-ex,-ey);
    for(let y=top;y<=bottom;y++)for(let x=left,at=y*cols+x;x<=right;x++,at++){
      const ax=x-a.x,ay=y-a.y,u=(ax*ey-ay*ex)*inv,v=(dx*ay-dy*ax)*inv,h=1-u-v;
      if(u<0||v<0||h<0||u===0&&ca||v===0&&ab||h===0&&bc)continue;
      const z=a.z+u*(b.z-a.z)+v*(c.z-a.z);
      if(z<=depth[at])continue;
      span[at]+=sign*(z-Math.max(floor-1,depth[at]));
      if(z>front[at]){
        if(front[at]===-Infinity)touched.push(at);
        front[at]=z;owner[at]=grain;light[at]=a.l+u*(b.l-a.l)+v*(c.l-a.l);
      }
    }
  }
  const margin=2*packet.stats.voxel*scale;
  for(let i=0;i<faces.length;i+=5){
    const A=screen[faces[i]],B=screen[faces[i+1]],C=screen[faces[i+2]],D=screen[faces[i+3]];
    if(!visible(A.x,A.y,A.z,margin))continue;
    sample(A,B,C,faces[i+4]);sample(A,C,D,faces[i+4]);
  }
  for(let f=0;f<poreCarrier.length;f++){
    const i=3*f;sample(pocket[i],pocket[i+1],pocket[i+2],poreCarrier[f]);
  }
  for(const at of touched){
    const h=Math.abs(span[at])/scale,transmission=Math.exp(-1.85*h);
    if(transmission>.985)continue;
    pixels[at]=inkOver(pixels[at],waterInk(light[at],transmission),1-transmission);
    depth[at]=front[at];ids[at]=owner[at]+1;
  }
}

export function drawWater(w,layer,{project,visible,scale,cols,rows,pixels,depth,ids,inkOver}){
  if(layer!=='terrain'&&layer!=='rivers')return;
  const packet=waterView(w),streams=packet.streams,points=Array.from({length:7},()=>({}));
  shadePools(packet,{project,visible,scale,cols,rows,pixels,depth,ids,inkOver});
  for(let e=0;e<streams.length;e+=streamStride){
    const radius=streams[e+2],width=2*radius*scale;
    // The highest possible coverage is at the centre of the optical chord.
    // Cull the entire segment if every one of its pixels would be discarded.
    if(width<.055||Math.min(1,width)*(-Math.expm1(-4.6*radius))<=.02)continue;
    for(let k=0,j=e+4;k<7;k++,j+=3)project(streams[j],streams[j+1],streams[j+2],points[k]);
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y,len=dx*dx+dy*dy;
      const r=width*.5,extent=r+.5,id=streams[e+(i<4?0:1)]+1;
      if(!visible(a.x,a.y,a.z,Math.max(Math.abs(dx),Math.abs(dy))+extent))continue;
      for(let y=Math.max(0,Math.ceil(Math.min(a.y,b.y)-extent));y<=Math.min(rows-1,Math.floor(Math.max(a.y,b.y)+extent));y++){
        for(let x=Math.max(0,Math.ceil(Math.min(a.x,b.x)-extent));x<=Math.min(cols-1,Math.floor(Math.max(a.x,b.x)+extent));x++){
          const t=len?Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/len)):0;
          const d=Math.hypot(x-a.x-t*dx,y-a.y-t*dy);
          const chord=2*Math.sqrt(Math.max(0,r*r-Math.min(d,r*.85)**2))/scale;
          const transmission=Math.exp(-2.3*chord),coverage=Math.min(1,width,extent-d)*(1-transmission);
          if(coverage<=.02)continue;
          const z=a.z+t*(b.z-a.z)+Math.sqrt(Math.max(0,r*r-d*d)),at=y*cols+x;
          if(z<depth[at])continue;
          const light=.54+.28*Math.min(1,chord/(2*radius));
          pixels[at]=inkOver(pixels[at],waterInk(light,transmission),coverage);ids[at]=id;depth[at]=z;
        }
      }
    }
  }
  return packet.stats;
}
