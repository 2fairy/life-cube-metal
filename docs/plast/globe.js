import {points,cell} from './surface.js?v=geodesic2';
import {RADIUS,LAT,clamp,sample} from './world.js?v=geodesic2';
import {bodyParts} from './body.js';
import {terrainSheet,drawRivers} from './atlas-terrain.js?v=rivers1';
import {animalSign,plantSign,printSign,printCell,selectionRing} from './atlas-signs.js';
import {printBody,printBond,printTransfer} from './atlas-bodies.js';
import {printHexGrid} from './atlas-hex.js';
import {lineageColor} from './genealogy.js';
import {projectTrace,printTracePath,printTraceEnds} from './atlas-trace.js';

export function axes(lon,lat){
  const c=Math.cos(lon),s=Math.sin(lon),u=Math.cos(lat),v=Math.sin(lat);
  return [[c,0,-s],[-s*v,u,-c*v],[s*u,v,c*u]];
}
export function rayHit(w,x,y,frame){
  // March from the observer into the relief, then refine the first surface crossing.
  const limit=RADIUS+15,q=x*x+y*y;if(q>limit*limit)return null;
  const front=Math.sqrt(limit*limit-q);
  function ray(z){
    const r=Math.hypot(x,y,z),v=frame[0].map((e,i)=>(x*e+y*frame[1][i]+z*frame[2][i])/(r||1));
    const a=RADIUS*Math.atan2(v[0],v[2]),b=LAT*Math.asin(clamp(v[1],-1,1));
    return {x:a,y:b,gap:r-RADIUS-Math.max(w.sea,sample(w.height,a,b))};
  }
  let prev=front;
  for(let z=front;z>=-front;z-=.45){
    if(ray(z).gap<=0){let a=z,b=prev;for(let i=0;i<8;i++){const m=(a+b)/2;if(ray(m).gap<=0)a=m;else b=m;}return ray((a+b)/2);}
    prev=z;
  }
  return null;
}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const MAX_VIEW_SCALE=50;
export function viewScale(zoom,width,height){
  const fit=.42*Math.min(width,height)/(RADIUS+4);
  return fit*Math.pow(MAX_VIEW_SCALE/fit,Math.log(zoom)/Math.log(28));
}
function normalAt(x,y) {
  const lon=x/RADIUS,lat=y/LAT,c=Math.cos(lat);
  return [c*Math.sin(lon),Math.sin(lat),c*Math.cos(lon)];
}

// Reserve the footprint of printed signs in CSS pixels. The selected object
// reserves its place first and is printed last.
function spacing(pitch) {
  const tiles=new Map();
  return (x,y,r)=>{
    const col=Math.floor(x/pitch),row=Math.floor(y/pitch);
    for(let i=col-1;i<=col+1;i++)for(let j=row-1;j<=row+1;j++){
      const group=tiles.get(i+','+j);
      if(group?.some(p=>(x-p.x)**2+(y-p.y)**2 < (r+p.r)**2))return false;
    }
    const key=col+','+row;
    if(!tiles.has(key))tiles.set(key,[]);
    tiles.get(key).push({x,y,r});return true;
  };
}

export function renderer(canvas) {
  const terrain=terrainSheet(), ctx=canvas.getContext('2d',{alpha:false});
  const fixedNormals=new WeakMap();
  let footprints=[];
  function draw(w,frame,scale,width,height,now,objects,selected,layer='terrain',zoom=1) {
    const dpr=canvas.width/width;
    const deep=scale>=20, regional=scale<14;
    const sheet=terrain(w,frame,scale,width,height,now,layer,dpr);
    ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(sheet,0,0,canvas.width,canvas.height);
    ctx.setTransform(dpr,0,0,canvas.height/height,0,0);footprints=[];
    printHexGrid(ctx,w,frame,scale,width,height,layer);
    drawRivers(ctx,w,frame,scale,width,height,zoom,layer);
    const traceProjection=selected?.trace?.length?projectTrace(w,selected.trace,frame,scale,width,height):null;
    if(traceProjection)printTracePath(ctx,traceProjection);
    const selectedLine=Number.isFinite(selected?.lineageId)?selected.lineageId:null;
    const accent=selectedLine===null?null:lineageColor(selectedLine,w);
    function project(u,r) {
      return {x:width/2+scale*r*dot(u,frame[0]),y:height/2+scale*r*dot(u,frame[1])};
    }
    function visible(p,margin) {
      return p.x>=-margin&&p.y>=-margin&&p.x<=width+margin&&p.y<=height+margin;
    }
    function location(b) {
      let u=fixedNormals.get(b);
      if(!u) {
        u=normalAt(b.x,b.y);
        if(b.type==='plant'||b.count||b.sourceId)fixedNormals.set(b,u);
      }
      const facing=dot(u,frame[2]);if(facing<.10)return null;
      const k=b.type==='plant'&&b.root!==undefined?b.root:cell(b.x/RADIUS,b.y/LAT);
      const r=RADIUS+Math.max(w.sea,w.height[k]), p=project(u,r);
      if(!visible(p,20))return null;
      return {...p,r,u,facing,b};
    }
    const reserve=spacing(38), marks=[];
    function add(b,priority=false) {
      if(!Number.isFinite(b?.x)||!Number.isFinite(b?.y))return;
      const shift=Math.max(0,Math.min(1,(scale-14)/6));
      const smooth=shift*shift*(3-2*shift);
      const opacity=priority?1:b.count?1-smooth:smooth;
      if(opacity<=0)return;
      const p=location(b);if(!p)return;
      const fade=Math.min(1,.32+1.6*p.facing),factor=1;
      const space=regional?7.5:6.5;
      if(regional&&!reserve(p.x,p.y,space)&&!priority)return;
      marks.push({...p,factor,fade,priority,opacity});
    }
    if(selected?.id||selected?.sourceId)add(selected,true);
    if(regional){
      const standing=objects.filter(b=>b.individuals >= (b.type==='plant'?5:3)).sort((a,b)=>b.individuals-a.individuals);
      for(const b of standing)add(b);
    }else{
      for(const b of objects)if(b!==selected)add(b);
      for(const b of w.remains)if(b!==selected)add(b);
    }
    // Waves occupy genuine submerged geodesic samples. At high zoom they keep
    // a small printed size, leaving the foreground free for the cells.
    if(layer==='terrain' && scale<28){
      const stride=regional?8:1;
      for(let k=0;k<points.length;k+=stride) {
        if(w.height[k]>=w.sea-.05 || w.grain[k]>.46)continue;
        const u=points[k],facing=dot(u,frame[2]);
        if(facing<.22)continue;
        const p=project(u,RADIUS+w.sea);
        if(visible(p,10)&&reserve(p.x,p.y,regional?11:13))printSign(ctx,'wave',p.x,p.y,regional?.65:.94,.45+.25*facing);
      }
    }
    marks.sort((a,b)=>Number(a.priority)-Number(b.priority)||a.y-b.y);
    const bodyBlend=Math.max(0,Math.min(1,(scale-29)/13));
    const bodyOpacity=bodyBlend*bodyBlend*(3-2*bodyBlend);
    const byBody=new Map(marks.map(p=>[p.b,p]));
    const byId=new Map(marks.filter(p=>p.b?.id).map(p=>[p.b.id,p]));
    if(bodyOpacity){
      for(const p of marks){
        const b=p.b;if(!b.bonds?.size||!b.group)continue;
        for(const ally of b.bonds){
          if(ally.id<=b.id||ally.group!==b.group)continue;
          const q=byBody.get(ally);if(q)printBond(ctx,p,q,bodyOpacity*p.fade*q.fade);
        }
      }
    }
    function kinBadge(p){
      if(!accent||p.priority||p.b.lineageId!==selectedLine)return;
      ctx.save();ctx.translate(p.x+5,p.y+5);ctx.rotate(Math.PI/4);
      ctx.fillStyle=accent;ctx.strokeStyle='#f6f0dc';ctx.lineWidth=1.1;
      ctx.fillRect(-2,-2,4,4);ctx.strokeRect(-2,-2,4,4);ctx.restore();
    }
    for(const p of marks) {
      const {b,x,y}=p;
      const physical=!b.count && (b.type!=='plant'||b.genes);
      const living=physical&&!b.sourceId;
      let ax=1,ay=0;
      if(physical && deep){
        const [east,north]=axes(b.x/RADIUS,b.y/LAT),co=Math.cos(b.angle??0),si=Math.sin(b.angle??0);
        const tangentX=east.map((v,i)=>v*co+north[i]*si);
        const tangentY=east.map((v,i)=>north[i]*co-v*si);
        for(const part of b.parts&&b.sourceId?b.parts:bodyParts(b)){
          const length=Math.hypot(RADIUS,part.x,part.y);
          const u=p.u.map((v,i)=>(RADIUS*v+part.x*tangentX[i]+part.y*tangentY[i])/length);
          const q=project(u,p.r),s=scale*p.r*part.r/length;
          const ex=tangentX.map((v,i)=>v-part.x/length*u[i]);
          const ey=tangentY.map((v,i)=>v-part.y/length*u[i]);
          const exx=s*dot(ex,frame[0]),exy=s*dot(ex,frame[1]);
          const eyx=s*dot(ey,frame[0]),eyy=s*dot(ey,frame[1]);
          if(ax===1&&ay===0){ax=exx;ay=exy;}
          footprints.push({b,...q,ax:exx,ay:exy,bx:eyx,by:eyy});
        }
      }
      ctx.save();ctx.globalAlpha=p.fade*p.opacity;
      if(living && bodyOpacity){
        const height=.035+.012*Math.sqrt(b.cells??1);
        const raisedX=x+scale*height*dot(p.u,frame[0]);
        const raisedY=y+scale*height*dot(p.u,frame[1]);
        printBody(ctx,b,raisedX,raisedY,b.type==='plant'?0:Math.atan2(ay,ax),p.facing,bodyOpacity,
          1.1+Math.min(2,Math.sqrt(b.cells??1)));
      }
      if(!living||bodyOpacity<1){
        ctx.globalAlpha=p.fade*p.opacity*(living?1-bodyOpacity:1);
        if(living)printCell(ctx,b,{x,y},ax,ay);
        else printSign(ctx,b.sourceId?'remains':b.type==='plant'?plantSign(b.representative??b):animalSign(b.representative??b),x,y,1,1,b.representative??b);
      }
      ctx.restore();
      footprints.push({b,x,y,r:7});
      if(p.priority)selectionRing(ctx,x,y,0,accent??undefined);
      kinBadge(p);
    }
    if(bodyOpacity){
      for(const p of marks){
        const event=p.b.lastContactFeed;
        if(!event||event.recipientId!==p.b.id)continue;
        const donor=byId.get(event.sourceId);
        if(donor)printTransfer(ctx,donor,p,event,w.time);
      }
    }
    if(traceProjection)printTraceEnds(ctx,traceProjection);
  }
  // Accept clicks only on displayed marks. Deep picking uses the same
  // projected cell ellipses, including a daughter at the edge of a body.
  draw.pick=(x,y)=>{
    for(let i=footprints.length-1;i>=0;i--){
      const p=footprints[i],dx=x-p.x,dy=y-p.y;
      if(p.r!==undefined){if(dx*dx+dy*dy<=p.r*p.r)return p.b;continue;}
      const det=p.ax*p.by-p.ay*p.bx;
      if(Math.abs(det)>1e-8&&((dx*p.by-dy*p.bx)/det)**2+((dy*p.ax-dx*p.ay)/det)**2<=1)return p.b;
    }
    return null;
  };
  return draw;
}
