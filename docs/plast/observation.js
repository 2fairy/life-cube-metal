import {RADIUS,LAT} from './world.js?v=geodesic2';
import {ancestry} from './genealogy.js';
import {materialTraceAt} from './material-trace.js';

export const when=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const trait={elongation:'вытянутость',shell:'оболочка',agility:'подвижность',attack:'сила укуса',adhesion:'сцепление',aquatic:'движение в воде',warmth:'теплолюбивость',night:'ночная активность',outline:'контур',social:'общительность',leaf:'усвоение света',signal:'сигнал родства',ecotype:'среда обитания',wetness:'приспособление к воде'};
const value=v=>typeof v==='number'?v.toFixed(2):({aquatic:'водная',amphibious:'береговая',terrestrial:'наземная',true:'да',false:'нет'})[v]??String(v);
export function heritageText(w,id){
  const [actor,...parents]=ancestry(w,id,6);
  if(!actor)return '';
  if(actor.parentId==null)return 'Основатель линии №'+actor.lineageId+' · поколение 0';
  const changes=Object.entries(actor.changes).map(([k,v])=>(trait[k]??k)+' '+value(v.from)+' → '+value(v.to));
  return 'Линия №'+actor.lineageId+' · поколение '+actor.generation+
    '\nПредки: '+parents.map(p=>'№'+p.id+(p.diedAt==null?'':' †')).join(' ← ')+
    '\nСохранились: '+(actor.inherited.map(k=>trait[k]??k).join(', ')||'все признаки изменились')+
    (changes.length?'\nИзменились: '+changes.join(', '):'');
}

const transfers={gel_secretion:'Клетка выделила шарик слизи',gel_weld:'Шарики вложили вещество в перемычку',gel_coalescence:'Капли слились',gel_decay:'Слизь вернулась в перегной',filament_rupture:'Разорванная нить вернулась в перегной',filament_growth:'Из запаса продуцента выросла нить',filament_decay:'Ткань вернулась в перегной',origin:'Начало наблюдения',root_uptake:'Усвоено корнем',root_delivery:'Усвоено после доставки',eat_plant:'Съедено растение',eat_prey:'Поглощена живая ткань',eat_detritus:'Поедание перегноя',eat_nutrient:'Усвоено с участка',feeding_waste:'Остатки пищи',metabolic_waste:'Выделено в грунт',stress_waste:'Потери при стрессе',death_waste:'Возвращено после гибели',body_remains:'Останки тела',remains_decay:'Разложение останков',mineralize:'Перегной стал доступным питанием',nutrient_diffusion:'Перенос водой',pore_diffusion:'Перенос через влажную пору',gather_organic:'Собрана органика',deliver_organic:'Доставлено к корню',drop_organic:'Органика оставлена',unused_organic:'Возврат запаса корня',share_energy:'Передано соседу',birth_energy:'Питание потомка',birth_body:'Тело потомка',grow_body:'Рост тела',runoff:'Перенос стоком'};
export function observedPath(w,site){
  const trace=materialTraceAt(w,site,{limit:512});
  const byId=new Map(trace.events.map(e=>[e.id,e]));
  // Show one connected branch. Sibling transfers need not share a destination.
  let best=[],bestScore=-1;
  for(const end of trace.events){
    const chain=[];let e=end;
    while(e){chain.push(e);e=byId.get(e.parentId);}
    const score=new Set(chain.map(n=>n.kind)).size*1000+Math.min(999,chain.length);
    if(score>=bestScore){bestScore=score;best=chain.reverse();}
  }
  return {points:best.map(e=>({x:e.lon*RADIUS,y:e.lat*LAT,time:e.time,amount:e.amount,kind:e.kind,organismId:e.recipientId??e.sourceId})),
    text:best.length?(best[0].parentId?'Ранние звенья вне окна записи.\n':'')+best.slice(-7).map(e=>when(e.time)+' · '+(transfers[e.kind]??e.kind)+(e.recipientId?' → №'+e.recipientId:e.sourceId?' · №'+e.sourceId:'')+' · '+e.amount.toPrecision(2)).join('\n')+
    (trace.droppedAmount>.0002?'\nМелкие доли вышли из наблюдения.':''):'На участке пока нет помеченного вещества.'};
}
