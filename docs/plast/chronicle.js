import {cell,size} from './surface.js?v=geodesic2';
import {HEX_COUNT,addressCenter,hexAddress} from './atlas-grid.js';
import {pruneGenealogy} from './genealogy.js';

const round=(n,d=2)=>Math.round(n*10**d)/10**d;
const terrain=(w,k)=>Object.freeze({elevation:round(w.height[k]-w.sea),
  food:round(w.food[k]),detritus:round(w.detritus[k]),
  temperature:round(w.temperature[k]),cloud:round(w.cloud[k]),
  surfaceWater:round(w.surfaceWater?.[k]??0,4)});
const climateBaseline=(w,k)=>Object.freeze({
  elevation:round(w.eventClimateBaseline.height[k]-w.eventClimateBaseline.sea),
  food:round(w.eventClimateBaseline.food[k]),detritus:round(w.eventClimateBaseline.detritus[k]),
  temperature:round(w.eventClimateBaseline.temperature[k]),cloud:round(w.eventClimateBaseline.cloud[k]),
  surfaceWater:round(w.eventClimateBaseline.surfaceWater[k],4)});
function saveClimateBaseline(w){
  const baseline=w.eventClimateBaseline;
  baseline.sea=w.sea;
  for(const key of ['height','food','detritus','temperature','cloud','surfaceWater'])
    baseline[key].set(w[key]);
}
const place=(w,x,y)=>cell(x/w.chronicleRadius,y/w.chronicleLat);
const condition=s=>`высота ${s.elevation}, питание ${s.food}, температура ${s.temperature} °C`;

function append(w,kind,title,site,x,y,chain,{significant=false,lineageId,organismId,otherId,before,after,cooldown=12}={}) {
  const previous=w.eventCooldown.get(kind)??-Infinity;
  if(w.time-previous<cooldown)return null;
  w.eventCooldown.set(kind,w.time);
  const important=significant&&w.time-w.lastSignificantEvent>=15;
  if(important)w.lastSignificantEvent=w.time;
  const event=Object.freeze({id:++w.eventSerial,time:round(w.time,3),kind,title,site,x:round(x,4),y:round(y,4),
    chain:Object.freeze([...chain]),significant:important,
    ...(lineageId===undefined?{}:{lineageId}),...(organismId===undefined?{}:{organismId}),
    ...(otherId===undefined?{}:{otherId}),before,after});
  w.events.push(event);
  if(w.events.length>96)w.events.shift();
  return event;
}

export function initializeChronicle(w,{RADIUS,LAT}={}) {
  w.events=[];w.eventSerial=0;w.eventCooldown=new Map();w.lastSignificantEvent=-Infinity;
  w.chronicleRadius=RADIUS;w.chronicleLat=LAT;
  w.eventOccupied=new Uint8Array(HEX_COUNT);
  for(const b of w.animals)w.eventOccupied[b.address.k]=1;
  w.eventDeathSites=new Set();w.eventDeathEvidence=new Map();
  w.eventTotalBefore=new Uint16Array(size);
  w.eventPlantBefore=new Uint16Array(size);
  w.eventLastPlantCount=w.animals.filter(b=>b.type==='plant').length;
  w.eventLastClimateTime=0;
  w.eventCultivatedBefore=w.cultivatedUptake;
  w.eventClimateBaseline={sea:w.sea,height:w.height.slice(),food:w.food.slice(),
    detritus:w.detritus.slice(),temperature:w.temperature.slice(),cloud:w.cloud.slice(),
    surfaceWater:w.surfaceWater.slice()};
}

export function beginChronicleStep(w) {
  if(!w.events)return;
  w.eventTotalBefore.fill(0);w.eventPlantBefore.fill(0);
  for(const b of w.animals){
    const k=place(w,b.x,b.y);w.eventTotalBefore[k]++;
    if(b.type==='plant')w.eventPlantBefore[k]++;
  }
  w.eventDeathSites.clear();w.eventDeathEvidence.clear();
  w.eventCultivatedBefore=w.cultivatedUptake;
}

export function chronicleHop(w,b,fromHex,toHex,fromHeight,toHeight) {
  if(!w.events)return;
  const origin=addressCenter(hexAddress(fromHex));
  const from=place(w,origin.lon*w.chronicleRadius,origin.lat*w.chronicleLat);
  const fromSnapshot=terrain(w,from);
  // The caller has already moved b to its destination.
  const to=place(w,b.x,b.y),after=terrain(w,to);
  const crossed=(fromHeight<w.sea)!==(toHeight<w.sea);
  if(crossed)append(w,'shore_crossing','Переход через берег',to,b.x,b.y,
    [`Особь №${b.id} перешла из ${fromHeight<w.sea?'воды':'суши'} в ${toHeight<w.sea?'воду':'сушу'}.`,
      `До: высота ${round(fromHeight-w.sea)}; после: ${condition(after)}.`],
    {significant:true,lineageId:b.lineageId,organismId:b.id,before:fromSnapshot,after,cooldown:15});
  if(!w.eventOccupied[toHex]){
    w.eventOccupied[toHex]=1;
    append(w,'new_site','Освоен новый участок',to,b.x,b.y,
      [`До перехода участок ${toHex} не был занят в этом запуске.`,
        `Особь №${b.id} вошла на него; ${condition(after)}.`],
      {significant:true,lineageId:b.lineageId,organismId:b.id,
        before:Object.freeze({...after,occupants:0}),after:Object.freeze({...after,occupants:1}),cooldown:9});
  }
}

export function chronicleBirth(w,b,parent) {
  if(!w.events||!parent)return;
  const k=place(w,b.x,b.y),snapshot=terrain(w,k);
  if(parent.ecotype!==b.ecotype)append(w,'lineage_split','Линия освоила другой облик',k,b.x,b.y,
    [`От особи №${parent.id} родилась особь №${b.id}.`,
      `Экотип изменился: ${parent.ecotype} → ${b.ecotype}; ${condition(snapshot)}.`],
    {significant:true,lineageId:b.lineageId,organismId:b.id,otherId:parent.id,
      before:snapshot,after:snapshot,cooldown:20});
  if(!w.eventOccupied[b.address.k]){
    w.eventOccupied[b.address.k]=1;
    append(w,'new_site','Освоен новый участок',k,b.x,b.y,
      [`Участок ${b.address.k} не был занят в этом запуске.`,
        `Здесь родилась особь №${b.id}; ${condition(snapshot)}.`],
      {significant:true,lineageId:b.lineageId,organismId:b.id,otherId:parent.id,
        before:Object.freeze({...snapshot,occupants:0}),after:Object.freeze({...snapshot,occupants:1}),cooldown:9});
  }
}

export function chronicleDeath(w,b,k) {
  if(!w.events)return;
  w.eventDeathSites.add(k);
  if(!w.eventDeathEvidence.has(k))w.eventDeathEvidence.set(k,{b,snapshot:terrain(w,k)});
  if(b.lifetime<b.lifespan && w.food[k]<.06 && w.detritus[k]<.06 && !b.scar){
    const snapshot=terrain(w,k);
    append(w,'food_shortage','Смерть при нехватке питания',k,b.x,b.y,
      [`Особь №${b.id} погибла до предельного возраста.`,
        `На участке оставалось ${snapshot.food} питания и ${snapshot.detritus} перегноя; точная доля причин неизвестна.`],
      {significant:true,lineageId:b.lineageId,organismId:b.id,before:snapshot,after:snapshot,cooldown:18});
  }
}

export function finishChronicleStep(w) {
  if(!w.events)return;
  if(w.eventDeathSites.size){
    const alive=new Map();
    for(const b of w.animals){const k=place(w,b.x,b.y);if(w.eventDeathSites.has(k))alive.set(k,(alive.get(k)??0)+1);}
    for(const k of w.eventDeathSites){
      if(!w.eventTotalBefore[k]||alive.get(k))continue;
      const {b,snapshot}=w.eventDeathEvidence.get(k);
      append(w,'local_disappearance','На участке исчезли особи',k,b.x,b.y,
        [`До шага на участке было ${w.eventTotalBefore[k]} особей, после — 0.`,
          `Последняя отмеченная гибель — №${b.id}; ${condition(snapshot)}.`],
        {significant:w.eventTotalBefore[k]>=2,lineageId:b.lineageId,organismId:b.id,
          before:Object.freeze({...snapshot,occupants:w.eventTotalBefore[k]}),
          after:Object.freeze({...terrain(w,k),occupants:0}),cooldown:20});
    }
  }
  const cultivated=w.cultivatedUptake-w.eventCultivatedBefore;
  if(cultivated>.04){
    const plant=w.animals.find(b=>b.lastCultivation?.time===w.time);
    if(plant){const k=plant.root,snapshot=terrain(w,k),transfer=plant.lastCultivation;
      append(w,'cultivation','Перенесённая органика усвоена',k,plant.x,plant.y,
        [`Особь №${transfer.carrierId} доставила питание из участка ${transfer.sourceSite}.`,
          `Растение №${plant.id} усвоило ${round(transfer.amount,3)}; ${condition(snapshot)}.`],
        {significant:true,lineageId:plant.lineageId,organismId:plant.id,otherId:transfer.carrierId,
          before:terrain(w,transfer.sourceSite),after:snapshot,cooldown:16});
    }
  }
  if(w.time-w.eventLastClimateTime>=8){
    const plants=w.animals.filter(b=>b.type==='plant');
    const previous=w.eventLastPlantCount,current=plants.length,loss=previous-current;
    if(loss>=Math.max(8,previous*.012)){
      const cold=plants.find(b=>w.temperature[b.root]<8);
      const dry=plants.find(b=>w.height[b.root]>=w.sea && w.cloud[b.root]<.23 && w.surfaceWater[b.root]<.001);
      const witness=cold??dry;
      if(witness){const k=witness.root,snapshot=terrain(w,k),before=climateBaseline(w,k),kind=cold?'cold_plants':'dry_plants';
        append(w,kind,cold?'Растений меньше во время холода':'Растений меньше при сухости',
          k,witness.x,witness.y,[`За ${round(w.time-w.eventLastClimateTime)} с растений стало ${previous} → ${current}.`,
            `На отмеченном участке до: ${condition(before)}; теперь ${condition(snapshot)}. Совпадение не доказывает единственную причину.`],
          {significant:true,before,after:snapshot,cooldown:24});
      }
    }
    w.eventLastPlantCount=current;w.eventLastClimateTime=w.time;
    saveClimateBaseline(w);
  }
  pruneGenealogy(w);
}
