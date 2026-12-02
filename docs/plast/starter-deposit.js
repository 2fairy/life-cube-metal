// A continuous first sediment bed. Geodesic addresses unfold onto an
// equal-area sinusoidal sheet. The two sides of the map cut become distinct
// physical margins, so nutrients cannot move across that cut.
import {points,neighbors,size,faces,cell} from './surface.js?v=geodesic2';

const ball=4*Math.PI/3,tau=2*Math.PI;
const span=(p,i,j)=>Math.hypot(p.x[i]-p.x[j],p.y[i]-p.y[j],p.z[i]-p.z[j]);

function aggregateProfile(shape,scale,random){
  const phase=random()*tau,az=random()*tau,tilt=(random()-.5)*.8;
  const ca=Math.cos(az),sa=Math.sin(az),ct=Math.cos(tilt),st=Math.sin(tilt);
  const a=1.17+.28*random(),b=.91+.24*random(),c=.60+.22*random();
  const radius=scale*(.95+.13*random());
  const lumps=Array.from({length:6},()=>{
    const h=2*random()-1,theta=tau*random(),q=Math.sqrt(1-h*h);
    return [q*Math.sin(theta),h,q*Math.cos(theta),random()-.43];
  });
  return (x,y,z)=>{
    const u=ca*x+sa*z,v=(ca*z-sa*x)*st+y*ct,n=(ca*z-sa*x)*ct-y*st;
    let texture=0;
    for(const [lx,ly,lz,h] of lumps)texture+=h*Math.exp(5*(x*lx+y*ly+z*lz-1));
    if(shape==='ball')return radius*(1+.045*texture+.015*Math.sin(5*u+phase)*Math.cos(3*v-phase));
    // A compact deposit has broad lateral extent, a blunt supporting side
    // and several seed-dependent deposition lobes. This axis sets its initial
    // geometry only; no preferred gravity enters the particle simulation.
    const ellipsoid=radius*(1+.31*texture+.045*Math.sin(5*v+phase))/
      Math.hypot(u/a,v/b,n/c);
    return n<0?Math.min(ellipsoid,-c*radius*(.68+.065*u)/n):ellipsoid;
  };
}

function aggregateFrames(p){
  const {bedX:X,bedY:Y,bedZ:Z}=p;
  X.fill(0);Y.fill(0);Z.fill(0);
  for(let f=0;f<faces.length;f+=3){
    const i=faces[f],j=faces[f+1],k=faces[f+2];
    const ax=p.x[j]-p.x[i],ay=p.y[j]-p.y[i],az=p.z[j]-p.z[i];
    const bx=p.x[k]-p.x[i],by=p.y[k]-p.y[i],bz=p.z[k]-p.z[i];
    let x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx;
    if(x*p.x[i]+y*p.y[i]+z*p.z[i]<0){x=-x;y=-y;z=-z;}
    X[i]+=x;X[j]+=x;X[k]+=x;Y[i]+=y;Y[j]+=y;Y[k]+=y;Z[i]+=z;Z[j]+=z;Z[k]+=z;
  }
  for(const k of p.starterSites){
    const l=Math.hypot(X[k],Y[k],Z[k])||1,x=X[k]/l,y=Y[k]/l,z=Z[k]/l;
    X[k]=p.ux[k]=x;Y[k]=p.uy[k]=y;Z[k]=p.uz[k]=z;
    const [u,,v]=points[k],t=x*v-z*u;
    let ex=v-t*x,ey=-t*y,ez=-u-t*z;
    if(Math.hypot(ex,ey,ez)<.001){ex=1-x*x;ey=-x*y;ez=-x*z;}
    const h=Math.hypot(ex,ey,ez)||1;ex/=h;ey/=h;ez/=h;
    p.ex[k]=ex;p.ey[k]=ey;p.ez[k]=ez;
    p.nx[k]=y*ez-z*ey;p.ny[k]=z*ex-x*ez;p.nz[k]=x*ey-y*ex;
  }
}

function packInterior(p,scale,random){
  // A solid granular interior occupies the volume behind exposed addresses.
  // Close-packed mineral grains carry real mass and water, and use the same
  // collision, erosion and rupture paths as the grains at the surface.
  const r=scale*(.071+.013*random()),pitch=Math.SQRT2*r,shift=[random(),random(),random()];
  let extent=0;
  for(const k of p.starterSites)extent=Math.max(extent,Math.abs(p.x[k]),Math.abs(p.y[k]),Math.abs(p.z[k]));
  const bound=Math.ceil(extent/pitch)+1,key=(i,j,k)=>i+64+(j+64)*128+(k+64)*16384;
  const nodes=new Map(),placed=[],queue=[];
  for(let k=-bound;k<=bound;k++)for(let j=-bound;j<=bound;j++)for(let i=-bound;i<=bound;i++){
    if((i+j+k)&1)continue;
    const x=(i+shift[0])*pitch,y=(j+shift[1])*pitch,z=(k+shift[2])*pitch;
    const d=Math.hypot(x,y,z),site=cell(Math.atan2(x,z),Math.asin(y/d));
    const surface=Math.hypot(p.x[site],p.y[site],p.z[site]);
    const incidence=Math.max(.35,(x*p.ux[site]+y*p.uy[site]+z*p.uz[site])/d);
    if((surface-d)*incidence<r-.10)continue;
    const n=p.used++;
    p.x[n]=x;p.y[n]=y;p.z[n]=z;p.radius[n]=r*1.0004;
    p.mass[n]=ball*p.radius[n]**3;p.fineMass[n]=p.mass[n]*(.04+.10*random());
    p.site[n]=p.origin[n]=site;p.kind[n]=3;
    nodes.set(key(i,j,k),n);placed[n]=[i,j,k];
    let parent=-1,best=Infinity;
    for(const q of [site,...neighbors[site]]){
      const length=span(p,n,q);
      if(length<best&&length<=p.radius[q]+p.radius[n]){best=length;parent=q;}
    }
    if(parent>=0){p.bond[n]=parent;p.rest[n]=best;p.bound[n]=1;queue.push(n);}
  }
  for(let t=0;t<queue.length;t++){
    const n=queue[t],[i,j,k]=placed[n];
    for(let z=-1;z<=1;z++)for(let y=-1;y<=1;y++)for(let x=-1;x<=1;x++){
      if(x*x+y*y+z*z!==2)continue;
      const q=nodes.get(key(i+x,j+y,k+z));
      if(q===undefined||p.bound[q])continue;
      p.bound[q]=1;p.bond[q]=n;p.rest[q]=span(p,q,n);queue.push(q);
    }
  }
}

export function depositStarterBed(w,p,random){
  const c=p.conditions,phase=random()*tau,az=random()*tau,scale=16.5+2.7*c.density;
  const warp=.1+.13*random(),fold=1.6+1.25*random(),tilt=.12+.15*random();
  p.starterSites=Uint16Array.from({length:size},(_,k)=>k);
  p.focusOf=new Uint8Array(size);
  p.front=new Int16Array(size);
  for(const name of ['bedX','bedY','bedZ','ux','uy','uz','ex','ey','ez','nx','ny','nz'])
    p[name]=new Float32Array(size);
  const patches=Array.from({length:c.foci},()=>({
    u:(random()-.5)*scale*(1+2*(1-c.proximity)),v:(random()-.5)*scale*(1+1.6*(1-c.proximity)),
    width:scale*(.25+.3*random()),strength:.35+.6*random()
  }));
  function relief(x,y){
    return fold*Math.sin(.066*x+phase)*Math.cos(.05*y+az)+tilt*y+.0008*x*x;
  }
  const profile=p.starterShape==='heap'||p.starterShape==='ball'?aggregateProfile(p.starterShape,scale,random):null;
  p.nuclei=patches.map((f,i)=>{
    const phaseAtSource=phase+i*2.39996323;
    if(!profile)return {x:f.u,y:f.v,z:relief(f.u,f.v),phase:phaseAtSource};
    const lat=f.v/(1.1*scale),lon=f.u/(.9*scale*Math.cos(lat))-az;
    const x=Math.cos(lat)*Math.sin(lon),y=Math.sin(lat),z=Math.cos(lat)*Math.cos(lon),r=profile(x,y,z);
    return {x:x*r,y:y*r,z:z*r,phase:phaseAtSource};
  });
  for(let k=0;k<size;k++){
    const [a,b,d]=points[k],lat=Math.asin(b),cos=Math.cos(lat);
    const lon=Math.atan2(a*Math.cos(az)+d*Math.sin(az),d*Math.cos(az)-a*Math.sin(az));
    const u=.9*scale*(lon+warp*Math.sin(2*lat+phase))*cos;
    const v=1.1*scale*(lat+.12*cos*Math.sin(lon+phase));
    const s= Math.sin(.09*u+phase)*Math.cos(.08*v-az);
    if(profile){
      const r=profile(a,b,d)+.12*(random()-.5);
      p.x[k]=a*r;p.y[k]=b*r;p.z[k]=d*r;
    }else{
      p.x[k]=u;p.y[k]=v;p.z[k]=relief(u,v)+.10*(random()-.5);
    }
    let rich=0;
    for(let i=0;i<patches.length;i++){
      const f=patches[i],level=f.strength*Math.exp(-((u-f.u)**2+(v-f.v)**2)/(2*f.width**2));
      if(level>rich){rich=level;p.focusOf[k]=i;}
    }
    p.exposed[k]=.45+.50*rich;
    const slopeX=.066*fold*Math.cos(.066*u+phase)*Math.cos(.05*v+az)+.0016*u;
    const slopeY=-.05*fold*Math.sin(.066*u+phase)*Math.sin(.05*v+az)+tilt;
    const normal=1/Math.hypot(slopeX,slopeY,1);
    p.bedX[k]=-slopeX*normal;p.bedY[k]=-slopeY*normal;p.bedZ[k]=normal;
    p.site[k]=p.origin[k]=k;
    p.radius[k]=(.23+.15*random()+.21*random()**6)*scale/17;
    p.bound[k]=1;
    // The full bed is fertile at t=0. Foci enrich a finite part of this
    // initial inventory; there is no replenishing source in the substrate.
    w.food[k]*=c.nutrition*(.88+.78*rich+.14*s);
  }

  // The spanning tree contains only actual geodesic neighbours. Set the
  // smallest required contact radii during the initial sediment inventory,
  // before assigning any mass, water or nutrients to a grain.
  const edges=[];
  for(let i=0;i<size;i++)for(const j of neighbors[i])if(j<i)edges.push({i,j,d:span(p,i,j)});
  edges.sort((a,b)=>a.d-b.d);
  const leader=Int32Array.from(p.starterSites),tree=Array.from({length:size},()=>[]);
  function root(i){
    while(i!==leader[i]){leader[i]=leader[leader[i]];i=leader[i];}
    return i;
  }
  for(const {i,j,d} of edges){
    const a=root(i),b=root(j);if(a===b)continue;
    leader[a]=b;tree[i].push(j);tree[j].push(i);
    const missing=Math.max(0,1.005*d-p.radius[i]-p.radius[j]);
    p.radius[i]+=.5*missing;p.radius[j]+=.5*missing;
  }
  const queue=[0],seen=new Uint8Array(size);seen[0]=1;
  for(let t=0;t<queue.length;t++){
    const i=queue[t];
    for(const j of tree[i])if(!seen[j]){
      seen[j]=1;queue.push(j);p.bond[j]=i;p.rest[j]=span(p,i,j);
    }
    const s=Math.sin(.115*p.x[i]+phase)*Math.cos(.105*p.y[i]-az);
    p.mass[i]=ball*p.radius[i]**3;
    p.fineMass[i]=p.mass[i]*(.18+.59*(.5+.5*s)+.17*random());
  }

  if(profile)aggregateFrames(p);
  // The first loose sand lies close to the same bed and can subsequently
  // be captured by a root. There is no second distant cloud of material.
  for(let i=size;i<p.used;i++){
    const k=Math.floor(random()*size),r=(.045+.25*random()**2)*scale/17;
    const theta=tau*random(),jitter=.32*(random()-.5);
    const turn=jitter*(1+random()),dx=p.bedX[k]+turn*Math.cos(theta),dy=p.bedY[k]+turn*Math.sin(theta),dz=p.bedZ[k];
    const d=(p.radius[k]+r)/Math.hypot(dx,dy,dz);
    p.x[i]=p.x[k]+d*dx;p.y[i]=p.y[k]+d*dy;p.z[i]=p.z[k]+d*dz;
    p.radius[i]=r;p.mass[i]=ball*r**3;p.fineMass[i]=p.mass[i]*(.55+.41*random());
    p.site[i]=p.origin[i]=k;p.kind[i]=1;
  }
  if(profile)packInterior(p,scale,random);
}

export function starterFrames(p){
  if(p.starterShape==='heap'||p.starterShape==='ball'){aggregateFrames(p);return;}
  for(const k of p.starterSites){
    // Use the exposed face of the bed. The radial vector of a sheet points
    // along the support, which would place a founded root inside its neighbour.
    let ux=p.bedX[k],uy=p.bedY[k],uz=p.bedZ[k];
    if(p.pass){
      let xx=0,xy=0,yy=0,xz=0,yz=0;
      for(const j of neighbors[k]){
        const x=p.x[j]-p.x[k],y=p.y[j]-p.y[k],z=p.z[j]-p.z[k],d=x*x+y*y+z*z;
        if(d>4||d<1e-8)continue;
        xx+=x*x;xy+=x*y;yy+=y*y;xz+=x*z;yz+=y*z;
      }
      const determinant=xx*yy-xy*xy;
      if(determinant>1e-5){
        const dx=(xz*yy-yz*xy)/determinant,dy=(yz*xx-xz*xy)/determinant,l=Math.hypot(dx,dy,1);
        ux=p.bedX[k]=-dx/l;uy=p.bedY[k]=-dy/l;uz=p.bedZ[k]=1/l;
      }
    }
    const l=Math.hypot(ux,uz),ex=uz/l,ez=-ux/l;
    p.ux[k]=ux;p.uy[k]=uy;p.uz[k]=uz;
    p.ex[k]=ex;p.ey[k]=0;p.ez[k]=ez;
    p.nx[k]=uy*ez;p.ny[k]=uz*ex-ux*ez;p.nz[k]=-uy*ex;
  }
}
