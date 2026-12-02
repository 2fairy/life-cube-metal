import {bodyParts} from './body.js';

// Living bodies are rasterized on a coarse local grid. The same body parts
// drive collision and the merged membrane; unrelated bodies never share it.
const PITCH=1.25,cache=new WeakMap();
export const BODY_PALETTE=Object.freeze({plant:'#557b53',aquatic:'#3e8790',
  amphibious:'#71865d',grazer:'#ac824c',hunter:'#ba634d',soil:'#8d7860'});
export const CORE_PALETTE=Object.freeze({plant:'#c6df65',aquatic:'#69ddd3',
  amphibious:'#b6dc73',grazer:'#f2c46b',hunter:'#f48c6a',soil:'#dec98a'});
const hex=s=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16));
const mix=(a,b,t)=>a.map((v,i)=>Math.round(v*(1-t)+b[i]*t));
const hash=(x,y,id)=>{let n=Math.imul(x+37,374761393)^Math.imul(y+71,668265263)^Math.imul(id+13,2246822519);
  n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967296;};
const smoothMin=(a,b,k)=>{if(!Number.isFinite(a))return b;
  const h=Math.max(0,Math.min(1,.5+.5*(b-a)/k));return b*(1-h)+a*h-k*h*(1-h);};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

export function bodyColor(b){
  if(b.type==='plant')return b.plantForm==='snag'?'#817864':b.plantForm==='algae'||b.plantForm==='kelp'?'#418a83':
    (b.genes?.outline??.5)>.62?'#426d59':(b.genes?.outline??.5)<.3?'#718858':BODY_PALETTE.plant;
  if(b.ecotype==='aquatic')return b.type==='hunter'?'#b46c57':BODY_PALETTE.aquatic;
  if(b.ecotype==='amphibious')return BODY_PALETTE.amphibious;
  return BODY_PALETTE[b.type]??BODY_PALETTE.soil;
}
function coreColor(b){
  if(b.type==='plant')return b.plantForm==='algae'||b.plantForm==='kelp'?CORE_PALETTE.aquatic:CORE_PALETTE.plant;
  if(b.ecotype==='aquatic')return b.type==='hunter'?CORE_PALETTE.hunter:CORE_PALETTE.aquatic;
  if(b.ecotype==='amphibious')return CORE_PALETTE.amphibious;
  return CORE_PALETTE[b.type]??CORE_PALETTE.soil;
}
function geometry(b){
  const parts=bodyParts(b),plant=b.type==='plant',step=plant?15:25;
  const shape=plant?b.plantForm==='reed'?.62:b.plantForm==='kelp'?.8:1:
    b.ecotype==='aquatic'?1.1+.2*(b.genes?.elongation??.5):1;
  const points=parts.map(p=>({x:p.x*step*shape,y:p.y*step/shape,
    r:Math.min(plant?7.3:7.1,p.r*step)}));
  const extent=Math.max(5,...points.map(p=>Math.max(Math.abs(p.x),Math.abs(p.y))+p.r));
  return {points,half:Math.ceil(extent+2.5)};
}
function stamp(b){
  const mass=Math.round((b.mass??1)*4),genes=b.genes??{};
  const key=[b.cells??1,mass,b.type,b.ecotype,b.plantForm,
    Math.round((genes.shell??.5)*4),Math.round((genes.wetness??.5)*4),
    Math.round((genes.outline??.5)*4)].join(':');
  const old=cache.get(b);if(old?.key===key)return old;
  const {points,half}=geometry(b),size=Math.ceil(2*half/PITCH);
  const canvas=document.createElement('canvas');canvas.width=size;canvas.height=size;
  const cx=canvas.getContext('2d'),image=cx.createImageData(size,size),data=image.data;
  const base=hex(bodyColor(b)),light=mix(base,[247,241,222],.38),edge=mix(base,[24,46,43],.64);
  const core=hex(coreColor(b)),wet=b.genes?.wetness??.5;
  const shell=b.genes?.shell??.5,id=b.id??0;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const px=(x+.5)*PITCH-half,py=(y+.5)*PITCH-half;
    let d=Infinity,nearest=Infinity,cellIndex=0;
    for(let i=0;i<points.length;i++){
      const p=points[i],vx=px-p.x,vy=py-p.y,dist=Math.hypot(vx,vy);
      const theta=Math.atan2(vy,vx),phase=(id%37)*.17+i*1.7;
      const ripple=1+.14*Math.sin(3*theta+phase)+.10*Math.sin(5*theta-phase*.7);
      const field=dist-p.r*ripple;
      d=smoothMin(d,field,2.1);
      if(dist<nearest){nearest=dist;cellIndex=i;}
    }
    const grain=hash(x,y,id),jitter=(grain-.5)*(1.1+.65*(1-shell));
    d+=jitter;
    const outside=d>0;
    if(outside&&(d>1.3||grain>.11+.14*wet))continue;
    const pore=!outside&&d<-.8&&nearest>1.7&&grain<(.11+.13*(1-shell));
    const nucleus=!outside&&nearest<1.85;
    const membrane=!outside&&d>-(.8+.4*shell)&&grain<.68;
    const cell=points[cellIndex];
    const glint=!outside&&Math.hypot(px-cell.x+2.2,py-cell.y+2.1)<.9;
    const c=glint?[248,247,205]:nucleus?core:pore?light:membrane?edge:
      mix(base,light,.08+.20*hash(x+11,y-7,cellIndex));
    const i=4*(y*size+x);data[i]=c[0];data[i+1]=c[1];data[i+2]=c[2];
    data[i+3]=outside?Math.round(115*(1-d/1.5)):pore?95:235;
  }
  cx.putImageData(image,0,0);
  const result={key,canvas,size,half};cache.set(b,result);return result;
}

export function printBody(ctx,b,x,y,angle,facing,alpha=1,lift=2){
  const sprite=stamp(b),extent=sprite.size*PITCH;
  ctx.save();ctx.globalAlpha*=alpha;
  ctx.fillStyle=b.ecotype==='aquatic'?'rgba(25,70,75,.22)':'rgba(45,44,37,.27)';
  ctx.beginPath();ctx.ellipse(x+2,y+2.7,Math.max(3,extent*.24),1.35,0,0,Math.PI*2);ctx.fill();
  ctx.translate(Math.round(x*2)/2,Math.round((y-lift)*2)/2);
  if(b.type!=='plant')ctx.rotate(angle);
  ctx.scale(1,clamp(.75+.25*facing,.77,1));
  ctx.imageSmoothingEnabled=false;
  if(b.type==='plant'&&b.plantForm==='tree'){
    ctx.fillStyle='#6d7050';ctx.fillRect(-.7,extent*.21,1.4,Math.min(4,extent*.32));
  }
  ctx.drawImage(sprite.canvas,-extent/2,-extent/2,extent,extent);
  ctx.restore();
}

// Two members of a real bond keep separate membranes. Short facing strokes
// distinguish their group without inventing a second organism or a trail.
export function printBond(ctx,a,b,alpha=1){
  const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy);
  if(d<15||d>62)return;
  const ux=dx/d,uy=dy/d;
  ctx.save();ctx.globalAlpha*=.45*alpha;ctx.strokeStyle='#405d54';ctx.lineWidth=1.4;ctx.lineCap='round';
  ctx.beginPath();ctx.moveTo(a.x+ux*7,a.y+uy*7);ctx.lineTo(a.x+ux*12,a.y+uy*12);
  ctx.moveTo(b.x-ux*7,b.y-uy*7);ctx.lineTo(b.x-ux*12,b.y-uy*12);ctx.stroke();ctx.restore();
}

// Called only for a successful, model-recorded donor→recipient feeding event.
export function printTransfer(ctx,from,to,event,now){
  const age=now-event.time;if(age<0||age>.72||!(event.amount>0))return;
  const dx=to.x-from.x,dy=to.y-from.y,d=Math.hypot(dx,dy);
  if(d>65||d<1)return;
  const phase=clamp(age/.72,0,1),strength=clamp(event.amount*2,.18,1);
  ctx.save();ctx.globalAlpha*=strength*(1-phase);ctx.fillStyle=event.kind==='prey'?'#df835e':'#f3d982';
  for(let i=0;i<3;i++){
    const t=clamp(.12+.68*phase+i*.11,0,1),x=from.x+dx*t,y=from.y+dy*t;
    const size=i===1?2.5:1.75;ctx.fillRect(Math.round(x-size/2),Math.round(y-size/2),size,size);
  }
  ctx.restore();
}
