import {faces,points,cell,neighbors} from './surface.js?v=geodesic2';

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const smooth=t=>t*t*(3-2*t);
export const GRID_DIVISIONS=2;
const radius=151/(2*Math.PI);
const unit=v=>{const m=Math.hypot(...v);return v.map(x=>x/m);};
// Subdivide the terrain triangles once more. Their dual has 40,962 regions:
// 40,950 hexagons and the unavoidable 12 pentagons of a spherical tiling.
export const hexPoints=points.slice();
const mesh=[],edgeCenters=new Map();
function midpoint(a,b){
  const key=Math.min(a,b)*65536+Math.max(a,b);
  if(edgeCenters.has(key))return edgeCenters.get(key);
  const k=hexPoints.length;
  hexPoints.push(unit(points[a].map((v,j)=>v+points[b][j])));
  edgeCenters.set(key,k);
  return k;
}
for(let i=0;i<faces.length;i+=3){
  const a=faces[i],b=faces[i+1],c=faces[i+2];
  const ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a);
  mesh.push([a,ab,ca],[b,bc,ab],[c,ca,bc],[ab,bc,ca]);
}
export const HEX_COUNT=hexPoints.length;
const links=Array.from({length:HEX_COUNT},()=>new Set());
const incident=Array.from({length:HEX_COUNT},()=>[]);
const dualVertices=[];
for(let f=0;f<mesh.length;f++){
  const [a,b,c]=mesh[f],u=hexPoints[a],v=hexPoints[b],w=hexPoints[c];
  for(const [p,q] of [[a,b],[b,c],[c,a]])links[p].add(q),links[q].add(p);
  const e=v.map((x,j)=>x-u[j]),g=w.map((x,j)=>x-u[j]);
  let circum=unit([e[1]*g[2]-e[2]*g[1],e[2]*g[0]-e[0]*g[2],e[0]*g[1]-e[1]*g[0]]);
  if(dot(circum,u)<0)circum=circum.map(x=>-x);
  dualVertices.push(circum);
  incident[a].push(f);incident[b].push(f);incident[c].push(f);
}
export const hexNeighbors=links.map(s=>Array.from(s));
const polygons=new Array(HEX_COUNT);
export function cellPolygon(k){
  if(polygons[k])return polygons[k];
  const [x,y,z]=hexPoints[k],east=Math.hypot(x,z)>1e-9?unit([z,0,-x]):[1,0,0];
  const north=[y*east[2]-z*east[1],z*east[0]-x*east[2],x*east[1]-y*east[0]];
  return polygons[k]=incident[k].map(f=>dualVertices[f]).sort((a,b)=>
    Math.atan2(dot(a,north),dot(a,east))-Math.atan2(dot(b,north),dot(b,east)));
}
export const hexAddress=k=>({id:String(k),k});
export function addressAt(lon,lat,hint){
  const c=Math.cos(lat),p=[c*Math.sin(lon),Math.sin(lat),c*Math.cos(lon)];
  let k=hint?.k>=0&&hint.k<HEX_COUNT&&dot(hexPoints[hint.k],p)>.99?hint.k:cell(lon,lat);
  for(let i=0;i<20;i++){
    let best=k,score=dot(hexPoints[k],p);
    for(const n of hexNeighbors[k]){
      const value=dot(hexPoints[n],p);
      if(value>score+1e-12){score=value;best=n;}
    }
    if(best===k)break;
    k=best;
  }
  return hexAddress(k);
}
export const addressLabel=a=>a?`${hexNeighbors[a.k]?.length===5?'⬟':'⬡'} ${a.k+1}`:'—';
export function addressCenter(address){
  if(!address)return null;
  const [x,y,z]=hexPoints[address.k];
  return {lon:Math.atan2(x,z),lat:Math.asin(y)};
}
export function nearbyCenters(lon,lat){
  const start=addressAt(lon,lat).k,seen=new Set([start]),queue=[start];
  for(let i=0;i<queue.length;i++){
    const k=queue[i];
    if(i>0 && queue.length>80)break;
    for(const n of hexNeighbors[k])if(!seen.has(n)){seen.add(n);queue.push(n);}
  }
  const result=[];
  for(const k of seen){
    const center=addressCenter(hexAddress(k));
    const d=Math.acos(Math.max(-1,Math.min(1,Math.sin(lat)*Math.sin(center.lat)+Math.cos(lat)*Math.cos(center.lat)*Math.cos(lon-center.lon))));
    if(radius*d<=1.05)result.push({...center,address:hexAddress(k),distance:radius*d});
  }
  result.sort((a,b)=>a.distance-b.distance);
  return result;
}

// Subdivide the actual geodesic terrain mesh. These marks share the world's
// fixed vertices; camera motion changes their projection, never their sites.
export function printGroundGrid(ctx,w,frame,scale,width,height,pxPerUnit,layer) {
  if(pxPerUnit<20)return;
  const fade=smooth(Math.min(1,(pxPerUnit-20)/18));
  const divisions=GRID_DIVISIONS;
  const margin=42;
  ctx.save();
  ctx.globalAlpha=fade*(layer==='terrain'?.16:.09);
  ctx.lineWidth=.75;
  for(let i=0;i<faces.length;i+=3){
    const ids=[faces[i],faces[i+1],faces[i+2]];
    const vertices=ids.map(k=>points[k]);
    if(vertices.every(p=>dot(p,frame[2])<.08))continue;
    const p=vertices.map((u,j)=>{
      const r=radius+Math.max(w.sea,w.height[ids[j]]);
      return {x:width/2+scale*r*dot(u,frame[0]),y:height/2+scale*r*dot(u,frame[1])};
    });
    const minX=Math.min(...p.map(a=>a.x)),maxX=Math.max(...p.map(a=>a.x));
    const minY=Math.min(...p.map(a=>a.y)),maxY=Math.max(...p.map(a=>a.y));
    if(maxX< -margin||minX>width+margin||maxY< -margin||minY>height+margin)continue;
    const water=ids.every(k=>w.height[k]<w.sea-.05);
    const river=ids.some(k=>w.riverFlux?.[k]>.02 && w.height[k]>=w.sea);
    const at=(a,b)=>({x:p[0].x+(p[1].x-p[0].x)*a/divisions+(p[2].x-p[0].x)*b/divisions,
      y:p[0].y+(p[1].y-p[0].y)*a/divisions+(p[2].y-p[0].y)*b/divisions});
    ctx.strokeStyle=water?'#497e85':river?'#597d6b':'#8b856d';
    ctx.fillStyle=water?'#6daab0':river?'#86a593':'#b7b08c';
    for(let a=0;a<divisions;a++)for(let b=0;b<divisions-a;b++){
      const q=at(a,b),right=at(a+1,b),down=at(a,b+1);
      ctx.beginPath();ctx.moveTo(q.x,q.y);ctx.lineTo(right.x,right.y);ctx.lineTo(down.x,down.y);ctx.closePath();
      if((a+b+i/3)%3===0){ctx.globalAlpha=fade*(water?.04:.025);ctx.fill();}
      ctx.globalAlpha=fade*(layer==='terrain'?.16:.09);ctx.stroke();
      if(a+b<divisions-1){
        const far=at(a+1,b+1);
        ctx.beginPath();ctx.moveTo(right.x,right.y);ctx.lineTo(far.x,far.y);ctx.lineTo(down.x,down.y);
        ctx.closePath();ctx.stroke();
      }
    }
    if(water && layer==='terrain'){
      // Depth and grain select distinct, world-anchored water marks.
      const depth=ids.reduce((sum,k)=>sum+w.sea-w.height[k],0)/3;
      const grain=ids.reduce((sum,k)=>sum+w.grain[k],0)/3;
      const x=(p[0].x+p[1].x+p[2].x)/3,y=(p[0].y+p[1].y+p[2].y)/3;
      if(x>0&&x<width&&y>0&&y<height){
        const span=Math.min(17,Math.max(4,(maxX-minX)/5));
        ctx.globalAlpha=fade*.45;ctx.strokeStyle='#326e78';ctx.lineWidth=1.2;
        ctx.beginPath();
        if(grain>.45){ctx.moveTo(x-span*.5,y+2);ctx.lineTo(x,y-2);ctx.lineTo(x+span*.5,y+2);}
        else if(depth>.8){ctx.arc(x,y,span*.38,Math.PI*.14,Math.PI*.86);ctx.moveTo(x+span*.62,y+4);ctx.arc(x,y+4,span*.62,Math.PI*.12,Math.PI*.85);}
        else {ctx.moveTo(x-span*.5,y);ctx.quadraticCurveTo(x,y-3,x+span*.5,y);}
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}
