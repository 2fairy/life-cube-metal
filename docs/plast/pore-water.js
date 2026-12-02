// Reconstruct the air–water boundary from already allocated liquid necks.
// A pocket borrows equal volumes from the three edges of a wetted triangle.
// The simulation retains the liquid on its carriers, including after a drink.
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>Math.hypot(a[0],a[1],a[2]);
const plus=(a,b,t)=>[a[0]+b[0]*t,a[1]+b[1]*t,a[2]+b[2]*t];
const position=(p,i)=>[p.x[i],p.y[i],p.z[i]];
const pitch=2,bin=v=>Math.floor(v/pitch),key=(x,y,z)=>x+2048*(y+2048*z);

function poreAxis(a,b,c,r){
  const u=sub(b,a),v=sub(c,a),uu=dot(u,u),uv=dot(u,v),vv=dot(v,v),det=uu*vv-uv*uv;
  if(det<1e-8)return;
  // Radical axis of the three spheres: every point on it has the same
  // signed squared clearance d²-r² to all three carrier surfaces.
  const bu=(uu+r[0]**2-r[1]**2)/2,bv=(vv+r[0]**2-r[2]**2)/2;
  const x=(bu*vv-bv*uv)/det,y=(bv*uu-bu*uv)/det;
  if(x<=0||y<=0||x+y>=1)return;
  const o=plus(plus(a,u,x),v,y),n=cross(u,v).map(t=>t/Math.sqrt(det));
  return {o,n,core:Math.sqrt(Math.max(0,r[0]**2-dot(sub(o,a),sub(o,a))))};
}

function pocketAt(centres,r,o,n,h){
  const probe=plus(o,n,h),v=[],planes=[];
  let floor=0;
  for(let k=0;k<3;k++){
    const d=sub(probe,centres[k]),length=norm(d),normal=d.map(t=>t/length);
    if(length<=r[k])return;
    const touch=plus(centres[k],normal,r[k]);v.push(touch);planes.push(normal);
    // The entire liquid polyhedron stays outside the supporting tangent
    // planes of the solids. At its rim it touches all three mineral spheres.
    floor=Math.max(floor,dot(normal,sub(touch,o))/dot(normal,n));
  }
  v.push(plus(o,n,floor+1e-7));
  for(let k=0;k<3;k++)for(let j=0;j<3;j++)
    if(k!==j&&dot(sub(v[j],v[k]),planes[k])< -1e-7)return;
  const face=cross(sub(v[1],v[0]),sub(v[2],v[0])),area=norm(face)/2;
  const volume=dot(face,sub(v[0],v[3]))/6*Math.sign(dot(face,n));
  if(volume<1e-11||area<1e-10)return;
  return {v,volume,depth:3*volume/area};
}

function add(bins,point,id){
  const k=key(bin(point[0]),bin(point[1]),bin(point[2]));
  const list=bins.get(k);if(list)list.push(id);else bins.set(k,[id]);
}
function nearby(bins,q,r,visit){
  const [x,y,z]=q,ex=bin(x+r),ey=bin(y+r),ez=bin(z+r);
  for(let k=bin(z-r);k<=ez;k++)for(let j=bin(y-r);j<=ey;j++)for(let i=bin(x-r);i<=ex;i++){
    const items=bins.get(key(i,j,k));if(items)for(const item of items)if(visit(item))return true;
  }
  return false;
}
function hasClearance(p,cav,ids,grains,largest){
  const v=cav.v,mid=[0,0,0];
  for(const a of v)for(let k=0;k<3;k++)mid[k]+=a[k]/4;
  const reach=Math.max(...v.map(a=>norm(sub(a,mid))));
  // A separating support plane is sufficient to prove that every point of
  // the tetrahedron lies outside another grain. Ambiguous cases stay dry.
  return !nearby(grains,mid,reach+largest,i=>{
    if(ids.includes(i))return false;
    const c=position(p,i),d=sub(mid,c),d2=dot(d,d),r=p.radius[i];
    if(d2>=(r+reach)**2)return false;
    const threshold=r*Math.sqrt(d2);
    return v.some(a=>dot(sub(a,c),d)<threshold);
  });
}

const faceIds=[[0,1,2,3],[0,3,1,2],[1,3,2,0],[2,3,0,1]];
function pocketBounds(cav){
  const v=cav.v,mid=[0,0,0];
  for(const a of v)for(let k=0;k<3;k++)mid[k]+=a[k]/4;
  cav.mid=mid;cav.reach=Math.max(...v.map(a=>norm(sub(a,mid))));
  cav.planes=faceIds.map(([a,b,c,d])=>{
    let n=cross(sub(v[b],v[a]),sub(v[c],v[a]));
    if(dot(n,sub(v[d],v[a]))>0)n=n.map(x=>-x);
    return {n,a:v[a]};
  });
}
function disjoint(a,b){
  const d=sub(a.mid,b.mid);
  if(dot(d,d)>=(a.reach+b.reach)**2)return true;
  const separates=(f,v)=>f.some(({n,a})=>v.every(b=>dot(n,sub(b,a))>=0));
  return separates(a.planes,b.v)||separates(b.planes,a.v);
}

const cached=new WeakMap();
export function reconstructPoreWater(p){
  const g=p.menisci,edgeVolume=g?.volume??new Float32Array();
  const last=cached.get(p);
  if(last&&last.graph===g&&last.revision===p.revision){
    // Between two mineral steps the carrier poses are fixed; drinking can
    // only reduce films. Retain the same boundary while its water is present.
    let available=true;
    for(const e of last.borrowers){
      if(edgeVolume[e]<last.debit[e]||!p.water[g.a[e]]||!p.water[g.b[e]]){available=false;break;}
    }
    if(available){
      const neck=last.result.neckVolume;
      for(let e=0;e<neck.length;e++)neck[e]=edgeVolume[e]-last.debit[e];
      return last.result;
    }
  }
  const result={xyz:new Float32Array(),carrier:new Uint32Array(),depth:new Float32Array(),
    neckVolume:edgeVolume.slice(),volume:0,count:0};
  if(!g?.count||!p.water)return result;
  const adj=[],grains=new Map(),edges=[],tickets=new Uint16Array(g.count);
  let largest=0;
  for(let e=0;e<g.count;e++){
    const i=g.a[e],j=g.b[e],v=g.volume[e];
    if(!(v>1e-7&&p.water[i]>0&&p.water[j]>0&&p.mass[i]>0&&p.mass[j]>0))continue;
    if(p.front&&p.front[p.site[i]]!==p.front[p.site[j]])continue;
    const d2=(p.x[i]-p.x[j])**2+(p.y[i]-p.y[j])**2+(p.z[i]-p.z[j])**2;
    const radius=k=>Math.cbrt(p.radius[k]**3+3*p.water[k]/(4*Math.PI));
    if(d2>(radius(i)+radius(j))**2+1e-8)continue;
    const lo=Math.min(i,j),hi=Math.max(i,j);
    (adj[lo]??=new Map()).set(hi,e);
  }
  for(let i=0;i<adj.length;i++)if(adj[i])for(const [j,ij] of adj[i]){
    if(!adj[j])continue;
    for(const [k,jk] of adj[j]){
      const ik=adj[i].get(k);if(ik===undefined)continue;
      edges.push([i,j,k,ij,jk,ik]);tickets[ij]++;tickets[jk]++;tickets[ik]++;
    }
  }
  if(!edges.length)return result;
  for(let i=0;i<p.used;i++)if(p.mass[i]>0){
    add(grains,position(p,i),i);largest=Math.max(largest,p.radius[i]);
  }
  const xyz=[],carrier=[],depth=[],occupied=new Map();
  const debit=new Float64Array(g.count);let maxReach=0;
  for(const [i,j,k,ij,jk,ik] of edges){
    const budget=2.4*Math.min(g.volume[ij]/tickets[ij],g.volume[jk]/tickets[jk],g.volume[ik]/tickets[ik]);
    if(budget<1e-6)continue;
    const ids=[i,j,k],C=ids.map(t=>position(p,t)),r=ids.map(t=>p.radius[t]),axis=poreAxis(...C,r);
    if(!axis)continue;
    const {o,n,core}=axis,site=p.site[i];
    const bed=[p.bedX?.[site]??0,p.bedY?.[site]??0,p.bedZ?.[site]??0];
    const sign=dot(n,bed)<0?-1:1;
    let cav;
    for(const side of [sign,-sign]){
      const normal=n.map(v=>v*side);
      // The witness used to find the rim is outside the actual liquid.
      // All three rim vertices stay on their mineral walls as it rises.
      let lo=core,hi=core+2.3*Math.min(...r);
      let top=pocketAt(C,r,o,normal,hi);
      if(!top)continue;
      if(top.volume>budget){
        top=null;
        for(let iter=0;iter<8;iter++){
          const h=(lo+hi)/2,t=pocketAt(C,r,o,normal,h);
          if(t&&t.volume>budget)hi=h;
          else{lo=h;if(t)top=t;}
        }
      }
      if(!top||top.volume<=1e-6||!hasClearance(p,top,ids,grains,largest))continue;
      pocketBounds(top);
      if(!nearby(occupied,top.mid,top.reach+maxReach,other=>!disjoint(top,other))){cav=top;break;}
    }
    if(!cav)continue;
    add(occupied,cav.mid,cav);maxReach=Math.max(maxReach,cav.reach);
    for(const e of [ij,jk,ik]){
      debit[e]+=cav.volume/3;result.neckVolume[e]=g.volume[e]-debit[e];
    }
    result.volume+=cav.volume;result.count++;depth.push(cav.depth);
    const v=cav.v;
    for(const [a,b,c,d,owner] of [[0,1,2,3,i],[0,3,1,2,i],[1,3,2,0,j],[2,3,0,1,k]]){
      const inward=dot(cross(sub(v[b],v[a]),sub(v[c],v[a])),sub(v[d],v[a]))>0;
      xyz.push(...v[a],...v[inward?c:b],...v[inward?b:c]);carrier.push(owner);
    }
  }
  result.xyz=Float32Array.from(xyz);result.carrier=Uint32Array.from(carrier);result.depth=Float32Array.from(depth);
  if(Number.isFinite(p.revision)){
    const borrowers=[];
    for(let e=0;e<g.count;e++)if(debit[e])borrowers.push(e);
    cached.set(p,{graph:g,revision:p.revision,result,debit,borrowers});
  }
  return result;
}
