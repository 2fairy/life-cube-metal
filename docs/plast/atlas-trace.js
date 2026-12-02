import {RADIUS,LAT,sample} from './world.js?v=geodesic2';

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const unit=(x,y)=>{const lon=x/RADIUS,lat=y/LAT,c=Math.cos(lat);
  return [c*Math.sin(lon),Math.sin(lat),c*Math.cos(lon)];};
const coords=u=>({x:RADIUS*Math.atan2(u[0],u[2]),y:LAT*Math.asin(Math.max(-1,Math.min(1,u[1])))});

// Every segment follows the short spherical arc and is split at the horizon.
// A hidden point can never be joined to a visible one by a chord through the globe.
export function projectTrace(w,trace,frame,scale,width,height){
  const entries=(trace??[]).filter(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y))
    .map((p,i)=>({...p,order:i})).sort((a,b)=>(a.time??0)-(b.time??0)||a.order-b.order);
  const paths=[];let current=[];
  const project=u=>{
    const facing=dot(u,frame[2]);if(facing<=.018)return null;
    const {x,y}=coords(u),r=RADIUS+Math.max(w.sea,sample(w.height,x,y));
    return {x:width/2+scale*r*dot(u,frame[0]),y:height/2+scale*r*dot(u,frame[1]),facing};
  };
  const append=p=>{if(p)current.push(p);else if(current.length){paths.push(current);current=[];}};
  for(let i=0;i<entries.length;i++){
    const end=unit(entries[i].x,entries[i].y);
    if(!i){append(project(end));continue;}
    const start=unit(entries[i-1].x,entries[i-1].y);
    const angle=Math.acos(Math.max(-1,Math.min(1,dot(start,end))));
    if(angle>Math.PI-1e-5){append(null);append(project(end));continue;}
    const steps=Math.max(1,Math.ceil(angle/.045)),sine=Math.sin(angle);
    for(let j=1;j<=steps;j++){
      const t=j/steps,u=angle<1e-8?end:start.map((v,k)=>(Math.sin((1-t)*angle)*v+Math.sin(t*angle)*end[k])/sine);
      append(project(u));
    }
  }
  if(current.length)paths.push(current);
  return {paths,start:entries.length?project(unit(entries[0].x,entries[0].y)):null,
    end:entries.length?project(unit(entries.at(-1).x,entries.at(-1).y)):null,
    amount:Math.max(0,Number(entries.at(-1)?.amount)||0),count:entries.length};
}

export function printTracePath(ctx,projection){
  if(!projection?.paths.length)return;
  const width=1.8+Math.min(1.4,Math.log1p(projection.amount)*.42);
  ctx.save();ctx.lineJoin='round';ctx.lineCap='round';
  for(const path of projection.paths){
    if(path.length<2)continue;
    ctx.beginPath();path.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    ctx.strokeStyle='#f6ead0';ctx.globalAlpha=.92;ctx.lineWidth=width+2.8;ctx.stroke();
    ctx.strokeStyle='#ad523a';ctx.globalAlpha=.9;ctx.lineWidth=width;ctx.stroke();
  }
  ctx.restore();
}

export function printTraceEnds(ctx,projection){
  if(!projection?.count)return;
  ctx.save();
  if(projection.start){
    const p=projection.start;
    ctx.fillStyle='#f3d683';ctx.strokeStyle='#704c36';ctx.lineWidth=1.5;
    ctx.beginPath();ctx.arc(p.x,p.y,5,0,Math.PI*2);ctx.fill();ctx.stroke();
  }
  if(projection.end){
    const p=projection.end;
    ctx.translate(p.x,p.y);ctx.rotate(Math.PI/4);
    ctx.fillStyle='#ad523a';ctx.strokeStyle='#f6ead0';ctx.lineWidth=1.6;
    ctx.fillRect(-5,-5,10,10);ctx.strokeRect(-5,-5,10,10);
  }
  ctx.restore();
}
