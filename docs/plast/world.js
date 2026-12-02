import {reconcileGelPads} from './gel-support.js';
import {advanceColonyGel} from './colony-gel.js?v=sediment-2';
import {advanceLivingNetwork} from './living-network.js?v=sediment-2';
import {initializeParticles,advanceParticles,randomUnit,bodyPosition,bodyFrame,neighboringMaterial,materialContact,rootExchangeSite} from './particle-world.js?v=cycles-1';
import {points,neighbors,size,cell,area,dot} from './surface.js?v=geodesic2';
import {bodyParts,cellRadius,attachCell,solveContacts} from './body.js';
import {resolveVolumeContacts,groundSurfaceIndex} from './volume-contacts.js?v=sediment-2';
import {settleRemains} from './remains-settling.js?v=sediment-2';
import {prepareSurfaceCrawl,crawlOnSurface,applySurfaceReactions} from './surface-crawl.js?v=sediment-2';
import {founderSites} from './habitats.js';
import {emptyDiet,absorbAtRoot,forageAtRest,gatherCompost,deliverCompost,feedOnContact} from './nutrition.js?v=cycles-1';
export {describeDiet} from './nutrition.js?v=cycles-1';
import {traceTransfer} from './material-trace.js';
export {watchMaterialSite,materialTraceAt,materialTraceLimits} from './material-trace.js';
import {recognize,regroup} from './societies.js';
import {initializeHydrology,advanceHydrology} from './hydrology.js?v=alluvium-1';
import {founderEcotype,inheritEcotype,adaptationFitness,canSettle,canMoveTo,plantForm} from './ecology.js';
import {addressAt,addressCenter,hexAddress,hexPoints,hexNeighbors,HEX_COUNT,nearbyCenters} from './atlas-grid.js';
import {founderPigment,inheritedPigmentShift} from './pigment.js';
import {initializeGenealogy,recordBirth,recordDeath,recordHabitat} from './genealogy.js?v=sediment';
import {initializeChronicle,beginChronicleStep,chronicleHop,chronicleBirth,chronicleDeath,finishChronicleStep} from './chronicle.js';
// Organisms transport sediment across the finite surface of a sphere.
export const N=151, MID=(N-1)/2, R=MID-2;
export const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const uniform = w => w.seed === undefined ? Math.random() : randomUnit(w);
const TAU=Math.PI*2;
// x and y are arc lengths (longitude and latitude) on a sphere.
export const WIDTH=N,HEIGHT=N-1,RADIUS=N/(2*Math.PI),LAT=HEIGHT/Math.PI;
const wrap=(v,n)=>((v%n)+n)%n;
export const delta=(x,y)=>wrap(x-y+MID+.5,WIDTH)-WIDTH/2;
export function normalize(x,y){
  if(y>=-MID&&y<=MID&&x>=-WIDTH/2&&x<WIDTH/2)return {x,y};
  y=wrap(y+MID,2*HEIGHT)-MID;
  if(y>MID){y=HEIGHT-y;x+=WIDTH/2;}
  return {x:wrap(x+WIDTH/2,WIDTH)-WIDTH/2,y};
}
export function metric(y){return Math.max(.035,Math.cos(y/LAT));}
const index=(x,y)=>cell(x/RADIUS,y/LAT);
export function sample(data,x,y){const p=normalize(x,y);return data[index(p.x,p.y)];}
function offset(x,y,east,north){
  const lon=x/RADIUS,lat=y/LAT,c=Math.cos(lat),s=Math.sin(lat),u=Math.sin(lon),v=Math.cos(lon);
  const a=c*u+(east*v-north*s*u)/RADIUS,b=s+north*c/RADIUS,d=c*v-(east*u+north*s*v)/RADIUS;
  return {x:RADIUS*Math.atan2(a,d),y:LAT*Math.atan2(b,Math.hypot(a,d))};
}
export function move(w,b,dx,dy){
  const east=dx*metric(b.y),north=dy*RADIUS/LAT;
  const p=offset(b.x,b.y,east,north);
  // The contact solver also uses move with geometry-only test worlds.
  if(!w.height){
    b.angle-=delta(p.x,b.x)/RADIUS*Math.sin((p.y+b.y)/(2*LAT));
    b.x=p.x;b.y=p.y;if(b.address)b.address=addressAt(b.x/RADIUS,b.y/LAT,b.address);return true;
  }
  const ecotype=b.ecotype??(b.genes.aquatic?'aquatic':'terrestrial');
  const originHeight=w.height[index(b.x,b.y)],endHeight=w.height[index(p.x,p.y)];
  if(!canMoveTo(ecotype,originHeight,endHeight,w.sea))return false;
  const checks=Math.ceil(Math.hypot(east,north)/.25);
  for(let i=1;i<checks;i++){
    const along=offset(b.x,b.y,east*i/checks,north*i/checks);
    if(!canMoveTo(ecotype,originHeight,w.height[index(along.x,along.y)],w.sea))return false;
  }
  if(ecotype==='terrestrial'){
    let k=index(b.x,b.y);const end=index(p.x,p.y);
    if(k!==end && !neighbors[k].includes(end)){
      // Resolve paths lying on shared edges with the same tie convention as sampling.
      // The short spherical arc follows the normalized chord. Cross its actual cell edges.
      const vector=(x,y)=>[Math.cos(y/LAT)*Math.sin(x/RADIUS),Math.sin(y/LAT),Math.cos(y/LAT)*Math.cos(x/RADIUS)];
      const start=vector(b.x,b.y),finish=vector(p.x,p.y);
      let t=0;
      for(let hops=0;k!==end;hops++){
        if(hops>size)return false;
        let next=-1,first=Infinity;
        for(const n of neighbors[k]){
          const edge=points[n].map((v,i)=>v-points[k][i]);
          const a=dot(edge,...start),z=dot(edge,...finish);
          if(z<=0 || z<=a)continue;
          const crossing=-a/(z-a);
          if(crossing>=t-1e-10 && crossing<first){next=n;first=crossing;}
        }
        if(next<0||!canMoveTo(ecotype,originHeight,w.height[next],w.sea))return false;
        k=next;t=first;
      }
    }
  }
  b.angle-=delta(p.x,b.x)/RADIUS*Math.sin((p.y+b.y)/(2*LAT));
  b.x=p.x;b.y=p.y;b.address=addressAt(b.x/RADIUS,b.y/LAT,b.address);return true;
}
function relaxContact(w,b,dx,dy){
  const x=b.x,y=b.y,address=b.address;
  if(!move(w,b,dx,dy))return false;
  // Contact resolution may spread outlines inside a tile; it cannot change
  // the logical tile or create a visit. Locomotion alone crosses a hex edge.
  if(address && b.address.k!==address.k){b.x=x;b.y=y;b.address=address;return false;}
  return true;
}
export function hop(w,b,dx,dy){
  const east=dx*metric(b.y),north=dy*RADIUS/LAT,travel=Math.hypot(east,north);
  if(!(travel>0))return false;
  b.stepProgress=Math.min(2,(b.stepProgress??0)+travel);
  const route=b.lastRoute??=[];route.length=0;
  for(let hops=0;hops<4;hops++){
  const here=addressAt(b.x/RADIUS,b.y/LAT,b.address);
  b.address=here;
  const from=here.k,origin=hexPoints[from],start=addressCenter(here);
  const originHeight=w.height[index(start.lon*RADIUS,start.lat*LAT)];
  const ecotype=b.ecotype??(b.genes.aquatic?'aquatic':'terrestrial');
  const lon=start.lon,lat=start.lat;
  const ex=Math.cos(lon),ez=-Math.sin(lon),nx=-Math.sin(lat)*Math.sin(lon),ny=Math.cos(lat),nz=-Math.sin(lat)*Math.cos(lon);
  let choice=-1,best=-Infinity,distance=0;
  for(const n of hexNeighbors[from]){
    const center=addressCenter(hexAddress(n));
    const destination=index(center.lon*RADIUS,center.lat*LAT);
    if(w.particles && (w.particles.mass[destination]<.012 || !neighboringMaterial(w.particles,index(start.lon*RADIUS,start.lat*LAT),destination)))continue;
    const targetHeight=w.height[destination];
    if(!canMoveTo(ecotype,originHeight,targetHeight,w.sea))continue;
    const p=hexPoints[n],vx=p[0]-origin[0],vy=p[1]-origin[1],vz=p[2]-origin[2];
    const along=(vx*ex+vz*ez)*east+(vx*nx+vy*ny+vz*nz)*north;
    const score=along/(Math.hypot(vx,vy,vz)*travel)+uniform(w)*.32*(1-(b.genes.agility??.5));
    if(score>best){best=score;choice=n;distance=RADIUS*Math.acos(clamp(dot(origin,...p),-1,1));}
  }
  if(choice<0){b.stepProgress=Math.min(b.stepProgress,.5);return route.length>0;}
  if(b.stepProgress<distance)return true;
  b.stepProgress-=distance;
  const target=addressCenter(hexAddress(choice));
  b.x=target.lon*RADIUS;b.y=target.lat*LAT;b.address=hexAddress(choice);
  b.angle-=delta(b.x,lon*RADIUS)/RADIUS*Math.sin((b.y+lat*LAT)/(2*LAT));
  if(w.visitHeat){w.visitHeat[choice]+=1;w.visitCount[choice]++;w.visitsTotal++;}
  b.hopsTotal=(b.hopsTotal??0)+1;
  b.lastHop={from,to:choice,time:w.time};route.push(from,choice);
  chronicleHop(w,b,from,choice,originHeight,w.height[index(b.x,b.y)]);
  }
  return true;
}
export const SEA=4.05;
export const habitat=(h,sea=SEA)=>h<sea-.18?'water':h<sea+.19?'shore':'soil';
export const names={water:'Водные',shore:'Береговые',soil:'Почвенные',hunter:'Хищные',plant:'Растения',grazer:'Травоядные'};
const optimum={water:SEA-.55,shore:SEA,soil:SEA+.55};
const CAP=15000, CELL_MASS=1.5;
export const formNames=['плитка','линза','стрела','трилистник','зерно','крест'];
export const formIndex=g=>Math.min(formNames.length-1,Math.floor(g.outline*formNames.length));
function spawn(w,x,y,parent,settlement,neighbourFounders=[]){
  const random=()=>uniform(w),rand=(a,b)=>a+(b-a)*random();
  let siteHeight=sample(w.height,x,y);
  const ecotype=parent?inheritEcotype(parent,siteHeight,w.sea,random):founderEcotype(siteHeight,w.sea,random);
  if(!canSettle(ecotype,siteHeight,w.sea))return null;
  const origin=parent?.origin??habitat(siteHeight,w.sea);
  const genes={};
  for(const key of ['elongation','shell','agility','attack','adhesion']){
    genes[key]=parent?clamp(parent.genes[key]+rand(-.18,.18),0,1):
      (key==='adhesion'?rand(.12,.70):random());
  }
  genes.aquatic=ecotype!=='terrestrial';
  genes.warmth=parent?clamp(parent.genes.warmth+rand(-.08,.08),0,1):random();
  genes.night=parent?clamp(parent.genes.night+rand(-.08,.08),0,1):random();
  genes.outline=parent?clamp(parent.genes.outline+rand(-.085,.085),0,1):random();
  genes.signal=parent?clamp(parent.genes.signal+rand(-.07,.07),0,1):random();
  genes.social=parent?clamp(parent.genes.social+rand(-.22,.22),0,1):rand(.12,.48);
  genes.leaf=parent?clamp(parent.genes.leaf+rand(-.09,.09),0,1):random()**.34;
  // A finite mixed inoculum contains sampled founder phenotypes. Their
  // descendants inherit and mutate the same alleles as every other organism.
  if(settlement?.founder==='producer')genes.leaf=.57+.43*random();
  if(settlement?.founder==='mobile')genes.leaf=.57*random();
  genes.wetness=parent?clamp(parent.genes.wetness+rand(-.13,.13),0,1):
    ecotype==='aquatic'?rand(.72,1):ecotype==='terrestrial'?rand(0,.28):rand(.35,.65);
  const type=genes.leaf>.57?'plant':origin;
  let plantSlot=null;
  const option=nearbyCenters(x/RADIUS,y/LAT).find(site=>{
    if(settlement?.address!==undefined&&site.address.k!==settlement.address)return false;
    if(site.distance>1.0 || type==='plant'&&w.plantSlots.has(site.address.id) || w.founderSlots?.has(site.address.k))return false;
    const terrain=index(site.lon*RADIUS,site.lat*LAT);
    if(settlement?.site!==undefined&&terrain!==settlement.site)return false;
    const h=w.height[terrain];
    if(w.particles && w.particles.mass[index(site.lon*RADIUS,site.lat*LAT)]<.018)return false;
    return (h<w.sea)===(siteHeight<w.sea) && habitat(h,w.sea)===habitat(siteHeight,w.sea) && canSettle(ecotype,h,w.sea);
  });
  if(!option)return null;
  x=option.lon*RADIUS;y=option.lat*LAT;siteHeight=w.height[index(x,y)];
  if(type==='plant'){plantSlot=option.address.id;w.plantSlots.add(plantSlot);}
  const currentForm=type==='plant'?plantForm(ecotype,siteHeight,w.sea,genes.leaf):null;
  const born={particleBody:!!w.particles,lineageId:parent?.lineageId??w.serial+1,address:option.address,diet:emptyDiet(),recentDiet:emptyDiet(),lastMeal:null,
    nutrientLoad:0,sourceSite:null,rootStock:null,cultivatedUptake:0,root:index(x,y),plantSlot,grazing:0,bud:0,budSide:rand(0,1)<.5?-1:1,sharing:0,bonds:new Set(),group:null,defending:0,id:++w.serial,x,y,origin,type,ecotype,plantForm:currentForm,genes,
    generation:(parent?.generation??-1)+1,cells:1,length:.7+.65*genes.elongation,
    water:0,angle:rand(0,TAU),phase:rand(0,TAU),turn:0,energy:parent?2:rand(2,5),
    age:0,lifetime:0,lifespan:type==='plant' && genes.shell>.65?rand(150,310):rand(48,135),rest:0,decision:0,load:0,
    digestion:0,scar:0,hunting:0,mass:1,spread:0};
  if(parent?.pigment!=null){
    born.pigment=parent.pigment;
    born.pigmentShift=inheritedPigmentShift(parent,born);
  }else if(!parent&&w.particles){
    born.pigment=founderPigment(born,w.seed,neighbourFounders);
    born.pigmentShift=0;
  }
  w.founderSlots?.add(option.address.k);
  recordBirth(w,born,parent);
  chronicleBirth(w,born,parent);
  return born;
}
// A finite initial inoculum can arrive as individual settlers or as nearby
// broods. Each brood has an identified, living parent, inherited traits and
// a finite packet quota. This source is exhausted before the first time step.
function nurseryKey(x,y,z){return x+512*y+262144*z;}
function sow(w,x,y,settlement) {
  if(!w.particles)return spawn(w,x,y);
  const p=w.particles,k=index(x,y),nursery=w.nursery;
  const h=w.height[k],xx=Math.floor(p.x[k]/3),yy=Math.floor(p.y[k]/3),zz=Math.floor(p.z[k]/3);
  let parent=null,best=Infinity;
  const neighbourFounders=new Set(settlement?.packetFounders);
  for(let dz=-1;dz<=1;dz++)for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    const group=nursery.get(nurseryKey(xx+dx,yy+dy,zz+dz));if(!group)continue;
    for(const a of group){
      const j=a.root;
      const distance=(p.x[j]-p.x[k])**2+(p.y[j]-p.y[k])**2+(p.z[j]-p.z[k])**2;
      if(distance<7.8)neighbourFounders.add(a);
      if(a.seedBrood<=0 || !canSettle(a.ecotype,h,w.sea))continue;
      if(settlement?.role&&(a.type==='plant')!==(settlement.role==='producer'))continue;
      if(distance<best && distance<7.8){best=distance;parent=a;}
    }
  }
  if(settlement?.founder)parent=null;
  const seedPacket=settlement&&!parent?{...settlement,founder:settlement.role}:settlement;
  const born=spawn(w,x,y,parent,seedPacket,neighbourFounders);
  if(!born)return null;
  const reserve=3.5,cost=reserve+CELL_MASS,initial=w.inoculum;
  initial.remaining-=cost;
  if(parent){
    // The seed packet, separate from a parent's metabolic reserve, contains
    // the child's structural and usable mass. No packet source exists later.
    parent.seedBrood--;initial.broodMass+=cost;initial.children++;
    initial.packetsByParent.set(parent.id,(initial.packetsByParent.get(parent.id)??0)+cost);
  }else{
    initial.founderMass+=cost;initial.founders++;
    born.seedBrood=4+Math.floor(34*uniform(w));
    const j=born.root,key=nurseryKey(Math.floor(p.x[j]/3),Math.floor(p.y[j]/3),Math.floor(p.z[j]/3));
    if(!nursery.has(key))nursery.set(key,[]);
    nursery.get(key).push(born);
  }
  born.energy=reserve;
  return born;
}

// A root can keep its historical address while the grain beneath it moves.
function feedingSite(w,b){
  const q=b.supportGrain;
  if(!w.particles?.starterSites||!(q>=0))return b.root;
  const site=rootExchangeSite(w.particles,q);
  return site>=0?site:w.particles.site[q];
}

// A producer can release an outer daughter that already owns a structural
// cell, or divide its one cell using a newly paid wall. Germination begins on
// the parent surface, beside an actual nearby carrier of the new habitat.
function divideProducer(w,b,young){
  const p=w.particles,support=b.supportGrain,oldParts=b.bodyPose;
  if(!(support>=0)||!oldParts?.length||w.animals.length+young.length>=CAP)return;
  const fragment=b.cells>1,outer=fragment?b.cells-1:0;
  const mother=fragment?b.cellSites[outer].parent:0;
  const pad=oldParts[mother],tip=oldParts[outer],r=cellRadius(b);
  if(!pad||!tip)return;
  const embryo=(b.energy-(fragment?0:CELL_MASS))*.5;
  if(embryo<1.20+.35*b.genes.shell||b.age<7+5*b.genes.adhesion)return;
  const k=p.site[support],choices=new Set([support,k,...neighbors[k]]);
  let candidate=null,best=-Infinity;
  for(const q of choices){
    if(!(p.mass[q]>.018&&p.water[q]>0))continue;
    const site=rootExchangeSite(p,q);
    if(site<0||!canSettle(b.ecotype,w.height[site],w.sea)||w.canopy[site]>=3)continue;
    const dx=p.x[q]-tip.x,dy=p.y[q]-tip.y,dz=p.z[q]-tip.z,d=Math.hypot(dx,dy,dz);
    // Test the size of the actual gap a daughter membrane could span.
    if(d>p.radius[q]+r*(fragment?1.6:2.5))continue;
    const score=Math.log1p(Math.max(0,w.food[site]))/(1+w.canopy[site])-.24*d;
    if(score>best){best=score;candidate={q,site};}
  }
  if(!candidate&&fragment){
    // An exposed terminal cell is supported by its paid junction to the
    // mother until abscission. It can start on that living wall and settle
    // under the same physics as a crawler; it gains no remote mineral meal.
    const site=rootExchangeSite(p,support);
    if(site>=0&&canSettle(b.ecotype,w.height[site],w.sea)&&w.canopy[site]<3)
      candidate={q:support,site};
  }
  if(!candidate)return;
  const {q,site}=candidate,[px,py,pz]=points[site];
  const child=spawn(w,RADIUS*Math.atan2(px,pz),LAT*Math.asin(py),b,{site});
  if(!child)return;
  const oldEnergy=b.energy,oldCount=b.cells;
  child.energy=embryo;
  if(fragment){
    // Sites are appended at growth and a new site can only refer backwards.
    // The last site is therefore a terminal paid cell.
    b.cells--;b.cellSites.pop();b.bodyPose.pop();
  }
  b.energy-=embryo+(fragment?0:CELL_MASS);
  traceTransfer(w,'energy:'+b.id,'energy:'+child.id,embryo,oldEnergy,'birth_energy',site,b.id,child.id);
  traceTransfer(w,(fragment?'body:':'energy:')+b.id,'body:'+child.id,CELL_MASS,
    fragment?CELL_MASS*oldCount:oldEnergy-embryo,'birth_body',site,b.id,child.id);
  const reach=cellRadius(b)+cellRadius(child);
  let dx=tip.x-pad.x,dy=tip.y-pad.y,dz=tip.z-pad.z;
  if(!fragment){
    // The intersection of the parental and grain contact spheres gives a
    // tangent budding direction. Close packing resolves any other neighbour.
    const vx=p.x[q]-pad.x,vy=p.y[q]-pad.y,vz=p.z[q]-pad.z,d=Math.hypot(vx,vy,vz)||1;
    const nx=vx/d,ny=vy/d,nz=vz/d,co=clamp((d*d+reach*reach-(p.radius[q]+cellRadius(child))**2)/(2*d*reach),-1,1);
    const f=bodyFrame(w,b),a=child.angle,ex=f.ex*Math.cos(a)+f.nx*Math.sin(a),ey=f.ey*Math.cos(a)+f.ny*Math.sin(a),ez=f.ez*Math.cos(a)+f.nz*Math.sin(a);
    const t=ex*nx+ey*ny+ez*nz,tx=ex-t*nx,ty=ey-t*ny,tz=ez-t*nz;
    const scale=Math.sqrt(1-co*co)/(Math.hypot(tx,ty,tz)||1);
    dx=nx*co+tx*scale;dy=ny*co+ty*scale;dz=nz*co+tz*scale;
  }
  const along=reach/(Math.hypot(dx,dy,dz)||1);
  const pos={x:pad.x+along*dx,y:pad.y+along*dy,z:pad.z+along*dz},base=bodyPosition(w,child);
  child.contactOffset={x:pos.x-base.x,y:pos.y-base.y,z:pos.z-base.z};
  child.bodyPose=[pos];
  child.division={time:w.time,parentId:b.id,parentCell:mother,fragment,sourceGrain:q,energy:embryo,
    wallMass:CELL_MASS,initialGap:Math.hypot(pos.x-pad.x,pos.y-pad.y,pos.z-pad.z)-reach};
  b.age=0;b.bud=0;young.push(child);w.births++;w.canopy[site]++;
}

function updateSun(w){
  // One star, a Kepler ellipse and a tilted rotating planet. Distances use the semi-major axis.
  const year=660,spin=88,e=.08,tilt=.40;
  const mean=wrap(w.phase+w.time*TAU/year,TAU);
  let E=mean;
  for(let i=0;i<4;i++)E-=(E-e*Math.sin(E)-mean)/(1-e*Math.cos(E));
  const ox=Math.cos(E)-e,oy=Math.sqrt(1-e*e)*Math.sin(E),distance=1-e*Math.cos(E);
  const orbitAngle=Math.atan2(oy,ox);
  const declination=Math.asin(Math.sin(tilt)*Math.sin(orbitAngle));
  const a=Math.sin(declination),b=Math.cos(declination);
  const longitude=Math.atan2(Math.cos(tilt)*Math.sin(orbitAngle),Math.cos(orbitAngle))-w.time*TAU/spin;
  w.orbit={ox,oy,distance,flux:1/(distance*distance),year,spin,tilt,e};
  const sx=b*Math.sin(longitude),sz=b*Math.cos(longitude);
  w.sunDirection=[sx,a,sz];
  const elapsed=w.lastClimate===undefined?0:w.time-w.lastClimate;
  const wind=w.phase+w.time*.012,wx=Math.cos(wind),wz=Math.sin(wind);
  const landLag=1-Math.exp(-elapsed/19),seaLag=1-Math.exp(-elapsed/84);
  for(let k=0;k<size;k++){
    const [x,y,z]=points[k],wet=w.height[k]<w.sea;
    const sun=Math.max(0,x*sx+y*a+z*sz);
    const cloud=clamp(.45+.35*Math.sin(5*(x*wx+z*wz)+3*y+w.phase)+.25*Math.cos(4*y-3*(z*wx-x*wz)),0,1);
    w.sun[k]=sun;w.cloud[k]=cloud;
    const target=2+34*sun*w.orbit.flux*(1-.45*cloud)-2.4*Math.max(0,w.height[k]-w.sea);
    if(!elapsed && w.lastClimate===undefined)w.temperature[k]=12+5*Math.cos(y*2);
    else w.temperature[k]+=(target-w.temperature[k])*(wet?seaLag:landLag);
  }
  w.lastClimate=w.time;
  w.nextSun=w.time+.6;
}
// A rooted cell can absorb dissolved nutrients through an actual wet contact
// with the fine-pored starter sediment. Diffusive capacity is proportional to
// exchange area and local concentration, inversely proportional to path length.
// Light, moisture, temperature, reserves and the remaining source still gate
// assimilation below. This coefficient describes the material, not population.
function wettedRootFraction(p,grain,cellSize,wetness){
  if(!(p?.mass[grain]>0&&p.water[grain]>0))return 0;
  const r=p.radius[grain];
  // A root draws through the water film on a surface, not the dry volume
  // inside the host grain. A film thinner than a cell's uptake layer offers
  // proportionately less contact; immersion saturates the interface.
  const delta=3*p.water[grain]/(4*Math.PI),wetR=Math.cbrt(r*r*r+delta);
  const thickness=delta/(wetR*wetR+wetR*r+r*r);
  const uptakeDepth=cellSize*(.004+.010*wetness);
  return thickness/(thickness+uptakeDepth);
}
function poreFeedingRate(w,b,grain,site){
  const p=w.particles;
  if(!p?.starterSites||grain<0||!(p.mass[grain]>0&&p.water[grain]>0))return .5;
  const r=cellRadius(b),area=Math.PI*Math.min(r,p.radius[grain])**2;
  const c=site<0?0:w.food[site]/Math.max(.018,p.mass[site]+p.water[site]);
  const diffusivity=.1+.58*Math.min(1,p.fineMass[grain]/p.mass[grain]);
  return .5+diffusivity*area*c/Math.max(.08,r);
}
export function rootLight(w,k){
  return w.orbit.flux*w.sun[k]*(1-.55*w.cloud[k])/((1+.6*Math.max(0,w.sea-w.height[k]))*(1+.28*Math.max(0,w.canopy[k]-1)));
}
// Grow a placement queue through adjoining atlas addresses only when the two
// actual mineral carriers touch. A small packet occupies one connected patch;
// independent packets spread the load experiment across the same finite bed.
function placeStarterPackets(w,population){
  const p=w.particles,sites=p.starterSites??Array.from({length:size},(_,i)=>i);
  const usedCentres=new Set(),occupancy=new Uint8Array(size);
  for(let attempts=0;w.animals.length<population&&attempts<population+30;attempts++){
    let centre=-1,best=-Infinity;
    for(let draw=0;draw<(population<=32?64:9);draw++){
      const k=sites[Math.floor(uniform(w)*sites.length)];
      if(usedCentres.has(k)||p.mass[k]<.018)continue;
      const contacts=neighbors[k].filter(j=>materialContact(p,k,j)).length;
      const available=Math.log1p(w.food[k])*wettedRootFraction(p,k,.23,.5);
      const score=.11*contacts+2.6*w.sun[k]-.16*Math.abs(w.height[k]-w.sea)+.58*uniform(w)+.60*available;
      if(score>best){best=score;centre=k;}
    }
    if(centre<0)continue;
    usedCentres.add(centre);
    const queue=[centre],seen=new Set(queue),target=Math.min(16,population-w.animals.length);
    let placed=0;const packetFounders=[];
    for(let i=0;i<queue.length&&placed<target&&i<128;i++){
      const address=queue[i],pos=addressCenter(hexAddress(address)),k=cell(pos.lon,pos.lat);
      for(const next of hexNeighbors[address]){
        if(seen.has(next))continue;
        const q=addressCenter(hexAddress(next)),j=cell(q.lon,q.lat);
        if(p.mass[j]>=.018&&materialContact(p,k,j)){seen.add(next);queue.push(next);}
      }
      if(w.founderSlots.has(address)||occupancy[k]>=1+Math.floor(population/sites.length)+(k===centre?1:0))continue;
      // The founding packet is producer-rich; with an established substrate
      // consumers can graze and hunt without immediately stripping every root.
      const role=placed%4===1?'mobile':'producer';
      const b=sow(w,pos.lon*RADIUS,pos.lat*LAT,{founder:placed<4?role:null,role,address,packetFounders});
      if(b){
        w.animals.push(b);occupancy[k]++;placed++;
        if(b.parentId===null)packetFounders.push(b);
      }

    }
  }
}

export function createWorld({population,seed,conditions,smallStart=false,shape='bed'}={}){
  if(smallStart&&!['bed','heap','ball'].includes(shape))throw RangeError('shape');
  if(population===undefined)population=smallStart?16:5000;
  if(smallStart&&seed===undefined)seed=(Math.random()*2**32)>>>0;
  const stream={seed,rng:seed>>>0};
  const rand=(a,b)=>a+(b-a)*uniform(stream);
  if(!Number.isInteger(population)||population<1||population>CAP)throw RangeError('population');
  const height=new Float64Array(size),food=new Float64Array(size),grain=new Float32Array(size);
  const phase=rand(0,TAU);
  // Randomly rotate the geological field independently of the orbital axis.
  const spin=rand(0,TAU),tilt=Math.acos(rand(-1,1)),ct=Math.cos(tilt),st=Math.sin(tilt);
  for(let k=0;k<size;k++){
    const [x,y,q]=points[k],a=x*Math.cos(spin)+q*Math.sin(spin);
    const u=a*ct+y*st,v=q*Math.cos(spin)-x*Math.sin(spin),z=y*ct-a*st;
    grain[k]=uniform(stream);
    height[k]=4.25+1.85*Math.sin(u*2.7+v*1.6+phase)*Math.cos(z*2.8)+.94*Math.sin(v*4-z*2+phase)+.44*Math.cos(z*6+u*3+phase);
    const patch=Math.sin(u*7+Math.sin(v*4)+phase)*Math.cos(z*6-v*3+phase);
    food[k]=area[k]*(2+3*(patch+1))*N*N/size;
  }
  const w={...stream,founderSlots:new Set(),plantSlots:new Set(),visitHeat:new Float32Array(HEX_COUNT),visitCount:new Uint32Array(HEX_COUNT),visitsTotal:0,
    delivered:0,cultivatedUptake:0,history:[],censusInterval:30,nextCensus:0,temperature:new Float32Array(size),cloud:new Float32Array(size),sun:new Float32Array(size),canopy:new Uint16Array(size),nextSun:0,recycled:0,grazed:0,photosynthesis:0,remains:[],groups:[],groupSerial:0,mergers:0,shared:0,pushes:0,nextGrouping:0,light:1,sea:SEA,lastTide:0,wasteWater:0,deaths:0,sediment:1500,detritus:new Float64Array(size),decayRow:0,height,food,grain,animals:[],serial:0,time:0,transport:0,births:0,bites:0,revision:0,phase};
  if(smallStart){w.smallStart=true;w.shape=shape;}
  initializeGenealogy(w);
  w.waterBudget=basin(w,SEA).volume;w.freeWater=w.waterBudget;
  initializeHydrology(w);
  if(seed!==undefined || conditions || smallStart){
    if(w.seed===undefined)w.seed=w.rng=(Math.random()*2**32)>>>0;
    w.inoculum={initial:population*(3.5+CELL_MASS),remaining:population*(3.5+CELL_MASS),founderMass:0,broodMass:0,founders:0,children:0,packetsByParent:new Map()};
    w.nursery=new Map();
    initializeParticles(w,conditions);
    tide(w);
  }
  if(smallStart){
    updateSun(w);
    placeStarterPackets(w,population);
  }
  for(let attempts=0;!smallStart&&w.animals.length<population&&attempts<24;attempts++){
    const missing=population-w.animals.length;
    for(const p of founderSites(w,missing,{RADIUS,LAT,offset,rand:(a,b)=>a+(b-a)*uniform(w)})){
      const founder=sow(w,p.x,p.y);
      if(founder)w.animals.push(founder);
    }
  }
  if(!smallStart && w.animals.length<population && w.particles){
    // Scramble the remaining addresses with a coprime stride. Sparse deposits
    // can exhaust a random founder clump even though usable sites remain.
    let slot=Math.floor(uniform(w)*HEX_COUNT);
    for(let i=0;i<HEX_COUNT && w.animals.length<population;i++){
      slot=(slot+7919)%HEX_COUNT;
      if(w.founderSlots.has(slot))continue;
      const {lon,lat}=addressCenter(hexAddress(slot));
      const founder=sow(w,lon*RADIUS,lat*LAT);
      if(founder)w.animals.push(founder);
    }
  }
  if(w.animals.length<population)throw Error('Не удалось разместить основателей на доступных ячейках.');
  delete w.founderSlots;delete w.nursery;
  for(const a of w.animals)delete a.seedBrood;
  if(w.particles){
    // Successive local searches place the finite inoculum on open matter
    // before the first frame; relaxation consumes no simulated time.
    for(let i=0;i<4;i++)resolveVolumeContacts(w,0,null,8);
  }
  w.history.push({time:0,total:w.animals.length,multi:0,plants:w.animals.filter(a=>a.type==='plant').length,
    births:0,deaths:0,startSurvivors:w.animals.length});
  w.nextCensus=30;updateSun(w);initializeChronicle(w,{RADIUS,LAT});return w;
}
function basin(w,level){
  let volume=0,wet=0;
  for(let k=0;k<size;k++){
    const depth=level-w.height[k];
    if(depth>0){wet+=area[k];volume+=depth*area[k];}
  }
  return {volume,wet};
}
function tide(w){
  for(let i=0;i<8;i++){
    const {volume,wet}=basin(w,w.sea),error=w.freeWater-volume;
    if(Math.abs(error)<.00001)break;
    w.sea+=clamp(error/Math.max(1,wet),-.8,.8);
  }
  w.lastTide=w.time;
}
// A load is spread over a patch. Adjacent grains receive most of the deposit.
function moveSoil(w,b,amount){
  if(Math.abs(amount)<1e-10)return 0;
  let moved=0;
  const center=index(b.x,b.y),ring=w.particles?
    neighbors[center].filter(k=>materialContact(w.particles,center,k)):neighbors[center];
  for(let i=-1;i<ring.length;i++){
    const k=i<0?center:ring[i],portion=amount*(ring.length===0?1:i<0?.35:.65/ring.length);
    const change=clamp(portion/area[k],-w.height[k],15-w.height[k]);
    w.height[k]+=change;moved+=change*area[k];
  }
  if(moved)w.revision++;
  return moved;
}
function release(w,b){
  const k=index(b.x,b.y);
  let root=w.animals[w.roots?.[k]];
  if(root && w.particles){
    const from=bodyPosition(w,b),to=bodyPosition(w,root);
    if(Math.hypot(from.x-to.x,from.y-to.y,from.z-to.z)>.9)root=null;
  }
  deliverCompost(w,b,k,root);
  const moved=moveSoil(w,b,b.load);b.load=Math.max(0,b.load-moved);w.transport+=moved;
}
// Sample the food gradient in physical space, then express its direction in the
// growing body's own axes. Angular neighbours across an open cleft exert no pull.
function divisionEnvironment(w,b,k,near){
  const p=w.particles;if(!p)return undefined;
  let gx=0,gy=0,gz=0;
  for(const n of neighbors[k]){
    if(!neighboringMaterial(p,k,n))continue;
    const dx=p.x[n]-p.x[k],dy=p.y[n]-p.y[k],dz=p.z[n]-p.z[k];
    const weight=(w.food[n]/area[n]-w.food[k]/area[k])/Math.max(.05,dx*dx+dy*dy+dz*dz);
    gx+=dx*weight;gy+=dy*weight;gz+=dz*weight;
  }
  const f=bodyFrame(w,b);
  const east=f.ex*gx+f.ey*gy+f.ez*gz,north=f.nx*gx+f.ny*gy+f.nz*gz,up=f.ux*gx+f.uy*gy+f.uz*gz;
  const co=Math.cos(b.angle),si=Math.sin(b.angle);
  return {crowding:Math.min(1,near/5),resourceDirection:{x:east*co+north*si,y:north*co-east*si,z:up}};
}
export function step(w,dt){
  if(!(dt>0))return;
  const rand=(a,b)=>a+(b-a)*uniform(w);
  w.time+=dt;
  beginChronicleStep(w);
  if(w.visitHeat){const fade=Math.exp(-dt/45);for(let k=0;k<w.visitHeat.length;k++)w.visitHeat[k]*=fade;}
  // Linked buckets on a Cartesian lattice avoid longitude crowding at the poles.
  const bins=44,pitch=1.2,center=bins/2;
  const heads=w.heads??=new Int32Array(bins**3),links=w.links??=new Int32Array(CAP);
  heads.fill(-1);
  const roots=w.roots??=new Int32Array(size);roots.fill(-1);w.canopy.fill(0);
  for(let i=0;i<w.animals.length;i++){
    const a=w.animals[i];
    if(a.lastRoute)a.lastRoute.length=0;
    if(a.type==='plant'){
      const site=feedingSite(w,a);w.canopy[site]++;
      if(roots[site]<0 || w.animals[roots[site]].energy<a.energy)roots[site]=i;
      continue;
    }
    const lat=a.y/LAT,lon=a.x/RADIUS;
    a.cosLat=Math.cos(lat);a.sinLat=Math.sin(lat);a.cosLon=Math.cos(lon);a.sinLon=Math.sin(lon);
    const ring=RADIUS*a.cosLat;
    a.cx=ring*a.sinLon;a.cy=RADIUS*a.sinLat;a.cz=ring*a.cosLon;
    a.bucket=Math.floor(a.cx/pitch+center)+bins*(Math.floor(a.cy/pitch+center)+bins*Math.floor(a.cz/pitch+center));
    links[i]=heads[a.bucket];heads[a.bucket]=i;
  }
  if(w.time>=w.nextGrouping){regroup(w);w.nextGrouping=w.time+.45;}
  const locomotion=w.particles?prepareSurfaceCrawl(w):null;
  const young=[];
  if(w.time>=w.nextSun)updateSun(w);
  const drained=w.wasteWater*(1-Math.exp(-dt*.14));
  w.wasteWater-=drained;w.freeWater+=drained;
  for(const b of w.animals){
    if(b.type==='plant'){
      const k=feedingSite(w,b),p=w.particles,support=b.supportGrain??b.root;
      b.age+=dt;b.lifetime+=dt;
      const lightAtRoot=rootLight(w,k)*(b.tissueLight??1);
      const activity=p?.starterSites?clamp(lightAtRoot*3,0,1):1;
      b.metabolicAge=(b.metabolicAge??b.lifetime-dt)+dt*(.24+.76*activity);
      recordHabitat(w,b,k);
      b.plantForm=plantForm(b.ecotype,w.height[k],w.sea,b.genes.leaf);
      const fitness=adaptationFitness(b.ecotype,w.height[k],w.sea,b.genes);
      if(fitness<1){const stress=Math.min(b.energy,dt*(p?.starterSites ? .035+.20*activity : .36)*(1-fitness));
        traceTransfer(w,`energy:${b.id}`,`detritus:${k}`,stress,b.energy,'stress_waste',k,b.id);
        b.energy-=stress;w.detritus[k]+=stress;}
      if(b.metabolicAge>=b.lifespan){
        b.deathCause='senescence';
        traceTransfer(w,`energy:${b.id}`,`detritus:${k}`,b.energy,b.energy,'death_waste',k,b.id);
        w.detritus[k]+=b.energy;b.energy=0;}
      if(b.energy<=0)continue;
      const source=p?.starterSites?rootExchangeSite(p,support):p&&support>=0?p.site[support]:k;
      b.exchangeSite=source;
      const rootMoisture=p?.starterSites?wettedRootFraction(p,support,cellRadius(b),b.genes.wetness):
        p&&support>=0?Math.min(1,p.water[support]/(.14*Math.max(.015,p.mass[support]))):p?0:1;
      const rootSupport=p && support>=0?Math.min(1,p.mass[support]/.09):p?0:1;
      const thermal=1/(1+((w.temperature[k]-(7+19*b.genes.warmth))/13)**2);
      const uptake=poreFeedingRate(w,b,support,source)*thermal*lightAtRoot*fitness*rootMoisture*rootSupport;
      absorbAtRoot(w,b,Math.min(dt*uptake,Math.max(0,8-b.energy)),source>=0?source:k,source>=0);
      const spent=Math.min(b.energy,dt*((lightAtRoot<.04?.009:.025)+(w.particles?.conditions.moisture===0?.12:0)));
      traceTransfer(w,`energy:${b.id}`,`detritus:${k}`,spent,b.energy,'metabolic_waste',k,b.id);
      b.energy-=spent;w.detritus[k]+=spent;
      b.mass=clamp(b.energy/4,.14,2);b.bud=clamp((b.energy-5)/2,0,1);
      if(p && b.bud>.62 && b.age>9 && b.cells<6 && b.genes.adhesion>.42 &&
          b.uptake>0 && rootMoisture>.25 && uniform(w)<1-Math.exp(-dt*b.genes.adhesion)){
        traceTransfer(w,`energy:${b.id}`,`body:${b.id}`,CELL_MASS,b.energy,'grow_body',k,b.id,b.id);
        attachCell(b,divisionEnvironment(w,b,k,w.canopy[k]));
        b.energy-=CELL_MASS;b.age=0;b.bud=0;
      }
      if(p?.starterSites){
        if(b.uptake>0)divideProducer(w,b,young);
      }else if(b.bud>=1 && b.age>18 && w.animals.length+young.length<CAP){
        const p=offset(b.x,b.y,rand(-2,2),rand(-2,2));
        if(w.canopy[index(p.x,p.y)]>=2)continue;
        const seed=spawn(w,p.x,p.y,b);
        if(!seed)continue;
        traceTransfer(w,`energy:${b.id}`,`energy:${seed.id}`,seed.energy,b.energy,
          'birth_energy',seed.root,b.id,seed.id);
        traceTransfer(w,`energy:${b.id}`,`body:${seed.id}`,CELL_MASS,b.energy-seed.energy,
          'birth_body',seed.root,b.id,seed.id);
        b.energy-=CELL_MASS+seed.energy;b.age=0;young.push(seed);w.births++;
      }
      continue;
    }
    const previousAngle=b.angle;
    if(b.crawl)b.angle=b.crawl.intent??b.angle;
    const k=index(b.x,b.y);
    recordHabitat(w,b,k);
    const fitness=adaptationFitness(b.ecotype,w.height[k],w.sea,b.genes);
    if(fitness<1){const stress=Math.min(b.energy,dt*.28*(1-fitness));
      traceTransfer(w,`energy:${b.id}`,`detritus:${k}`,stress,b.energy,'stress_waste',k,b.id);
      b.energy-=stress;w.detritus[k]+=stress;}
    b.breakingDown=false;
    b.grazing=Math.max(0,b.grazing-dt);
    const excreted=b.water*(1-Math.exp(-dt*.09));
    b.water-=excreted;w.wasteWater+=excreted;
    if(w.height[k]<w.sea){
      const local=w.particles?.water;
      const drink=Math.min(local?local[k]:w.freeWater,.45*b.cells-b.water,dt*.16);
      b.water+=drink;if(local)local[k]-=drink;else w.freeWater-=drink;
    }
    b.sharing=Math.max(0,b.sharing-dt);if(!b.sharing)b.recipient=null;b.defending=Math.max(0,b.defending-dt);b.lifetime+=dt;
    if(b.lifetime>=b.lifespan){
      b.deathCause='senescence';
      traceTransfer(w,`energy:${b.id}`,`detritus:${k}`,b.energy,b.energy,'death_waste',k,b.id);
      w.detritus[k]+=b.energy;b.energy=0;}
    if(b.energy<=0)continue;
    if(b.prey && w.time-b.biteTime>.55)b.prey=null;
    b.mass+=(clamp(b.energy/5,.16,2)-b.mass)*(1-Math.exp(-dt*3));b.hunting=Math.max(0,b.hunting-dt);b.age+=dt;b.phase+=dt*(2.2+.65*b.length);b.scar=Math.max(0,b.scar-dt);
    b.digestion=Math.max(0,b.digestion-dt);
    b.decision-=dt;b.rest=Math.max(0,b.rest-dt);
    if(b.decision<=0){
      b.decision=rand(.45,1.75);
      if(b.grazing)b.rest=.55;
      if(b.rest<=0 && (w.food[k]>.18 || w.detritus[k]>.15) && uniform(w)<(.35+.25*(1-b.genes.agility)))b.rest=rand(.7,3.8);
      // Sample alternative directions, preferring nutrients, shallow slopes and some novelty.
      let best=-Infinity;
      for(let j=0;j<5;j++){
        const turn=rand(-1.75,1.75),a=b.angle+turn;
        const target=offset(b.x,b.y,3*Math.cos(a),3*Math.sin(a));
        const site=index(target.x,target.y);
        if(!canMoveTo(b.ecotype,w.height[k],w.height[site],w.sea))continue;
        const forage=roots[site]>=0 ? .9*b.genes.leaf+(b.nutrientLoad>0?1.5:0) : 0;
        const organic=Math.min(2,w.detritus[site]);
        const score=forage+organic+Math.min(3,w.food[site])-.30*Math.abs(w.height[site]-(optimum[b.origin]+w.sea-SEA))
          +2*adaptationFitness(b.ecotype,w.height[site],w.sea,b.genes)+rand(0,.8);
        if(score>best){best=score;b.turn=turn;}
      }

    }
    const spreading=b.rest>0;
    b.spread+=((spreading?1:.13)-b.spread)*(1-Math.exp(-dt*2.7));
    if(spreading){
      const fit=adaptationFitness(b.ecotype,w.height[k],w.sea,b.genes)/(1+Math.abs(w.height[k]-(optimum[b.origin]+w.sea-SEA)));
      const moisture=w.particles?Math.min(1,(w.particles.water[k]+b.water)/(.025+.08*w.particles.mass[k])):1;
      const contact=b.supportGrain??k;
      if(!w.particles||contact>=0)forageAtRest(w,b,w.particles?w.particles.site[contact]:k,dt*moisture,fit);
      if((!w.particles||contact>=0)&&(!b.load || b.sourceSite===k)){
        const dug=-moveSoil(w,b,-Math.min(.24-b.load,dt*.025));
        if(dug>0){
          b.sourceSite=k;b.load+=dug;
          gatherCompost(w,b,k,dug);
        }
      }
    }else{
      b.angle+=dt*(b.turn+.48*Math.sin(b.phase+b.id));
      const speed=(1.15+.65*b.length)/Math.sqrt(b.cells)*(.82+.38*b.genes.agility)*(.65+.55*(b.genes.night*(1-w.sun[k])+(1-b.genes.night)*w.sun[k]))*(b.scar?1.32:1)*(1+.29*Math.sin(b.phase))
        *(.8+.4*adaptationFitness(b.ecotype,w.height[k],w.sea,b.genes));
      let advanced;
      if(locomotion){
        const f=bodyFrame(w,b),c=Math.cos(b.angle),s=Math.sin(b.angle),prior=b.crawl.site;
        advanced=crawlOnSurface(w,locomotion,b,{x:f.ex*c+f.nx*s,y:f.ey*c+f.ny*s,z:f.ez*c+f.nz*s},speed*dt,dt);
        if(advanced&&prior!==b.crawl.site){
          const [x,y,z]=points[b.crawl.site],from=b.address.k;
          b.x=RADIUS*Math.atan2(x,z);b.y=LAT*Math.atan2(y,Math.hypot(x,z));b.address=addressAt(b.x/RADIUS,b.y/LAT);
          if(from!==b.address.k){
            const to=b.address.k;b.lastHop={from,to,time:w.time};b.hopsTotal=(b.hopsTotal??0)+1;
            (b.lastRoute??=[]).push(from,to);w.visitHeat[to]++;w.visitCount[to]++;w.visitsTotal++;
            chronicleHop(w,b,from,to,w.height[prior],w.height[b.crawl.site]);
          }
        }
      }else advanced=hop(w,b,Math.cos(b.angle)*speed*dt/metric(b.y),Math.sin(b.angle)*speed*dt*LAT/RADIUS);
      if(!advanced){
        b.angle+=Math.PI*.65;b.decision=0;
      }
    }
    const destination=index(b.x,b.y);
    if(b.load>.001 && destination!==b.sourceSite && (roots[destination]>=0 || b.load>=.22 || !b.nutrientLoad)){
      release(w,b);
    }
    let near=0,awayX=0,awayY=0;
    let cohesionX=0,cohesionY=0;
    for(const ally of b.bonds){
      if(ally.energy<=0)continue;
      const ux=ally.cx-b.cx,uy=ally.cy-b.cy,uz=ally.cz-b.cz;
      const ax=ux*b.cosLon-uz*b.sinLon,ay=uy*b.cosLat-(ux*b.sinLon+uz*b.cosLon)*b.sinLat;
      const gap=Math.hypot(ax,ay);
      if(gap>3.4)continue;
      if(!w.particles && b.group && b.group===ally.group && b.energy>3.8 && ally.energy<2.8){
        const gift=Math.min(dt*b.genes.social,b.energy-3.8,2.8-ally.energy);
        traceTransfer(w,`energy:${b.id}`,`energy:${ally.id}`,gift,b.energy,
          'share_energy',k,b.id,ally.id);
        b.energy-=gift;ally.energy+=gift;w.shared+=gift;b.sharing=.5;b.recipient=ally;
      }
      const pull=clamp((gap-1.05)*1.3,-.6,1.8);
      cohesionX+=ax/(gap||1)*pull+.28*Math.cos(ally.angle);
      cohesionY+=ay/(gap||1)*pull+.28*Math.sin(ally.angle);
    }
    for(let dz=-1;dz<=1;dz++)for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)
    for(let id=heads[b.bucket+dx+bins*(dy+bins*dz)];id>=0;id=links[id]){
      const o=w.animals[id];
      if(Math.abs(b.cx-o.cx)>1.18||Math.abs(b.cy-o.cy)>1.18||Math.abs(b.cz-o.cz)>1.18)continue;
      if(o===b||o.energy<=0)continue;
      const ux=b.cx-o.cx,uy=b.cy-o.cy,uz=b.cz-o.cz;
      const dx=ux*b.cosLon-uz*b.sinLon,dy=uy*b.cosLat-(ux*b.sinLon+uz*b.cosLon)*b.sinLat,d=Math.sqrt(dx*dx+dy*dy);
      if(d<.86){near++;awayX+=dx;awayY+=dy;}
      if(w.particles){
        const p=bodyPosition(w,b),q=bodyPosition(w,o);
        if((p.x-q.x)**2+(p.y-q.y)**2+(p.z-q.z)**2>1.18**2)continue;
      }
      const bonded=b.bonds.has(o);
      const familiar=bonded || recognize(b,o);
      if(!bonded && familiar && d<1.12 && b.bonds.size<3 && o.bonds.size<3 &&
        b.genes.social+o.genes.social>.88 && b.lifetime>4 && o.lifetime>4 &&
        uniform(w)<1-Math.exp(-dt*.9)){
        b.bonds.add(o);o.bonds.add(b);
      }
      if(!familiar && b.group && b.bonds.size>=2 && o.group!==b.group && d<1.16 && d>.01){
        const shove=dt*(1.16-d)*(.7+b.genes.shell)/(1+o.bonds.size*.4);
        o.angle=Math.atan2(-dy,-dx);o.stepProgress=Math.min(.5,(o.stepProgress??0)+shove);
        if(!b.defending)w.pushes++;
        b.defending=.45;
      }
    }
    if(b.bonds.size && !b.hunting){
      const strength=dt*(.8+.65*b.genes.social);
      const direction=Math.atan2(cohesionY,cohesionX);
      if(Math.hypot(cohesionX,cohesionY)>.3)
        b.angle+=Math.atan2(Math.sin(direction-b.angle),Math.cos(direction-b.angle))*Math.min(1,strength);
      if(!b.rest && Math.hypot(cohesionX,cohesionY)>.3){
        const turn=Math.atan2(cohesionY,cohesionX)-b.angle;
        b.angle+=Math.atan2(Math.sin(turn),Math.cos(turn))*Math.min(1,dt*1.6);
      }
    }else if(near>=3 && !b.hunting){
      b.rest=0;b.angle=Math.atan2(awayY,awayX);b.decision=Math.max(b.decision,.4);
    }
    if(b.crawl){
      b.crawl.intent=b.angle;
      const turn=Math.atan2(Math.sin(b.angle-previousAngle),Math.cos(b.angle-previousAngle));
      const permitted=b.crawl.last?.time===w.time&&b.crawl.last.travel>0?dt*1.35:0;
      b.angle=previousAngle+clamp(turn,-permitted,permitted);
    }
    const spent=Math.min(b.energy,dt*(.095+.04*b.genes.agility+.025*b.genes.attack+.021*Math.min(near,10))*Math.pow(b.cells,.82));
    traceTransfer(w,`energy:${b.id}`,`detritus:${k}`,spent,b.energy,'metabolic_waste',k,b.id);
    b.energy-=spent;w.detritus[k]+=spent;
    const ready=b.energy>5.5 && b.age>9 && near<5;
    b.bud=clamp(b.bud+dt*(ready?.52:-.33),0,1);
    if(ready && b.bud>=1){
      if(b.genes.adhesion>.42 && b.cells<6 && uniform(w)<b.genes.adhesion){
        // A daughter stays attached; the two cells share one reserve and velocity.
        traceTransfer(w,`energy:${b.id}`,`body:${b.id}`,CELL_MASS,b.energy,
          'grow_body',k,b.id,b.id);
        attachCell(b,divisionEnvironment(w,b,k,near));b.energy-=CELL_MASS;b.age=0;b.bud=0;
      }else if(w.animals.length+young.length<CAP){
        const dir=b.angle+b.budSide*Math.PI/2,p=offset(b.x,b.y,Math.cos(dir),Math.sin(dir));
        const child=spawn(w,p.x,p.y,b);
        if(!child)continue;
        traceTransfer(w,`energy:${b.id}`,`energy:${child.id}`,child.energy,b.energy,
          'birth_energy',child.root,b.id,child.id);
        traceTransfer(w,`energy:${b.id}`,`body:${child.id}`,CELL_MASS,b.energy-child.energy,
          'birth_body',child.root,b.id,child.id);
        b.energy-=child.energy+CELL_MASS;b.age=0;b.bud=0;young.push(child);w.births++;
      }
    }
  }
  if(w.particles)w.animals.push(...young);
  const onContact=(a,b,elapsed)=>{
    if(w.particles && a.group && a.group===b.group && a.bonds.has(b)){
      const [donor,recipient]=a.energy>b.energy?[a,b]:[b,a];
      if(donor.energy>3.8 && recipient.energy<2.8){
        const gift=Math.min(elapsed*donor.genes.social,donor.energy-3.8,2.8-recipient.energy);
        traceTransfer(w,`energy:${donor.id}`,`energy:${recipient.id}`,gift,donor.energy,
          'share_energy',index(recipient.x,recipient.y),donor.id,recipient.id);
        donor.energy-=gift;recipient.energy+=gift;w.shared+=gift;donor.sharing=.5;donor.recipient=recipient;
      }
    }
    feedOnContact(w,a,b,elapsed,index);
  };
  if(w.particles){
    applySurfaceReactions(locomotion);
    const previousMinerals=advanceParticles(w,dt);
    resolveVolumeContacts(w,dt,onContact,12,previousMinerals);
  }else solveContacts(w,dt,{move:relaxContact,metric,RADIUS,LAT,onContact});
  w.animals=w.animals.filter(b=>{
    if(b.energy>0)return true;
    const site=b.type==='plant'?feedingSite(w,b):index(b.x,b.y);chronicleDeath(w,b,site);recordDeath(w,b,site);
    if(b.plantSlot)w.plantSlots.delete(b.plantSlot);
    for(const a of b.bonds)a.bonds.delete(b);b.bonds.clear();b.group=null;
    w.wasteWater+=b.water;w.deaths++;
    if(b.rootStock){
      traceTransfer(w,`stock:${b.id}`,`detritus:${site}`,b.rootStock.amount,
        b.rootStock.amount,'unused_organic',site,b.rootStock.carrierId);
      w.detritus[site]+=b.rootStock.amount;
    }
    traceTransfer(w,`body:${b.id}`,`remains:${b.id}`,CELL_MASS*b.cells,
      CELL_MASS*b.cells,'body_remains',site,b.id);
    w.remains.push({sourceId:b.id,x:b.x,y:b.y,angle:b.angle,form:formIndex(b.genes),k:site,
      cells:b.cells,parts:bodyParts(b),crawl:b.crawl?{position:{...b.crawl.position},frame:{...b.crawl.frame}}:undefined,contactOffset:b.contactOffset?{...b.contactOffset}:undefined,depth:b.depth,amount:CELL_MASS*b.cells,fraction:1,type:b.type});
    release(w,b);w.sediment+=b.load;return false;
  });
  if(!w.particles)w.animals.push(...young);
  const shellGround=w.particles&&w.remains.length?groundSurfaceIndex(w):null;
  w.remains=w.remains.filter(r=>{
    const released=Math.min(r.amount,dt*.068*Math.sqrt(r.cells));
    traceTransfer(w,`remains:${r.sourceId}`,`detritus:${r.k}`,released,r.amount,
      'remains_decay',r.k,r.sourceId);
    r.amount-=released;r.fraction=r.amount/(CELL_MASS*r.cells);w.detritus[r.k]+=released;
    if(shellGround&&r.amount>0)settleRemains(w,r,shellGround,dt);
    return r.amount>0;
  });
  // Visit interleaved cells in a coprime permutation, with no latitude sweep.
  const batch=128,period=size/batch;
  const decay=1-Math.exp(-.018*dt*period),mixing=.09*(1-Math.exp(-.08*dt*period));
  for(let i=0;i<batch;i++){
    const k=w.decayRow;w.decayRow=(k+97)%size;
    const recycled=w.detritus[k]*decay;
    traceTransfer(w,`detritus:${k}`,`food:${k}`,recycled,w.detritus[k],
      'mineralize',k);
    w.detritus[k]-=recycled;w.food[k]+=recycled;
    if(w.height[k]>=w.sea)continue;
    for(const n of neighbors[k]){
      if(n<=k||w.height[n]>=w.sea||!materialContact(w.particles,k,n))continue;
      const flux=(w.food[k]/area[k]-w.food[n]/area[n])*Math.min(area[k],area[n])*mixing;
      if(flux>0)traceTransfer(w,`food:${k}`,`food:${n}`,flux,w.food[k],
        'nutrient_diffusion',n);
      else if(flux<0)traceTransfer(w,`food:${n}`,`food:${k}`,-flux,w.food[n],
        'nutrient_diffusion',k);
      w.food[k]-=flux;w.food[n]+=flux;
    }
  }
  if(w.time>=w.nextCensus){
    let multi=0,plants=0,startSurvivors=0;
    for(const a of w.animals){
      if(a.cells>1)multi++;
      if(a.type==='plant')plants++;
      if(w.genealogy?.get(a.id)?.bornAt===0)startSurvivors++;
    }
    w.history.push({time:w.time,total:w.animals.length,multi,plants,
      births:w.births,deaths:w.deaths,startSurvivors});
    w.nextCensus+=w.censusInterval;
  }
  advanceHydrology(w,dt);
  if(w.time-w.lastTide>=1){
    tide(w);
    for(const plant of w.animals)if(plant.type==='plant'){
      plant.plantForm=plantForm(plant.ecotype,w.height[plant.root],w.sea,plant.genes.leaf);
    }
  }
  advanceLivingNetwork(w,dt);
  advanceColonyGel(w,dt);reconcileGelPads(w);
  finishChronicleStep(w);
}
