import {morphology} from './morph.js';
import {W,H,R,NX,NY,wrap,deltaX,latitude,sculpt,terrainAt} from './planet.js';
export {W,H} from './planet.js';
export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const POPULATION_SCALE=100, BATCHES=6;
const random = (a,b) => a + Math.random()*(b-a);
const families = [
  ['Янтарь','#f4bd6f'], ['Лагуна','#79d4c6'], ['Коралл','#fa9987'],
  ['Ирис','#bfabed'], ['Лишайник','#bada84'], ['Охра','#dfab85']
];
function nearby(home, radius) {
  const angle=random(0,2*Math.PI);
  return {x:home.x+radius*Math.cos(angle), y:home.y+radius*Math.sin(angle)};
}
// Each body segment contains ten cells. The inherited traits govern growth and work.
const traits=['stride','reach','jaw','sac','uptake','endurance','recovery','longevity','growth','social'];
function inherit(parent){
  return Object.fromEntries(traits.map(key=>[key,clamp(parent?parent[key]+random(-.12,.12):random(.65,1.35),.5,1.5)]));
}
function newBody(c, parent) {
  const genes=inherit(parent?.genes);
  const morph=morphology(c,parent?.morph);
  const home=parent?.home ?? c.homes[c.serial%c.homes.length];
  const b={genes,morph,home,spread:.22,phase:random(0,6.28),parentId:parent?.id??null,stamina:1,resting:false,...nearby(home,random(3,24)), c, id:++c.serial, generation:parent?parent.generation+1:1,
    gene:genes.stride*(.75+.26*morph.length)/Math.sqrt(morph.size),
    role:parent && Math.random()<.78?parent.role:(Math.random()<.5?'runner':'digger'), age:0, lifespan:210*genes.longevity, cells:parent?30:10*Math.floor(random(3,7)), food:0, cargo:0, action:'Ищет грунт', angle:random(0,6.28), source:null, root:false};
  return b;
}
export function world() {
  const colonies=[], bodies=[], water=[];
  const regions=[];
  const regionNames=['Озёрный','Лесной','Мшистый','Северный','Речной','Степной','Южный','Каменный','Тихий','Ивовый'];
  for(let i=0;i<60;i++) {
    const district=Math.floor(i/6),slot=i%6;
    if(slot===0)regions.push({name:regionNames[district],families:[],grain:0,aid:0,granary:null,clay:0});
    const region=regions[district];
    const [base,color]=families[(slot+district)%6];
    const x=(district%5+(slot%2+.5)/2)*W/5+random(-65,65);
    const y=(Math.floor(district/5)+(Math.floor(slot/2)+.5)/3)*H/2+random(-55,55);
    const c={formOffset:Math.floor(random(0,6)),region,x,y,name:base,color,serial:0,capacity:POPULATION_SCALE*Math.floor(random(5,13)),orientation:random(0,6.28),works:[],stock:0,imports:0,exports:0,shares:0,births:0,pits:[],homes:[]};
    region.families.push(c);
    if(slot===5){
      region.granary={x:region.families.reduce((n,f)=>n+f.x,0)/6,y:region.families.reduce((n,f)=>n+f.y,0)/6};
    }
    for(let j=0;j<24;j++){
      const home=j===0?{x:c.x,y:c.y}:nearby(c,random(18,96));
      home.x=clamp(home.x,22,W-22);home.y=clamp(home.y,22,H-22);
      c.homes.push(home);
    }
    for(let j=0;j<18;j++)c.pits.push({...nearby(c,random(24,105)),clay:950,used:0});
    colonies.push(c);
    for(let j=0;j<c.capacity;j++) bodies.push(newBody(c));
  }
  const batches=Array.from({length:BATCHES},()=>[]);
  bodies.forEach((b,index)=>{b.index=index;b.lastStep=0;batches[index%BATCHES].push(b);});
  const result={regions,colonies,bodies,batches,batch:0,water,routes:[],time:0,phase:random(0,6.28),soil:new Float32Array(NX*NY),soilVersion:0,bites:0,eaten:0,contacts:0};
  const fertile=[...colonies];
  const springs=Math.floor(random(10,31));
  for(let i=0;i<springs;i++){
    const c=fertile.splice(Math.floor(Math.random()*fertile.length),1)[0];
    const spot=nearby(c,random(5,30));
    pour(result,spot.x,spot.y);
  }
  return result;
}
export function pour(w,x,y) {
  let pool=w.water.find(p=>Math.hypot(p.x-x,p.y-y)<20);
  if(pool)pool.life=1;
  else {if(w.water.length>=128)w.water.shift();w.water.push({x,y,life:1});}
}
function move(b,target,speed,dt) {
  const metric=Math.max(.045,Math.cos(latitude(b.y)));
  const dx=deltaX(target.x-b.x)*metric,dy=(target.y-b.y)*Math.PI*R/H,d=Math.hypot(dx,dy);
  if(d<5*b.genes.reach)return true;
  const m=b.morph;
  b.phase=(b.phase+dt*m.tempo)% (Math.PI*2);
  const beat=Math.sin(b.phase);
  const bend=beat*m.sway*Math.min(1,d/18);
  b.angle=Math.atan2(dy,dx)+bend;
  const pulse=m.gait==='гребёт лопастями'?.48:m.gait==='ползёт толчками'?.38:.12;
  const step=Math.min(d,speed*dt*m.stride*(1+pulse*beat));
  b.x=wrap(b.x+Math.cos(b.angle)*step/metric);b.y=clamp(b.y+Math.sin(b.angle)*step*H/(Math.PI*R),1,H-1);
  return false;
}
// A family dispatches a runner only when it can keep a reserve for its own young.
function dispatch(w){
  const busy=new Set(), expected=new Set(), candidates=new Map();
  for(const b of w.bodies){
    if(b.trip){busy.add(b.c);if(!b.trip.returning)expected.add(b.trip.to);}
    else if(b.role==='runner' && !b.root && !b.cargo && !b.resting && !b.project && Math.hypot(b.x-b.c.x,b.y-b.c.y)<35){
      if(!candidates.has(b.c)||candidates.get(b.c).genes.social<b.genes.social)candidates.set(b.c,b);
    }
  }
  for(const donor of w.colonies){
    if(donor.stock<5 || busy.has(donor))continue;
    const runner=candidates.get(donor);
    if(!runner)continue;
    let receiver=null,best=Infinity;
    for(const c of donor.region.families){
      if(c===donor || c.stock>2 || expected.has(c))continue;
      const score=Math.hypot(c.x-donor.x,c.y-donor.y)+c.stock*24;
      if(score<best){best=score;receiver=c;}
    }
    if(!receiver)continue;
    expected.add(receiver);
    donor.stock-=3;
    runner.trip={to:receiver,returning:false};
    runner.source=null;
  }
}
function carryGift(w,b,dt){
  const trip=b.trip;
  const route=w.routes.find(r=>(r.a===b.c && r.b===trip.to)||(r.b===b.c && r.a===trip.to));
  b.action=trip.returning?'Возвращается из поселения «'+trip.to.name+'»':'Несёт пищу семье «'+trip.to.name+'»';
  if(!move(b,trip.returning?b.c:trip.to,30*b.gene*(1+.1*Math.min(4,route?.visits||0)),dt))return;
  if(trip.returning){b.trip=null;return;}
  const district=b.c.region;
  const levy=district.clay>=30 && district.grain<24?1:0;
  district.grain+=levy;
  trip.to.stock=Math.min(32,trip.to.stock+3-levy);trip.to.imports++;b.c.exports++;
  if(route)route.visits++;else w.routes.push({a:b.c,b:trip.to,visits:1});
  trip.returning=true;
}
// Broad phase in longitude/latitude buckets; narrow phase uses tangent distance and relief.
const pitchContact=12, cols=Math.ceil(W/pitchContact);
function cell(x,y){return Math.floor(y/pitchContact)*cols+Math.floor(wrap(x)/W*cols);}
function buildContacts(w){
  w.neighbors=new Map();
  for(const b of w.bodies){
    if(b.cells<=0)continue;
    const k=cell(b.x,b.y),group=w.neighbors.get(k);
    if(group)group.push(b);else w.neighbors.set(k,[b]);
  }
}
function interact(w,b,dt){
  const metric=Math.max(.045,Math.cos(latitude(b.y))),base=Math.floor(wrap(b.x)/W*cols),row=Math.floor(b.y/pitchContact);
  const hunter=b.morph.jaw>.6 && b.food<1.6 && w.time>=(b.nextBite||0);
  let nearest=null,best=Infinity;
  for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
    const list=w.neighbors.get((row+j)*cols+(base+i+cols)%cols);if(!list)continue;
    const start=(b.id+Math.floor(w.time*3))%list.length;
    for(let n=0;n<Math.min(4,list.length);n++){
      const other=list[(start+n)%list.length];if(other===b||other.cells<=0)continue;
      const dx=deltaX(other.x-b.x)*metric,dy=(other.y-b.y)*Math.PI*R/H,d2=dx*dx+dy*dy;
      if(d2<best){best=d2;nearest=other;}
    }
  }
  if(!nearest || best>144)return false;
  const dx=deltaX(nearest.x-b.x)*metric,dy=(nearest.y-b.y)*Math.PI*R/H;
  const d=Math.sqrt(best),reach=1.6*(b.morph.size+nearest.morph.size);
  const dz=terrainAt(w,b.x,b.y)-terrainAt(w,nearest.x,nearest.y)+(b.morph.size-nearest.morph.size)*.6;
  const distance=Math.hypot(d,dz);
  if(distance<reach){
    const shift=Math.min(2,(reach-distance)*.55),ux=d>.001?dx/d:1,uy=d>.001?dy/d:0;
    b.x=wrap(b.x-ux*shift/metric);b.y=clamp(b.y-uy*shift*H/(Math.PI*R),1,H-1);w.contacts++;
  }
  if(!hunter || nearest.morph.jaw>=b.morph.jaw || nearest.morph.size>1.3*b.morph.size)return false;
  if(distance>reach+1){b.action='Преследует добычу';move(b,nearest,26*b.gene,dt);return true;}
  const bite=Math.min(nearest.cells,8+Math.round(b.genes.jaw*5));
  nearest.cells-=bite;b.food+=bite/6;b.stamina=Math.min(1,b.stamina+.12);
  b.lastPrey=nearest;b.nextBite=w.time+4;nearest.hurtUntil=w.time+1.4;b.attackUntil=w.time+.8;
  b.action='Поедает добычу';w.bites++;if(nearest.cells===0)w.eaten++;
  return true;
}
export function step(w,dt) {
  w.time+=dt;
  for(const p of w.water)p.life-=dt/38;
  w.water=w.water.filter(p=>p.life>0);
  for(const c of w.colonies)for(const p of c.pits)p.clay=Math.min(950,p.clay+dt*6);
  // Exposed earth slowly weathers. Families must keep carrying clay to maintain shelter.
  if(Math.floor(w.time/7)!==Math.floor((w.time-dt)/7)){
    for(const c of w.colonies)if(c.works.length>16)c.works.pop();
  }
  if(Math.floor(w.time/2)!==Math.floor((w.time-dt)/2)){
    for(const district of w.regions){
      const hungry=district.families.reduce((a,b)=>a.stock<b.stock?a:b);
      if(district.grain>=2 && hungry.stock<2){district.grain-=2;hungry.stock+=2;district.aid++;}
    }
    dispatch(w);
  }
  // Index wet circles once per tick, including every bucket they overlap.
  const pools=new Map(), pitch=128, columns=Math.ceil(W/pitch)+2;
  for(const p of w.water){
    const r=66*Math.sqrt(p.life);
    for(let y=Math.floor((p.y-r)/pitch);y<=Math.floor((p.y+r)/pitch);y++)
      for(let x=Math.floor((p.x-r)/pitch);x<=Math.floor((p.x+r)/pitch);x++){
        const key=y*columns+x;
        if(!pools.has(key))pools.set(key,[]);
        pools.get(key).push(p);
      }
  }
  const young=[];
  if(w.batch===0 || !w.neighbors)buildContacts(w);
  const cohort=w.batches[w.batch];
  w.batch=(w.batch+1)%BATCHES;
  for(const b of cohort) {
    const dt=w.time-b.lastStep;
    b.lastStep=w.time;
    const spreading=b.root || b.resting || w.time<b.attackUntil;
    b.spread+=((spreading?1:.12)-b.spread)*(1-Math.exp(-dt*(spreading?2.8:.75)));
    const c=b.c;
    if(b.cells<=0)continue;
    if(b.lastPrey && w.time>b.nextBite)b.lastPrey=null;
    b.age+=dt;
    if(interact(w,b,dt))continue;
    if(w.time<b.hurtUntil){b.action='Ускользает после укуса';move(b,b.home,32*b.gene,dt);continue;}
    if(b.resting){
      b.stamina+=dt*.32*b.genes.recovery;b.action='Восстанавливает силы';
      if(b.stamina>=1)b.resting=false;
      continue;
    }
    b.stamina-=dt*.025/b.genes.endurance;
    if(b.stamina<=0)b.resting=true;
    if(b.project){
      b.action='Несёт глину на общий склад';
      if(move(b,c.region.granary,24*b.gene,dt)){
        sculpt(w,c.region.granary.x,c.region.granary.y,b.cargo*.035);
        c.region.clay=Math.min(30,c.region.clay+b.cargo);b.cargo=0;b.project=false;b.source=null;
      }
      continue;
    }
    if(b.trip){carryGift(w,b,dt);continue;}
    const pace=b.role==='runner'?1.25:.95;
    const wet=pools.get(Math.floor(b.y/pitch)*columns+Math.floor(b.x/pitch))?.some(p=>(p.x-b.x)**2+(p.y-b.y)**2<4356*p.life);
    b.root=wet && b.food<2*b.genes.sac && !b.cargo;
    if(b.root){b.food+=dt*.95*b.genes.uptake*(1+Math.min(.6,b.morph.fin*.14));b.action='Раскрылась и питается';continue;}
    if(b.cargo || b.food>=2*b.genes.sac){
      b.action=b.food>=2*b.genes.sac?'Несёт пищу семье':'Несёт комок к гнезду';
      if(!move(b,b.home,19*b.gene*pace,dt))continue;
      if(b.cargo){
        sculpt(w,b.home.x,b.home.y,b.cargo*.035);
        if(c.works.length<112){
          const n=c.works.length, room=Math.floor(n/32), ring=Math.floor(n%32/16);
          const a=(n%16)/16*5.45+c.orientation+room*.76;
          const branch=c.orientation+room*2.15;
          const offset=room===0?0:20+room*3;
          c.works.push({x:c.x+Math.cos(branch)*offset+Math.cos(a)*(14+ring*3),y:c.y+Math.sin(branch)*offset+Math.sin(a)*(12+ring*2.7),a});
        }
        b.cargo=0;
      }
      c.stock=Math.min(32,c.stock+b.food);b.food=0;
      // Food collected by the family matures the next visitor to the nest.
      if(c.stock>=1/b.genes.growth && b.cells<70){c.stock-=1/b.genes.growth;c.shares++;b.cells=Math.min(70,b.cells+10);}
      if(c.works.length>=12 && b.cells>=70 && c.stock>=2 && c.capacity<32*POPULATION_SCALE){
        c.stock-=2;b.cells-=20;c.births++;c.capacity++;young.push(newBody(c,b));
      }
      b.source=null;
    }else{
      if(!b.source || b.source.clay<1){
        const pit=c.pits[Math.floor(Math.random()*c.pits.length)];
        b.source=pit.clay>=1?pit:c.pits.find(p=>p.clay>=1);
      }
      if(!b.source){b.action='Ждёт у залежи';continue;}
      b.action='Идёт к залежи';
      if(move(b,b.source,23*b.gene*pace,dt)){
        b.cargo=(b.morph.jaw>=.8 || (b.role==='digger' && b.genes.jaw>1)) && b.source.clay>=2?2:1;
        b.project=c.works.length>=8 && c.region.clay<30 && b.role==='digger' && Math.random()<.30;
        sculpt(w,b.source.x,b.source.y,-.035*b.cargo);
        b.source.clay-=b.cargo;b.source.used+=b.cargo;b.food+=.65;
      }
    }
  }
  for(let i=cohort.length-1;i>=0;i--){
    const b=cohort[i];
    if(b.cells>0 && (b.trip || b.project || b.age<b.lifespan || b.c.capacity<=4*POPULATION_SCALE))continue;
    b.c.capacity--;
    const tail=w.bodies.pop();
    if(tail!==b){w.bodies[b.index]=tail;tail.index=b.index;}
    cohort[i]=cohort[cohort.length-1];cohort.pop();
  }
  for(const b of young){
    b.index=w.bodies.length;b.lastStep=w.time;
    w.bodies.push(b);w.batches[b.id%BATCHES].push(b);
  }
}
