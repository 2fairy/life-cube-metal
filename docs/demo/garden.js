import {bodySize} from './morph.js';
import {world,step,pour,clamp,W,H} from './colony.js';
import {relief,terrainAt,viewFrame,project,pick,R,wrap,latitude,deltaX} from './planet.js';
import {volume} from './volume.js';
const $=id=>document.getElementById(id);
const canvas=$('habitat'), ctx=canvas.getContext('2d');
const stage=$('volume');
let render;
try{render=volume(stage);}catch(error){console.warn('3D',error);}
if(!render){stage.hidden=true;$('tilt').hidden=true;}
let phase=0,tilt=render ? .72 : 0,targetTilt=tilt;
let frameAxes,centerHeight=R;
function syncFrame(){
  frameAxes=viewFrame(cx,cy,tilt);
  centerHeight=R+relief(cx,cy,w.phase)+terrainAt(w,cx,cy);
}
const paper=document.createElement('canvas');
paper.width=1280;paper.height=750;
const ink=paper.getContext('2d');
let w,scale=1,cx=W/2,cy=H/2,zoom=1,goal=1,anchor=null,follow=null,paused=false,mode='inspect';
let cw=1,ch=1,last=0,acc=0,uiTime=0;
const touches=new Map();
let speed=1;
let moved=false, pinch=0;
function terrain(){
  ink.setTransform(paper.width/W,0,0,paper.height/H,0,0);
  ink.fillStyle='#142948';ink.fillRect(0,0,W,H);
  for(let i=0;i<420;i++){
    const x=Math.random()*W,y=Math.random()*H,r=40+Math.random()*210;
    const g=ink.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,i%3?'#aaaaaa0a':'#ababab0c');g.addColorStop(1,'#24373100');ink.fillStyle=g;ink.fillRect(x-r,y-r,2*r,2*r);
  }
  for(let i=0;i<18000;i++){
    ink.fillStyle=i%4?'#cccccc14':'#77777716';ink.fillRect(Math.random()*W,Math.random()*H,Math.random()*4+1,1.8);
  }
}
function initialZoom(){
  const aspect=canvas.clientWidth/Math.max(1,canvas.clientHeight);
  return clamp(Math.max(aspect/(W/H),(W/H)/aspect),1,16);
}
function reset(){
  w=world();phase=w.phase;if(!render)terrain();follow=null;anchor=null;zoom=goal=render?1:initialZoom();const start=w.colonies[Math.floor(Math.random()*w.colonies.length)];cx=start.x;cy=start.y;paused=false;acc=0;$('pause').textContent='Пауза';ui();
}
function point(x,y){
  if(render)return pick(w,(x-cw/2)/scale,(y-ch/2)/scale,frameAxes,centerHeight,tilt);
  return {x:cx+(x-cw/2)/scale,y:cy+(y-ch/2)/scale};
}
function camera(){
  if(render){scale=Math.min(cw,ch)*.44/R*zoom;cx=wrap(cx);cy=clamp(cy,1,H-1);syncFrame();return;}
  scale=Math.min(cw/W,ch/H)*zoom;
  const dx=Math.min(W/2,cw/scale/2),dy=Math.min(H/2,ch/scale/2/Math.cos(tilt));
  cx=clamp(cx,dx,W-dx);cy=clamp(cy,dy,H-dy);
}
function zoomAt(z,x=cw/2,y=ch/2){
  const hit=point(x,y);anchor=hit?{...hit,sx:x,sy:y}:null;goal=clamp(z,1,240);
}
function ellipse(x,y,a,b,color,angle=0){
  ctx.fillStyle=render?color:'#435469';ctx.beginPath();ctx.ellipse(x,y,a,b,angle,0,Math.PI*2);ctx.fill();
}
function line(x,y,dx,dy,color,width){
  ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(dx,dy);ctx.stroke();
}
function family(c){
  if(scale<.5){
    ellipse(c.x,c.y,10+c.works.length*.07,7+c.works.length*.05,c.color);
    return;
  }
  for(const p of c.pits){
    const r=3+Math.min(4,p.used*.12);
    ellipse(p.x,p.y,r+2,r*.76,'#73805d',.4);ellipse(p.x+1,p.y+.5,r,r*.62,'#1c302c',.4);
    for(let i=0;i<Math.min(4,Math.ceil(p.clay/240));i++)ellipse(p.x-3+i*1.6,p.y-1+Math.sin(i)*2,1.3,1,'#c39669');
  }
  for(const s of c.works){
    ellipse(s.x+.6,s.y+1.4,3.8,2.4,'#1b2b26',s.a+1.57);
    ellipse(s.x,s.y,3.5,2.1,'#bc8960',s.a+1.57);
    ellipse(s.x-.35,s.y-.6,2.2,.7,'#dcc093',s.a+1.57);
  }
  ellipse(c.x,c.y,3+Math.min(5,c.stock/4),2.5+Math.min(4,c.stock/4),'#d0b779');
  if(scale>.6 && scale<1.6){
    ctx.font='600 '+Math.max(10,11/scale)+'px system-ui';ctx.textAlign='center';ctx.fillStyle='#cfdaa5';
    ctx.fillText(c.name,c.x,c.y-31);
  }
}
function organism(b){
  const size=bodySize(b),m=b.morph,g=b.spread,seed=b.id*.97;
  ctx.save();ctx.translate(b.x,b.y);ctx.rotate(b.angle);
  ctx.scale(size*m.length*(1-.18*g),size*m.width*(1+g));
  ctx.fillStyle='#b8be32';ctx.strokeStyle='#c1c638';ctx.lineCap='round';
  ctx.beginPath();ctx.ellipse(0,0,2.4,1.3,0,0,Math.PI*2);ctx.fill();
  if(scale*size>1){
    const count=Math.min(6,3+Math.floor((m.segments.length+m.fin+m.jaw)/4));
    for(let i=0;i<count;i++){
      const a=i*Math.PI*2/count+seed,x=Math.cos(a)*5,y=Math.sin(a)*3;
      ctx.lineWidth=.85;ctx.beginPath();ctx.moveTo(0,0);ctx.quadraticCurveTo(x*.55-y*.2,y*.45+x*.12,x,y);ctx.stroke();
      ctx.lineWidth=.35;ctx.beginPath();ctx.moveTo(x*.65,y*.65);ctx.lineTo(x*.8-y*.35,y*.85+x*.22);ctx.stroke();
    }
  }
  ctx.restore();
}
function draw(dt){
  cw=canvas.clientWidth;ch=canvas.clientHeight;if(!cw||!ch)return;
  const dpr=Math.min(devicePixelRatio,2);
  if(canvas.width!==Math.round(cw*dpr)||canvas.height!==Math.round(ch*dpr)){canvas.width=Math.round(cw*dpr);canvas.height=Math.round(ch*dpr);}
  tilt+=((render?targetTilt*clamp((zoom-1)/5,0,1):0)-tilt)*(1-Math.exp(-dt*12));
  zoom+=(goal-zoom)*(1-Math.exp(-dt*13));if(Math.abs(goal-zoom)<.004)zoom=goal;
  camera();
  if(follow){cx=follow.x;cy=follow.y;}
  else if(anchor){const hit=point(anchor.sx,anchor.sy);if(hit){cx+=deltaX(anchor.x-hit.x);cy+=anchor.y-hit.y;}}
  camera();if(zoom===goal)anchor=null;
  if(render){
    if(stage.width!==canvas.width || stage.height!==canvas.height){stage.width=canvas.width;stage.height=canvas.height;}
    render(w,{cx,cy,scale,cw,ch,phase,cos:Math.cos(tilt),sin:Math.sin(tilt),follow,frame:frameAxes,centerHeight});
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,cw,ch);
    ctx.font='600 12px system-ui';ctx.textAlign='center';ctx.fillStyle='#cfdaa5';
    function label(p,name){
      const loc=project(w,p,frameAxes,centerHeight,tilt);if(loc.front<.2)return;
      const x=cw/2+loc.x*scale,y=ch/2+loc.y*scale;
      if(x>0 && x<cw && y>0 && y<ch)ctx.fillText(name,x,y-14);
    }
    if(follow?.lastPrey && w.time<follow.attackUntil){
      const prey=project(w,follow.lastPrey,frameAxes,centerHeight,tilt);
      ctx.beginPath();ctx.setLineDash([3,5]);ctx.moveTo(cw/2,ch/2);
      ctx.lineTo(cw/2+prey.x*scale,ch/2+prey.y*scale);ctx.strokeStyle='#f2dc63';ctx.stroke();ctx.setLineDash([]);
    }
    if(zoom<2)for(const r of w.regions)label(r.granary,r.name);
    else if(scale<1.6)for(const c of w.colonies)label(c,c.name);

    return;
  }
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle='#081128';ctx.fillRect(0,0,cw,ch);
  ctx.translate(cw/2,ch/2);ctx.scale(scale,scale);ctx.translate(-cx,-cy);
  ctx.save();ctx.beginPath();ctx.rect(0,0,W,H);ctx.clip();ctx.drawImage(paper,0,0,W,H);
  for(const p of w.water){
    const r=66*Math.sqrt(p.life),g=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,r);
    g.addColorStop(0,'#467f9135');g.addColorStop(.7,'#467f9122');g.addColorStop(1,'#467f9100');ctx.fillStyle=g;ctx.fillRect(p.x-r,p.y-r,2*r,2*r);
  }
  ctx.save();
  ctx.setLineDash([2,5]);
  for(const r of w.routes)line(r.a.x,r.a.y,r.b.x,r.b.y,'#55555555',Math.min(1.7,.6+r.visits*.12));
  ctx.restore();
  for(const region of w.regions){
    const p=region.granary;
    if(region.clay>0){
      ellipse(p.x,p.y,5+region.clay*.25,4+region.clay*.18,'#b7996a');
      ellipse(p.x,p.y,3+region.grain*.25,2+region.grain*.18,'#ebd38e');
    }
    if(scale<.5){
      ctx.font='600 '+12/scale+'px system-ui';ctx.textAlign='center';ctx.fillStyle='#cfdaa5';
      ctx.fillText(region.name,p.x,p.y-22);
    }
  }
  for(const c of w.colonies){
    if(Math.abs(c.x-cx)<cw/(2*scale)+105 && Math.abs(c.y-cy)<ch/(2*scale)+105)family(c);
  }
  const reachX=cw/(2*scale)+25,reachY=ch/(2*scale)+25;
  for(const b of w.bodies)if(Math.abs(b.x-cx)<reachX && Math.abs(b.y-cy)<reachY)organism(b);
  if(follow){ctx.strokeStyle='#e6edbe';ctx.lineWidth=1/scale;ctx.beginPath();ctx.arc(follow.x,follow.y,Math.max(12,follow.cells*.19),0,Math.PI*2);ctx.stroke();}
  ctx.restore();
}
function ui(){
  if(follow && !w.bodies.includes(follow))follow=null;
  $('clock').textContent=(paused?'На паузе':'Возраст мира')+' · '+Math.floor(w.time/60)+':'+String(Math.floor(w.time%60)).padStart(2,'0');
  $('modeHint').textContent=mode==='water'?'Нажмите на грунт, чтобы полить':follow?'Камера следует за особью':'Нажмите на букашку';
  $('stats').textContent=w.regions.length+' округов · '+w.colonies.length+' семей · '+w.bodies.length+' особей · укусов '+w.bites+' · съедено '+w.eaten+' · поставок '+w.colonies.reduce((total,c)=>total+c.exports,0);
  $('zoomLevel').textContent=Number(zoom.toFixed(1))+'×';
  $('child').hidden=!follow || !w.bodies.some(b=>b.c===follow.c && b.parentId===follow.id);
  $('track').textContent=follow?'Отпустить камеру':'Найти букашку';
  $('subject').textContent=follow?follow.c.region.name+' · '+follow.c.name+' · особь '+follow.id:'Поселения мира';
  $('detail').textContent=follow?(w.time<follow.attackUntil?'Поедает добычу':follow.action):'Нажмите на букашку или найдите ближайшую. Камера приблизится и последует за ней.';
  $('traits').hidden=!follow;
  if(follow)$('traits').textContent=follow.morph.label+' · поколение '+follow.generation+' · '+follow.cells+' клеток · размер ×'+bodySize(follow).toFixed(2)+' · силы '+Math.round(clamp(follow.stamina,0,1)*100)+'%';
}
function track(b){follow=b;goal=Math.max(goal,110);anchor=null;ui();}
function coords(e){const r=canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top};}
function tap(s){
  const p=point(s.x,s.y);if(!p||p.x<0||p.y<0||p.x>W||p.y>H)return;
  if(mode==='water'){pour(w,p.x,p.y);return;}
  let best=null,dist=Math.max(9,18/scale);
  for(const b of w.bodies){const d=Math.hypot(deltaX(b.x-p.x)*Math.cos(latitude(p.y)),b.y-p.y);if(d<dist){best=b;dist=d;}}
  if(best){track(best);showPanel(panelButtons.find(button=>button.getAttribute('aria-controls')==='observation'));}
}
function distance(){const [a,b]=touches.values();return Math.hypot(a.x-b.x,a.y-b.y);}
canvas.onpointerdown=e=>{
  canvas.setPointerCapture(e.pointerId);const s=coords(e);touches.set(e.pointerId,{...s,start:s});
  if(touches.size===1)moved=false;
  if(touches.size===2){pinch=distance();moved=true;follow=null;}
};
canvas.onpointermove=e=>{
  const old=touches.get(e.pointerId);if(!old)return;
  const s=coords(e);touches.set(e.pointerId,{...s,start:old.start});
  if(touches.size===2){
    const [a,b]=touches.values(),d=distance();
    if(pinch>1)zoomAt(goal*d/pinch,(a.x+b.x)/2,(a.y+b.y)/2);
    pinch=d;return;
  }
  if(!moved && Math.hypot(s.x-old.start.x,s.y-old.start.y)<4)return;
  moved=true;follow=null;anchor=null;cx-=(s.x-old.x)/scale/Math.max(.15,Math.cos(latitude(cy)));cy-=(s.y-old.y)/scale/Math.cos(tilt);camera();
};
canvas.onpointerup=e=>{if(!moved && touches.has(e.pointerId))tap(coords(e));touches.delete(e.pointerId);};
canvas.onpointercancel=e=>{moved=true;touches.delete(e.pointerId);};
canvas.addEventListener('wheel',e=>{e.preventDefault();const p=coords(e);follow=null;zoomAt(goal*Math.exp(-clamp(e.deltaY*(e.deltaMode===1?16:1),-300,300)*.003),p.x,p.y);},{passive:false});
canvas.onkeydown=e=>{
  const dirs={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
  if(dirs[e.key]){e.preventDefault();follow=null;anchor=null;cx+=dirs[e.key][0]*60/scale;cy+=dirs[e.key][1]*60/scale;camera();}
  if(e.key==='+'||e.key==='=')zoomAt(goal*1.6);
  if(e.key==='-')zoomAt(goal/1.6);
  if(e.code==='Space'){e.preventDefault();if(mode==='water')pour(w,cx,cy);else $('track').click();}
};
$('water').onclick=()=>{
  mode=mode==='water'?'inspect':'water';
  $('water').setAttribute('aria-pressed',String(mode==='water'));
  canvas.style.cursor=mode==='water'?'crosshair':'grab';
  showPanel(null);ui();
};
$('tilt').onclick=()=>{
  targetTilt=targetTilt?0:.72;
  $('tilt').setAttribute('aria-pressed',String(targetTilt===0));
};
$('plus').onclick=()=>zoomAt(goal*1.6);$('minus').onclick=()=>zoomAt(goal/1.6);
$('overview').onclick=()=>{follow=null;zoomAt(1);};
$('hunt').onclick=()=>{
  const hunter=w.bodies.find(b=>b.cells>0 && b.lastPrey && w.time<b.nextBite) || w.bodies.find(b=>b.cells>0 && b.morph.jaw>.6);
  if(hunter)track(hunter);
};
$('child').onclick=()=>{
  const child=follow && w.bodies.findLast(b=>b.c===follow.c && b.parentId===follow.id);
  if(child)track(child);
};
$('track').onclick=()=>{if(follow){follow=null;ui();}else track(w.bodies.reduce((a,b)=>Math.hypot(a.x-cx,a.y-cy)<Math.hypot(b.x-cx,b.y-cy)?a:b));};
$('pause').onclick=e=>{paused=!paused;e.currentTarget.textContent=paused?'Продолжить':'Пауза';acc=0;last=performance.now();ui();};
$('speed').onchange=e=>{speed=Number(e.currentTarget.value);acc=0;last=performance.now();};
$('reset').onclick=()=>{reset();showPanel(null);canvas.focus();};
function frame(now){
  const dt=Math.min(.09,(now-last)/1000);last=now;
  // Keep the number of cohort updates per real second stable during fast forward.
  if(!paused){acc+=dt;while(acc>=1/30){step(w,speed/30);acc-=1/30;}}
  draw(dt);if(now-uiTime>100){ui();uiTime=now;}requestAnimationFrame(frame);
}
reset();requestAnimationFrame(frame);

const panelButtons = [...document.querySelectorAll('nav [aria-controls]')];
function showPanel(selected) {
  for (const button of panelButtons) {
    const open = button === selected;
    $(button.getAttribute('aria-controls')).hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  }
}
for (const button of panelButtons) {
  button.onclick = () => showPanel(button.getAttribute('aria-expanded') === 'true' ? null : button);
}
document.addEventListener('keydown', event => {
  const button = panelButtons.find(item => item.getAttribute('aria-expanded') === 'true');
  if (event.key === 'Escape' && button) {
    showPanel(null);
    button.focus();
  }
});
