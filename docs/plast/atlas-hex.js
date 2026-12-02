import {hexPoints,HEX_COUNT,cellPolygon} from './atlas-grid.js';
import {cell} from './surface.js?v=geodesic2';
import {RADIUS} from './world.js?v=geodesic2';

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

// The dual of the model's geodesic mesh: 40,950 hexagons and twelve pentagons.
// The lines are intentionally quieter than the terrain and the organisms.
export function printHexGrid(ctx,w,frame,scale,width,height,layer='terrain'){
  if(scale<30)return;
  const fade=Math.min(1,(scale-30)/15);
  if(!fade)return;
  const polygons=[];
  for(let k=0;k<HEX_COUNT;k++){
    const u=hexPoints[k],facing=dot(u,frame[2]);
    if(facing<.08)continue;
    const lon=Math.atan2(u[0],u[2]),lat=Math.asin(u[1]);
    const site=cell(lon,lat),r=RADIUS+Math.max(w.sea,w.height[site]);
    const x=width/2+scale*r*dot(u,frame[0]),y=height/2+scale*r*dot(u,frame[1]);
    if(x< -28||x>width+28||y< -28||y>height+28)continue;
    const heat=w.visitHeat?.[k]??0;
    if(heat>.05){
      const value=1-Math.exp(-heat/3),radius=scale*.38;
      ctx.save();ctx.globalAlpha=.42*value*fade;
      const glow=ctx.createRadialGradient(x,y,0,x,y,radius);
      glow.addColorStop(0,'#d48756');glow.addColorStop(1,'#d4875600');
      ctx.fillStyle=glow;ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.fill();ctx.restore();
    }
    polygons.push({k,r,wet:w.height[site]<w.sea});
  }
  if(layer!=='terrain'&&layer!=='rivers')return;
  ctx.save();ctx.lineWidth=.65;ctx.globalAlpha=.075*fade;
  for(const item of polygons){
    const poly=cellPolygon(item.k);if(!poly?.length)continue;
    ctx.strokeStyle=item.wet?'#3d7478':'#766f56';ctx.beginPath();
    for(let i=0;i<poly.length;i++){
      const u=poly[i],x=width/2+scale*item.r*dot(u,frame[0]);
      const y=height/2+scale*item.r*dot(u,frame[1]);
      if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);
    }
    ctx.closePath();ctx.stroke();
  }
  ctx.restore();
}
