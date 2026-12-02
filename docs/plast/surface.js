// Nearest-vertex cells of a subdivided icosahedron. The same topology drives
// rendering, feeding, sediment transport and diffusion.
const phi=(1+Math.sqrt(5))/2;
const unit=v=>{const r=Math.hypot(...v);return v.map(x=>x/r);};
export const points=[[-1,phi,0],[1,phi,0],[-1,-phi,0],[1,-phi,0],[0,-1,phi],[0,1,phi],[0,-1,-phi],[0,1,-phi],[phi,0,-1],[phi,0,1],[-phi,0,-1],[-phi,0,1]].map(unit);
let mesh=[[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],[3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];
let coarseMesh;
for(let level=0;level<5;level++){
  if(level===3)coarseMesh=mesh;
  const cache=new Map(),next=[];
  function middle(a,b){
    const key=Math.min(a,b)*65536+Math.max(a,b);
    if(cache.has(key))return cache.get(key);
    const id=points.length;
    points.push(unit(points[a].map((x,i)=>x+points[b][i])));cache.set(key,id);return id;
  }
  for(const [a,b,c] of mesh){
    const ab=middle(a,b),bc=middle(b,c),ca=middle(c,a);
    next.push([a,ab,ca],[b,bc,ab],[c,ca,bc],[ab,bc,ca]);
  }
  mesh=next;
}
export const faces=new Uint16Array(mesh.flat()),size=points.length;
const links=points.map(()=>new Set());
export const area=new Float64Array(size);
for(const [a,b,c] of mesh){
  links[a].add(b).add(c);links[b].add(a).add(c);links[c].add(a).add(b);
  const u=points[b].map((v,i)=>v-points[a][i]),v=points[c].map((x,i)=>x-points[a][i]);
  const share=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])/6;
  area[a]+=share;area[b]+=share;area[c]+=share;
}
const meanArea=area.reduce((a,b)=>a+b)/size;
for(let i=0;i<size;i++)area[i]/=meanArea;
export const neighbors=links.map(s=>Array.from(s));
export const dot=(v,x,y,z)=>v[0]*x+v[1]*y+v[2]*z;
function nearest(x,y,z,start,graph=neighbors){
  let k=start;
  for(;;){
    let best=k,bound=dot(points[k],x,y,z);
    for(const n of graph[k]){
      const score=dot(points[n],x,y,z);if(score>bound){best=n;bound=score;}
    }
    if(best===k)return k;k=best;
  }
}
const coarseLinks=Array.from({length:Math.max(...coarseMesh.flat())+1},()=>new Set());
for(const [a,b,c] of coarseMesh){coarseLinks[a].add(b).add(c);coarseLinks[b].add(a).add(c);coarseLinks[c].add(a).add(b);}
const coarseGraph=coarseLinks.map(s=>Array.from(s));
export const district=Uint16Array.from(points,p=>nearest(...p,0,coarseGraph));
// Latitude and longitude only accelerate lookup; no resources live in these bins.
const cols=512,rows=256,seeds=new Uint16Array(cols*rows),inside=new Uint8Array(cols*rows);
const clearance=Math.hypot(Math.PI/cols,Math.PI/(2*rows));
const edges=points.map((p,k)=>neighbors[k].map(n=>unit(p.map((v,i)=>v-points[n][i]))));
for(let j=0;j<rows;j++){
  const lat=((j+.5)/rows-.5)*Math.PI,c=Math.cos(lat);
  for(let i=0;i<cols;i++){
    const lon=((i+.5)/cols-.5)*Math.PI*2,k=j*cols+i;
    const x=c*Math.sin(lon),y=Math.sin(lat),z=c*Math.cos(lon);
    seeds[k]=nearest(x,y,z,i?seeds[k-1]:j?seeds[k-cols]:0);
    inside[k]=edges[seeds[k]].every(n=>dot(n,x,y,z)>clearance);
  }
}
export function cell(lon,lat){
  const i=((Math.floor((lon/(Math.PI*2)+.5)*cols)%cols)+cols)%cols;
  const j=Math.max(0,Math.min(rows-1,Math.floor((lat/Math.PI+.5)*rows))),k=j*cols+i;
  if(inside[k])return seeds[k];
  const c=Math.cos(lat);return nearest(c*Math.sin(lon),Math.sin(lat),c*Math.cos(lon),seeds[k]);
}
