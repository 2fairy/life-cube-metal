import {cellRadius} from './body.js';
import {groundSurfaceIndex,nearestGroundSurface} from './volume-contacts.js?v=sediment-2';
import {traceTransfer} from './material-trace.js';

// Each unit of dry polymer occupies 1/8 world volume. Hydration is paid
// separately, from the film of a grain actually touching a secreting cell.
const density=8, tau=2*Math.PI;
const volume=x=>x.mass/density+x.water;
const radius=x=>Math.cbrt(volume(x)*3/(4*Math.PI));
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const key=(x,y,z)=>x+2048*(y+2048*z);
function bins(){
  const map=new Map(),pitch=.64;
  return {max:0,add(c,r){
    const k=key(Math.floor(c.x/pitch),Math.floor(c.y/pitch),Math.floor(c.z/pitch));
    if(!map.has(k))map.set(k,[]);map.get(k).push(c);this.max=Math.max(this.max,r);
  },visit(c,reach,fn){
    const r=reach+this.max;
    for(let i=Math.floor((c.x-r)/pitch);i<=Math.floor((c.x+r)/pitch);i++)
      for(let j=Math.floor((c.y-r)/pitch);j<=Math.floor((c.y+r)/pitch);j++)
        for(let k=Math.floor((c.z-r)/pitch);k<=Math.floor((c.z+r)/pitch);k++){
          const list=map.get(key(i,j,k));if(list)for(const v of list)fn(v);
        }
  }};
}
function event(g,kind,w,details){
  if(g.events.length===96)g.events.shift();
  g.events.push({time:w.time,kind,...details});
}
function cellIndex(w){
  const grid=bins(),cells=[],byId=new Map();
  for(const body of w.animals){
    const parts=[],r=cellRadius(body);
    for(const [part,position] of (body.bodyPose??[]).entries()){
      if(!position)continue;
      const c={...position,r,part,body};
      grid.add(c,r);parts[part]=c;cells.push(c);
    }
    byId.set(body.id,parts);
  }
  return {grid,cells,byId};
}
function sourceFilm(c,p){
  const q=c.body.supportGrain;
  if(!(q>=0&&p.water[q]>.0001&&p.mass[q]>0))return -1;
  const wetRadius=Math.cbrt(p.radius[q]**3+3*p.water[q]/(4*Math.PI));
  return Math.hypot(p.x[q]-c.x,p.y[q]-c.y,p.z[q]-c.z)<=c.r+wetRadius+.001?q:-1;
}
function placeOnCell(b,c){
  const r=c.r+b.radius;b.x=c.x+b.nx*r;b.y=c.y+b.ny*r;b.z=c.z+b.nz*r;
}
function follow(b,frames,terrain,dt){
  const c=frames.byId.get(b.ownerId)?.[b.cell];
  if(c&&b.attached){
    const point={...b};placeOnCell(point,c);
    if(dist(point,b)<Math.max(.08,c.r*.8)){
      const obstacle=nearestGroundSurface(terrain,{...point,r:b.radius},.001,true);
      if(!obstacle||obstacle.gap>=-.003){Object.assign(b,{x:point.x,y:point.y,z:point.z});return;}
    }
    b.attached=false;
  }
  // An abandoned drop lands on the closest mineral. A distant void cannot
  // fabricate a soil address or a new biological anchor.
  b.attached=false;
  const wall=nearestGroundSurface(terrain,{...b,r:b.radius},1.6,true);
  if(!wall)return;
  const d=wall.distance||1,travel=Math.min(.38*dt,wall.gap);
  b.x+=(wall.x-b.x)*travel/d;b.y+=(wall.y-b.y)*travel/d;b.z+=(wall.z-b.z)*travel/d;
  if(wall.gap<.012){b.grain=wall.id;}
}
function ringPoint(a,b,r,phase){
  const d=dist(a,b);if(d<1e-8)return;
  const nx=(b.x-a.x)/d,ny=(b.y-a.y)/d,nz=(b.z-a.z)/d;
  const ra=a.r+r,rb=b.r+r,h=(d*d+ra*ra-rb*rb)/(2*d);
  if(Math.abs(h)>=ra)return;
  const side=Math.sqrt(ra*ra-h*h);
  const ax=Math.abs(ny)>.85?1:0,ay=1-ax;
  let ux=-nz*ay,uy=nz*ax,uz=nx*ay-ny*ax;
  const l=Math.hypot(ux,uy,uz);ux/=l;uy/=l;uz/=l;
  const u=Math.cos(phase)*side,v=Math.sin(phase)*side;
  return {x:a.x+nx*h+ux*u+(ny*uz-nz*uy)*v,
    y:a.y+ny*h+uy*u+(nz*ux-nx*uz)*v,z:a.z+nz*h+uz*u+(nx*uy-ny*ux)*v};
}
function secrete(w,g,frames,terrain,dt){
  const drops=bins(),coverage=new Map();
  for(const bead of g.beads){drops.add(bead,bead.radius);coverage.set(bead.ownerId,(coverage.get(bead.ownerId)??0)+volume(bead));}
  for(const a of frames.cells){
    const b=a.body,available=b.energy-(b.type==='plant'?3.45:3.0);
    if(available<=.012)continue;
    const reserve=(coverage.get(b.id)??0)/(4*Math.PI*a.r*a.r*b.cells*.10);
    if(reserve>=1)continue;
    const contacts=[];
    frames.grid.visit(a,a.r+.0015,c=>{
      if(c===a)return;
      const gap=dist(a,c)-a.r-c.r;
      if(gap<=.0015&&gap>=-.20*Math.min(a.r,c.r))contacts.push(c);
    });
    if(!contacts.length)continue;
    const q0=sourceFilm(a,w.particles);
    const mate=contacts[(b.gelSecrets??0)%contacts.length];
    const q=q0>=0?q0:sourceFilm(mate,w.particles);
    if(q<0)continue;
    // Surplus controls secretion while reproductive reserves stay in the cell.
    const film=w.particles.water[q],adhesion=b.genes.adhesion??.5;
    const mass=Math.min(.040,available*.15,dt*(.036+.066*adhesion)*Math.min(1,available)*(1-reserve));
    const water=Math.min(film*.035,mass*.52);
    if(mass<.002||water<mass*.048)continue;
    const r=radius({mass,water}),phase=tau*((b.id*.618034+mate.body.id*.317+(b.gelSecrets??0)*.381966)%1);
    let point=null,best=-Infinity;
    for(let trial=0;trial<8;trial++){
      const v=ringPoint(a,mate,r,phase+trial*tau/8);if(!v)continue;
      const wall=nearestGroundSurface(terrain,{...v,r},.001,true);if(wall&&wall.gap<-.002)continue;
      let blocked=false;
      frames.grid.visit(v,r,c=>{if(c!==a&&c!==mate&&dist(v,c)<r+c.r-.002)blocked=true;});
      if(blocked)continue;
      let nearest=Infinity;
      drops.visit(v,r,d=>{nearest=Math.min(nearest,dist(v,d)/(r+d.radius));});
      // Available wet perimeter next to deposited polymer has lower surface
      // energy. A crowded interior fills existing drops before moving outward.
      const score=Number.isFinite(nearest)?-Math.abs(nearest-.90):-2;
      if(score>best){point=v;best=score;}
    }
    if(!point)continue;
    const id=++g.serial,site=w.particles.site[q],pigment=b.pigment??0;
    const bead={id,...point,radius:r,mass,water,ownerId:b.id,cell:a.part,site,grain:q,
      family:b.lineageId,pigment,pigmentShift:b.pigmentShift??0,bornAt:w.time,clump:id,
      attached:true,nx:(point.x-a.x)/(a.r+r),ny:(point.y-a.y)/(a.r+r),nz:(point.z-a.z)/(a.r+r),
      builders:{[b.id]:mass},pigments:{[pigment]:mass}};
    traceTransfer(w,'energy:'+b.id,'gel:'+id,mass,b.energy,'gel_secretion',site,b.id);
    b.energy-=mass;w.particles.water[q]-=water;b.gelSecrets=(b.gelSecrets??0)+1;
    g.invested+=mass;g.beads.push(bead);drops.add(bead,r);
    coverage.set(b.id,(coverage.get(b.id)??0)+volume(bead));
    event(g,'secretion',w,{id,builder:b.id,mate:mate.body.id,cell:a.part,mateCell:mate.part,mass,water,site});
  }
}
function release(w,g,item,mass,water){
  if(mass<=0)return;
  w.detritus[item.site]+=mass;g.returned+=mass;
  if(w.particles.mass[item.grain]>0)w.particles.water[item.grain]+=water;else w.freeWater+=water;
  traceTransfer(w,'gel:'+item.id,'detritus:'+item.site,mass,item.mass,'gel_decay',item.site);
}
function removeFraction(b,f){
  const part={mass:b.mass*f,water:b.water*f,builders:{},pigments:{}};
  b.mass-=part.mass;b.water-=part.water;
  for(const field of ['builders','pigments'])for(const id in b[field]){
    part[field][id]=b[field][id]*f;b[field][id]-=part[field][id];
  }
  b.radius=radius(b);return part;
}
function addHistory(map,other){
  for(const id in other)map[id]=(map[id]??0)+other[id];
}
function neckShape(n,a,b){
  const d=dist(a,b)||1,nx=(b.x-a.x)/d,ny=(b.y-a.y)/d,nz=(b.z-a.z)/d;
  const inset=Math.min(.77,d/(a.radius+b.radius)*.80),ra=a.radius*inset,rb=b.radius*inset;
  n.from={x:a.x+nx*ra,y:a.y+ny*ra,z:a.z+nz*ra};
  n.to={x:b.x-nx*rb,y:b.y-ny*rb,z:b.z-nz*rb};
  n.radius=Math.sqrt(volume(n)/(Math.PI*Math.max(.001,d-ra-rb)));
}
// A hydrated neck resists separation. A bead fixed to a membrane can slip
// along that membrane. A blocked endpoint passes its load to its support.
function relaxNecks(g,byId,frames,terrain,dt){
  const displacements=new Map();
  function add(b,dx,dy,dz,k){
    const v=displacements.get(b)??[0,0,0,0];
    v[0]+=dx*k;v[1]+=dy*k;v[2]+=dz*k;v[3]++;
    displacements.set(b,v);
  }
  for(const n of g.necks){
    const a=byId.get(n.a),b=byId.get(n.b),d=dist(a,b);
    n.rest??=d;
    const stretch=d-n.rest;
    if(stretch<=.006*Math.min(a.radius,b.radius))continue;
    const gain=Math.min(.40,1.6*dt)*Math.min(1,8*n.radius/(a.radius+b.radius));
    const dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,total=volume(a)+volume(b);
    const k=stretch*gain/(d*total);
    add(a,dx,dy,dz,k*volume(b));add(b,dx,dy,dz,-k*volume(a));
  }
  let moved=0;
  for(const [b,v] of displacements){
    const k=Math.min(1/v[3],.09*b.radius/(Math.hypot(v[0],v[1],v[2])||1));
    const q={x:b.x+k*v[0],y:b.y+k*v[1],z:b.z+k*v[2],r:b.radius};
    const c=b.attached?frames.byId.get(b.ownerId)?.[b.cell]:null;
    if(c){
      const f=(c.r+b.radius)/(dist(c,q)||1);
      q.x=c.x+(q.x-c.x)*f;q.y=c.y+(q.y-c.y)*f;q.z=c.z+(q.z-c.z)*f;
    }
    const wall=nearestGroundSurface(terrain,q,.001,true);
    if(wall&&wall.gap<-.002)continue;
    let blocked=false;
    frames.grid.visit(q,q.r,cell=>{if(cell!==c&&dist(cell,q)<q.r+cell.r-.002)blocked=true;});
    if(blocked)continue;
    moved+=dist(b,q);
    b.x=q.x;b.y=q.y;b.z=q.z;
    if(c){const r=c.r+b.radius;b.nx=(b.x-c.x)/r;b.ny=(b.y-c.y)/r;b.nz=(b.z-c.z)/r;}
  }
  g.neckTravel=(g.neckTravel??0)+moved;
}
function weld(w,g,frames,terrain,dt){
  const byId=new Map(g.beads.map(b=>[b.id,b])),pairs=new Set(),locked=new Set();
  g.necks=g.necks.filter(n=>{
    const a=byId.get(n.a),b=byId.get(n.b);
    if(!a||!b||dist(a,b)>a.radius+b.radius+.55*Math.min(a.radius,b.radius)){
      release(w,g,n,n.mass,n.water);g.breaks++;return false;
    }
    pairs.add(n.a+'-'+n.b);locked.add(n.a);locked.add(n.b);neckShape(n,a,b);return true;
  });
  relaxNecks(g,byId,frames,terrain,dt);
  const drops=bins();
  for(const b of g.beads){
    let absorbed=false;
    drops.visit(b,b.radius,a=>{
      if(absorbed||!a.mass)return;
      const gap=dist(a,b)/(a.radius+b.radius),pair=a.id+'-'+b.id;
      if(gap>1||pairs.has(pair))return;
      if(gap<.65&&!locked.has(b.id)){
        traceTransfer(w,'gel:'+b.id,'gel:'+a.id,b.mass,b.mass,'gel_coalescence',a.site);
        a.mass+=b.mass;a.water+=b.water;a.radius=radius(a);drops.max=Math.max(drops.max,a.radius);
        addHistory(a.builders,b.builders);addHistory(a.pigments,b.pigments);
        byId.delete(b.id);b.mass=b.water=0;absorbed=true;g.merges++;
        event(g,'coalescence',w,{a:a.id,b:b.id,mass:a.mass});return;
      }
      const take=.055*Math.min(a.mass,b.mass);
      if(take<.00003)return;
      const id='n'+a.id+'-'+b.id;
      for(const bead of [a,b])traceTransfer(w,'gel:'+bead.id,'gel:'+id,take,bead.mass,'gel_weld',a.site);
      const left=removeFraction(a,take/a.mass),right=removeFraction(b,take/b.mass);
      const n={id,a:a.id,b:b.id,rest:dist(a,b),mass:take*2,water:left.water+right.water,grain:a.grain,site:a.site,builders:left.builders,pigments:left.pigments};
      addHistory(n.builders,right.builders);addHistory(n.pigments,right.pigments);
      pairs.add(pair);locked.add(a.id);locked.add(b.id);neckShape(n,a,b);g.necks.push(n);g.welds++;
      event(g,'weld',w,{a:a.id,b:b.id,mass:n.mass});
    });
    if(!absorbed)drops.add(b,b.radius);
  }
  g.beads=g.beads.filter(b=>b.mass>0);
  const parent=new Map(g.beads.map(b=>[b.id,b.id]));
  function root(id){let p=id;while(parent.get(p)!==p)p=parent.get(p);
    while(id!==p){const old=parent.get(id);parent.set(id,p);id=old;}return p;}
  for(const n of g.necks){
    neckShape(n,byId.get(n.a),byId.get(n.b));
    const a=root(n.a),b=root(n.b);parent.set(Math.max(a,b),Math.min(a,b));
  }
  for(const b of g.beads)b.clump=root(b.id);
}
export function advanceColonyGel(w,dt){
  if(!w.particles||!dt)return;
  const g=w.colonyGel??={beads:[],necks:[],events:[],clock:0,serial:0,mass:0,water:0,invested:0,returned:0,merges:0,welds:0,breaks:0};
  g.clock+=dt;if(g.clock+.0000001<.5)return;dt=g.clock;g.clock=0;
  if(!w.animals.length&&!g.beads.length&&!g.necks.length)return;
  const frames=cellIndex(w),terrain=groundSurfaceIndex(w);
  for(const b of g.beads){
    follow(b,frames,terrain,dt);b.site=w.particles.site[b.grain]??b.site;
    const wet=w.particles.water[b.grain]>.001;
    const fraction=Math.min(1,dt*((b.attached&&wet)?.003:wet?.025:.075));
    const f=b.mass*(1-fraction)<.0008?1:fraction;
    release(w,g,b,b.mass*f,b.water*f);removeFraction(b,f);
  }
  g.beads=g.beads.filter(b=>b.mass>0);
  secrete(w,g,frames,terrain,dt);weld(w,g,frames,terrain,dt);
  g.mass=0;g.water=0;
  for(const group of [g.beads,g.necks])for(const item of group){g.mass+=item.mass;g.water+=item.water;}
}
