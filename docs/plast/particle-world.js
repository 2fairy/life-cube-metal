import {diffusePoreFood} from './pore-solutes.js';
import {cellRadius} from './body.js';
import {depositStarterBed,starterFrames} from './starter-deposit.js?v=ground-contact';
import {points, neighbors, size, cell} from './surface.js?v=geodesic2';

const R = 151 / (2 * Math.PI), LAT = 150 / Math.PI;
const tau = 2 * Math.PI, sphereVolume = 4 * Math.PI / 3;
const unit = value => Math.max(0, Math.min(1, value));

export function randomUnit(state) {
  state.rng = (Math.imul(state.rng, 1664525) + 1013904223) >>> 0;
  return state.rng / 4294967296;
}

function conditionSet(input, random) {
  const values = {
    density: .42 + .48 * random(), foci: 2 + Math.floor(5 * random()),
    proximity: .22 + .62 * random(), cohesion: .38 + .53 * random(),
    moisture: .25 + .57 * random(), nutrition: .46 + .46 * random()
  };
  for (const key of Object.keys(values)) {
    if (Number.isFinite(input?.[key])) values[key] = key === 'foci'
      ? Math.max(1, Math.min(12, Math.round(input[key]))) : unit(input[key]);
  }
  return values;
}

function field(phase, x, y, z) {
  return .45 * Math.sin(2.9*x + 1.7*y + phase) * Math.cos(3.1*z - phase)
    + .30 * Math.cos(4.3*z - 2.8*y + phase) + .25 * Math.sin(5.4*x + 3.2*z - phase);
}

function length(p, i, j) {
  return Math.hypot(p.x[i]-p.x[j], p.y[i]-p.y[j], p.z[i]-p.z[j]);
}

export function neighboringMaterial(p, a, b) {
  return a === b || length(p, a, b) <= 1.65 + p.radius[a] + p.radius[b];
}

// Direct environmental transport requires contact of the mineral and its
// finite water film. Address adjacency alone does not connect folded strata.
export function materialContact(p,a,b){
  if(!p || a===b)return true;
  const dx=p.x[a]-p.x[b],dy=p.y[a]-p.y[b],dz=p.z[a]-p.z[b];
  const wetRadius=k=>p.water[k]>0 ? Math.cbrt((p.mass[k]+p.water[k])/sphereVolume) : p.radius[k];
  const reach=wetRadius(a)+wetRadius(b);
  return dx*dx+dy*dy+dz*dz<=reach*reach+1e-10;
}

// Ambient food is stored at basal addresses. An advected grain with that
// address can exchange solute with the reservoir only while their wet
// envelopes touch, or while it is touching a different local basal carrier.
const rootAccess=new WeakMap();
export function rootExchangeSite(p,q){
  if(!p||!(p.mass[q]>0))return -1;
  const basal=p.substrateCount??Math.min(size,p.used??p.count);
  if(q<basal)return q;
  const home=p.site[q];
  if(home<basal&&materialContact(p,q,home))return home;
  // Look beyond logical neighbours at a fold. The spatial index contains
  // only basal carriers; every candidate still has to pass today's wet gap.
  let cache=rootAccess.get(p);
  if(!cache||cache.revision!==p.revision){
    const heads=new Map(),next=new Int32Array(basal);
    let largest=0;
    for(let i=0;i<basal;i++)if(p.mass[i]>0){
      const h=key(Math.floor(p.x[i]/pitch),Math.floor(p.y[i]/pitch),Math.floor(p.z[i]/pitch));
      next[i]=heads.get(h)??-1;heads.set(h,i);
      largest=Math.max(largest,Math.cbrt((p.mass[i]+p.water[i])/sphereVolume));
    }
    cache={heads,next,largest,revision:p.revision};rootAccess.set(p,cache);
  }
  const x=p.x[q],y=p.y[q],z=p.z[q],reach=cache.largest+Math.cbrt((p.mass[q]+p.water[q])/sphereVolume)+.0001;
  let site=-1,best=Infinity;
  const bx=Math.floor((x+reach)/pitch),by=Math.floor((y+reach)/pitch),bz=Math.floor((z+reach)/pitch);
  for(let iz=Math.floor((z-reach)/pitch);iz<=bz;iz++)for(let iy=Math.floor((y-reach)/pitch);iy<=by;iy++)
    for(let ix=Math.floor((x-reach)/pitch);ix<=bx;ix++){
      for(let j=cache.heads.get(key(ix,iy,iz))??-1;j>=0;j=cache.next[j]){
        if(!materialContact(p,q,j))continue;
        const gap=Math.hypot(x-p.x[j],y-p.y[j],z-p.z[j])-p.radius[j]-p.radius[q];
        if(gap<best){best=gap;site=j;}
      }
    }
  return site;
}

export function initializeParticles(w, conditions) {
  const stream = {rng: (w.seed ^ 0x6ccd56ef) >>> 0}, random = () => randomUnit(stream);
  const c = conditionSet(conditions, random);
  w.waterBudget*=1.8*c.moisture;w.freeWater=w.waterBudget;
  const looseFraction = w.smallStart ? .065+.065*c.density : .36+.42*c.density;
  const loose = Math.round(size*looseFraction), count = size+loose+size;
  const p = w.particles = {conditions:c, count, substrateCount:size, clock:0, revision:0, pass:0,
    used:size+loose, kind:new Uint8Array(count), transported:new Float64Array(count),
    bedwork:new Float32Array(size),sealed:new Uint8Array(size),rootTip:Int32Array.from({length:size},(_,k)=>k),
    rng:stream.rng ^ 0x52d45ab2, events:[], stats:{captured:0,capturedMass:0,broken:0,
      erodedMass:0,accretedMass:0,excavated:0,sprouted:0,bridges:0,budMass:0,waterExchange:0,initialMass:0}, site:new Uint16Array(count),
    origin:new Uint16Array(count), bond:new Int32Array(count).fill(-1), bound:new Uint8Array(count),
    exposed:new Float32Array(size), activity:new Float32Array(size), tip:Int32Array.from({length:size},(_,k)=>k)
  };
  for (const key of ['x','y','z','radius','vx','vy','vz','rest','wetX','wetY','wetZ']) p[key] = new Float32Array(count);
  for (const key of ['mass','water','fineMass','film']) p[key] = new Float64Array(count);
  if(w.smallStart){
    p.starterShape=w.shape??'bed';
    depositStarterBed(w,p,random);
    p.deposition=makePermeabilityField(p,random()*tau);
    surfaceFrames(p);solveGrainContacts(p,0);seedPoreWater(w,p);
    return;
  }
  const phase = random()*tau, bearing=random()*tau;
  // Nucleation sites are a scattered finite deposit. Each draws from a catchment
  // on the address mesh. Soft assignment at catchment edges retains filaments;
  // physical space is free to fold and neighbouring addresses can lose contact.
  const nuclei = [];
  for (let i=0;i<c.foci;i++) {
    const y=1-2*(i+.22+.56*random())/c.foci, radial=Math.sqrt(1-y*y);
    const angle=bearing+i*2.39996323+.48*(random()-.5);
    const nx=radial*Math.sin(angle), nz=radial*Math.cos(angle);
    const distance=c.foci===1?0:(13.5+13*random())*(1.28-.88*c.proximity);
    nuclei.push({nx,ny:y,nz,x:distance*nx,y:distance*y,z:distance*nz,
      width:.8+.4*random(),depth:.4+.54*random(),rugged:.14+.33*random(),
      phase:random()*tau, enrichment:.3+.7*random()});
  }
  p.nuclei=nuclei;
  p.focusOf=new Uint8Array(size);
  const scores=new Float64Array(nuclei.length);
  for (let k=0;k<size;k++) {
    const [u,v,s]=points[k];
    let best=-Infinity, second=-Infinity, primary=0;
    for (let j=0;j<nuclei.length;j++) {
      const n=nuclei[j], a=u*n.nx+v*n.ny+s*n.nz;
      scores[j]=a;
      if(a>best){second=best;best=a;primary=j;}else second=Math.max(second,a);
    }
    p.focusOf[k]=primary;
    const n=nuclei[primary], noise=field(phase,u,v,s);
    const scale=(c.foci===1?22:17.2)/Math.cbrt(c.foci), corrugation=field(n.phase,1.8*u,1.8*v,1.8*s);
    let dx=u,dy=v,dz=s;
    if(c.foci>1){
      // Turn the angular catchment into a lobe of the deposit. Its thickness,
      // packing and boundary depend on independently seeded mineral fields.
      const distance=Math.acos(Math.max(-1,Math.min(1,best)));
      const margin=(best-second)/Math.max(.35,Math.sqrt(1-second*second));
      const angle=Math.PI*distance/(distance+.72*margin+.001);
      const tangent=Math.sin(angle)/Math.max(.001,Math.sin(distance)), normal=Math.cos(angle);
      dx=(u-best*n.nx)*tangent+normal*n.nx;
      dy=(v-best*n.ny)*tangent+normal*n.ny;
      dz=(s-best*n.nz)*tangent+normal*n.nz;
    }
    const dot=dx*n.nx+dy*n.ny+dz*n.nz, aspect=1-n.depth;
    const polarBand=4.2*(dx*.38+dy*.82+dz*.43)+.58*noise;
    const bed=1+n.rugged*noise+.12*corrugation+.055*Math.tanh(4*Math.sin(polarBand*4+n.phase));
    const spread=scale*(.64+.37*c.density)*n.width*bed;
    let cx=0,cy=0,cz=0,weight=0;
    for(let j=0;j<nuclei.length;j++){
      const influence=Math.exp((scores[j]-best)*(7+4*c.proximity));
      cx+=nuclei[j].x*influence;cy+=nuclei[j].y*influence;cz+=nuclei[j].z*influence;weight+=influence;
    }
    const local=1-(c.foci>1?.66*Math.exp(-6*(best-second)):0);
    p.x[k]=cx/weight+spread*local*(dx-aspect*dot*n.nx);
    p.y[k]=cy/weight+spread*local*(dy-aspect*dot*n.ny);
    p.z[k]=cz/weight+spread*local*(dz-aspect*dot*n.nz);
    const richness=unit(.46+.55*noise+.38*corrugation);
    p.exposed[k]=richness;
    const ore=field(phase+.73,p.x[k]/9,p.y[k]/9,p.z[k]/9);
    const packing=unit(.04+.65*c.density+.93*noise+.24*corrugation+.65*ore);
    const coarse=random(), r=(.036+.79*packing**1.45)*(.51+coarse*.7+1.6*coarse**12);
    p.radius[k]=r;p.mass[k]=sphereVolume*r**3;p.site[k]=p.origin[k]=k;
    // Each parcel arrives with a finite mixture: the coarse and silt
    // masses add to the existing mineral inventory. Texture is independent
    // of the size of the aggregate that contains the individual grains.
    const texture=.77*w.grain[k]+.23*(.5+.5*field(phase-.9,u*2,v*2,s*2));
    const fines=.025+.95/(1+Math.exp((.55-texture)*17));
    p.fineMass[k]=fines*p.mass[k];
    p.bound[k]=1;
    w.food[k]*=(.055+3.1*richness**2*n.enrichment)*2*c.nutrition;
  }
  depositInPores(p, phase);
  for(const name of ['ux','uy','uz','ex','ey','ez','nx','ny','nz'])p[name]=new Float32Array(size);
  surfaceFrames(p);
  for(let i=size;i<p.used;i++){
    p.kind[i]=1;
    const k=Math.floor(random()*size), u=2*random()-1, a=tau*random(), flat=Math.sqrt(1-u*u);
    const r=(.12+.82*random()**2)*Math.min(1,p.radius[k]*2), shift=(p.radius[k]+r)*(.82+random()*(2.5-2*c.density));
    const fines=.05+.91*unit(1.05-r/.77)**1.4;
    // The finer suspension travels with solvent past the upstream face;
    // heavy clasts retain more of their undirected incident momentum.
    const settling=fines*c.moisture*(.8+1.65*c.cohesion);
    const sx=flat*Math.cos(a)+p.bedX[k]*settling,sy=u+p.bedY[k]*settling,sz=flat*Math.sin(a)+p.bedZ[k]*settling;
    const distance=shift/(Math.hypot(sx,sy,sz)||1);
    p.x[i]=p.x[k]+sx*distance;p.y[i]=p.y[k]+sy*distance;p.z[i]=p.z[k]+sz*distance;
    p.radius[i]=r;p.mass[i]=sphereVolume*r**3;p.fineMass[i]=fines*p.mass[i];p.site[i]=p.origin[i]=k;
    p.vx[i]=(random()-.5)*.13;p.vy[i]=(random()-.5)*.13;p.vz[i]=(random()-.5)*.13;
  }
  p.bound.fill(0,0,size);
  for(let k=0;k<size;k++){
    let best=Infinity,other=-1;
    for(const n of neighbors[k]){
      if(n>=k)continue;
      const gap=length(p,k,n);
      if(gap<best && gap<=p.radius[k]+p.radius[n]+contactEpsilon){best=gap;other=n;}
    }
    if(other>=0){p.bond[k]=other;p.rest[k]=best;p.bound[k]=p.bound[other]=1;}
  }
  solveGrainContacts(p,0);
  seedPoreWater(w,p);
}

function seedPoreWater(w,p){
  const c=p.conditions;
  updateGrainSupport(p);
  // Moisture is withdrawn from the same finite water account as ocean and rain.
  // Pore volumes are computed per particle, including loose grains.
  p.stats.initialFineMass=0;p.stats.capillaryTransfer=0;p.stats.sortedFines=0;
  let demand=0;
  for(let i=0;i<p.used;i++){
    const k=p.site[i], supply=unit(.44+(w.sea-w.height[k])*.32);
    // Initial equilibration with the same finite aqueous phase as rain.
    // Fine-grained capillary pores retain substantially more water.
    const water=retention(p,i)*(.42+.56*supply)*c.moisture;
    p.water[i]=water;demand+=water;
    p.stats.initialMass+=p.mass[i];p.stats.initialFineMass+=p.fineMass[i];
  }
  const available=Math.min(w.freeWater,demand),share=demand?available/demand:0;
  for(let i=0;i<p.used;i++)p.water[i]*=share;
  w.freeWater-=available;
  advanceCapillaries(p,.5,true);

}

// The local first-arrival time of a solvent pulse in an anisotropic porous
// material. Successive saturation thresholds are mineral nucleation fronts.
// The transverse grid travels with flow, so its neighbouring cross-sections
// remain correlated while shear bends both the layers and the passages.
function makePermeabilityField(p,phase){
  const stream={rng:p.rng^0x9e3779b9}, rnd=()=>randomUnit(stream), c=p.conditions;
  const az=rnd()*tau, h=2*rnd()-1, r=Math.sqrt(1-h*h);
  const W=[r*Math.cos(az),h,r*Math.sin(az)], U=[-Math.sin(az),0,Math.cos(az)];
  const V=[W[1]*U[2],W[2]*U[0]-W[0]*U[2],-W[1]*U[0]];
  const n=101, mid=(n-1)/2, t=new Float32Array(n*n).fill(1e4), cost=new Float32Array(n*n);
  const f={n,mid,t,U,V,W,phase,spacing:2.05+.85*rnd()+.36*c.cohesion,
    first:2.05+(5.8+1.9*rnd())*c.moisture,facies:rnd(),pressure:.52+.42*c.moisture,
    wave:.065+.07*rnd(),fold:.85+1.65*rnd(),sourceCount:0};
  const angle=rnd()*tau,ca=Math.cos(angle),sa=Math.sin(angle);
  const sources=[];
  for(const g of p.nuclei){
    const centrality=.66+.25*rnd();
    const u=(g.x*U[0]+g.y*U[1]+g.z*U[2])*centrality,v=(g.x*V[0]+g.y*V[1]+g.z*V[2])*centrality;
    // Multiple nearby vents feed a common solution pocket. Distant vents
    // survive as independent sources with separate advancing fronts.
    if(sources.some(q=>Math.hypot(u-q[0],v-q[1])<7+5*c.proximity))continue;
    sources.push([u,v]);
  }
  for(const [u,v] of sources)t[Math.round(v+mid)*n+Math.round(u+mid)]=0;
  f.sourceCount=sources.length;f.sources=sources;
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=x-mid,v=y-mid;
    cost[x+y*n]=.84+.32*(1+field(phase,u*.043,v*.043,.38));
    // A broad solution supply at the boundary competes with the interior
    // vents. Its travel time can create open shelves rather than closed bands.
    t[x+y*n]=Math.min(t[x+y*n],Math.abs(14+17*f.facies+u*ca+v*sa));
  }
  // Upwind eikonal solve using four alternating local sweeps.
  for(let sweep=0;sweep<12;sweep++){
    const sx=sweep%2?1:-1,sy=sweep%4<2?1:-1;
    for(let ry=1;ry<n-1;ry++)for(let rx=1;rx<n-1;rx++){
      const x=sx>0?rx:n-1-rx,y=sy>0?ry:n-1-ry,i=x+n*y;
      const a=Math.min(t[i-1],t[i+1]),b=Math.min(t[i-n],t[i+n]),costHere=cost[i];
      const gap=Math.abs(a-b);
      const arrival=gap>=costHere?Math.min(a,b)+costHere:
        .5*(a+b+Math.sqrt(2*costHere*costHere-gap*gap));
      if(arrival<t[i])t[i]=arrival;
    }
  }
  return f;
}

function phaseAt(f,x,y,z,out){
  const along=x*f.W[0]+y*f.W[1]+z*f.W[2];
  const a=along*f.wave+f.phase,b=along*.081-f.phase;
  const u=x*f.U[0]+y*f.U[1]+z*f.U[2]+f.fold*Math.sin(a);
  const v=x*f.V[0]+y*f.V[1]+z*f.V[2]+.71*f.fold*Math.cos(b);
  const px=Math.max(.001,Math.min(f.n-1.001,u+f.mid));
  const py=Math.max(.001,Math.min(f.n-1.001,v+f.mid)),i=Math.floor(px)+f.n*Math.floor(py);
  const dx=px-Math.floor(px),dy=py-Math.floor(py),t=f.t,ix=i+1,iy=i+f.n;
  const aa=t[i],bb=t[ix],cc=t[iy],dd=t[iy+1];
  out.value=(1-dy)*(aa+(bb-aa)*dx)+dy*(cc+(dd-cc)*dx);
  const du=(1-dy)*(bb-aa)+dy*(dd-cc),dv=(1-dx)*(cc-aa)+dx*(dd-bb);
  const dw=du*f.fold*f.wave*Math.cos(a)-dv*.71*f.fold*.081*Math.sin(b);
  out.x=du*f.U[0]+dv*f.V[0]+dw*f.W[0];
  out.y=du*f.U[1]+dv*f.V[1]+dw*f.W[1];
  out.z=du*f.U[2]+dv*f.V[2]+dw*f.W[2];
}

export function substratePhase(p,x,y,z){
  const out={};phaseAt(p.deposition,x,y,z,out);return out.value;
}

function depositInPores(p,phase){
  const c=p.conditions,f=makePermeabilityField(p,phase);p.deposition=f;
  const massBefore=p.mass.reduce((a,b)=>a+b,0),flow={};
  p.bedX=new Float32Array(size);p.bedY=new Float32Array(size);p.bedZ=new Float32Array(size);
  p.front=new Int16Array(size);
  // Cohesive material shares an envelope; weak and distant catchments remain
  // separate. Lateral input is finite, including every dispersed grain.
  const coupling=.12+.48*c.cohesion+.27*c.proximity+.1*c.moisture;
  for(let k=0;k<size;k++){
    const [u,v,s]=points[k],ridge=field(phase-.65,u,v,s);
    const radius=18.6+4.4*ridge+2.4*field(phase,s*2.7,u*2.7,v*2.7);
    let x=p.x[k]*(1-coupling)+u*radius*coupling;
    let y=p.y[k]*(1-coupling)+v*radius*coupling;
    let z=p.z[k]*(1-coupling)+s*radius*coupling;
    phaseAt(f,x,y,z,flow);
    const band=Math.max(0,Math.round((flow.value-f.first)/f.spacing));
    p.front[k]=band;
    // A coarse grain meets the straining threshold earlier. Suspended silt
    // travels an additional fraction of a front spacing before it flocculates.
    // Front number carries no material type or colour.
    const texture=p.fineMass[k]/p.mass[k];
    const separation=f.spacing*(.25+.46*c.moisture)*(.55+.45*c.cohesion);
    const goal=f.first+band*f.spacing+(texture-.45)*separation,lining=unit(.49+.28*c.cohesion+.41*c.moisture);
    // Stop against the local concentration front, retaining a rough mineral
    // thickness instead of placing every centre on a mathematical surface.
    const target=flow.value+(goal-flow.value)*lining;
    for(let iter=0;iter<15;iter++){
      phaseAt(f,x,y,z,flow);
      const error=target-flow.value;if(Math.abs(error)<.025)break;
      const g=flow.x*flow.x+flow.y*flow.y+flow.z*flow.z;
      if(g<.012)break;
      const step=Math.max(-.84,Math.min(.84,error/g));
      x+=step*flow.x;y+=step*flow.y;z+=step*flow.z;
    }
    const length=Math.hypot(flow.x,flow.y,flow.z)||1;
    p.bedX[k]=flow.x/length;p.bedY[k]=flow.y/length;p.bedZ[k]=flow.z/length;
    p.x[k]=x;p.y[k]=y;p.z[k]=z;
  }
  // In each bed, grains in contact exchange mineral towards less saturated
  // neighbours. This redistributes oversized clasts into a continuous crust.
  // Source and recipient volumes are updated together, including at a seam.
  for(let pass=0;pass<5;pass++){
    for(let k=0;k<size;k++){
      for(const j of neighbors[k]){
        if(j>=k||p.front[k]!==p.front[j])continue;
        if(length(p,k,j)>2.6)continue;
        const fi=p.fineMass[k]/p.mass[k],fj=p.fineMass[j]/p.mass[j];
        const diff=fi-fj,delta=.18*(p.mass[k]-p.mass[j])/(1+6*diff*diff);
        const fines=delta*(delta>=0?fi:fj);
        p.mass[k]-=delta;p.mass[j]+=delta;
        p.fineMass[k]-=fines;p.fineMass[j]+=fines;
      }
    }
  }
  for(let k=0;k<size;k++)p.radius[k]=Math.cbrt(p.mass[k]/sphereVolume);
  f.precipitatedMass=massBefore;
  f.massAfter=p.mass.reduce((a,b)=>a+b,0);
}
export function sitePosition(w,k,out={}) {
  const p=w.particles;
  out.x=p.x[k];out.y=p.y[k];out.z=p.z[k];return out;
}

// A root grows on the exposed side of its own mineral. Nearby substrate
// centres occlude directions in proportion to angular size. This frame is
// independent of the observer and is shared by movement, contact and rendering.
function surfaceFrames(p){
  if(p.starterSites){starterFrames(p);return;}
  for(let k=0;k<size;k++){
    const q=p.nuclei[p.focusOf[k]];
    let x=p.x[k]-q.x,y=p.y[k]-q.y,z=p.z[k]-q.z;
    const d=Math.hypot(x,y,z)||1;x=.64*x/d;y=.64*y/d;z=.64*z/d;
    for(const j of neighbors[k]){
      const dx=p.x[j]-p.x[k],dy=p.y[j]-p.y[k],dz=p.z[j]-p.z[k];
      const gap=Math.hypot(dx,dy,dz);
      if(gap<.001 || gap>4.5)continue;
      const weight=Math.min(1,p.radius[j]**2/(gap*gap+.04))/gap;
      x-=dx*weight;y-=dy*weight;z-=dz*weight;
    }
    const l=Math.hypot(x,y,z)||1;x/=l;y/=l;z/=l;
    const point=points[k],horizontal=Math.hypot(point[0],point[2]);
    let ex=horizontal>.001?point[2]/horizontal:1,ey=0,ez=horizontal>.001?-point[0]/horizontal:0;
    const drift=x*ex+z*ez;ex-=x*drift;ey-=y*drift;ez-=z*drift;
    if(Math.hypot(ex,ey,ez)<.03){ex=-z;ey=0;ez=x;}
    const e=Math.hypot(ex,ey,ez)||1;ex/=e;ey/=e;ez/=e;
    p.ux[k]=x;p.uy[k]=y;p.uz[k]=z;
    p.ex[k]=ex;p.ey[k]=ey;p.ez[k]=ez;
    p.nx[k]=y*ez-z*ey;p.ny[k]=z*ex-x*ez;p.nz[k]=x*ey-y*ex;
  }
}
export function bodyFrame(w,b,out={}){
  if(b.crawl?.frame)return Object.assign(out,b.crawl.frame);
  const lon=b.x/R,lat=b.y/LAT,k=cell(lon,lat),p=w.particles;
  if(p?.ux){
    out.ex=p.ex[k];out.ey=p.ey[k];out.ez=p.ez[k];
    out.nx=p.nx[k];out.ny=p.ny[k];out.nz=p.nz[k];
    out.ux=p.ux[k];out.uy=p.uy[k];out.uz=p.uz[k];
  }else{
    const c=Math.cos(lon),s=Math.sin(lon),u=Math.cos(lat),v=Math.sin(lat);
    out.ex=c;out.ey=0;out.ez=-s;out.nx=-s*v;out.ny=u;out.nz=-c*v;
    out.ux=s*u;out.uy=v;out.uz=c*u;
  }
  return out;
}

export function bodyPosition(w,b,out={}) {
  if(b.crawl?.position){
    const c=b.crawl.position,o=b.contactOffset;
    out.x=c.x+(o?.x??0);out.y=c.y+(o?.y??0);out.z=c.z+(o?.z??0);return out;
  }
  const lon=b.x/R, lat=b.y/LAT, cl=Math.cos(lat), sl=Math.sin(lat), co=Math.cos(lon),si=Math.sin(lon);
  const k=cell(lon,lat), a=points[k],p=w.particles;
  const u=cl*si-a[0],v=sl-a[1],s=cl*co-a[2];
  const east=R*(u*co-s*si),north=R*(v*cl-sl*(u*si+s*co));
  const lift=p.radius[k]+(b.parts?.[0]?.r??(b.genes?cellRadius(b):.22));
  const offset=b.contactOffset;
  if(!p.ux){
    const surfaceLift=.75*p.radius[k]+(b.depth??0);
    out.x=p.x[k]+R*u+surfaceLift*cl*si;out.y=p.y[k]+R*v+surfaceLift*sl;out.z=p.z[k]+R*s+surfaceLift*cl*co;
  }else{
    // Angular offsets choose a point on the actual contact sphere. Adding
    // them on a tangent plane would leave an off-centre root suspended in air.
    const wrap=lift/(Math.hypot(east,north,lift)||1), e=east*wrap,n=north*wrap;
    const h=lift*wrap+(b.depth??0);
    out.x=p.x[k]+e*p.ex[k]+n*p.nx[k]+h*p.ux[k];
    out.y=p.y[k]+e*p.ey[k]+n*p.ny[k]+h*p.uy[k];
    out.z=p.z[k]+e*p.ez[k]+n*p.nz[k]+h*p.uz[k];
  }
  if(offset){out.x+=offset.x;out.y+=offset.y;out.z+=offset.z;}
  return out;
}

function logEvent(w,kind,i,target,quantity,extra={}) {
  const p=w.particles;
  // Retain a bounded sample per mechanism while the counters cover every event.
  const last=p.lastEvent??={};
  if(w.time-(last[kind]??-Infinity)<1.9)return;
  last[kind]=w.time;
  p.events.push({time:w.time,kind,grain:i,source:p.origin[i],site:p.site[target],target,amount:quantity,...extra});
  if(p.events.length>80)p.events.shift();
}

// Sparse Cartesian buckets. The key denotes a cell, not a directional or
// screen-space neighbour. A grain's 3D centre distance gates every capture.
const caches=new WeakMap(), pitch=2.2;
const key=(x,y,z)=>x+512*y+262144*z;
const contactEpsilon=.00004;
function spatialHash(p,allBound=false){
  let cache=caches.get(p);
  if(!cache){cache={heads:new Map(),next:new Int32Array(p.count),roots:new Int32Array(size),sources:[]};caches.set(p,cache);}
  if(cache.next.length<p.count)cache.next=new Int32Array(p.count);
  const {heads,next,sources}=cache;heads.clear();sources.length=0;cache.largestRadius=0;
  for(let i=0;i<p.used;i++){
    if(!p.bound[i]||!(p.mass[i]>0)||(!allBound&&p.supported&&!p.supported[i]))continue;
    cache.largestRadius=Math.max(cache.largestRadius,p.radius[i]);
    const x=p.x[i],y=p.y[i],z=p.z[i],m=p.mass[i];
    const bucket=key(Math.floor(x/pitch),Math.floor(y/pitch),Math.floor(z/pitch));
    next[i]=heads.get(bucket)??-1;heads.set(bucket,i);
    if(!allBound){
      const site=p.site?.[i]??0,group=p.focusOf?.[site]??0;
      const source=sources[group]??={m:0,x:0,y:0,z:0,moment:0};
      source.m+=m;source.x+=m*x;source.y+=m*y;source.z+=m*z;source.moment+=m*(x*x+y*y+z*z);
    }
  }
  for(const g of sources)if(g){
    g.x/=g.m;g.y/=g.m;g.z/=g.m;g.spread=Math.max(.25,g.moment/g.m-g.x*g.x-g.y*g.y-g.z*g.z);
  }
  return cache;
}

function contact(p,cache,i){
  const px=p.x[i],py=p.y[i],pz=p.z[i];
  const reach=p.radius[i]+cache.largestRadius+contactEpsilon;
  const x0=Math.floor((px-reach)/pitch),x1=Math.floor((px+reach)/pitch);
  const y0=Math.floor((py-reach)/pitch),y1=Math.floor((py+reach)/pitch);
  const z0=Math.floor((pz-reach)/pitch),z1=Math.floor((pz+reach)/pitch);
  let nearest=-1,best=Infinity;
  for(let z=z0;z<=z1;z++)for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
    for(let j=cache.heads.get(key(x,y,z))??-1;j>=0;j=cache.next[j]){
      if(i===j)continue;
      const dx=px-p.x[j],dy=py-p.y[j],dz=pz-p.z[j],gap=Math.sqrt(dx*dx+dy*dy+dz*dz)-p.radius[i]-p.radius[j];
      if(gap<=contactEpsilon&&gap<best){nearest=j;best=gap;}
    }
  }
  return nearest;
}

// A contact pair in free space cannot support a colony. Trace dry contacts
// back to the massive component of the original deposit; separate mature
// basins can each supply their own frame of support.
export function updateGrainSupport(p){
  let cache=caches.get(p);
  if(!cache)cache=spatialHash(p,true);
  const n=p.used,basal=p.substrateCount??0;
  if(!cache.parent||cache.parent.length<p.count){
    cache.parent=new Int32Array(p.count);cache.componentMass=new Float64Array(p.count);
    cache.members=new Int32Array(p.count);cache.hasBed=new Uint8Array(p.count);
    cache.contactNext=new Int32Array(p.count);
  }
  if(!p.supported||p.supported.length<p.count)p.supported=new Uint8Array(p.count);
  const parent=cache.parent,mass=cache.componentMass,members=cache.members,hasBed=cache.hasBed;
  const groups=[{heads:new Map(),max:0},{heads:new Map(),max:0}],next=cache.contactNext;
  function root(i){
    while(i!==parent[i]){parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  }
  for(let i=0;i<n;i++){
    parent[i]=i;mass[i]=p.mass[i];members[i]=1;hasBed[i]=Number(i<basal);
    if(!(p.mass[i]>0))continue;
    const px=p.x[i],py=p.y[i],pz=p.z[i],r=p.radius[i];
    for(const group of groups){
      if(!group.max)continue;
      const span=r+group.max+contactEpsilon;
      const x1=Math.floor((px+span)/pitch),y1=Math.floor((py+span)/pitch),z1=Math.floor((pz+span)/pitch);
      for(let z=Math.floor((pz-span)/pitch);z<=z1;z++)for(let y=Math.floor((py-span)/pitch);y<=y1;y++)
        for(let x=Math.floor((px-span)/pitch);x<=x1;x++){
          for(let j=group.heads.get(key(x,y,z))??-1;j>=0;j=next[j]){
            const dx=px-p.x[j],dy=py-p.y[j],dz=pz-p.z[j],reach=r+p.radius[j]+contactEpsilon;
            if(dx*dx+dy*dy+dz*dz>reach*reach)continue;
            let a=root(i),b=root(j);if(a===b)continue;
            if(mass[a]<mass[b]){const k=a;a=b;b=k;}
            parent[b]=a;mass[a]+=mass[b];members[a]+=members[b];hasBed[a]|=hasBed[b];
          }
        }
    }
    const group=groups[r>.65?1:0],bucket=key(Math.floor(px/pitch),Math.floor(py/pitch),Math.floor(pz/pitch));
    next[i]=group.heads.get(bucket)??-1;group.heads.set(bucket,i);group.max=Math.max(group.max,r);
  }
  let largest=-1;
  for(let i=0;i<n;i++)if(parent[i]===i&&hasBed[i]&&members[i]>=4&&(largest<0||mass[i]>mass[largest]))largest=i;
  let supported=0;
  for(let i=0;i<n;i++){
    const r=root(i);
    const carries=largest>=0&&hasBed[r]&&members[r]>=4&&(r===largest||mass[r]>=Math.max(1,mass[largest]*.02));
    p.supported[i]=Number(carries);supported+=Number(carries);
  }
  if(p.stats)p.stats.supportedGrains=supported;
  return p.supported;
}

function applyGravity(p,cache,i,dt){
  const px=p.x[i],py=p.y[i],pz=p.z[i],window=1.7,reach=p.radius[i]+cache.largestRadius+window;
  let ax=0,ay=0,az=0,near=false;
  const x1=Math.floor((px+reach)/pitch),y1=Math.floor((py+reach)/pitch),z1=Math.floor((pz+reach)/pitch);
  for(let z=Math.floor((pz-reach)/pitch);z<=z1;z++)for(let y=Math.floor((py-reach)/pitch);y<=y1;y++)
    for(let x=Math.floor((px-reach)/pitch);x<=x1;x++){
      for(let j=cache.heads.get(key(x,y,z))??-1;j>=0;j=cache.next[j]){
        if(i===j)continue;
        const dx=p.x[j]-px,dy=p.y[j]-py,dz=p.z[j]-pz,d2=dx*dx+dy*dy+dz*dz;
        const outer=p.radius[i]+p.radius[j]+window;
        if(d2>=outer*outer)continue;
        const gap=Math.max(0,Math.sqrt(d2)-p.radius[i]-p.radius[j]);
        const inv=1/Math.sqrt(Math.max(.003,d2+.24*p.radius[j]**2)),taper=1-gap/window;
        const f=.55*p.mass[j]*inv**3*taper*taper;
        ax+=dx*f;ay+=dy*f;az+=dz*f;near=true;
      }
    }
  // Outside the local grain field each distant basin acts through its
  // softened mass moment. Near a wall its resolved solid neighbours dominate.
  if(!near)for(const g of cache.sources)if(g){
    const dx=g.x-px,dy=g.y-py,dz=g.z-pz;
    const f=.55*g.m/(dx*dx+dy*dy+dz*dz+g.spread)**1.5;
    ax+=dx*f;ay+=dy*f;az+=dz*f;
  }
  const scale=dt/Math.max(1,Math.hypot(ax,ay,az)/1.8);
  p.vx[i]+=ax*scale;p.vy[i]+=ay*scale;p.vz[i]+=az*scale;
}

function restOnCarrier(p,cache,i){
  const j=contact(p,cache,i);if(j<0)return;
  const dx=p.x[i]-p.x[j],dy=p.y[i]-p.y[j],dz=p.z[i]-p.z[j],d=Math.hypot(dx,dy,dz);
  if(d<1e-8)return;
  const nx=dx/d,ny=dy/d,nz=dz/d;
  const vx=p.vx[i]-p.vx[j],vy=p.vy[i]-p.vy[j],vz=p.vz[i]-p.vz[j];
  const normal=vx*nx+vy*ny+vz*nz;if(normal>=0)return;
  const x=vx-normal*nx,y=vy-normal*ny,z=vz-normal*nz;
  // Static friction can balance a small slope. On a steeper face it
  // removes only the tangential impulse paid for by the normal reaction.
  const tangent=Math.hypot(x,y,z),mu=.48+.22*(p.conditions?.cohesion??.5);
  const slip=tangent?Math.max(0,1+mu*normal/tangent):0;
  p.vx[i]=p.vx[j]+x*slip;p.vy[i]=p.vy[j]+y*slip;p.vz[i]=p.vz[j]+z*slip;
}

// Symplectic integration is followed by the same swept rigid-sphere contacts
// used for every moving grain. Gravity changes velocity, never position or bond.
export function settleLooseGrains(p,dt,cache=spatialHash(p),first=p.substrateCount??0){
  const drag=Math.exp(-.60*dt);
  for(let i=first;i<p.used;i++){
    if(p.bound[i]&&(p.supported?.[i]??true))continue;
    p.vx[i]*=drag;p.vy[i]*=drag;p.vz[i]*=drag;
    applyGravity(p,cache,i,dt);
    restOnCarrier(p,cache,i);
    p.x[i]+=p.vx[i]*dt;p.y[i]+=p.vy[i]*dt;p.z[i]+=p.vz[i]*dt;
  }
}

// Swept AABBs are hashed into every Cartesian bin they cross. A candidate
// is visited once per free grain even when the path spans many cells. Bounds
// have no seam or privileged axis. Welded pairs retain their contact neck.
const grainScratch=new WeakMap(), collisionPitch=1.65, hashMask=131071;
const hash3=(x,y,z)=>(Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791))&hashMask;
function collisionScratch(p){
  let s=grainScratch.get(p);
  if(!s){
    s={heads:new Int32Array(hashMask+1),items:new Int32Array(p.count*5),next:new Int32Array(p.count*5)};
    grainScratch.set(p,s);
  }
  if(!s.px||s.px.length<p.count){
    s.px=new Float32Array(p.count);s.py=new Float32Array(p.count);s.pz=new Float32Array(p.count);
    s.seen=new Int32Array(p.count);s.box=new Int32Array(6*p.count);
  }
  return s;
}
function rememberPositions(p){
  const s=collisionScratch(p);s.used=p.used;
  s.px.set(p.x.subarray(0,p.used));s.py.set(p.y.subarray(0,p.used));s.pz.set(p.z.subarray(0,p.used));
  // These references survive grain-array growth while new tips are added.
  return {x:s.px,y:s.py,z:s.pz,used:p.used};
}

export function solveGrainContacts(p,dt,previous=null){
  const s=collisionScratch(p),pitch=collisionPitch;
  const {heads,box,seen}=s,count=p.used??p.count;
  const anchored=i=>p.bound[i]&&(p.supported?.[i]??true);
  let collisionCount=0;
  // First pass recovers time of contact. The static pass follows neighbours
  // displaced by that projection, especially a loose grain between two walls.
  for(let pass=0;pass<2;pass++){
    const swept=pass===0 && dt>0 && previous;
    heads.fill(-1);seen.fill(-1,0,count);
    let links=0;
    for(let i=0;i<count;i++){
      if(!(p.mass[i]>0))continue;
      const r=p.radius[i],x=p.x[i],y=p.y[i],z=p.z[i],old=swept && i<previous.used;
      const ox=old?previous.x[i]:x,oy=old?previous.y[i]:y,oz=old?previous.z[i]:z;
      const idx=6*i;
      const x0=box[idx]=Math.floor((Math.min(x,ox)-r)/pitch),x1=box[idx+1]=Math.floor((Math.max(x,ox)+r)/pitch);
      const y0=box[idx+2]=Math.floor((Math.min(y,oy)-r)/pitch),y1=box[idx+3]=Math.floor((Math.max(y,oy)+r)/pitch);
      const z0=box[idx+4]=Math.floor((Math.min(z,oz)-r)/pitch),z1=box[idx+5]=Math.floor((Math.max(z,oz)+r)/pitch);
      const end=links+(x1-x0+1)*(y1-y0+1)*(z1-z0+1);
      if(end>s.items.length){
        const capacity=Math.max(end,s.items.length*2);
        for(const name of ['items','next']){const grown=new Int32Array(capacity);grown.set(s[name]);s[name]=grown;}
      }
      for(let bz=z0;bz<=z1;bz++)for(let by=y0;by<=y1;by++)for(let bx=x0;bx<=x1;bx++){
        const key=hash3(bx,by,bz);s.items[links]=i;s.next[links]=heads[key];heads[key]=links++;
      }
    }
    const items=s.items,next=s.next;
    for(let i=0;i<count;i++){
      if(anchored(i) || !(p.mass[i]>0))continue;
      const idx=i*6;
      for(let z=box[idx+4];z<=box[idx+5];z++)for(let y=box[idx+2];y<=box[idx+3];y++)for(let x=box[idx];x<=box[idx+1];x++){
        for(let l=heads[hash3(x,y,z)];l>=0;l=next[l]){
          const j=items[l];
          if(seen[j]===i || i===j || (!anchored(j) && j<i))continue;
          seen[j]=i;
          const dx=p.x[i]-p.x[j],dy=p.y[i]-p.y[j],dz=p.z[i]-p.z[j],reach=p.radius[i]+p.radius[j];
          const end2=dx*dx+dy*dy+dz*dz;
          let nx=dx,ny=dy,nz=dz,normal2=end2;
          const old=swept && i<previous.used && j<previous.used;
          if(old){
            const ox=previous.x[i]-previous.x[j],oy=previous.y[i]-previous.y[j],oz=previous.z[i]-previous.z[j];
            const vx=dx-ox,vy=dy-oy,vz=dz-oz, vv=vx*vx+vy*vy+vz*vz;
            const dot=ox*vx+oy*vy+oz*vz, c=ox*ox+oy*oy+oz*oz-reach*reach;
            // Relative straight-line trajectory over this solver substep.
            const disc=dot*dot-vv*c;
            if(vv>1e-10 && dot<0 && c>=-1e-7 && disc>=0){
              const hit=(-dot-Math.sqrt(disc))/vv;
              if(hit>=-1e-6 && hit<=1){
                nx=ox+hit*vx;ny=oy+hit*vy;nz=oz+hit*vz;normal2=nx*nx+ny*ny+nz*nz;
              }else if(end2>=reach*reach)continue;
            }else if(end2>=reach*reach)continue;
          }else if(end2>=reach*reach)continue;
          if(normal2<1e-12){
            const axis=(i+j)%3;nx=axis===0?1:0;ny=axis===1?1:0;nz=axis===2?1:0;
          }else{const inv=1/Math.sqrt(normal2);nx*=inv;ny*=inv;nz*=inv;}
          const overlap=reach-(dx*nx+dy*ny+dz*nz);
          if(overlap<1e-7)continue;
          const wi=anchored(j)?1:p.mass[j]/(p.mass[i]+p.mass[j]),wj=1-wi;
          const a=wi*overlap,b=wj*overlap;
          p.x[i]+=nx*a;p.y[i]+=ny*a;p.z[i]+=nz*a;
          if(wj){p.x[j]-=nx*b;p.y[j]-=ny*b;p.z[j]-=nz*b;}
          const closing=(p.vx[i]-p.vx[j])*nx+(p.vy[i]-p.vy[j])*ny+(p.vz[i]-p.vz[j])*nz;
          if(closing<0){
            p.vx[i]-=wi*closing*nx;p.vy[i]-=wi*closing*ny;p.vz[i]-=wi*closing*nz;
            if(wj){p.vx[j]+=wj*closing*nx;p.vy[j]+=wj*closing*ny;p.vz[j]+=wj*closing*nz;}
          }
          collisionCount++;
        }
      }
    }
  }
  if(p.stats)p.stats.solidContacts=(p.stats.solidContacts??0)+collisionCount;
  return collisionCount;
}

// Composition is a subaccount of solid mineral, not an additional mass.
function transportTexture(p,from,to,amount){
  const fines=amount*p.fineMass[from]/p.mass[from];
  p.fineMass[from]-=fines;p.fineMass[to]+=fines;
}

function retention(p,i){
  const m=p.mass[i],f=m>0?p.fineMass[i]/m:0;
  // Silt has a larger internal surface and smaller wettable pores.
  return m*(.022+1.18*f*f);
}

const poreWork=new WeakMap();
function capillaryScratch(p){
  let s=poreWork.get(p);if(!s){s={};poreWork.set(p,s);}
  if(!s.radius || s.radius.length<p.count){
    for(const key of ['radius','texture','capacity','weightedDegree'])s[key]=new Float64Array(p.count);
    s.links=new Int32Array(p.count);
  }
  return s;
}

// A finite coordination number is sufficient for transport. In each patch of
// sediment keep the best contacting throat on either side along each of the
// two bedding directions, plus the real adhesive bond. Contacts can connect
// folded neighbours with completely different atlas addresses.
function rebuildPores(p,s){
  const a=[],b=[],heads=new Map(),pairKeys=new Set(),pitch=1.8,bins=s.links;
  function edge(i,j){
    const tag=Math.min(i,j)*p.used+Math.max(i,j);
    if(pairKeys.has(tag))return;
    pairKeys.add(tag);a.push(i);b.push(j);
  }
  const W=p.deposition.W,score=new Float64Array(4),chosen=new Int32Array(4);
  for(let i=0;i<p.used;i++){
    const x=p.x[i],y=p.y[i],z=p.z[i],k=p.site[i],r=s.radius[i];
    const bx=Math.floor(x/pitch),by=Math.floor(y/pitch),bz=Math.floor(z/pitch);
    const nx=p.bedX[k],ny=p.bedY[k],nz=p.bedZ[k];
    const tx=ny*W[2]-nz*W[1],ty=nz*W[0]-nx*W[2],tz=nx*W[1]-ny*W[0];
    const tt=Math.hypot(tx,ty,tz)||1;
    chosen.fill(-1);score.fill(-Infinity);
    for(let dz=-1;dz<=1;dz++)for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      let j=heads.get(key(bx+dx,by+dy,bz+dz))??-1;
      for(;j>=0;j=bins[j]){
        const vx=p.x[j]-x,vy=p.y[j]-y,vz=p.z[j]-z,d2=vx*vx+vy*vy+vz*vz,span=r+s.radius[j];
        if(d2>span*span+1e-8 || d2<1e-10)continue;
        const cross=(vx*tx+vy*ty+vz*tz)/tt,along=vx*W[0]+vy*W[1]+vz*W[2];
        const sector=Math.abs(cross)>Math.abs(along)?(cross>0?0:1):(along>0?2:3);
        // Prefer a broad throat in or near the bedding plane, rather than a
        // contact normal to a laminated bed or a nearly coincident centre.
        const dist=Math.sqrt(d2),tangent=Math.max(Math.abs(cross),Math.abs(along))/dist;
        const affinity=1-Math.abs(s.texture[i]-s.texture[j]);
        const rank=tangent*(.45+.55*affinity)*Math.min(s.radius[i],s.radius[j]) / (1+.6*Math.abs(span-dist));
        if(rank>score[sector]){score[sector]=rank;chosen[sector]=j;}
      }
    }
    for(const j of chosen)if(j>=0)edge(i,j);
    const bond=p.bond[i];
    if(bond>=0)edge(i,bond);
    const h=key(bx,by,bz);bins[i]=heads.get(h)??-1;heads.set(h,i);
  }
  for(const [i,j] of p.crossBonds??[])edge(i,j);
  p.menisci={a:Int32Array.from(a),b:Int32Array.from(b),volume:new Float32Array(a.length),count:a.length,used:p.used};
}

// Each reported meniscus is a subset of the water already accounted to its
// two carriers. Flow is driven by capillary filling pressure. No spatial
// height or camera direction enters this calculation.
export function advanceCapillaries(p,dt,rebuild=false){
  if(!(dt>0))return;
  const s=capillaryScratch(p),n=p.used,c=p.conditions;
  for(let i=0;i<n;i++){
    const m=p.mass[i],f=m>0?p.fineMass[i]/m:0;
    s.texture[i]=f;s.capacity[i]=Math.max(1e-10,retention(p,i));
    s.radius[i]=p.water[i]>0?Math.cbrt((m+p.water[i])/sphereVolume):p.radius[i];
    s.weightedDegree[i]=0;p.film[i]=0;
    const k=p.site[i];p.wetX[i]=.45*p.bedX[k];p.wetY[i]=.45*p.bedY[k];p.wetZ[i]=.45*p.bedZ[k];
  }
  if(rebuild || !p.menisci || n-p.menisci.used>300)rebuildPores(p,s);
  const g=p.menisci,{a,b,volume,count}=g;
  let transferred=0,sorted=0;
  for(let edge=0;edge<count;edge++){
    const i=a[edge],j=b[edge],dx=p.x[j]-p.x[i],dy=p.y[j]-p.y[i],dz=p.z[j]-p.z[i];
    const d2=dx*dx+dy*dy+dz*dz,r=s.radius[i]+s.radius[j];
    volume[edge]=0;
    if(d2>r*r+1e-8 || d2<1e-12 || p.water[i]+p.water[j]<=0)continue;
    const fi=s.texture[i],fj=s.texture[j],ci=s.capacity[i],cj=s.capacity[j];
    const alignment=1-Math.abs(fi-fj),throat=.10+.90*alignment*alignment;
    const pressure=p.water[i]/ci-p.water[j]/cj;
    const requested=pressure*(ci*cj/(ci+cj))*(1-Math.exp(-dt*(.40+1.55*throat)));
    const flux=Math.min(p.water[i],Math.max(-p.water[j],requested));
    p.water[i]-=flux;p.water[j]+=flux;transferred+=Math.abs(flux);
    // Flow can dislodge a fine inclusion from an upstream coarse matrix.
    // Deposition in a better sieve replaces exactly as much coarse material
    // in the opposite direction, conserving both components and both volumes.
    if(flux!==0){
      const from=flux>0?i:j,to=flux>0?j:i;
      const filtering=Math.max(0,s.texture[to]-s.texture[from]);
      const fine=Math.min(p.fineMass[from],Math.max(0,p.mass[to]-p.fineMass[to]),.11*filtering*Math.abs(flux));
      p.fineMass[from]-=fine;p.fineMass[to]+=fine;sorted+=fine;
    }
    const wet=Math.min(1,p.water[i]/(.008+p.mass[i]*.05),p.water[j]/(.008+p.mass[j]*.05));
    const weight=Math.min(p.radius[i],p.radius[j])*wet*(.045+Math.sqrt(fi*fj))*throat;
    if(weight<=1e-8)continue;
    volume[edge]=weight;s.weightedDegree[i]+=weight;s.weightedDegree[j]+=weight;
    const d=Math.sqrt(d2),m=weight/d;
    p.wetX[i]+=m*dx;p.wetY[i]+=m*dy;p.wetZ[i]+=m*dz;
    p.wetX[j]-=m*dx;p.wetY[j]-=m*dy;p.wetZ[j]-=m*dz;
  }
  for(let i=0;i<n;i++){
    const f=s.texture[i];
    // Internal storage and the outer film draw on the very same water pool.
    p.film[i]=Math.min(p.water[i],s.capacity[i])*(.30+.68*f);
    s.radius[i]=p.water[i]>0?Math.cbrt((p.mass[i]+p.water[i])/sphereVolume):p.radius[i];
    const d=Math.hypot(p.wetX[i],p.wetY[i],p.wetZ[i])||1;
    p.wetX[i]/=d;p.wetY[i]/=d;p.wetZ[i]/=d;
  }
  let shared=0,links=0;
  for(let e=0;e<count;e++){
    const weight=volume[e];if(!weight)continue;
    const i=a[e],j=b[e],span=s.radius[i]+s.radius[j];
    const dx=p.x[i]-p.x[j],dy=p.y[i]-p.y[j],dz=p.z[i]-p.z[j];
    if(dx*dx+dy*dy+dz*dz>span*span+1e-8){volume[e]=0;continue;}
    // Each end can lend at most its own film divided among its contacts.
    const v=1.6*weight*Math.min(p.film[i]/s.weightedDegree[i],p.film[j]/s.weightedDegree[j]);
    volume[e]=v;shared+=v;links++;
  }
  p.stats.capillaryTransfer+=transferred;p.stats.sortedFines+=sorted;
  p.stats.meniscusWater=shared;p.stats.wetLinks=links;
}

// A grazer can drink between two granular substeps. A film or liquid neck
// cannot continue displaying the portion already consumed from its carrier.
function reconcileFilms(p){
  const g=p.menisci;if(!g)return;
  const s=capillaryScratch(p);
  for(let i=0;i<p.used;i++){
    const old=p.film[i],now=Math.min(old,p.water[i]);
    s.weightedDegree[i]=old?now/old:1;p.film[i]=now;
    s.radius[i]=p.water[i]>0?Math.cbrt((p.mass[i]+p.water[i])/sphereVolume):p.radius[i];
  }
  let water=0,links=0;
  for(let e=0;e<g.count;e++){
    const vol=g.volume[e];if(!vol)continue;
    const i=g.a[e],j=g.b[e],r=s.radius[i]+s.radius[j];
    const x=p.x[i]-p.x[j],y=p.y[i]-p.y[j],z=p.z[i]-p.z[j];
    const amount=x*x+y*y+z*z>r*r+1e-8?0:vol*Math.min(s.weightedDegree[i],s.weightedDegree[j]);
    g.volume[e]=amount;water+=amount;if(amount>0)links++;
  }
  p.stats.meniscusWater=water;p.stats.wetLinks=links;
}

function seat(p,i,j){
  let dx=p.x[i]-p.x[j],dy=p.y[i]-p.y[j],dz=p.z[i]-p.z[j];
  const d=Math.hypot(dx,dy,dz),r=p.radius[i]+p.radius[j];
  if(d>r+contactEpsilon)return;
  if(d<1e-6){dx=points[p.site[j]][0];dy=points[p.site[j]][1];dz=points[p.site[j]][2];}
  const separation=d+Math.min(Math.max(0,r-d),.12*Math.min(p.radius[i],p.radius[j]));
  const scale=separation/(d<1e-6?1:d);
  p.x[i]=p.x[j]+dx*scale;p.y[i]=p.y[j]+dy*scale;p.z[i]=p.z[j]+dz*scale;p.rest[i]=separation;
}

export function advanceParticles(w,dt) {
  const p=w.particles;if(!p || !(dt>0))return;
  // Metabolic work is integrated at the ecology rate; geometry is relaxed in
  // finite 0.5-second batches. A dormant world has no perpetual noise source.
  for(const a of w.animals){
    if(a.type!=='plant'||!(a.energy>0&&a.uptake>0))continue;
    const q=a.supportGrain;
    if(!(q>=0&&p.mass[q]>0))continue;
    const k=rootExchangeSite(p,q);
    if(k>=0){p.activity[k]+=a.uptake;continue;}
    const work=p.parcelWork??=new Map();
    const parcel=work.get(q)??{amount:0,owner:a.id};
    parcel.amount+=a.uptake;parcel.owner=a.id;work.set(q,parcel);
  }
  p.clock+=dt;let previous;
  while(p.clock>=.5-1e-10){
    p.clock-=.5;p.pass++;
    previous=evolveDeposit(w);
  }
  if(!previous)reconcileFilms(p);
  return previous;
}

function evolveDeposit(w){
  const p=w.particles,c=p.conditions,cache=spatialHash(p);
  const previous=rememberPositions(p);
  const owners=cache.roots;owners.fill(-1);
  for(const a of w.animals)if(a.type==='plant'&&a.energy>0){
    const k=rootExchangeSite(p,a.supportGrain);
    if(k>=0)owners[k]=a.id;
  }
  relaxSubstrate(w,cache);
  propagateRoots(w,owners);
  for(let i=0;i<p.used;i++){
    const k=p.site[i],q=p.bond[i],parcel=p.parcelWork?.get(i);
    const local=p.activity[k]>0&&materialContact(p,i,k)?p.activity[k]:0;
    const fuel=local+(parcel?.amount??0);
    if(i<size){
      // Wetting and drying exchange actual volumes with local runoff or air/sea.
      const capacity=retention(p,i)*c.moisture;
      const absorb=Math.min(w.surfaceWater[k],Math.max(0,capacity-p.water[i])*.28);
      w.surfaceWater[k]-=absorb;p.water[i]+=absorb;
      const evap=Math.min(p.water[i],p.water[i]*.0018*w.sun[k]*(1-c.moisture));
      p.water[i]-=evap;w.freeWater+=evap;
      p.stats.waterExchange+=absorb+evap;
      continue;
    }
    if(p.bound[i]&&(p.supported?.[i]??true)){
      if(p.kind[i]===2 && q>=0 && p.bound[q] && length(p,i,q)<=p.radius[i]+p.radius[q]+contactEpsilon){
        seat(p,i,q);
        continue;
      }
      const wet=unit(p.water[i]/Math.max(.00001,.48*p.mass[i]));
      const gap=q>=0?length(p,i,q):Infinity;
      const failureRate=(.017*w.riverFlux[k]+.013*w.sun[k]*wet*(1-wet)+.001*fuel)*(1-c.cohesion)*(.35+1/(1+20*fuel));
      if(q<0 || !p.bound[q] || gap>p.radius[i]+p.radius[q]+contactEpsilon || randomUnit(p)<failureRate){
        p.bond[i]=-1;p.bound[i]=0;p.stats.broken++;
        const n=points[k],kick=.016+.09*w.riverFlux[k];
        p.vx[i]=n[0]*kick;p.vy[i]=n[1]*kick;p.vz[i]=n[2]*kick;
        logEvent(w,'rupture',i,q>=0?q:k,p.mass[i],{reason:gap>p.radius[i]+p.radius[q]+contactEpsilon?'strain':'drying/runoff'});
      }else{
        seat(p,i,q);
        // Active producers cement mineral from the touching donor into peripheral
        // grains. Volume becomes radius via the unit-density sphere equation.
        if(fuel>.0001 && p.mass[q]>.012&&materialContact(p,i,q)){
          const m=Math.min(.14*p.mass[q],.36*fuel,.13);
          transportTexture(p,q,i,m);
          p.mass[q]-=m;p.mass[i]+=m;
          p.radius[q]=Math.cbrt(p.mass[q]/sphereVolume);p.radius[i]=Math.cbrt(p.mass[i]/sphereVolume);
          const work=m/.36,take=Math.min(work,local);
          p.activity[k]-=take;if(parcel)parcel.amount-=work-take;
          p.stats.erodedMass+=m;p.stats.accretedMass+=m;
          logEvent(w,'accretion',i,q,m,{donorGrain:q,receiverGrain:i,producer:parcel?.owner??owners[k],sourceSite:p.site[q],targetSite:k});
        }
      }
      continue;
    }
    const donor=p.origin[i],active=owners[donor]>=0;
    // Adsorption towards the local root's growing tip is finite-range. Mobile
    // grains outside that catchment coast and damp; they cannot teleport.
    const tip=p.bound[p.tip[donor]]?p.tip[donor]:donor;
    const dx=p.x[tip]-p.x[i],dy=p.y[tip]-p.y[i],dz=p.z[tip]-p.z[i],d=Math.hypot(dx,dy,dz);
    const pull=d<2.8 && d>.001 ? (.018*c.moisture + (active?.32:0)*Math.min(.4,p.activity[donor]))/d : 0;
    p.vx[i]+=dx*pull;p.vy[i]+=dy*pull;p.vz[i]+=dz*pull;
  }
  settleLooseGrains(p,.5,cache);
  solveGrainContacts(p,.5,previous);
  spatialHash(p);
  for(let i=size;i<p.used;i++){
    if(p.bound[i]&&(p.supported?.[i]??true))continue;
    const j=contact(p,cache,i);
    if(j<0)continue;
    const donor=p.origin[i],h=p.site[j], affinity=.025+.47*c.cohesion+.15*unit(p.water[j]/Math.max(.001,p.mass[j]))+.43*Math.min(1,8*p.activity[h]);
    if(randomUnit(p)>=affinity)continue;
    p.bound[i]=1;p.bond[i]=j;p.site[i]=h;p.tip[h]=i;p.rest[i]=length(p,i,j);
    p.stats.captured++;p.stats.capturedMass+=p.mass[i];
    logEvent(w,'capture',i,j,p.mass[i],{producer:owners[h],donorGrain:i,receiverGrain:j,sourceSite:donor,targetSite:h});
  }
  if(p.crossBonds?.length){
    p.crossBonds=p.crossBonds.filter(([i,j])=>{
      if(p.bound[i] && p.bound[j] && length(p,i,j)<=p.radius[i]+p.radius[j]+.035*Math.min(p.radius[i],p.radius[j])+contactEpsilon)return true;
      p.sealed[p.site[i]]=0;p.stats.bridgeBreaks=(p.stats.bridgeBreaks??0)+1;
      logEvent(w,'bridge rupture',i,j,p.mass[i],{reason:'endpoints separated'});return false;
    });
  }
  updateGrainSupport(p);
  advanceCapillaries(p,.5,p.pass%4===0);
  p.stats.poreSoluteTransfer=(p.stats.poreSoluteTransfer??0)+diffusePoreFood(w,.5);
  if(p.pass%4===0)surfaceFrames(p);
  for(let k=0;k<size;k++)p.activity[k]*=.72;
  if(p.parcelWork)for(const [i,parcel] of p.parcelWork){
    parcel.amount*=.72;if(parcel.amount<.00001)p.parcelWork.delete(i);
  }
  p.revision++;
  return previous;
}

// Substrate centres move as massive parcels. Coherent contraction in a wet seam
// follows local water potential; an unsupported dry edge instead opens under
// mining and recoil. There is no global vertical force. Re-settled material
// can return to the network. The geodesic address follows its own parcel.
function relaxSubstrate(w,cache) {
  const p=w.particles,c=p.conditions;
  for(let k=0;k<size;k++){
    const n=points[k],wet=unit(p.water[k]/Math.max(.001,.34*p.mass[k])), activity=p.activity[k];
    const radius=p.radius[k],previous=p.bond[k];
    if(p.supported&&!p.supported[k])applyGravity(p,cache,k,.5);
    let ax=0,ay=0,az=0,contacts=0,nearest=-1,nearestGap=Infinity,work=activity;
    for(const j of neighbors[k]){
      const dx=p.x[j]-p.x[k],dy=p.y[j]-p.y[k],dz=p.z[j]-p.z[k];
      const d=Math.hypot(dx,dy,dz),radii=radius+p.radius[j];
      const welded=previous===j||p.bond[j]===k;
      if(d<.00001 || d>radii+(welded?.035*Math.min(radius,p.radius[j]):contactEpsilon))continue;
      work+=.42*p.activity[j];
      if(d<=radii+contactEpsilon && d<nearestGap && j<k){nearest=j;nearestGap=d;}
      const stress=(d-.98*radii)/d;
      const weight=p.mass[j]/Math.max(.001,p.mass[j]+p.mass[k]);
      const force=.42*stress*weight*(stress>0?c.cohesion*(.24+.76*wet):1);
      ax+=dx*force;ay+=dy*force;az+=dz*force;contacts++;
    }
    const contactBefore=previous>=0;
    if(previous>=0 && length(p,k,previous)>radius+p.radius[previous]+.035*Math.min(radius,p.radius[previous])+contactEpsilon){
      p.bond[k]=-1;p.bound[k]=0;p.stats.broken++;
      logEvent(w,'rupture',k,previous,p.mass[k],{reason:'substrate strain'});
    }
    if(!p.bound[k] && nearest>=0 && randomUnit(p)<.12+.6*c.cohesion){
      p.bond[k]=nearest;p.bound[k]=1;p.stats.captured++;p.stats.capturedMass+=p.mass[k];
      logEvent(w,'capture',k,nearest,p.mass[k],{reason:'substrate collision'});
    }
    const susceptibility=1/(1+5*p.mass[k]);
    if(!contacts || !p.bound[k]){
      p.bound[k]=0;
      // Fragments released by mining/runoff retain a finite impulse, not
      // permanent agitation. Unworked and dry isolated grains settle inert.
      const impulse=Math.min(.09,.18*activity+.3*w.riverFlux[k]);
      ax+=n[0]*impulse;ay+=n[1]*impulse;az+=n[2]*impulse;
    }else if(!contactBefore && nearest>=0){p.bond[k]=nearest;}
    // Uptake and capillary pressure contract a porous bed inward. Neighbouring
    // parcels resist via their own contact forces; mineral stays in the bed
    // until removed by a growing root below.
    const strain=Math.min(.80,4.2*work)*(.48+wet)*(.47+.80*susceptibility);
    const nucleus=p.nuclei[p.focusOf[k]];
    const dx=p.x[k]-nucleus.x,dy=p.y[k]-nucleus.y,dz=p.z[k]-nucleus.z,d=Math.hypot(dx,dy,dz)||1;
    const compression=strain*Math.min(1,d/2.5);
    // Capillary compaction shears coherent laminae in their easier, in-plane
    // direction. It does not drag every part of a folded wall to a single
    // centre. Broken and worked grains remain free to cross the old front.
    const keep=p.bound[k]?c.cohesion*.95:0;
    const along=(dx*p.bedX[k]+dy*p.bedY[k]+dz*p.bedZ[k])*keep;
    ax-=compression*(dx-along*p.bedX[k])/d;
    ay-=compression*(dy-along*p.bedY[k])/d;
    az-=compression*(dz-along*p.bedZ[k])/d;
    const friction=p.bound[k]?.74:.88;
    p.vx[k]=Math.max(-.82,Math.min(.82,friction*p.vx[k]+ax/Math.max(1,contacts*.5)));
    p.vy[k]=Math.max(-.82,Math.min(.82,friction*p.vy[k]+ay/Math.max(1,contacts*.5)));
    p.vz[k]=Math.max(-.82,Math.min(.82,friction*p.vz[k]+az/Math.max(1,contacts*.5)));
    p.x[k]+=.5*p.vx[k];p.y[k]+=.5*p.vy[k];p.z[k]+=.5*p.vz[k];
  }
}

function allocateGrain(p){
  if(p.used===p.count){
    // Resolution storage grows only after a real source volume has been
    // identified. Every new deposit requires at least .045 units of mineral.
    const capacity=p.count+Math.ceil(p.count/3);
    for(const key of ['kind','transported','site','origin','bond','bound','x','y','z','radius','vx','vy','vz','rest','mass','water','fineMass','film','wetX','wetY','wetZ']){
      const current=p[key],grown=new current.constructor(capacity);
      if(key==='bond')grown.fill(-1);
      grown.set(current);p[key]=grown;
    }
    p.count=capacity;
  }
  return p.used++;
}

function propagateRoots(w, owners){
  const p=w.particles, c=p.conditions;
  for(let k=0;k<size;k++){
    if(owners[k]<0 || p.activity[k]<=.00001)continue;
    p.bedwork[k]=Math.min(2.5,p.bedwork[k]+p.activity[k]*.92);
    if(p.bedwork[k]<.08 || p.sealed[k])continue;
    let parent=p.rootTip[k];
    if(!p.bound[parent])parent=k;
    if(!p.bound[parent])continue;
    // In a competitive bed the better fed tips advance first. This leaves
    // local shadows in the intact substrate and prevents uniform radial growth.
    if(parent===k && neighbors[k].some(j=>p.bedwork[j]>1.14*p.bedwork[k]))continue;
    let donor=k;
    for(const j of neighbors[k]){
      if(p.mass[j]>p.mass[donor] && p.bound[j] && materialContact(p,k,j))donor=j;
    }
    const mass=Math.min(.58,p.bedwork[k]*1.7,.30*Math.max(0,p.mass[donor]-.012));
    if(mass<.045)continue;
    // Follow an unbroken support path from this root to the growing tip.
    // If a former connection tore, restart locally instead of moving material
    // across the gap. A lateral bud can descend from an existing junction.
    if(parent!==k && randomUnit(p)<.12 && p.bond[parent]>=size)parent=p.bond[parent];
    let link=parent, hops=0;
    for(;link!==k && hops<40;hops++){
      const next=p.bond[link];
      if(next<0 || !p.bound[link] || !materialContact(p,link,next))break;
      link=next;
    }
    if(link!==k){p.rootTip[k]=k;continue;}
    const i=allocateGrain(p),rad=Math.cbrt(mass/sphereVolume);
    const prev=p.bond[parent];
    let dx,dy,dz;
    if(parent!==k && prev>=0){
      dx=p.x[parent]-p.x[prev];dy=p.y[parent]-p.y[prev];dz=p.z[parent]-p.z[prev];
    }else{
      const center=p.nuclei.reduce((best,n)=>{
        const d=(p.x[k]-n.x)**2+(p.y[k]-n.y)**2+(p.z[k]-n.z)**2;
        return d<best.d?{d,n}:best;
      },{d:Infinity}).n;
      dx=p.x[k]-center.x;dy=p.y[k]-center.y;dz=p.z[k]-center.z;
    }
    const norm=Math.hypot(dx,dy,dz)||1;
    dx=dx/norm+.48*(randomUnit(p)-.5);dy=dy/norm+.48*(randomUnit(p)-.5);dz=dz/norm+.48*(randomUnit(p)-.5);
    // Directed growth favours nearby wet tips on different roots. They join
    // only when the new mineral actually intersects the other tip in 3D.
    let target=-1,nearest=Infinity;
    for(const j of neighbors[k]){
      const tip=p.rootTip[j];if(j===k||tip===j||!p.bound[tip])continue;
      const gap=length(p,parent,tip);
      if(gap<nearest && gap<4 && gap>.01){target=tip;nearest=gap;}
    }
    if(target>=0){
      const attraction=(.17+.67*c.moisture)*Math.min(1,2.4/nearest);
      dx+=(p.x[target]-p.x[parent])*attraction/nearest;
      dy+=(p.y[target]-p.y[parent])*attraction/nearest;
      dz+=(p.z[target]-p.z[parent])*attraction/nearest;
    }
    transportTexture(p,donor,i,mass);
    p.mass[donor]-=mass;p.radius[donor]=Math.cbrt(p.mass[donor]/sphereVolume);
    p.mass[i]=mass;p.radius[i]=rad;p.site[i]=k;p.origin[i]=donor;p.kind[i]=2;p.bound[i]=1;p.bond[i]=parent;
    if(p.supported)p.supported[i]=p.supported[parent];
    const separation=.95*(p.radius[parent]+rad),mult=separation/(Math.hypot(dx,dy,dz)||1);
    p.x[i]=p.x[parent]+dx*mult;p.y[i]=p.y[parent]+dy*mult;p.z[i]=p.z[parent]+dz*mult;p.rest[i]=separation;
    const wet=Math.min(p.water[donor],mass*p.water[donor]/Math.max(.001,p.mass[donor]+mass));
    p.water[donor]-=wet;p.water[i]=wet;
    p.rootTip[k]=i;p.bedwork[k]-=mass/1.7;p.stats.sprouted++;p.stats.budMass+=mass;
    p.stats.erodedMass+=mass;p.stats.accretedMass+=mass;p.stats.excavated+=mass;
    p.transported[i]=mass;
    logEvent(w,'sprout',i,parent,mass,{donorGrain:donor,receiverGrain:i,producer:owners[k],sourceSite:donor,targetSite:k,hops});
    if(target>=0 && length(p,i,target)<1.02*(rad+p.radius[target])){
      p.sealed[k]=1;p.stats.bridges++;
      (p.crossBonds??=[]).push([i,target]);
      logEvent(w,'bridge',i,target,mass,{donorGrain:donor,receiverGrain:i,producer:owners[k],sourceSite:donor,targetSite:p.site[target],hops});
    }
  }
}
