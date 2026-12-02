// A continuous first sediment bed. Geodesic addresses unfold onto an
// equal-area sinusoidal sheet. The two sides of the map cut become distinct
// physical margins, so nutrients cannot move across that cut.
import {points,neighbors,size} from './surface.js?v=geodesic2';

const ball=4*Math.PI/3,tau=2*Math.PI;
const span=(p,i,j)=>Math.hypot(p.x[i]-p.x[j],p.y[i]-p.y[j],p.z[i]-p.z[j]);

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
  p.nuclei=patches.map((f,i)=>({x:f.u,y:f.v,z:relief(f.u,f.v),phase:phase+i*2.39996323}));
  for(let k=0;k<size;k++){
    const [a,b,d]=points[k],lat=Math.asin(b),cos=Math.cos(lat);
    const lon=Math.atan2(a*Math.cos(az)+d*Math.sin(az),d*Math.cos(az)-a*Math.sin(az));
    const u=.9*scale*(lon+warp*Math.sin(2*lat+phase))*cos;
    const v=1.1*scale*(lat+.12*cos*Math.sin(lon+phase));
    const s= Math.sin(.09*u+phase)*Math.cos(.08*v-az);
    p.x[k]=u;p.y[k]=v;p.z[k]=relief(u,v)+.10*(random()-.5);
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

  // The first loose sand lies close to the same bed and can subsequently
  // be captured by a root. There is no second distant cloud of material.
  for(let i=size;i<p.used;i++){
    const k=Math.floor(random()*size),r=(.045+.25*random()**2)*scale/17;
    const theta=tau*random(),jitter=.32*(random()-.5);
    const d=p.radius[k]+r+.12*random();
    p.x[i]=p.x[k]+d*p.bedX[k]+jitter*Math.cos(theta);
    p.y[i]=p.y[k]+d*p.bedY[k]+jitter*Math.sin(theta);
    p.z[i]=p.z[k]+d*p.bedZ[k];
    p.radius[i]=r;p.mass[i]=ball*r**3;p.fineMass[i]=p.mass[i]*(.55+.41*random());
    p.site[i]=p.origin[i]=k;p.kind[i]=1;
  }
}

export function starterFrames(p){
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
