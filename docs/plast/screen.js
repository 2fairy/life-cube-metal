import {connectedWalls} from './load-paths.js?v=collective-1';
import {followDescendant} from './genealogy.js';
import {watchMaterialSite} from './material-trace.js';
import {heritageText,observedPath,when} from './observation.js';
import {addressLabel,addressAt} from './atlas-grid.js';
import {cell,area,points} from './surface.js?v=geodesic2';
import {mountTimeline} from './timeline.js';
import {describeDiet,rootLight,habitat,LAT,sample,RADIUS,clamp,createWorld,step} from './world.js?v=geodesic2';
import {renderer,viewScale} from './particle-view.js';
import {bodyParts} from './body.js';
import {attachWaterView,strongestSurfaceStream} from './water-view.js?v=alluvium-1';
import {axes} from './orbit-camera.js';
import {openingView,tissueView,contactField,bodyView} from './observer-view.js?v=fronts-1';
const $=id=>document.getElementById(id),canvas=document.querySelector('canvas'),touches=new Map();
const timeline=mountTimeline($('timeline'),showEvent);
let render;try{render=renderer(canvas);}catch(error){$('hint').hidden=false;$('hint').textContent=error.message;throw error;}
let w,zoom=1,targetZoom=1,pivot=[0,0,0],selectedCell=0,lon=0,lat=0,scale=1,width=1,height=1,paused=false,speed=1;
let selection=null,press=null,dragged=false;
let lastCensus=-Infinity,initialFood=0,awaitingJunction=false;
let followed=null,lineRoot=null,epochWorker=null,shownEvents=null,shownPerson=null;
const parameters=new URLSearchParams(location.search);
const controls={density:'Плотность',foci:'Очаги',proximity:'Близость очагов',cohesion:'Сцепление',moisture:'Влага',nutrition:'Питание'};
const form=$('initialForm'),setup=$('worldSetup');
const maxZoom=3;
const shapes=['heap','ball','bed','atlas'];
const randomSeed=()=>crypto.getRandomValues(new Uint32Array(1))[0];
for(const [name,title] of Object.entries(controls)){
  if(form.elements[name])continue;
  const label=document.createElement('label'),input=document.createElement('input');
  input.type='number'; input.name=name; input.min=name==='foci'?1:0; input.max=name==='foci'?12:1;
  input.step=name==='foci'?'1':'any'; input.placeholder='По коду мира';label.append(title,input);$('conditionFields').append(label);
}
function optionsFrom(query){
  const n=Number(query.get('seed'));
  const seed=query.has('seed')&&Number.isInteger(n)&&n>=0&&n<=0xffffffff?n:randomSeed();
  const conditions={};
  for(const name of Object.keys(controls)){
    if(!query.get(name)?.trim())continue;
    const value=Number(query.get(name));
    if(Number.isFinite(value))conditions[name]=name==='foci'?clamp(Math.round(value),1,12):clamp(value,0,1);
  }
  const named=query.get('shape')??query.get('start');
  const shape=shapes.includes(named)?named:!named&&query.get('population')==='10000'?'atlas':'heap';
  const legacy=shape==='atlas';
  const requested=Number(query.get('population'));
  const population=Number.isInteger(requested)&&requested>=1&&requested<=10000?requested:legacy?5000:16;
  return {population,smallStart:!legacy,shape,seed,conditions};
}
let cameraTrip=null,wheelAnchor=null,groundView=null;
function focusWeight(level){return clamp((1-1/level)*1.6,0,1);}
function cameraFocus(){
  const weight=focusWeight(zoom);
  return weight?pivot.map(v=>v*weight):null;
}
// Orbit, pan and zoom all operate on one continuous optical path. The
// destination may move during travel when following a living organism.
function travelTo(point,level,orbit){
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  level=clamp(level,.8,maxZoom);wheelAnchor=null;targetZoom=level;
  if(reduced){cameraTrip=null;pivot=point;zoom=level;if(orbit){lon=orbit.lon;lat=orbit.lat;}return;}
  cameraTrip={from:pivot.slice(),to:point,start:performance.now(),zoom:Math.log(zoom),orbit:orbit?{lon,lat,dx:Math.atan2(Math.sin(orbit.lon-lon),Math.cos(orbit.lon-lon)),dy:orbit.lat-lat}:null,
    duration:320+90*Math.abs(Math.log(level/zoom))};
}
function focusBody(body,level,index=0,reorient=false){
  selection=followed=body; selectedCell=clamp(index,0,body.cells-1);
  travelTo(render.bodyPoint(w,body,selectedCell),level,reorient?bodyView(w,body,{lon,lat}):null);
}
function focusSite(site,level,orbit){
  followed=null;selectedCell=0;
  travelTo(site.point??render.sitePoint(w,site.x,site.y)??[0,0,0],level,orbit);
}
function playLabel(){ $('pause').textContent=paused?'Продолжить':'Пауза'; }
const displaysWater=()=>['terrain','rivers'].includes($('layer').value);
function stopEpoch(){if(epochWorker){epochWorker.terminate();epochWorker=null;}}
function startEpoch(){
  if(epochWorker)return;
  paused=false;acc=0;playLabel();
  const worker=epochWorker=new Worker(new URL('./epoch-worker.js?v=alluvium-1',import.meta.url),{type:'module'});
  $('hint').hidden=false;$('hint').textContent='До события · год '+Math.floor(w.time/w.orbit.year);
  worker.onmessage=({data})=>{
    if(worker!==epochWorker)return;
    if(!data.world){$('hint').textContent='До события · год '+Math.floor(data.time/w.orbit.year)+' · '+when(data.time);return;}
    const focusId=selection?.id,followId=followed?.id;
    w=data.world;attachWaterView(w,data.water);stopEpoch();acc=0;
    paused=data.reason!=='pause'||speed===0;
    if(focusId){
      selection=w.animals.find(b=>b.id===focusId)??(lineRoot?followDescendant(w,lineRoot):w.remains.find(r=>r.sourceId===focusId));
      followed=selection?.id && (followId||lineRoot)?selection:null;
    }
    shownEvents=null;shownPerson=null;lastCensus=-Infinity;previousFrame=null;playLabel();
    if(stopAtJunction()){$('hint').hidden=true;return;}
    if(data.reason==='pause'&&!speed&&!setup.open&&resumeEpochAfterSetup){
      resumeEpochAfterSetup=false;startEpoch();return;
    }
    if(data.reason!=='pause')resumeEpochAfterSetup=false;
    const event=data.eventId&&w.events.find(e=>e.id===data.eventId);
    $('hint').hidden=true;
    if(event)showEvent(event,true);
    else if(data.reason==='horizon'){
      $('hint').hidden=false;$('hint').textContent=w.animals.length?'Прошло 100 модельных лет':'Живых особей больше нет';
    }
  };
  worker.onerror=e=>{
    stopEpoch();paused=true;playLabel();$('hint').hidden=false;
    $('hint').textContent='Расчёт остановлен. Последнее состояние на карте: '+when(w.time)+'. '+e.message;
  };
  worker.postMessage({world:w,needWater:displaysWater(),awaitingJunction});
}
function showEvent(event,auto=false){
  if(!event)return;
  if(panel)closePanel();
  // In tracking mode an automatic stop keeps its living branch selected.
  if(auto&&lineRoot&&selection?.id){
    $('hint').hidden=false;$('hint').textContent=when(event.time)+' · '+event.title;
    openPanel('history');return;
  }
  lineRoot=null;followed=null;selection={eventRecord:event,text:event.title};
  focusSite(event,maxZoom);
  canvas.focus();
}
function showEvents(){
  const stamp=w.events.at(-1);
  if(shownEvents===stamp && $('events').childNodes.length)return;
  shownEvents=stamp;$('events').replaceChildren();
  if(!stamp){$('events').textContent='Пока нет событий.';return;}
  for(const event of w.events.slice().reverse()){
    const btn=document.createElement('button'),time=document.createElement('time');
    btn.type='button';time.textContent=when(event.time);btn.append(time,event.title);btn.onclick=()=>showEvent(event);
    $('events').append(btn);
  }
}
const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0});
const format=v=>number.format(v);
const habitatRole={aquatic:'water',amphibious:'shore',terrestrial:'soil'};
const cellRoles={plant:'Продуцент',hunter:'Хищник',grazer:'Потребитель',aquatic:'Водный обитатель',amphibious:'Береговой обитатель',terrestrial:'Наземный обитатель'};
const roleButtons={plant:'findPlant',grazer:'findGrazer',hunter:'findHunter',water:'findWater',shore:'findShore',soil:'findSoil'};
const panelButtons=[...document.querySelectorAll('[data-panel]')];
let panel=null,measuring=false;
function openPanel(id){
  panel=id;
  if(id==='life')lastCensus=-Infinity;
  if(id){measuring=false;$('hint').hidden=true;}
  for(const button of panelButtons){
    const active=button.dataset.panel===id;
    $(button.dataset.panel).hidden=!active;
    button.setAttribute('aria-expanded',String(active));
    if(active)$('panelTitle').textContent=button.getAttribute('aria-label');
  }
  $('panels').hidden=!id;
  if(id==='history' && w)timeline.update(w);
}
function closePanel(){
  const trigger=panelButtons.find(button=>button.dataset.panel===panel);
  openPanel(null);
  trigger?.focus();
}
for(const button of panelButtons)button.onclick=()=>{
  if(button.dataset.panel===panel)closePanel();
  else {openPanel(button.dataset.panel);$('fold').focus();}
};
$('fold').onclick=closePanel;
document.addEventListener('keydown',e=>{if(e.key!=='Escape'||setup.open)return;if(panel){e.preventDefault();closePanel();}else if(measuring){measuring=false;$('hint').hidden=true;}});
$('measure').onclick=()=>{closePanel();measuring=true;$('hint').textContent='Выберите участок на карте или нажмите Enter для замера в центре.';$('hint').hidden=false;canvas.focus();};
function mapKey(){
  const layer=$('layer').value;
  $('ramp').hidden=layer==='terrain'||layer==='rivers';
  $('findRiver').hidden=layer!=='rivers'&&layer!=='terrain';
  $('ramp').style.background=layer==='core'?'linear-gradient(90deg,#ebdeb5,#9e3324)':layer==='sun'?'linear-gradient(90deg,#3d4d6e,#facd4f)':layer==='heat'?'linear-gradient(90deg,#3d82c9,#ebab42)':layer==='cloud'?'linear-gradient(90deg,#4278ad,#e8ebf2)':layer==='food'?'linear-gradient(90deg,#e1e8cc,#2e8561)':'linear-gradient(90deg,#e3dbba,#574029)';
  $('mapKey').textContent={core:'От светлого к красному — интенсивность нагрева недр, от 0 до 1.',rivers:'Синий показывает участки стока в геодезическом слое среды.',terrain:'Светлые песчинки показывают запас пищи в охристом грунте, синий — воду. Цветные точки — клетки родственных семейств.',sun:'От ночи к полудню · 0–100% прямого света',heat:'От прохлады к теплу · шкала 0–36 °C модели',cloud:'От ясного неба к облачному · 0–100%',food:'От бледного к зелёному · 0–8 и более единиц питания на участок',organic:'От светлого к тёмному · 0–4 и более единиц перегноя на участок'}[layer];
}
$('layer').onchange=mapKey;mapKey();

let last=0,acc=0,pointer=null;
function reset(options){
  timeline.update(null);awaitingJunction=false;
  stopEpoch(); speed=Number($('speed').value)||1;if($('speed').value==='epochs')$('speed').value='1';
  lineRoot=shownEvents=shownPerson=followed=selection=null;
  measuring=false;$('hint').hidden=true;lastCensus=-Infinity;
  wheelAnchor=null;w=createWorld(options);initialFood=w.food.reduce((n,v)=>n+v,0);$('grainEvents').replaceChildren();shownGrainEvent=null;cameraTrip=null;zoom=targetZoom=1;pivot=[0,0,0];selectedCell=0;
  ({lon,lat}=openingView(w.particles));
  groundView=null;
  if(options.smallStart && w.animals.length){
    const k=w.animals[0].root,p=w.particles;
    lon=Math.atan2(p.ux[k],p.uz[k]);lat=Math.asin(clamp(p.uy[k],-1,1));
  }
  const query=new URLSearchParams(location.search);
  const subject=query.has('watch')?w.animals.find(b=>b.id===Number(query.get('watch'))):null;
  if(subject){
    ({lon,lat}=bodyView(w,subject,{lon,lat}));pivot=render.bodyPoint(w,subject,0);
    selection=subject;zoom=targetZoom=maxZoom;
  }
  paused=false;acc=0;last=performance.now();playLabel();
  $('seedLabel').textContent=options.seed;
  previousFrame=null;
}
let resumeEpochAfterSetup=false;
function openSetup(reuseSeed){
  const options=optionsFrom(new URLSearchParams(location.search));
  form.elements.shape.value=options.shape;
  form.elements.seed.value=reuseSeed?w.seed:randomSeed();
  form.elements.population.value=options.population;
  for(const name of Object.keys(controls)){
    const field=form.elements[name],value=options.conditions[name];
    if(field instanceof HTMLSelectElement){
      field.querySelector('[data-custom]')?.remove();
      if(value!=null&&![...field.options].some(o=>o.value===String(value))){
        const opt=new Option(value.toLocaleString('ru-RU'),String(value));
        opt.dataset.custom='';field.add(opt);
      }
    }
    field.value=value??'';
  }
  resumeEpochAfterSetup=!!epochWorker;
  if(epochWorker)epochWorker.postMessage({pause:true});
  setup.querySelector('details').open=false;
  setup.showModal();
}
$('new').onclick=()=>openSetup(false);
$('initialSettings').onclick=()=>openSetup(true);
$('rollSeed').onclick=()=>{form.elements.seed.value=randomSeed();};
$('dismissSetup').onclick=()=>setup.close();
setup.addEventListener('close',()=>{
  if(resumeEpochAfterSetup&&epochWorker)return;
  if(resumeEpochAfterSetup&&!speed)startEpoch();
  resumeEpochAfterSetup=false;
});
form.onsubmit=e=>{
  e.preventDefault();
  const query=new URLSearchParams();
  for(const [name,value] of new FormData(form)){
    if(value!=='')query.set(name,value);
  }
  resumeEpochAfterSetup=false;
  setup.close();history.replaceState(null,'','?'+query);reset(optionsFrom(query));openPanel(null);canvas.focus();
};
function draw(now,interactive){
  width=canvas.clientWidth;height=canvas.clientHeight;const dpr=Math.min(1.5,devicePixelRatio);
  if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);}
  scale=viewScale(zoom,width,height,w);
  if(lineRoot && selection?.id && !w.animals.includes(selection)){
    const next=followDescendant(w,selection.id)??followDescendant(w,lineRoot);
    if(next){selectedCell=0;selection=followed=next;}
    else{selection={text:'Ветвь №'+lineRoot+' угасла. Живых потомков не осталось.'};followed=null;lineRoot=null;}
  }
  const gel=selectedGel(),junction=selectedJunction(),membrane=selectedMembrane();
  if(selection?.site){
    if(membrane)selection.site.point=membranePoint(membrane);
    else if(junction)selection.site.point=junctionPoint(junction);
    if(gel){
      const site=selection.site,d=points[gel.site];
      site.point=[gel.x,gel.y,gel.z];site.grain=gel.grain;
      site.x=RADIUS*Math.atan2(d[0],d[2]);site.y=LAT*Math.asin(d[1]);
    }
    const grain=selection.site.grain;
    if(Number.isInteger(grain) && !selection.site.thread&&!selection.site.patch&&!selection.site.gel&&!selection.site.stream){
      const k=w.particles.site[grain],n=points[k];
      selection.site.x=RADIUS*Math.atan2(n[0],n[2]);selection.site.y=LAT*Math.asin(n[1]);
    }
    const k=cell(selection.site.x/RADIUS,selection.site.y/LAT);
    if(w.materialTrace?.site!==k)watchMaterialSite(w,k);
    if(selection.traceVersion!==w.materialTrace.nextId){
      const path=observedPath(w,k);selection.trace=path.points;selection.traceText=path.text;selection.traceVersion=w.materialTrace.nextId;
    }
  }
  if(selection?.id && !w.animals.includes(selection))selection=w.remains.find(r=>r.sourceId===selection.id)||null;
  if(selection?.sourceId && !w.remains.includes(selection))selection=null;
  if(selection?.id)selectedCell=Math.min(selectedCell,selection.cells-1);
  if(followed!==selection)followed=null;
  render(w,axes(lon,lat),scale,width,height,now,w.animals,selection,$('layer').value,zoom,cameraFocus(),selectedCell,interactive);
  $('level').textContent=(zoom<2?'Мир':'Участок')+' · '+zoom.toLocaleString('ru-RU',{maximumFractionDigits:1})+'×';
  $('cellFocus').hidden=!selection?.id||zoom>=maxZoom-.01;
  $('nextCell').hidden=!selection?.id||selection.cells<2;
  $('plus').disabled=targetZoom>=maxZoom;$('minus').disabled=targetZoom<=.8;
  if(selection?.id)$('inspect').textContent=describe(selection)+'\nСемейство №'+selection.lineageId+(zoom>=2?' · клетка '+(selectedCell+1)+'/'+selection.cells+'\nУчасток '+addressLabel(selection.address):'');
  else if(selection?.sourceId)$('inspect').textContent='Оболочка №'+selection.sourceId+' · осталось '+Math.ceil(selection.fraction*100)+'% · переходит в перегной';
  else if(selection)$('inspect').textContent=selection.text||'';
  if(selection?.site){
    const {x,y}=selection.site,h=sample(w.height,x,y),k=cell(x/RADIUS,y/LAT);
    $('inspect').textContent=({water:'Вода',shore:'Берег',soil:'Суша'})[habitat(h,w.sea)]+' · свет '+Math.round(sample(w.sun,x,y)*100)+'%'+
      '\nДоступное питание '+sample(w.food,x,y).toFixed(1)+' · перегной '+sample(w.detritus,x,y).toFixed(1)+' · глубина '+Math.max(0,w.sea-h).toFixed(1)+'\nТемпература '+Math.round(sample(w.temperature,x,y))+' °C · облачность '+Math.round(100*sample(w.cloud,x,y))+'%'+
      ($('layer').value==='core'?'\nТепло недр '+w.coreHeat[k].toFixed(2)+' · сдвиг высоты '+w.tectonicDrift[k].toFixed(4):'')+
      ($('layer').value==='rivers'?'\nРасход '+w.riverFlux[k].toFixed(4)+' ед./с · слой пресной воды '+(w.surfaceWater[k]/area[k]).toFixed(3):'')+
      (zoom>=2?'\nЯчейка '+addressLabel(addressAt(x/RADIUS,y/LAT)):'');
  }
  const patch=selection?.site?.patch?w.livingNetwork?.patches?.find(p=>p.id===selection.site.patch):null;
  const wall=wallSelection();
  const builders=membrane?.builders??junction?.builders??(gel?gelBuilders(gel):patch?.builders??[]);
  $('builder').hidden=!builders.length;
  $('builder').textContent=membrane?'К строителю перепонки':junction?'К строителю ребра':'К клетке-строителю';
  if(builders.length)$('builder').disabled=!builders.some(b=>w.animals.some(a=>a.id===b.bodyId&&(b.cell??0)<a.cells));
  if(wall){
    const f=wall.facts;
    $('builder').hidden=!wall.target;$('builder').disabled=!wall.target;$('builder').textContent='К строителю пластины';
    $('inspect').textContent='Связанные колонии · пластина №'+f.anchorFaceId+(f.anchorAlive?'':' распалась')+
      '\nПлощадь '+measureStock(f.area)+' · масса '+measureStock(f.mass)+
      '\nВладельцев '+f.owners+' · строителей '+f.builders+' · швов '+f.junctions+
      '\nИз '+f.initialFaces+' исходных граней в составе '+f.retainedFaces+' · '+(f.anchorAlive?'отделились ':'уцелели после распада пластины ')+f.detachedFaces+' · распались '+f.lostFaces;
  }else if(selection?.site?.junction!=null){
    const j=junction??selection.site.lastKnown;
    if(junction)selection.site.lastKnown={ownerA:j.ownerA,ownerB:j.ownerB,mass:j.mass};
    const lost=w.livingNetwork?.junctionBreakHistory?.findLast(e=>e.id===selection.site.junction)??w.livingNetwork?.lastJunctionBreak;
    const causes={strain:'растяжение',lost_wall:'утрата стенки',dry:'высыхание',owner_lost:'гибель строителя'};
    const returned=lost?.id===selection.site.junction?' ('+(causes[lost.reason]??'утрата опоры')+') · в перегной '+measureStock(lost.returned):'';
    $('inspect').textContent=(j?'Колонии №'+j.ownerA+' и №'+j.ownerB:'Стык колоний')+
      (junction?' · шов №'+j.id+'\nМасса '+measureStock(j.mass)+' · растяжение '+number2(100*(j.strain??0))+'%'+
      ' · натяжение '+measureStock(j.tension??0):' · шов распался'+returned);
    if(!junction&&lost?.id===selection.site.junction&&lost.crossed>0){
      $('inspect').textContent+='\nПрошло через шов '+measureStock(lost.crossed)+' · утолщение '+measureStock(lost.accreted??0);
    }
    if(membrane){
      $('inspect').textContent+='\nОбщая перепонка №'+membrane.id+' · площадь '+measureStock(membrane.area)+
        ' · масса '+measureStock(membrane.mass)+' · толщина '+measureStock(membrane.thickness);
    }
    if(!membrane&&selection.site.membrane){
      const rupture=w.livingNetwork?.membraneBreakHistory?.findLast(m=>m.id===selection.site.membrane);
      if(rupture){
        const reason={lost_frame:'утрата опоры',dry:'высыхание',pinched:'сжатие',overstrained:'растяжение',mineral:'контакт с грунтом',living_wall:'контакт с тканью'};
        $('inspect').textContent+='\nПерепонка распалась ('+(reason[rupture.reason]??'разрыв')+') · в перегной '+measureStock(rupture.returned);
      }
    }
    if(junction?.crossed>0){
      const flow=junction.flux??0;
      const direction=flow?' · сейчас №'+(flow>0?j.ownerA:j.ownerB)+' → №'+(flow>0?j.ownerB:j.ownerA)+' · '+measureStock(Math.abs(flow))+' ед./с':' · поток остановился';
      $('inspect').textContent+='\nПрошло через шов '+measureStock(j.crossed)+direction+
        '\nВложено в утолщение '+measureStock(j.accreted??0);
    }
  }else if(selection?.site?.gel){
    $('inspect').textContent=gel?'Слизь · шарик №'+gel.id+' · семейство №'+gel.family+
      '\nСухая масса '+measureStock(gel.mass)+' · вода '+measureStock(gel.water)+
      ' · клетка '+(gel.cell+1)+' особи №'+gel.ownerId+'\n'+gelGroupText(gel):
      'Шарик №'+selection.site.gel+' больше не существует отдельно';
  }else if(selection?.site?.stream){
    const from=selection.site.stream.i,to=selection.site.stream.j,flux=w.riverTo[from]===to?w.riverFlux[from]:0;
    const sand=w.riverTo[from]===to?(w.bedload?.[from]??0):0;
    $('inspect').textContent='Русло '+from+' → '+to+' · расход '+measureStock(flux)+' ед./с'+
      '\nЗа последний шаг стока перенесено песка '+measureStock(sand)+' ед.\n'+$('inspect').textContent;
  }else if(selection?.site?.patch){
    $('inspect').textContent=patch?'Перепонка №'+patch.id+' · семейство №'+patch.family+' · продуцент №'+patch.ownerId+
      '\nМасса ткани '+number2(patch.mass)+' · прогиб '+number2(patch.foldDepth??0)+
      (builders.length?' · клеток-строителей '+builders.length:''):
      'Перепонка №'+selection.site.patch+' распалась';
  }else if(selection?.site?.thread){
    const edge=w.livingNetwork?.segments.find(e=>e.id===selection.site.thread);
    $('inspect').textContent=(edge?'Нить №'+edge.id+' · семейство №'+edge.family+' · продуцент №'+edge.ownerId+'\nМасса ткани '+number2(edge.mass)+' · радиус '+number2(edge.radius):'Нить №'+selection.site.thread+' распалась')+'\n'+$('inspect').textContent;
  }else if(selection?.site && Number.isInteger(selection.site.grain)){
    $('inspect').textContent=(selection.grainRecord?grainEventText(selection.grainRecord)+'\n':'')+grainText(selection.site.grain)+'\n'+$('inspect').textContent;
  }
  if(selection?.site?.layers){
    const site=selection.site,plates=site.layers.map(id=>w.livingNetwork.patches.filter(f=>f.ownerId===site.layeredOwner&&(f.sheet??0)===id));
    $('inspect').textContent='Пластины организма №'+site.layeredOwner+' · участков ткани '+plates.map(fs=>fs.length).join(' и ')+
      '\nМасса пластин '+plates.map(fs=>measureStock(fs.reduce((m,f)=>m+f.mass,0))).join(' и ');
  }
  if(selection?.eventRecord){
    const e=selection.eventRecord;
    $('inspect').textContent='Запись '+when(e.time)+' · '+e.title+'\n'+e.chain.join(' → ')+'\nНа карте — текущее место события.';
  }
  $('material').hidden=!selection?.site;
  if(selection?.site){
    const payments=wall?'':membrane?'Вклады в перепонку · '+builders.map(b=>'№'+b.bodyId+' — '+measureStock(b.amount)).join(', ')+'.\n':builders.length&&junction?'Вклад каждого строителя по ребру · '+builders.map(b=>'№'+b.edgeId+' — '+measureStock(b.amount)).join(', ')+'.\n':builders.length?(gel?'В веществе шарика осталось ':'Ткань при образовании получила ')+number2(builders.reduce((m,b)=>m+b.amount,0))+
      ' ед. Вклад клеток — '+builders.slice(0,5).map(b=>'№'+b.bodyId+' ('+(b.cell==null?'ячейка неизвестна':b.cell+1)+') — '+b.amount.toLocaleString('ru-RU',{maximumSignificantDigits:2})).join(', ')+
      (builders.length>5?' и ещё '+(builders.length-5):'')+'.\n':'';
    $('material').querySelector('p').textContent=payments+(selection.traceText??'');
  }
  $('heritage').hidden=!selection?.id;
  if(shownPerson!==selection){shownPerson=selection;
    if(selection?.id)$('heritage').querySelector('p').textContent=heritageText(w,selection.id);
  }
  $('followLine').hidden=!selection?.id;
  $('followLine').setAttribute('aria-pressed',String(!!lineRoot));
  $('followLine').textContent=lineRoot?'Линия под наблюдением':'Следить за линией';
  $('readout').hidden=!selection;
  $('follow').hidden=!selection?.id;$('follow').setAttribute('aria-pressed',String(!!followed));
  if(lastCensus===-Infinity || (panel==='life' && now-lastCensus>220)){
    lastCensus=now;
    const tally={water:0,shore:0,soil:0,hunter:0,plant:0,grazer:0};
    let multi=0,swimmers=0;
    for(const a of w.animals){
    tally[habitatRole[a.ecotype]]++;
    if(a.type==='plant'||a.type==='hunter'||a.type==='grazer')tally[a.type]++;if(a.cells>1)multi++;if(a.genes.aquatic && a.type!=='plant' && sample(w.height,a.x,a.y)<w.sea)swimmers++;}
    for(const key of Object.keys(tally)){$(key).textContent=format(tally[key]);$(roleButtons[key]).disabled=!tally[key];}
  $('findHunter').title='Найти особь, в недавнем рационе которой преобладает живая добыча';
  const merger=w.lastMerger;
  $('socialEvent').textContent=merger && w.time-merger.time<9?'Объединение '+merger.ids.map(id=>'№'+id).join(' и ')+' → №'+merger.id:'';
  $('socialEvent').hidden=!$('socialEvent').textContent;
  const necks=w.colonyGel?.necks??[];
  $('gelCount').textContent=format(necks.length);$('findGel').disabled=!necks.length;
  const junctions=w.livingNetwork?.wallJunctions??[];
  $('junctionLabel').textContent=awaitingJunction==='junction'?'Отменить ожидание стыка':junctions.length?'Стык двух колоний':'Дождаться стыка колоний';
  $('findJunction').setAttribute('aria-pressed',String(awaitingJunction==='junction'));
  $('junctionCount').textContent=junctions.length?format(junctions.length):'';
  const membranes=w.livingNetwork?.junctionMembranes??[],membraneButton=$('findMembrane');
  membraneButton.hidden=!w.livingNetwork?.junctionsFormed&&!membranes.length;
  membraneButton.setAttribute('aria-pressed',String(awaitingJunction==='membrane'));
  membraneButton.textContent=awaitingJunction==='membrane'?'Отменить ожидание перепонки':membranes.length?'Общая перепонка двух колоний ↗':'Дождаться общей перепонки';
  const patches=w.livingNetwork?.patches??[];
  $('findLayers').hidden=!patches.some(f=>f.sheet)&&!selection?.site?.layers;
  if(!$('findLayers').hidden)$('findLayers').disabled=!bestLayers(connectedPlates());
  if(panel==='life')$('findSharedWall').hidden=!wallInventory().available.length;
  $('tissueCount').textContent=format(patches.length);$('findTissue').disabled=!patches.length;
  $('groupCount').textContent=w.groups.length;
  $('findGroup').disabled=!w.groups.length;
  $('findBody').disabled=!multi;$('bodyCount').textContent=format(multi);
  $('swimmers').textContent=format(swimmers);$('findSwimmer').disabled=!swimmers;
  $('count').textContent=format(w.animals.length)+' особей';
  $('cycle').textContent=multi+' многоклеточных · родилось '+format(w.births)+' · погибло '+format(w.deaths);
  }
  if(panel==='environment'){
    $('findSand').hidden=$('findRiver').hidden||!w.bedload?.some(m=>m>0);
    if(!$('findRiver').hidden)$('findRiver').disabled=!w.riverTo.some((to,k)=>to>=0&&w.riverFlux[k]>.002);
  }
  const orbit=w.orbit;
  $('orbiter').style.left=(50+50*(orbit.ox+orbit.e))+'%';$('orbiter').style.top=(50-50*orbit.oy)+'%';
  $('orbitData').textContent='Расстояние '+orbit.distance.toFixed(2)+' от средней дистанции · поток '+Math.round(100*orbit.flux)+'%';
  if(panel==='history'){timeline.update(w);showEvents();particleHistory();}
  if(panel==='environment'){
    $('foodInitial').textContent=format(initialFood);
    $('foodCurrent').textContent=format(w.food.reduce((n,v)=>n+v,0));depositTotals();
  }
  $('clock').textContent=when(w.time);$('clock').dataset.seconds=w.time;
  $('production').textContent=format(w.photosynthesis);$('pasture').textContent=format(w.grazed);$('return').textContent=format(w.recycled);

}
function facePoint(point){
  const [x,y,z]=point;
  return {lon:Math.atan2(x,z),lat:Math.atan2(y,Math.hypot(x,z))};
}
function junctionPoint(j){return [(j.a.x+j.b.x)/2,(j.a.y+j.b.y)/2,(j.a.z+j.b.z)/2];}
function selectedJunction(){
  const id=selection?.site?.junction;
  return id==null?null:w.livingNetwork?.wallJunctions?.find(j=>j.id===id);
}
function selectedMembrane(){
  const id=selection?.site?.membrane;
  return id==null?null:w.livingNetwork?.junctionMembranes?.find(m=>m.id===id);
}
function membranePoint(m){
  const sum=[0,0,0],keys=['x','y','z'];let total=0;
  for(const {a,b,c} of m.triangles){
    const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z,u=c.x-a.x,v=c.y-a.y,t=c.z-a.z;
    const area=Math.hypot(y*t-z*v,z*u-x*t,x*v-y*u);
    for(let i=0;i<3;i++){const k=keys[i];sum[i]+=(a[k]+b[k]+c[k])*area/3;}
    total+=area;
  }
  return sum.map(v=>v/total);
}
function focusJunction(j,membrane=null){
  const point=membrane?membranePoint(membrane):junctionPoint(j),d=points[j.site];
  const site={junction:j.id,point,x:RADIUS*Math.atan2(d[0],d[2]),y:LAT*Math.asin(d[1])};
  if(membrane)site.membrane=membrane.id;
  const nearbyFaces=membrane?.triangles??w.livingNetwork.patches.filter(f=>f.ribs?.includes(j.edgeA)||f.ribs?.includes(j.edgeB));
  const orbit=tissueView(w,nearbyFaces,point,facePoint(point));
  selection={site};lineRoot=null;focusSite(site,maxZoom,orbit);closePanel();canvas.focus();
}
function stopAtJunction(){
  if(!awaitingJunction)return false;
  const net=w.livingNetwork,wall=awaitingJunction==='membrane'?net?.junctionMembranes?.[0]:null;
  if(awaitingJunction==='membrane'&&!wall)return false;
  const j=wall?net.wallJunctions.find(s=>s.id===wall.junctions[0]):net?.wallJunctions?.[0];
  if(!j)return false;
  awaitingJunction=false;paused=true;acc=0;playLabel();focusJunction(j,wall);return true;
}
function toggleStructureWatch(kind){
  awaitingJunction=awaitingJunction===kind?false:kind;lastCensus=-Infinity;previousFrame=null;
  if(epochWorker)epochWorker.postMessage({watchJunction:awaitingJunction});
}
$('findMembrane').onclick=()=>{
  const walls=w.livingNetwork?.junctionMembranes??[];
  if(awaitingJunction==='membrane'||!walls.length){toggleStructureWatch('membrane');return;}
  const ranked=walls.slice().sort((a,b)=>b.area-a.area);
  const prior=ranked.findIndex(m=>m.id===selection?.site?.membrane);
  const wall=ranked[(prior+1)%ranked.length],seam=w.livingNetwork.wallJunctions.find(j=>j.id===wall.junctions[0]);
  if(seam){awaitingJunction=false;focusJunction(seam,wall);}
};
$('findJunction').onclick=()=>{
  const junctions=w.livingNetwork?.wallJunctions??[];
  if(awaitingJunction==='junction'||!junctions.length){toggleStructureWatch('junction');return;}
  awaitingJunction=false;
  const ranked=junctions.slice().sort((a,b)=>b.mass-a.mass);
  const prior=ranked.findIndex(j=>j.id===selection?.site?.junction);
  focusJunction(ranked[(prior+1)%ranked.length]);
};
function selectedGel(){
  const id=selection?.site?.gel;
  return id?w.colonyGel?.beads.find(b=>b.id===id):null;
}
let sampledBeads,sampledClump,sampledGroupText;
function gelGroupText(bead){
  const beads=w.colonyGel.beads;
  if(sampledBeads===beads&&sampledClump===bead.clump)return sampledGroupText;
  const builders=new Set();let count=0;
  for(const b of beads)if(b.clump===bead.clump){
    count++;
    for(const id of Object.keys(b.builders))builders.add(id);
  }
  sampledBeads=beads;sampledClump=bead.clump;
  sampledGroupText='В сгустке шариков: '+count+' · организмов-строителей: '+builders.size;
  return sampledGroupText;
}
function gelBuilders(bead){
  return Object.entries(bead.builders).map(([id,amount])=>({bodyId:Number(id),cell:Number(id)===bead.ownerId?bead.cell:null,amount}));
}
function followRiver(withSand){
  const stream=strongestSurfaceStream(w,withSand);
  if(!stream){$('hint').textContent=withSand?'Сейчас видимые русла не переносят песок.':'Сейчас на поверхности нет русла с потоком воды.';$('hint').hidden=false;return;}
  const point=stream.path[Math.floor(stream.path.length/2)],d=points[stream.i];
  const site={point,x:RADIUS*Math.atan2(d[0],d[2]),y:LAT*Math.asin(d[1]),stream:{i:stream.i,j:stream.j}};
  selection={site};lineRoot=null;focusSite(site,maxZoom,facePoint(point));closePanel();canvas.focus();
}
$('findRiver').onclick=()=>followRiver(false);
$('findSand').onclick=()=>followRiver(true);
$('findGel').onclick=()=>{
  const g=w.colonyGel;if(!g?.necks.length)return;
  const groups=new Map();
  for(const b of g.beads){
    const group=groups.get(b.clump)??{n:0,mass:0,bead:b};
    group.n++;group.mass+=b.mass;
    if(Math.hypot(b.x,b.y,b.z)>Math.hypot(group.bead.x,group.bead.y,group.bead.z))group.bead=b;
    groups.set(b.clump,group);
  }
  let best;
  for(const entry of groups.values())if(entry.n>1&&(!best||entry.mass>best.mass))best=entry;
  if(!best)return;
  const current=render.visibleGel();
  let b=current?.bead??best.bead,point=current?.point??[b.x,b.y,b.z];
  const orbit=current?{lon,lat}:facePoint(point);
  // Expose the true foreground at the destination before choosing the bead.
  render(w,axes(orbit.lon,orbit.lat),viewScale(maxZoom,width,height,w),width,height,
    performance.now(),w.animals,null,$('layer').value,maxZoom,point);
  const exposed=render.visibleGel();
  if(exposed){b=exposed.bead;point=exposed.point;}
  const d=points[b.site],site={point,x:RADIUS*Math.atan2(d[0],d[2]),y:LAT*Math.asin(d[1]),grain:b.grain,gel:b.id};
  selection={site};lineRoot=null;focusSite(site,maxZoom,orbit);closePanel();canvas.focus();
};
// The observer locates an existing, connected part of the best-developed
// organism. This affects the camera alone; the tissue already exists.
$('findContact').onclick=()=>{
  const field=contactField(w,{lon,lat},groundView?.id);
  if(!field){$('hint').textContent='В этом ракурсе нет доступной опоры.';$('hint').hidden=false;return;}
  groundView=field;lineRoot=followed=null;selection=w.animals.find(b=>b.id===field.id);selectedCell=field.cell;
  travelTo(field.point,maxZoom);closePanel();canvas.focus();
};
let wallCache=null;
const trackedWalls=new WeakMap();
function wallInventory(){
  const n=w.livingNetwork;
  if(wallCache&&wallCache.net===n&&wallCache.faces===n?.patches&&wallCache.edges===n?.segments&&
    wallCache.seams===n?.wallJunctions&&wallCache.membranes===n?.junctionMembranes)return wallCache;
  const walls=connectedWalls(n),byFace=new Map();
  for(const wall of walls)for(const face of wall.faces)byFace.set(face.id,wall);
  wallCache={net:n,faces:n?.patches,edges:n?.segments,seams:n?.wallJunctions,membranes:n?.junctionMembranes,
    available:walls.filter(wall=>wall.faces.length&&wall.owners.length>1),byFace};
  return wallCache;
}
function wallSelectionFacts(chosen,inventory){
  const current=inventory.byFace.get(chosen.anchorFaceId);
  let retained=0,detached=0,lost=0;
  for(const id of chosen.original){
    const component=inventory.byFace.get(id);
    if(!component)lost++;
    else if(component===current)retained++;
    else detached++;
  }
  return {anchorFaceId:chosen.anchorFaceId,anchorOwnerId:chosen.anchorOwnerId,anchorAlive:!!current,
    selectedAt:chosen.time,area:current?.area??0,mass:current?.mass??0,faces:current?.faces.length??0,
    owners:current?.owners.length??0,builders:current?.builders.length??0,junctions:current?.junctions.length??0,
    ownerIds:current?.owners??[],builderIds:current?.builders??[],initialFaces:chosen.original.size,
    retainedFaces:retained,detachedFaces:detached,lostFaces:lost};
}
function wallSelection(){
  const chosen=selection?.site?.wall;
  if(!chosen)return null;
  const inventory=wallInventory(),current=inventory.byFace.get(chosen.anchorFaceId);
  let view=trackedWalls.get(chosen);
  if(view?.inventory!==inventory){
    view={inventory,facts:wallSelectionFacts(chosen,inventory),payers:[]};
    trackedWalls.set(chosen,view);
    if(current){
      const ordered=current.faces.slice().sort((a,b)=>Number(b.id===chosen.anchorFaceId)-Number(a.id===chosen.anchorFaceId)||b.mass-a.mass);
      for(const f of ordered){
        const paid=f.builders?f.builders.filter(b=>b.amount>0):[{bodyId:f.ownerId,cell:0}];
        for(const row of paid)view.payers.push({bodyId:row.bodyId,cell:row.cell??0,faceId:f.id});
      }
    }
  }
  const builders=view.payers;
  const target=builders.find(row=>w.animals.some(b=>b.id===row.bodyId&&b.cells>row.cell));
  view.facts.builderFaceId=target?.faceId??null;view.facts.builderId=target?.bodyId??null;
  return {current,facts:view.facts,target};
}
function frameSharedWall(g,orbit){
  const [right,up]=axes(orbit.lon,orbit.lat);
  let halfW=0,halfH=0;
  function fit(p){
    const d=[p.x-g.center[0],p.y-g.center[1],p.z-g.center[2]];
    halfW=Math.max(halfW,Math.abs(d[0]*right[0]+d[1]*right[1]+d[2]*right[2]));
    halfH=Math.max(halfH,Math.abs(d[0]*up[0]+d[1]*up[1]+d[2]*up[2]));
  }
  for(const face of g.faces)for(const p of [face.a,face.b,face.c,...(face.edgeMids??[]),face.center])if(p)fit(p);
  for(const m of g.membranes)for(const t of m.triangles){fit(t.a);fit(t.b);fit(t.c);}
  const fitScale=Math.min(width*.34/(halfW+.5),height*.30/(halfH+.5));
  const level=clamp(fitScale/viewScale(1,width,height,w),1,maxZoom);
  const weight=focusWeight(level);
  travelTo(weight?g.center.map(x=>x/weight):g.center.slice(),level,orbit);
}
$('findSharedWall').onclick=()=>{
  const {available,byFace}=wallInventory();if(!available.length)return;
  const prior=byFace.get(selection?.site?.wall?.anchorFaceId);
  const g=available[(available.indexOf(prior)+1)%available.length];
  // The oldest surviving face is a persistent identity even when a new shoot
  // shifts the centre of area or a junction divides the aggregate.
  const anchor=g.faces.reduce((a,b)=>a.id<b.id?a:b),v=points[anchor.site];
  const point=anchor.center?[anchor.center.x,anchor.center.y,anchor.center.z]:
    ['x','y','z'].map(k=>(anchor.a[k]+anchor.b[k]+anchor.c[k])/3);
  const wall={anchorFaceId:anchor.id,anchorOwnerId:anchor.ownerId,original:new Set(g.faces.map(f=>f.id)),time:w.time};
  const site={point,x:RADIUS*Math.atan2(v[0],v[2]),y:LAT*Math.asin(v[1]),patch:anchor.id,wall};
  const orbit=tissueView(w,g.faces,g.center,{lon,lat});
  selection={site};lineRoot=followed=null;selectedCell=0;
  frameSharedWall(g,orbit);closePanel();canvas.focus();
};

function connectedPlates(){
  const faces=w.livingNetwork?.patches??[],joint=new Map(),unseen=new Set(faces);
  for(const p of faces)for(const edge of p.ribs){
    if(!joint.has(edge))joint.set(edge,[]);
    joint.get(edge).push(p);
  }
  const groups=[];
  for(const seed of faces){
    if(!unseen.delete(seed))continue;
    const g={faces:[],area:0,x:0,y:0,z:0},stack=[seed];
    while(stack.length){
      const p=stack.pop(),area=p.mass/p.thickness;
      g.faces.push(p);g.area+=area;
      for(const node of [p.a,p.b,p.c]){
        g.x+=node.x*area/3;g.y+=node.y*area/3;g.z+=node.z*area/3;
      }
      for(const edge of p.ribs)for(const neighbour of joint.get(edge)){
        if(neighbour.ownerId===seed.ownerId&&(neighbour.sheet??0)===(seed.sheet??0)&&unseen.delete(neighbour))stack.push(neighbour);
      }
    }
    groups.push(g);
  }
  return groups;
}
function bestLayers(groups){
  const owners=new Map();
  for(const plate of groups){
    if(plate.faces.length<2)continue;
    const f=plate.faces[0],sheet=f.sheet??0;
    const sheets=owners.get(f.ownerId)??new Map();owners.set(f.ownerId,sheets);
    if(!sheets.has(sheet)||sheets.get(sheet).area<plate.area)sheets.set(sheet,plate);
  }
  let best=null;
  for(const [owner,sheets] of owners){
    if(sheets.size<2)continue;
    const pair=[...sheets.values()].sort((a,b)=>b.area-a.area).slice(0,2);
    if(!best||pair[1].area>best.pair[1].area)best={owner,pair};
  }
  return best;
}
$('findLayers').onclick=()=>{
  const set=bestLayers(connectedPlates());if(!set)return;
  const [a,b]=set.pair,centres=[a,b].map(g=>[g.x/g.area,g.y/g.area,g.z/g.area]);
  const point=centres[0].map((x,i)=>(x+centres[1][i])*.5);
  const face=b.faces[0],d=points[face.site],layers=[a,b].map(g=>g.faces[0].sheet??0);
  const site={point,x:RADIUS*Math.atan2(d[0],d[2]),y:LAT*Math.asin(d[1]),patch:face.id,
    layeredOwner:set.owner,layers};
  const orbit=tissueView(w,[...a.faces,...b.faces],point,facePoint(point),centres);
  selection={site};lineRoot=null;focusSite(site,maxZoom,orbit);closePanel();canvas.focus();
};
$('findTissue').onclick=()=>{
  const groups=connectedPlates();
  const segments=new Map(w.livingNetwork?.segments.map(e=>[e.id,e])??[]);
  const atNode=new Map();
  for(const e of segments.values()){
    if(!e.conducted&&!(e.flowNow>0))continue;
    for(const n of [e.a,e.b]){
      if(!atNode.has(n))atNode.set(n,[]);
      atNode.get(n).push(e);
    }
  }
  for(const g of groups){
    const nodes=new Set(),builders=new Set();let bentArea=0;
    for(const f of g.faces){
      const area=f.surfaceArea??f.mass/f.thickness;
      bentArea+=area*Math.min(1,(f.foldDepth??0)/Math.max(.001,Math.sqrt(area)));
      for(const node of [f.a,f.b,f.c])nodes.add(node);
      for(const b of f.builders??[])builders.add(b.bodyId+':'+b.cell);
    }
    let forks=0,activeForks=0;
    for(const node of nodes){
      const vessels=atNode.get(node)??[];
      if(vessels.length>=3)forks++;
      if(vessels.filter(e=>e.flowNow>0).length>=3)activeForks++;
    }
    // A rib may cease conducting between meals while its paid structure
    // remains intact. Count both the distal vessels and the incoming petiole.
    g.forks=forks;g.activeForks=activeForks;g.bentArea=bentArea;g.builders=builders.size;
    g.branched=Number(forks>0&&g.faces.length>=4&&bentArea>.08*g.area);
    g.score=(bentArea*(1+Math.min(3,forks))+.12*g.area)*(1+.3*Math.log1p(g.builders));
  }
  groups.sort((a,b)=>b.branched-a.branched||b.score-a.score||b.area-a.area);
  if(!groups.length)return;
  const n=groups.findIndex(g=>g.faces.some(p=>p.id===selection?.site?.patch));
  const g=groups[(n+1)%groups.length];
  const centre=[g.x/g.area,g.y/g.area,g.z/g.area];let face,point,distance=Infinity;
  for(const p of g.faces){
    const v=['x','y','z'].map(k=>(p.a[k]+p.b[k]+p.c[k])/3);
    const d=Math.hypot(...v.map((q,i)=>q-centre[i]));
    const offset=g.builders&&!p.builders?.length?Math.sqrt(g.area):0;
    if(d+offset<distance){face=p;point=v;distance=d+offset;}
  }
  const v=points[face.site],site={x:RADIUS*Math.atan2(v[0],v[2]),y:LAT*Math.asin(v[1]),point,patch:face.id,selectionFacts:{faces:g.faces.length,area:g.area,bentArea:g.bentArea,forks:g.forks,conductingForks:g.activeForks,contributingCells:g.builders,ownerId:face.ownerId}};
  const orbit=tissueView(w,g.faces,centre,{lon,lat});
  const owner=w.livingNetwork.owners.get(face.ownerId),stalk=owner?.root;
  if(stalk){
    // Leave room at the base for the support and at the far end for the rim.
    site.point=centre.map((v,i)=>.84*v+.16*[stalk.x,stalk.y,stalk.z][i]);
  }
  selection={site};lineRoot=null;focusSite(site,maxZoom,orbit);closePanel();canvas.focus();
};
const processName={capture:'Захват зерна',rupture:'Разрыв связи',accretion:'Перенос минерала',sprout:'Рост минеральной ветви',bridge:'Замыкание перемычки','bridge rupture':'Разрыв перемычки'};
const measureStock=v=>v.toLocaleString('ru-RU',{maximumSignificantDigits:3});
const number2=v=>v.toLocaleString('ru-RU',{maximumFractionDigits:2});
let shownGrainEvent=null;
function particleHistory(){
  const records=w.particles.events,host=$('grainEvents');
  if(shownGrainEvent===records.at(-1)&&host.childElementCount)return;
  // Keep the item under the pointer or keyboard focus available while the
  // simulation continues to generate events.
  if(host.childElementCount && (host.matches(':hover')||host.contains(document.activeElement)))return;
  shownGrainEvent=records.at(-1);
  if(!records.length){host.textContent='Пока нет изменений.';return;}
  const recent=records.slice(-8).reverse();
  const buttons=new Map([...host.children].map(node=>[node.record,node]));
  for(const node of [...host.childNodes])if(!recent.includes(node.record))node.remove();
  for(let n=recent.length-1;n>=0;n--){
    const record=recent[n];if(buttons.has(record))continue;
    const btn=document.createElement('button');btn.type='button';btn.record=record;
    btn.textContent=when(record.time)+' · '+(processName[record.kind]??record.kind);
    btn.onclick=()=>{
      const i=record.receiverGrain??record.grain,p=w.particles,k=p.site[i],v=points[k];
      const site={x:RADIUS*Math.atan2(v[0],v[2]),y:LAT*Math.asin(v[1]),grain:i,point:[p.x[i],p.y[i],p.z[i]]};
      selection={site,grainRecord:record};lineRoot=null;focusSite(site,maxZoom);closePanel();canvas.focus();
    };
    host.prepend(btn);
  }
}
function depositTotals(){
  const p=w.particles,s=p.stats;
  const rows=[['Масса минерала на старте',number2(s.initialMass)],['Захвачено зёрен',format(s.captured)],['Разорвано связей',format(s.broken)],['Перенесено минерала',number2(s.accretedMass)],['Замкнулось перемычек',format(s.bridges??0)],['Связано сейчас',format(p.crossBonds?.length??0)],['Масса живых нитей',number2(w.livingNetwork?.mass??0)]];
  const host=$('depositTotals');
  for(const [i,[label,value]] of rows.entries()){
    if(!host.children[i]){const div=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;div.append(dt,dd);host.append(div);}
    host.children[i].lastChild.textContent=value;
  }
}
function grainText(i){
  if(!Number.isInteger(i))return '';
  const p=w.particles;
  const bonded=p.bond[i]>=0?'связь с №'+p.bond[i]:p.bound[i]?'в основании':'свободно';
  return 'Зерно №'+i+' · '+bonded+'\nМасса '+number2(p.mass[i])+' · радиус '+number2(p.radius[i])+' · вода '+number2(p.water[i]);
}
function grainEventText(e){
  const pair=e.donorGrain!=null?' · №'+e.donorGrain+' → №'+e.receiverGrain:' · зёрна №'+e.grain+' и №'+e.target;
  const cause=e.producer>0?' · продуцент №'+e.producer:'';
  const note=e.hops>0?' · переходов по связям '+e.hops:'';
  return when(e.time)+' · '+(processName[e.kind]??e.kind)+pair+' · '+number2(e.amount)+' ед.'+cause+note;
}
function describe(b){
  const who=(cellRoles[b.type]??cellRoles[b.ecotype]??'Обитатель')+' №'+b.id+' · '+b.cells+' кл.';
  if(b.type==='plant'){
    const p=w.particles,support=b.supportGrain;
    const site=b.exchangeSite??b.root;
    const lightSite=p?.starterSites && support>=0?(site>=0?site:p.site[support]):b.root;
    const light=Math.round(100*rootLight(w,lightSite)*(b.tissueLight??1));
    const received=b.uptake>0?'Усвоено '+b.uptake.toFixed(3)+' ед. за шаг':null;
    let status='Укоренено';
    if(p&&!(support>=0))status='Нет минеральной опоры';
    else if(p&&!(p.water[support]>0))status='Сухой контакт';
    else if(site<0&&!b.rootStock?.amount)status='Нет контакта с питательным грунтом';
    else if(light<2)status=w.sun[lightSite]<=.02?'Ночной покой':'Недостаточно света';
    else if(!(w.food[site]>0)&&!b.rootStock?.amount)status='Питание у корня исчерпано';
    const shade=w.sun[lightSite]>0?Math.round(100*(1-(b.tissueLight??1))):0;
    return who+'\n'+(received??status)+' · свет '+light+'% · запас '+number2(b.energy)+
      (shade?'\nСоседние пластины задержали '+shade+'% прямого света':'')+
      (b.lastCultivation?' · получено питание от №'+b.lastCultivation.carrierId:'');
  }
  const action=b.sharing?'Передаёт пищу соседу':b.defending?'Вытесняет чужака':b.grazing?'Ест растение':b.breakingDown?'Разлагает органику':b.hunting?'Преследует добычу':b.scar?'Уходит после укуса':b.load>.15?'Переносит грунт':b.rest?'Остановилась':b.crawl?((b.crawl.last?.attainedTravel??b.crawl.last?.travel)>0?'Ползёт':b.crawl.support?'Опирается':'Остановилась'):'Движется';
  const support=b.crawl?.support;
  const surface=support?.kind==='cell'?'Опора — клетка '+((support.part??0)+1)+' особи №'+support.id:
    support?.kind==='gel'?'Опора — шарик слизи №'+support.id+(support.ownerId?' · вклад особи №'+support.ownerId:''):
    support?.kind==='grain'?'Опора — зерно №'+support.id:b.crawl?'Без опоры':'';
  return who+'\n'+action+(b.lastMeal?.sourceId?' · пища от №'+b.lastMeal.sourceId:' · запас '+b.energy.toFixed(1))+
    (surface?'\n'+surface:'')+'\n'+describeDiet(b)+(b.group?' · группа №'+b.group.id:'');
}
$('followLine').onclick=()=>{lineRoot=lineRoot?null:selection.id;followed=lineRoot?selection:null;previousFrame=null;};
$('follow').onclick=()=>{lineRoot=null;followed=followed?null:selection;$('follow').setAttribute('aria-pressed',String(!!followed));};
$('findGroup').onclick=()=>{
  const active=w.groups.filter(g=>g.members.some(b=>b.energy>0 && b.group===g));
  if(!active.length)return;
  const g=active[(active.indexOf(followed?.group)+1)%active.length];
  const members=g.members.filter(b=>b.energy>0 && b.group===g);
  followed=members.find(b=>b.defending)||members.reduce((a,b)=>a.bonds.size>b.bonds.size?a:b);
  lineRoot=null;focusBody(followed,maxZoom,0,true);
  closePanel();canvas.focus();
};
for(const [type,id] of Object.entries({...roleButtons,swimmer:'findSwimmer',body:'findBody'}))$(id).onclick=()=>{
  const matches=w.animals.filter(a=>type==='body'?a.cells>1:type==='swimmer'?a.type!=='plant' && a.genes.aquatic && sample(w.height,a.x,a.y)<w.sea:['water','shore','soil'].includes(type)?habitatRole[a.ecotype]===type:a.type===type);
  if(!matches.length)return;
  followed=matches[(matches.indexOf(followed)+1)%matches.length];
  lineRoot=null;focusBody(followed,maxZoom,0,true);
  closePanel();canvas.focus();
};
// Keep the point between the fingers or under the wheel at the same
// projected location. Only the focus depth comes from the actual picked surface.
function anchorForZoom(level,from,to){
  const current=cameraFocus()??[0,0,0],weight=focusWeight(level);
  if(!weight)return pivot.slice();
  const nextScale=viewScale(level,width,height,w),basis=axes(lon,lat);
  const x=(from.x-width/2)/scale-(to.x-width/2)/nextScale;
  const y=(from.y-height/2)/scale-(to.y-height/2)/nextScale;
  const hit=render.siteAt(from.x,from.y)?.point;
  const dz=hit?hit.reduce((sum,v,i)=>sum+(v-current[i])*basis[2][i],0):0;
  const depth=dz*(1-Math.min(scale,nextScale)/Math.max(scale,nextScale));
  return current.map((v,i)=>(v+x*basis[0][i]+y*basis[1][i]+depth*basis[2][i])/weight);
}
function zoomAt(z,s){
  const level=clamp(z,.8,maxZoom);
  if(level===targetZoom)return;
  if(s&&!followed){
    cameraTrip=null;wheelAnchor=s;targetZoom=level;
    return;
  }
  wheelAnchor=null;
  if(!followed&&level>targetZoom&&selection?.id){
    followed=selection;
    travelTo(render.bodyPoint(w,followed,selectedCell),level);
    return;
  }
  if(cameraTrip){travelTo(cameraTrip.to,level);return;}
  targetZoom=level;
}
function inspect(s){
  const hit=render.siteAt(s.x,s.y);
  if(measuring || panel==='environment'){
    if(hit){lineRoot=followed=null;selectedCell=0;measuring=false;$('hint').hidden=true;selection={site:hit};if(matchMedia('(max-width:680px)').matches)closePanel();}
    return;
  }
  const picked=render.pickCell(s.x,s.y);
  lineRoot=followed=null;
  if(picked){selection=picked.body;selectedCell=picked.index;}
  else{selection=hit?{site:hit}:null;selectedCell=0;}
}
$('builder').onclick=()=>{
  if(selection?.site?.wall){
    const target=wallSelection().target;
    const body=target&&w.animals.find(b=>b.id===target.bodyId);
    if(body){lineRoot=null;focusBody(body,maxZoom,target.cell,true);}
    return;
  }
  const patch=w.livingNetwork?.patches.find(p=>p.id===selection?.site?.patch);
  const bead=selectedGel();
  const rows=(selectedMembrane()?.builders??selectedJunction()?.builders??(bead?gelBuilders(bead):patch?.builders??[])).slice().sort((a,b)=>b.amount-a.amount);
  for(const row of rows){
    const cell=w.animals.find(b=>b.id===row.bodyId&&(row.cell??0)<b.cells);
    if(cell){lineRoot=null;focusBody(cell,maxZoom,row.cell??0);break;}
  }
};
$('cellFocus').onclick=()=>{if(selection?.id)focusBody(selection,maxZoom,selectedCell);};
$('nextCell').onclick=()=>{if(selection?.id)focusBody(selection,Math.max(1,targetZoom),(selectedCell+1)%selection.cells);};
$('overview').onclick=()=>{followed=null;travelTo(pivot.slice(),1);};
function coords(e){const r=canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};}
canvas.onpointerdown=e=>{
  canvas.setPointerCapture(e.pointerId);pointer=coords(e);press=pointer;dragged=touches.size>0;touches.set(e.pointerId,pointer);
};
canvas.onpointermove=e=>{
  const s=coords(e),old=touches.get(e.pointerId);pointer=s;if(!old)return;
  if(press && Math.hypot(s.x-press.x,s.y-press.y)>4)dragged=true;
  if(touches.size===2){
    const other=[...touches.entries()].find(([id])=>id!==e.pointerId)[1];
    const d=Math.hypot(s.x-other.x,s.y-other.y),prev=Math.hypot(old.x-other.x,old.y-other.y);
    if(prev>1){
      const midpoint=p=>({x:(p.x+other.x)/2,y:(p.y+other.y)/2});
      const level=clamp(zoom*d/prev,.8,maxZoom);
      pivot=anchorForZoom(level,midpoint(old),midpoint(s));
      cameraTrip=null;wheelAnchor=null;followed=null;zoom=targetZoom=level;
      scale=viewScale(zoom,width,height,w);
    }
  }else if(e.shiftKey && zoom>1.01){
    cameraTrip=null;
    const focus=cameraFocus()??pivot,f=axes(lon,lat);
    const blend=Math.min(1,(1-1/zoom)*1.6);
    pivot=focus.map((v,i)=>(v-((s.x-old.x)*f[0][i]+(s.y-old.y)*f[1][i])/scale)/blend);
    followed=null;lineRoot=null;
  }else{
    if(cameraTrip)cameraTrip.orbit=null;
    const gain=3.5/Math.min(width,height);lon-=(s.x-old.x)*gain;lat=clamp(lat-(s.y-old.y)*gain,-1.56,1.56);
  }
  touches.set(e.pointerId,s);
};
canvas.onpointerup=e=>{if(!dragged && touches.size===1)inspect(coords(e));touches.delete(e.pointerId);};
canvas.onpointercancel=e=>{dragged=true;touches.delete(e.pointerId);};
canvas.onpointerleave=()=>{pointer=null;};
canvas.addEventListener('wheel',e=>{e.preventDefault();zoomAt(targetZoom*Math.exp(-clamp(e.deltaY,-300,300)*.003),coords(e));},{passive:false});
canvas.onkeydown=e=>{
  const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
  if(e.key==='Enter'){e.preventDefault();inspect({x:width/2,y:height/2});}
  if(dir){e.preventDefault();if(cameraTrip)cameraTrip.orbit=null;lon+=dir[0]*.15;lat=clamp(lat+dir[1]*.15,-1.56,1.56);}
  if(e.key==='+'||e.key==='=')zoomAt(targetZoom*1.5);if(e.key==='-')zoomAt(targetZoom/1.5);
  if(e.code==='Space'){e.preventDefault();$('pause').click();}
};
$('plus').onclick=()=>zoomAt(targetZoom*1.6);$('minus').onclick=()=>zoomAt(targetZoom/1.6);
$('speed').onchange=e=>{
  speed=Number(e.target.value)||0;
  if(!speed)startEpoch();
  else if(epochWorker)epochWorker.postMessage({pause:true});
};
$('pause').onclick=()=>{
  if(epochWorker){epochWorker.postMessage({pause:true});return;}
  if(paused&&!speed){startEpoch();return;}
  paused=!paused;playLabel();
};
let previousFrame=null;
const clockStep=.125;
let liveClock=null,clockDisabled=false,lastSpeed=0;
function closeLiveClock(){
  liveClock?.worker.terminate();liveClock=null;
}
function clockRunning(){
  return !paused&&!epochWorker&&speed>0&&!document.hidden&&!$('worldSetup')?.open;
}
function replaceClockWorld(next){
  const focus=selection?.id,remains=selection?.sourceId,follow=followed?.id;
  w=next;
  if(focus){
    selection=w.animals.find(b=>b.id===focus)??(lineRoot?followDescendant(w,lineRoot):null)??
      w.remains.find(r=>r.sourceId===focus)??null;
  }else if(remains)selection=w.remains.find(r=>r.sourceId===remains)??null;
  if(follow)followed=follow===focus?(selection?.id?selection:null):w.animals.find(b=>b.id===follow)??null;
}
function dispatchClock(){
  if(!clockRunning())return;
  const ticks=Math.min(48,Math.floor(acc/clockStep));
  // Amortize the transfer of a complete inspectable world. At 1x each
  // completed fixed tick is legitimate; faster rates share one snapshot.
  const largeWorld=w.animals.length>=1000;
  const interval=largeWorld ? .24 : .11;
  if(ticks<Math.max(1,Math.floor(speed*interval/clockStep))||liveClock?.busy)return;
  if(!liveClock){
    let worker;
    try{worker=new Worker(new URL('./epoch-worker.js?v=alluvium-1',import.meta.url),{type:'module'});}
    catch{clockDisabled=true;return;}
    const session=liveClock={worker,busy:false,source:null,trace:null};
    worker.onmessage=({data})=>{
      if(session!==liveClock)return;
      if(!clockRunning()||session.source!==w||session.trace!==w.materialTrace){
        closeLiveClock();acc=0;return;
      }
      acc=Math.max(0,acc-data.ticks*clockStep);
      attachWaterView(data.world,data.water);replaceClockWorld(data.world);
      session.busy=false;session.source=w;session.trace=w.materialTrace;stopAtJunction();
    };
    worker.onerror=()=>{if(session===liveClock){closeLiveClock();clockDisabled=true;}};
  }
  const session=liveClock,initial=session.source===null;
  session.busy=true;session.source=w;session.trace=w.materialTrace;
  const needWater=displaysWater();
  // A complete liquid boundary costs one fixed preparation per snapshot.
  // At fast clocks amortize it over more exact 1/8-second physics steps.
  const budget=largeWorld?420:needWater&&speed>=8?340:120;
  const message={kind:'clock',ticks,budget,needWater,awaitingJunction};
  if(initial)message.world=w;
  session.worker.postMessage(message);
}
document.addEventListener('visibilitychange',()=>{
  closeLiveClock();acc=0;last=performance.now();lastSpeed=0;
});
function advanceLiveClock(wall){
  if(!clockRunning()){
    if(liveClock)closeLiveClock();
    lastSpeed=0;acc=0;return;
  }
  if(lastSpeed!==speed){closeLiveClock();acc=0;lastSpeed=speed;}
  if(liveClock&&(liveClock.source!==w||liveClock.trace!==w.materialTrace)){closeLiveClock();acc=0;}
  // Cap the backlog in wall seconds; a suspended/hidden window never earns
  // simulation time. Only completed .125 steps change the world clock.
  acc=Math.min(Math.max(.5,speed*.5),acc+wall*speed);
  if(!clockDisabled&&(speed>=4||w.animals.length>=1000)){dispatchClock();return;}
  if(liveClock)closeLiveClock();
  const began=performance.now();
  while(acc>=clockStep){
    step(w,clockStep);acc-=clockStep;
    if(stopAtJunction()||performance.now()-began>=7)break;
  }
}
function frame(t){
  const wall=Math.min(.5,Math.max(0,(t-last)/1000)),dt=Math.min(.09,wall);last=t;
  if(cameraTrip){
    const t0=cameraTrip;
    const frac=clamp((t-t0.start)/t0.duration,0,1),k=frac*frac*(3-2*frac);
    const dest=followed?render.bodyPoint(w,followed,selectedCell):t0.to;
    pivot=dest.map((v,i)=>t0.from[i]*(1-k)+v*k);
    if(t0.orbit){lon=t0.orbit.lon+t0.orbit.dx*k;lat=t0.orbit.lat+t0.orbit.dy*k;}
    zoom=Math.exp(t0.zoom*(1-k)+Math.log(targetZoom)*k);
    if(frac===1){zoom=targetZoom;cameraTrip=null;}
  }else if(Math.abs(targetZoom-zoom)>1e-4){
    const next=Math.exp(Math.log(zoom)+Math.log(targetZoom/zoom)*(1-Math.exp(-dt*10)));
    const level=Math.abs(targetZoom-next)<.002?targetZoom:next;
    if(wheelAnchor)pivot=anchorForZoom(level,wheelAnchor,wheelAnchor);
    zoom=level;if(zoom===targetZoom)wheelAnchor=null;
  }
  advanceLiveClock(wall);
  if(followed&&!cameraTrip)pivot=render.bodyPoint(w,followed,selectedCell);
  const interactive=!!cameraTrip||Math.abs(zoom-targetZoom)>.015||(touches.size>0&&dragged);
  const state=[w,w.time,w.revision,interactive,zoom,lon,lat,pivot[0],pivot[1],pivot[2],selection,selectedCell,followed,lineRoot,panel,$('layer').value,canvas.clientWidth,canvas.clientHeight,devicePixelRatio];
  if(!previousFrame || state.some((v,i)=>v!==previousFrame[i])){draw(t,interactive);previousFrame=state;}
  requestAnimationFrame(frame);
}
// A read-only measurement of the same world shown by this observer. Used by the
// reproducible browser checks; taking a sample never advances the model or camera.
export function visibleCellAt(x,y){
  const hit=render.pickCell(x,y);
  return hit?{id:hit.body.id,cell:hit.index}:null;
}
// Read the contact and position of one living body without changing the
// observer or the running world. Used for fixed-camera trajectory measurements.
export function readCrawlerSamples(){
  const rows=[];
  for(const b of w.animals){
    const c=b.crawl;if(!c)continue;
    const pos=b.bodyPose?.[0];if(!pos)continue;
    rows.push([b.id,pos.x,pos.y,pos.z,c.support?.kind==='cell'?c.support.id:0,
      c.last?.time===w.time?(c.last.attainedLiveTravel??0):0]);
  }
  return rows;
}
export function readCrawler(id=groundView?.id){
  const b=w.animals.find(b=>b.id===id);
  if(!b)return null;
  const position=render.bodyPoint(w,b,0),basis=axes(lon,lat),focus=cameraFocus()??[0,0,0];
  const screenAxis=axis=>scale*axis.reduce((sum,k,i)=>sum+k*(position[i]-focus[i]),0);
  return {id:b.id,worldTime:w.time,position,screen:[width/2+screenAxis(basis[0]),height/2+screenAxis(basis[1])],
    radius:bodyParts(b)[0].r,support:b.crawl?.support??null,last:b.crawl?.last??null,
    liveDistance:b.crawl?.liveDistance??0};
}
export function readCameraObservation(){
  const focus=cameraFocus(),basis=axes(lon,lat);
  let selected=null;
  if(selection?.id){
    const position=render.bodyPoint(w,selection,selectedCell);
    const offset=position.map((v,i)=>v-(focus?.[i]??0));
    const onScreen=axis=>scale*offset.reduce((sum,v,i)=>sum+axis[i]*v,0);
    selected={id:selection.id,lineage:selection.lineageId,cell:selectedCell,cells:selection.cells,position,
      screen:[width/2+onScreen(basis[0]),height/2+onScreen(basis[1])],
      radiusPx:bodyParts(selection)[selectedCell].r*scale};
  }
  return {camera:{longitude:lon,latitude:lat,zoom,focus},selected};
}
// A compact observation of the actual contacting walls, suitable for
// measuring short-lived events without scanning every mineral each frame.
export function readJunctionObservation(){
  const network=w.livingNetwork;
  return {time:w.time,live:(network?.wallJunctions??[]).map(j=>({id:j.id,ownerA:j.ownerA,ownerB:j.ownerB,
    edgeA:j.edgeA,edgeB:j.edgeB,mass:j.mass,radius:j.radius,born:j.born,
    strain:j.strain,tension:j.tension,flux:j.flux??0,crossed:j.crossed??0,accreted:j.accreted??0,a:{...j.a},b:{...j.b}})),
    membranes:(network?.junctionMembranes??[]).map(m=>({id:m.id,junctions:m.junctions,owners:m.owners,mass:m.mass,area:m.area,front:m.front})),
    lastBreak:network?.lastJunctionBreak??null};
}
export function readObservation(){
  const p=w.particles;
  const bytes=new DataView(new ArrayBuffer(8));let checksum=2166136261;
  function mix(value){
    bytes.setFloat64(0,value,true);
    checksum=Math.imul(checksum^bytes.getUint32(0,true),16777619);
    checksum=Math.imul(checksum^bytes.getUint32(4,true),16777619);
  }
  for(const field of [p.x,p.y,p.z,p.mass,p.water,p.bound,p.fineMass,p.film,w.food,w.detritus]){
    if(!field)continue;
    for(const value of field)mix(value);
  }
  for(const b of w.animals){mix(b.id);mix(b.x);mix(b.y);mix(b.cells);mix(b.energy);mix(b.contactOffset?.x??0);mix(b.contactOffset?.y??0);mix(b.contactOffset?.z??0);}
  for(const e of w.livingNetwork?.segments??[]){mix(e.mass);mix(e.a.x);mix(e.a.y);mix(e.a.z);mix(e.b.x);mix(e.b.y);mix(e.b.z);}
  for(const patch of w.livingNetwork?.patches??[]){
    mix(patch.id);mix(patch.mass);mix(patch.foldDepth??0);
    for(const node of [patch.center,...(patch.edgeMids??[])])if(node){mix(node.x);mix(node.y);mix(node.z);}
  }
  for(const b of w.colonyGel?.beads??[]){mix(b.id);mix(b.x);mix(b.y);mix(b.z);mix(b.mass);mix(b.water);}
  for(const e of w.colonyGel?.necks??[]){mix(e.a);mix(e.b);mix(e.mass);mix(e.water);}
  for(const v of w.surfaceWater??[])mix(v);
  mix(w.freeWater);
  for(const j of w.livingNetwork?.wallJunctions??[]){
    for(const n of [j.a,j.b]){mix(n.x);mix(n.y);mix(n.z);}
    mix(j.mass);mix(j.tension??0);if(j.crossed){mix(j.crossed);mix(j.netCrossed);mix(j.accreted);}
  }
  for(const m of w.livingNetwork?.junctionMembranes??[]){
    mix(m.mass);mix(m.area);for(const tri of m.triangles)for(const p of [tri.a,tri.b,tri.c]){mix(p.x);mix(p.y);mix(p.z);}
  }
  const picked=selection?.site?.patch?w.livingNetwork?.patches.find(f=>f.id===selection.site.patch):null;
  return {shape:w.smallStart?w.shape:'atlas',smallStart:!!w.smallStart,bedload:{total:w.hydrologyStats.bedload??0,selected:selection?.site?.stream&&w.riverTo[selection.site.stream.i]===selection.site.stream.j?(w.bedload?.[selection.site.stream.i]??0):0},availableFood:w.food.reduce((n,v)=>n+v,0),contactField:groundView,sheetAtSelection:selection?.site?.selectionFacts??null,wallAtSelection:wallSelection()?.facts??null,
    layerPixels:selection?.site?.layers?render.wallCoverage(selection.site.layeredOwner,selection.site.layers):null,
    membrane:selectedMembrane()??null,membranePixels:selection?.site?.membrane?render.membraneCoverage(selection.site.membrane):0,
    junction:selectedJunction()??null,junctions:{live:w.livingNetwork?.wallJunctions?.length??0,
      formed:w.livingNetwork?.junctionsFormed??0,broken:w.livingNetwork?.junctionsBroken??0,
      returned:w.livingNetwork?.junctionReturned??0,lastBreak:w.livingNetwork?.lastJunctionBreak??null},
    patchBuilders:picked?.builders??[],seed:w.seed,time:w.time,initialPopulation:w.history[0]?.total,founders:w.inoculum?.founders??w.history[0]?.total,
    population:w.animals.length,births:w.births,deaths:w.deaths,checksum:checksum>>>0,
    grains:p.used??p.mass.length,raster:render.stats,contacts:w.contactStats,conditions:{...p.conditions},selectedSite:selection?.site??null,gel:{beads:w.colonyGel?.beads.length??0,necks:w.colonyGel?.necks.length??0,mass:w.colonyGel?.mass??0,paid:w.colonyGel?.invested??0,returned:w.colonyGel?.returned??0},stats:{...p.stats,currentBridges:p.crossBonds?.length??0,filaments:w.livingNetwork?.segments.length??0,
      patches:w.livingNetwork?.patches?.length??0,filamentMass:w.livingNetwork?.mass??0,filamentRuptures:w.livingNetwork?.strainBreaks??0},
    ...readCameraObservation(),paused};
}
const firstWorld=optionsFrom(parameters);
if(parameters.get('seed')!==String(firstWorld.seed)){
  const url=new URL(location.href);
  url.searchParams.set('seed',String(firstWorld.seed));history.replaceState(null,'',url);
}
reset(firstWorld);requestAnimationFrame(frame);
