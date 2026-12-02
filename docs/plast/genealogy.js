import {pigmentRGB} from './pigment.js';

// Immutable birth/death evidence is kept separately from the living population.
// Every birth has exactly one parent; archives survive carcass decomposition.
const rounded = value => Math.round(value * 1e5) / 1e5;
const siteOf = (w, b, k) => ({x: rounded(b.x), y: rounded(b.y),
  elevation: rounded(w.height[k] - w.sea), habitat: w.height[k] < w.sea ? 'water' : 'land'});

export function initializeGenealogy(w) {
  w.genealogy = new Map();
  w.nextGenealogyPrune=60;
}

export function recordBirth(w, b, parent = null) {
  const k = b.root;
  const genes = {...b.genes};
  const changes = {}, inherited = [];
  if (parent) {
    for (const [key, value] of Object.entries(genes)) {
      if (value === parent.genes[key]) inherited.push(key);
      else changes[key] = {from: parent.genes[key], to: value};
    }
    if (b.ecotype === parent.ecotype) inherited.push('ecotype');
    else changes.ecotype = {from: parent.ecotype, to: b.ecotype};
  }
  b.parentId = parent?.id ?? null;
  const entry = {id:b.id,parentId:b.parentId,lineageId:b.lineageId,pigment:b.pigment,pigmentShift:b.pigmentShift,
    generation:b.generation,bornAt:rounded(w.time),diedAt:null,
    typeAtBirth:b.type,ecotypeAtBirth:b.ecotype,plantFormAtBirth:b.plantForm,
    genes,changes,inherited,children:[],birthSite:siteOf(w,b,k),deathSite:null,
    habitatTrail:[{time:rounded(w.time),...siteOf(w,b,k)}]};
  w.genealogy.set(b.id,entry);
  if (parent) w.genealogy.get(parent.id)?.children.push(b.id);
  return entry;
}

export function recordHabitat(w,b,k) {
  const entry=w.genealogy.get(b.id);
  if(!entry)return;
  const last=entry.habitatTrail.at(-1),elevation=w.height[k]-w.sea;
  const habitat=elevation<0?'water':'land';
  if(habitat!==last.habitat || Math.abs(elevation-last.elevation)>.6 && w.time-last.time>=15){
    const site=siteOf(w,b,k);
    entry.habitatTrail.push({time:rounded(w.time),...site});
    if(entry.habitatTrail.length>32)entry.habitatTrail.splice(1,1);
  }
}

export function recordDeath(w,b,k=b.root) {
  const entry=w.genealogy.get(b.id);
  if(!entry||entry.diedAt!==null)return;
  entry.diedAt=rounded(w.time);
  entry.deathSite=siteOf(w,b,k);
  entry.typeAtDeath=b.type;
  entry.cellsAtDeath=b.cells;
  entry.energyAtDeath=rounded(b.energy);
}

export function pruneGenealogy(w,retention=120) {
  if(w.time<w.nextGenealogyPrune)return 0;
  w.nextGenealogyPrune=w.time+60;
  const keep=new Set(w.animals.map(b=>b.id));
  for(const entry of w.genealogy.values())
    if(entry.diedAt!==null && w.time-entry.diedAt<=retention)keep.add(entry.id);
  const queue=[...keep];
  for(let i=0;i<queue.length;i++){
    const parentId=w.genealogy.get(queue[i])?.parentId;
    if(parentId!==null&&parentId!==undefined&&!keep.has(parentId)){
      keep.add(parentId);queue.push(parentId);
    }
  }
  let removed=0;
  for(const [id] of w.genealogy)if(!keep.has(id)){w.genealogy.delete(id);removed++;}
  if(removed)for(const entry of w.genealogy.values())
    entry.children=entry.children.filter(id=>keep.has(id));
  return removed;
}

export function ancestry(w,id,limit=8) {
  const path=[];let current=w.genealogy?.get(id);
  while(current&&path.length<limit){path.push(current);current=w.genealogy.get(current.parentId);}
  return path;
}

export function descendantBranch(w,id,{livingOnly=false,limit=1000}={}) {
  const root=w.genealogy?.get(id);if(!root)return [];
  const live=livingOnly?new Set(w.animals.map(b=>b.id)):null;
  const result=[],queue=[id];
  for(let i=0;i<queue.length&&result.length<limit;i++){
    const entry=w.genealogy.get(queue[i]);if(!entry)continue;
    if(!live||live.has(entry.id))result.push(entry);
    queue.push(...entry.children);
  }
  return result;
}

export function followDescendant(w,id) {
  const current=w.animals.find(b=>b.id===id);
  if(current)return current;
  const candidates=descendantBranch(w,id,{livingOnly:true,limit:Infinity});
  if(!candidates.length)return null;
  const best=candidates.reduce((a,b)=>b.generation>a.generation||b.generation===a.generation&&b.id>a.id?b:a);
  return w.animals.find(b=>b.id===best.id)??null;
}

export function lineageColor(lineageId,w) {
  const entry=w?.genealogy?.get(lineageId);
  const rgb=pigmentRGB(entry?.pigment,entry?.pigmentShift);
  if(rgb)return 'rgb('+rgb.join(' ')+')';
  // Legacy worlds without recorded pigment retain their stable ID colour.
  let h=Math.imul(lineageId|0,0x9e3779b1)>>>0;
  h^=h>>>16;h=Math.imul(h,0x85ebca6b)>>>0;h^=h>>>13;
  h>>>=0;
  return `hsl(${h%360} 65% 48%)`;
}

export function describeHeritage(w,id) {
  const entry=w.genealogy?.get(id);if(!entry)return 'Родословная не найдена';
  const parent=entry.parentId===null?'основатель':`родитель №${entry.parentId}`;
  const changed=Object.keys(entry.changes);
  return `Поколение ${entry.generation} · ${parent} · линия №${entry.lineageId}`+
    (changed.length?` · изменения: ${changed.join(', ')}`:' · признаки унаследованы');
}

export function exportLineageProtocol(w,id) {
  const branch=descendantBranch(w,id,{limit:Infinity});
  const ancestors=ancestry(w,id,Infinity).slice(1).reverse();
  const entries=[...ancestors,...branch];
  const events=entries.flatMap(entry=>[
    {event:'birth',time:entry.bornAt,id:entry.id,parentId:entry.parentId},
    ...(entry.diedAt===null?[]:[{event:'death',time:entry.diedAt,id:entry.id}])
  ]).sort((a,b)=>a.time-b.time||a.id-b.id);
  return {schema:'life-cube-genealogy/v1',exportedAt:rounded(w.time),focusId:id,
    lineageId:w.genealogy?.get(id)?.lineageId??null,
    individuals:entries.map(entry=>structuredClone(entry)),events};
}
