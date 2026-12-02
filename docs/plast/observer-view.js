import {axes} from './orbit-camera.js';
import {bodyParts} from './body.js';

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const norm=v=>{const d=Math.hypot(...v)||1;return v.map(x=>x/d);};
const angles=v=>({lon:Math.atan2(v[0],v[2]),lat:Math.asin(Math.max(-1,Math.min(1,v[1])))});

// The opening camera observes the real deposit from a handful of directions.
// A flood fill measures contiguous empty space through the entire mineral bed.
// Dense worlds retain a view presenting their mass; a clear throat can be seen
// along the direction of local sedimentation. No camera choice changes the bed.
export function openingView(p){
  const front=p?.deposition,standard={lon:0,lat:.12};
  if(!front)return standard;
  const {U,V,W}=front,n=100,queue=new Int32Array(n*n),mask=new Uint8Array(n*n);
  let extent=1;
  for(let i=0;i<p.used;i++)if(p.mass[i]>0)extent=Math.max(extent,Math.hypot(p.x[i],p.y[i],p.z[i])+p.radius[i]);
  const fit=(n-4)/(2*extent);
  const candidates=[standard,...[[0,0],[.44,.18],[-.44,.18],[.2,-.44],[-.18,.47]].map(([u,v])=>
    angles(norm(W.map((w,i)=>w+u*U[i]+v*V[i]))))];
  function measure(view){
    mask.fill(0);const [right,up]=axes(view.lon,view.lat);
    let solid=0;
    for(let i=0;i<p.used;i++){
      if(!(p.mass[i]>0))continue;
      const x=n*.5+fit*(p.x[i]*right[0]+p.y[i]*right[1]+p.z[i]*right[2]);
      const y=n*.5+fit*(p.x[i]*up[0]+p.y[i]*up[1]+p.z[i]*up[2]),r=Math.max(.56,fit*p.radius[i]);
      for(let j=Math.ceil(y-r);j<=y+r;j++){
        const s=Math.sqrt(Math.max(0,r*r-(j-y)**2));
        for(let k=Math.ceil(x-s);k<=x+s;k++){const id=j*n+k;if(!mask[id]){mask[id]=1;solid++;}}
      }
    }
    let largest=0,total=0;
    for(let i=0;i<mask.length;i++)if(!mask[i]){
      let h=0,t=1,outside=false;queue[0]=i;mask[i]=2;
      while(h<t){
        const id=queue[h++],x=id%n,y=Math.floor(id/n);
        if(!x||!y||x+1===n||y+1===n)outside=true;
        for(const next of [x?id-1:-1,x+1<n?id+1:-1,y?id-n:-1,y+1<n?id+n:-1]){
          if(next>=0&&!mask[next]){mask[next]=2;queue[t++]=next;}
        }
      }
      if(!outside&&t>=9){largest=Math.max(largest,t);total+=t;}
    }
    return solid+5*largest+1.4*total;
  }
  let best=standard,score=measure(standard);
  for(const view of candidates.slice(1)){
    const value=measure(view);
    if(value>score){best=view;score=value;}
  }
  return best;
}

// Find a sight line across a selected connected plate. The score uses actual
// face areas, open mineral sight lines, and the current viewing direction.
// Root and leaf stay in the same frame so a fold can be read from its stalk.
export function tissueView(w,faces,centre,view,layerCentres=null){
  const normal=[0,0,0],samples=[];
  for(const p of faces){
    const ab=[p.b.x-p.a.x,p.b.y-p.a.y,p.b.z-p.a.z],ac=[p.c.x-p.a.x,p.c.y-p.a.y,p.c.z-p.a.z];
    const v=[ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
    const sign=dot(normal,v)<0?-1:1;
    for(let i=0;i<3;i++)normal[i]+=v[i]*sign;
    samples.push({sheet:p.sheet??0,v: norm(v),area:.5*Math.hypot(...v),pos:['x','y','z'].map(k=>(p.a[k]+p.b[k]+p.c[k])/3)});
  }
  const current=axes(view.lon,view.lat)[2],n=norm(normal);
  if(!samples.length||!Math.hypot(...n))return view;
  const root=w.livingNetwork?.owners.get(faces[0].ownerId)?.root;
  const axis=root?norm(centre.map((v,i)=>v-[root.x,root.y,root.z][i])):current;
  const side=norm([axis[1]*n[2]-axis[2]*n[1],axis[2]*n[0]-axis[0]*n[2],axis[0]*n[1]-axis[1]*n[0]]);
  const dirs=[current];
  for(const sign of [-1,1])for(const tilt of [-.65,.3,.85])
    dirs.push(norm(n.map((v,i)=>sign*v+tilt*side[i]+.18*axis[i])));
  let layerAxis,layerGeometry;
  if(layerCentres){
    layerAxis=norm(layerCentres[1].map((v,i)=>v-layerCentres[0][i]));
    const tangent=norm([n[1]*layerAxis[2]-n[2]*layerAxis[1],n[2]*layerAxis[0]-n[0]*layerAxis[2],n[0]*layerAxis[1]-n[1]*layerAxis[0]]);
    const vertical=norm([tangent[1]*layerAxis[2]-tangent[2]*layerAxis[1],tangent[2]*layerAxis[0]-tangent[0]*layerAxis[2],tangent[0]*layerAxis[1]-tangent[1]*layerAxis[0]]);
    if(Math.hypot(...tangent)>.5)for(let i=0;i<12;i++){
      const t=i*Math.PI/6;
      dirs.push(norm(tangent.map((v,k)=>v*Math.cos(t)+vertical[k]*Math.sin(t))));
    }
    const groups=new Map();
    for(const f of faces){
      const id=f.sheet??0,vertices=groups.get(id)??[];groups.set(id,vertices);
      for(const v of [f.a,f.b,f.c,...(f.edgeMids??[]),f.center])if(v)vertices.push([v.x,v.y,v.z]);
    }
    layerGeometry=[...groups.values()];
  }
  const p=w.particles;
  const probes=[];
  const batches=layerCentres?[...new Set(samples.map(s=>s.sheet))].map(id=>samples.filter(s=>s.sheet===id)):[samples];
  for(const batch of batches){
    const stride=Math.max(1,Math.ceil(batch.length/(layerCentres?6:10)));
    for(let i=0;i<batch.length;i+=stride)probes.push(batch[i]);
  }
  let score=-Infinity,winner=current;
  for(const dir of dirs){
    let visible=0,total=0;
    const bySheet=layerCentres?new Map():null;
    for(const s of probes){
      total+=s.area;
      let blocked=false;
      for(let i=0;i<p.used&&!blocked;i++){
        if(!(p.mass[i]>0))continue;
        const x=p.x[i]-s.pos[0],y=p.y[i]-s.pos[1],z=p.z[i]-s.pos[2],d=x*dir[0]+y*dir[1]+z*dir[2];
        if(d>0&&x*x+y*y+z*z-d*d<p.radius[i]**2)blocked=true;
      }
      const exposure=blocked?0:s.area*Math.abs(dot(s.v,dir));
      visible+=exposure;
      if(bySheet){
        const row=bySheet.get(s.sheet)??[0,0];
        row[0]+=exposure;row[1]+=s.area;bySheet.set(s.sheet,row);
      }
    }
    let exposure=visible/(total||1);
    if(layerCentres){
      // Project both real walls onto the screen axis that separates their
      // centroids. A broad visible interval presents the individual layers.
      const parallel=dot(layerAxis,dir),across=Math.sqrt(Math.max(0,1-parallel*parallel));
      const axis=norm(layerAxis.map((v,i)=>v-parallel*dir[i]));
      const ends=layerGeometry.map(points=>points.map(q=>dot(q,axis)).sort((a,b)=>a-b));
      const high=ends[0][Math.floor(.80*(ends[0].length-1))],low=ends[1][Math.floor(.20*(ends[1].length-1))];
      const gap=Math.max(-1,Math.min(1,(low-high)/Math.max(.2,Math.sqrt(total*.5))));
      const weaker=bySheet.size>1?Math.min(...[...bySheet.values()].map(row=>row[0]/row[1])):0;
      exposure=.20*exposure+.72*weaker+.15*across+.55*gap;
    }
    const value=exposure+.09*(1-Math.abs(dot(dir,axis)))+.045*dot(current,dir);
    if(value>score){score=value;winner=dir;}
  }
  return angles(winner);
}

// Locate an exposed, occupied surface patch from the observer's current bearing.
// The raster is for sight lines only. A pair must also touch in all three axes.
export function contactField(w,view,skip){
  const p=w.particles,[right,up,front]=axes(view.lon,view.lat);
  const gap=.55,n=192,half=n/2,depth=new Float32Array(n*n).fill(-Infinity);
  const coord=(x,y,z,axis)=>x*axis[0]+y*axis[1]+z*axis[2];
  const cellIndex=(x,y)=>x>=0&&y>=0&&x<n&&y<n?y*n+x:-1;
  for(let i=0;i<p.used;i++){
    if(!(p.mass[i]>0))continue;
    const px=half+coord(p.x[i],p.y[i],p.z[i],right)/gap,py=half+coord(p.x[i],p.y[i],p.z[i],up)/gap;
    const z=coord(p.x[i],p.y[i],p.z[i],front),r=.89*p.radius[i]/gap;
    for(let y=Math.max(0,Math.ceil(py-r));y<Math.min(n,py+r+1);y++){
      const span=Math.sqrt(Math.max(0,r*r-(y-py)**2));
      for(let x=Math.max(0,Math.ceil(px-span));x<=Math.min(n-1,Math.floor(px+span));x++){
        const d=z+gap*Math.sqrt(Math.max(0,span*span-(x-px)**2)),k=y*n+x;
        if(d>depth[k])depth[k]=d;
      }
    }
  }
  const frontCells=new Float32Array(depth.length).fill(-Infinity);
  const bucket=v=>Math.floor(v/1.5),key=(x,y,z)=>x+512*(y+512*z),bins=new Map(),moving=[];
  for(const b of w.animals){
    const parts=bodyParts(b);
    for(const [i,pose] of (b.bodyPose??[]).entries()){
      if(!pose||!parts[i])continue;
      const c={b,i,...pose,r:parts[i].r};
      const px=half+coord(c.x,c.y,c.z,right)/gap,py=half+coord(c.x,c.y,c.z,up)/gap;
      const z=coord(c.x,c.y,c.z,front),r=c.r/gap;
      for(let y=Math.max(0,Math.ceil(py-r));y<=Math.min(n-1,Math.floor(py+r));y++){
        const span=Math.sqrt(Math.max(0,r*r-(y-py)**2));
        for(let x=Math.max(0,Math.ceil(px-span));x<=Math.min(n-1,Math.floor(px+span));x++){
          const idx=y*n+x,height=z+gap*Math.sqrt(Math.max(0,span*span-(x-px)**2));
          frontCells[idx]=Math.max(frontCells[idx],height);
        }
      }
      const k=key(bucket(c.x),bucket(c.y),bucket(c.z));
      if(!bins.has(k))bins.set(k,[]);
      bins.get(k).push(c);
      if(b.type!=='plant'&&b.energy>0)moving.push(c);
    }
  }
  let winner=null,best=-Infinity;
  for(const c of moving){
    if(c.b.id===skip)continue;
    const px=Math.round(half+coord(c.x,c.y,c.z,right)/gap),py=Math.round(half+coord(c.x,c.y,c.z,up)/gap);
    const z=coord(c.x,c.y,c.z,front);
    const center=cellIndex(px,py);
    if(center<0||Math.max(depth[center],frontCells[center])>z+c.r+.25)continue;
    const grip=c.b.crawl?.support;
    let adjacent=null,closest=.012,near=0,loaded=false;
    const bx=bucket(c.x),by=bucket(c.y),bz=bucket(c.z);
    for(let k=bz-1;k<=bz+1;k++)for(let j=by-1;j<=by+1;j++)for(let i=bx-1;i<=bx+1;i++){
      const neighbours=bins.get(key(i,j,k));if(!neighbours)continue;
      for(const q of neighbours){
        if(q.b===c.b)continue;
        const distance=Math.hypot(c.x-q.x,c.y-q.y,c.z-q.z),surface=distance-c.r-q.r;
        if(distance<2)near++;
        const on=q.b.id===grip?.id&&grip.kind==='cell'&&q.i===grip.part&&c.i===grip.foot;
        if(surface<-.06*Math.min(c.r,q.r)||Math.abs(surface)>.012||
          (!on&&(loaded||Math.abs(surface)>=closest)))continue;
        closest=Math.abs(surface);adjacent=q;loaded=on;
      }
    }
    if(!adjacent&&c.b.supportGrain<0)continue;
    let occupied=0,live=0;
    for(let j=-11;j<=11;j+=2)for(let i=-16;i<=16;i+=2){
      const k=cellIndex(px+i,py+j),rock=depth[k],tissue=frontCells[k],sample=Math.max(rock,tissue);
      if(sample>=z-6&&sample<=z+7){
        occupied++;
        if(tissue>=rock)live++;
      }
    }
    const contact=adjacent?1:0;
    const side=adjacent?1-Math.abs(coord(c.x-adjacent.x,c.y-adjacent.y,c.z-adjacent.z,front))/(c.r+adjacent.r):0;
    const motor=c.b.crawl?.last;
    const recent=loaded&&motor?.liveTravel>0&&motor.time>=w.time-.25;
    const traction=recent?160+65*Math.min(3,c.b.crawl.liveDistance/Math.max(.05,c.r)):0;
    const score=traction+contact*180+occupied*.63+live*1.9+Math.min(14,near)*.4+side*24;
    if(score>best){
      best=score;winner={id:c.b.id,cell:c.i,otherId:adjacent?.b.id??null,otherCell:adjacent?.i??null,
        score,grain:c.b.supportGrain??-1,point:[c.x,c.y,c.z],neighbours:near,gap:adjacent?closest:null};
    }
  }
  return winner;
}

// A stationary observation of one body. Prefer a clear ray across its contact
// normal so the support and crawler can be distinguished from the side.
export function bodyView(w,body,view){
  const pos=body.bodyPose?.[0];if(!pos)return view;
  const p=w.particles,k=body.supportGrain>=0?p.site[body.supportGrain]:body.root;
  const outward=norm([p.ux[k],p.uy[k],p.uz[k]]),up=[0,1,0];
  const grip=body.crawl?.support,normal=grip?norm([grip.normal.x,grip.normal.y,grip.normal.z]):outward;
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const u=norm(cross(normal,Math.abs(normal[1])<.9?up:[1,0,0])),v=norm(cross(normal,u));
  const dirs=[outward,axes(view.lon,view.lat)[2]];
  for(let i=0;i<12;i++){
    const a=2*Math.PI*i/12;
    dirs.push(norm(u.map((n,j)=>n*Math.cos(a)+v[j]*Math.sin(a)+.21*normal[j])));
  }
  let best=-Infinity,winner;
  for(const d of dirs){
    let obscured=0;
    for(let i=0;i<p.used;i++){
      const radius=p.radius[i];if(!p.mass[i]||!radius)continue;
      const x=p.x[i]-pos.x,y=p.y[i]-pos.y,z=p.z[i]-pos.z,t=x*d[0]+y*d[1]+z*d[2];
      if(t<=0||t>15)continue;
      const miss=x*x+y*y+z*z-t*t;
      if(miss<radius*radius)obscured+=1+Math.sqrt(1-Math.max(0,miss)/(radius*radius));
    }
    const score=-30*obscured+2*dot(d,outward)-(grip?4:1)*Math.abs(dot(d,normal));
    if(score>best){best=score;winner=d;}
  }
  return angles(winner);
}
