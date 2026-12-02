// Orthographic point rasterizer. The same depth/owner buffer used for display
// resolves a click, including grains seen through an opening in the front wall.
import {bodyParts} from './body.js';
import {reconstructPoreWater} from './pore-water.js';
import {cell,points} from './surface.js?v=geodesic2';
import {bodyFrame,bodyPosition,sitePosition} from './particle-world.js';

const RADIUS=151/(2*Math.PI), LAT=150/Math.PI;
const ORIGIN=[0,0,0], TAU=2*Math.PI;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const vec=p=>[p.x,p.y,p.z];
const saturate=x=>clamp(x,0,1);
const hex=(r,g,b)=>(255<<24)|(b<<16)|(g<<8)|r;
function blendInk(under,ink,alpha){
  const inv=1-alpha;
  return hex(Math.round((under&255)*inv+(ink&255)*alpha),
    Math.round(((under>>>8)&255)*inv+((ink>>>8)&255)*alpha),
    Math.round(((under>>>16)&255)*inv+((ink>>>16)&255)*alpha));
}
function noise(i){
  let h=Math.imul(i^0x632be5ab,0x85157af5);
  h=Math.imul(h^(h>>>16),0x735a2d97);
  return ((h^(h>>>16))>>>0)/4294967296;
}

const extents=new WeakMap();
export function viewScale(zoom,width,height,w){
  let reach=RADIUS+2.5;
  if(w?.particles){
    if(!extents.has(w)){
      const p=w.particles,samples=[];
      for(let i=0;i<(p.used??p.count);i++)if(p.mass[i]>0)samples.push({
        r:Math.hypot(p.x[i],p.y[i],p.z[i])+p.radius[i],mass:p.mass[i]});
      samples.sort((a,b)=>a.r-b.r);
      const total=samples.reduce((sum,s)=>sum+s.mass,0);let acc=0,bound=1;
      for(const s of samples){acc+=s.mass;bound=s.r;if(acc>=total*.975)break;}
      extents.set(w,bound);
    }
    reach=extents.get(w);
  }
  const short=Math.min(width,height),fit=.492*short/reach,macro=Math.max(150,short*.64);
  // The neighbourhood scale is a literal multiple of the fitted world.
  // Above 5× the optical path eases into a common final cell magnification.
  const t=clamp(Math.log(zoom/5)/Math.log(28/5),0,1);
  return fit*zoom*Math.pow(macro/(28*fit),t*t*(3-2*t));
}

// Each palette contains a short set of facets, with a warm exposed edge and
// deep crevices. Mixing the shades never changes a living cell's family hue.
const ramps=[];
function palette(r,g,b,pigmented=false){
  const steps=new Uint32Array(64),peak=Math.max(r,g,b);
  for(let i=0;i<64;i++){
    const q=.095+i*.021,light=Math.max(0,q-1)*.52;
    // A brighter material facet keeps the spectral proportions of its ink.
    // Diagnostic field maps keep their original, independently keyed ramps.
    const gain=Math.min(255,peak*q+(255-peak)*light)/peak;
    const channel=v=>clamp(Math.round(pigmented?v*gain:v*q+(255-v)*light),0,255);
    steps[i]=hex(channel(r),channel(g),channel(b));
  }
  ramps.push(steps);
  return ramps.length-1;
}
const ROCK=[[190,81,5],[222,114,4],[157,60,8],[198,90,2],[204,84,6],[146,58,6]].map(c=>palette(...c,true));
const BLUE=[[2,107,180],[1,148,203],[1,124,195],[2,133,188]].map(c=>palette(...c,true));
const FAMILY=[[161,170,11],[144,159,9],[176,173,12],[189,178,12],
  [236,68,38],[227,60,36],[242,76,39],[222,58,36],
  [156,26,192],[176,28,207],[140,25,185],[193,28,207]].map(c=>palette(...c,true));
const HUMUS=palette(132,99,66);
const maps={
  sun:[[53,76,108],[247,194,71]],cloud:[[53,98,143],[217,231,236]],
  heat:[[53,112,162],[246,146,63]],core:[[226,191,113],[177,65,41]],
  food:[[176,176,112],[55,151,87]],organic:[[192,154,100],[93,65,45]],
  rivers:[[123,96,63],[49,179,212]]
};
const fields={sun:'sun',cloud:'cloud',heat:'temperature',core:'coreHeat',food:'food',organic:'detritus',rivers:'riverFlux'};
const limits={sun:1,cloud:1,heat:36,core:1,food:8,organic:4,rivers:.18};
const mapRamps={};
for(const [key,[a,b]] of Object.entries(maps))
  mapRamps[key]=Array.from({length:24},(_,i)=>palette(...a.map((v,k)=>v+(b[k]-v)*i/23)));

const ease=(v,a,b)=>{const t=saturate((v-a)/(b-a));return t*t*(3-2*t);};
// A periodic optical grain fixed in the surface coordinate system. Features
// below the pixel footprint integrate into the pigment; they never reseed.
const grainSize=128, micro=new Int8Array(grainSize**2);
for(let y=0;y<grainSize;y++)for(let x=0;x<grainSize;x++){
  const gx=Math.floor(x/8),gy=Math.floor(y/8);let best=1e4,dx=0,dy=0,tone=0;
  for(let j=gy-1;j<=gy+1;j++)for(let i=gx-1;i<=gx+1;i++){
    const seed=(i&15)+16*(j&15);
    const u=x-(i+.17+.66*noise(seed+317))*8,v=y-(j+.17+.66*noise(seed+549))*8;
    const d=u*u+v*v;if(d>=best)continue;
    best=d;dx=u;dy=v;tone=noise(seed+719);
  }
  micro[y*grainSize+x]=Math.round(4*tone-1-.64*dx-.77*dy-4*ease(best,13,26));
}
function microAt(x,y,z){
  const u=Math.floor((x+.41*z)*256)&127,v=Math.floor((y-.63*z)*256)&127;
  return micro[v*128+u];
}
function partPosition(w,b,index,parts=null){
  const pos=bodyPosition(w,b);
  if(!index&&(b.cells??1)===1)return vec(pos);
  const p=(parts??b.parts??bodyParts(b))[index]??{x:0,y:0};
  const f=bodyFrame(w,b),angle=b.angle??0;
  const e=p.x*Math.cos(angle)-p.y*Math.sin(angle),n=p.x*Math.sin(angle)+p.y*Math.cos(angle),u=p.z??0;
  return [pos.x+e*f.ex+n*f.nx+u*f.ux,pos.y+e*f.ey+n*f.ny+u*f.uy,pos.z+e*f.ez+n*f.nz+u*f.uz];
}
function addressOf(w,i){
  const k=w.particles.site[i],d=points[k];
  if(!d)return null;
  return {x:RADIUS*Math.atan2(d[0],d[2]),y:LAT*Math.asin(clamp(d[1],-1,1))};
}
function fieldPalette(w,name,k){
  const ramp=mapRamps[name];
  if(!ramp)return null;
  return ramp[Math.round(saturate((w[fields[name]]?.[k]??0)/limits[name])*23)];
}

export function renderer(canvas){
  const ctx=canvas.getContext('2d',{alpha:false});
  const raster=document.createElement('canvas'),out=raster.getContext('2d',{alpha:false});
  let image,pixels,depth,ids,cutDepth,cutId=0,pixelWidth=0,pixelHeight=0,ratio=1,ry=1;
  let strata=null,strataPixels,strataDepth,strataIds;
  let latest=null,frame,focus,width,height,scale,clip,backClip,p,cols,rows,pointCount=0,cellDetail=0,mineralDetail=0;
  let familyWorld=null,families=new Map();
  const temp={};
  function resize(w,h,interactive){
    // CSS-pixel grains remain legible on a retina display. Only the final
    // composite uses the backing store resolution.
    const s=Math.min(1,(interactive?760:1160)/w,(interactive?600:900)/h);
    cols=Math.max(1,Math.round(w*s));rows=Math.max(1,Math.round(h*s));
    ratio=cols/w;ry=rows/h;
    if(cols===pixelWidth&&rows===pixelHeight)return;
    raster.width=pixelWidth=cols;raster.height=pixelHeight=rows;
    image=out.createImageData(cols,rows);pixels=new Uint32Array(image.data.buffer);
    depth=new Float32Array(cols*rows);ids=new Int32Array(cols*rows);cutDepth=new Float32Array(cols*rows);
    strata=null;strataPixels=new Uint32Array(cols*rows);strataIds=new Int32Array(cols*rows);strataDepth=new Float32Array(cols*rows);
  }
  function project(x,y,z,target={}){
    x-=focus[0];y-=focus[1];z-=focus[2];
    target.x=cols*.5+scale*(x*frame[0][0]+y*frame[0][1]+z*frame[0][2]);
    target.y=rows*.5+scale*(x*frame[1][0]+y*frame[1][1]+z*frame[1][2]);
    target.z=scale*(x*frame[2][0]+y*frame[2][1]+z*frame[2][2]);
    return target;
  }
  function visible(x,y,z,r){
    return z+r>=backClip&&z-r<=clip&&x+r>=0&&y+r>=0&&x-r<cols&&y-r<rows;
  }
  function grain(x,y,z,r,pal,shade,id){
    if((z>clip&&id!==cutId)||z<backClip)return;
    pointCount++;
    const ramp=ramps[pal];
    if(r<1.16){
      const ix=x|0,iy=y|0;if(x<0||y<0||ix>=cols||iy>=rows)return;
      const at=iy*cols+ix;
      if(z>=depth[at]&&(!cutId||id===cutId||z<cutDepth[at])){depth[at]=z;ids[at]=id;pixels[at]=ramp[clamp(shade|0,0,63)];}
      return;
    }
    const l=Math.max(0,Math.ceil(x-r)),t=Math.max(0,Math.ceil(y-r));
    const right=Math.min(cols-1,Math.floor(x+r)),bottom=Math.min(rows-1,Math.floor(y+r));
    const inv=1/r;
    for(let j=t;j<=bottom;j++){
      const v=(j-y)*inv,absV=Math.abs(v);
      // A clipped octahedral grain, with three broad facets and a narrow rim.
      const edge=Math.min(.99,1.35-absV);
      const left=Math.max(l,Math.ceil(x-edge*r)),end=Math.min(right,Math.floor(x+edge*r));
      for(let i=left;i<=end;i++){
        const u=(i-x)*inv,cap=1-Math.max(Math.abs(u)*.86+absV*.38,absV*.91+Math.abs(u)*.23);
        const here=z+r*cap,at=j*cols+i;
        if(here<=depth[at]||here<backClip||(id!==cutId&&(here>clip||(cutId&&here>=cutDepth[at]))))continue;
        const face=v<-.17-Math.abs(u)*.42?8:u<-.11+v*.28?3:-5;
        pixels[at]=ramp[clamp((shade+face-Math.max(0,.32-cap)*24)|0,0,63)];
        depth[at]=here;ids[at]=id;
      }
    }
  }
  function family(w,b){
    const id=b.lineageId??w.genealogy?.get(b.sourceId)?.lineageId??b.sourceId;
    if(families.has(id))return families.get(id);
    const entry=w.genealogy?.get(id),birth=entry?.birthSite;
    const pigment=b.pigment??entry?.pigment;
    if(Number.isInteger(pigment)&&FAMILY[pigment]!==undefined){
      families.set(id,FAMILY[pigment]);return FAMILY[pigment];
    }
    // The founder's habitat and inherited signal place neighbouring founder
    // families in related inks. Descendants retain the founding colour.
    const h=noise(id),a=(birth?.x??b.x)/RADIUS,t=(birth?.y??b.y)/LAT;
    const sign=Math.sin(3.1*a+2.2*t)+.7*Math.cos(4.3*t-1.6*a)+.24*((entry?.genes.signal??h)-.5);
    const base=sign<-.48?8:sign>.57?4:0;
    const color=FAMILY[base+Math.min(3,Math.floor(4*h))];families.set(id,color);
    return color;
  }
  // A low-resolution directional depth map supplies relief shadows from
  // nearby matter. Four taps per physical carrier, independently of zoom.
  const shadowSize=192,shadowPitch=1.65,shadowMap=new Float32Array(shadowSize**2);
  let lightBasis=[],lastShadow=null,shadowValues=[];
  function prepareLight(){
    const a=frame[0],b=frame[1],c=frame[2];
    const signature=[p,p.revision,...c,...a];
    if(lastShadow&&lastShadow.every((v,i)=>v===signature[i]))return;
    lastShadow=signature;
    lightBasis=[[.79,-.61,0],[.35,.45,.82],[-.50,-.65,.57]].map(v=>
      a.map((ax,k)=>ax*v[0]+b[k]*v[1]+c[k]*v[2]));
    if(shadowValues.length!==p.count)shadowValues=new Float32Array(p.count);
    shadowMap.fill(-Infinity);
    const [u,v,n]=lightBasis,mid=shadowSize*.5;
    for(let i=0;i<(p.used??p.count);i++){
      if(p.mass[i]<=0)continue;
      const x=p.x[i],y=p.y[i],z=p.z[i],r=p.radius[i];
      const gx=mid+shadowPitch*(x*u[0]+y*u[1]+z*u[2]),gy=mid+shadowPitch*(x*v[0]+y*v[1]+z*v[2]);
      const along=x*n[0]+y*n[1]+z*n[2]+r*.65,rp=r*shadowPitch+.46;
      const l=Math.max(0,Math.ceil(gx-rp)),rr=Math.min(shadowSize-1,Math.floor(gx+rp));
      for(let iy=Math.max(0,Math.ceil(gy-rp));iy<=Math.min(shadowSize-1,Math.floor(gy+rp));iy++){
        const row=iy*shadowSize;
        for(let ix=l;ix<=rr;ix++)if((ix-gx)**2+(iy-gy)**2<rp*rp)
          shadowMap[row+ix]=Math.max(shadowMap[row+ix],along);
      }
    }
    for(let i=0;i<(p.used??p.count);i++)if(p.mass[i]>0)
      shadowValues[i]=lightAt(p.x[i],p.y[i],p.z[i],p.radius[i]);
  }
  function lightAt(x,y,z,r){
    const [u,v,n]=lightBasis,mid=shadowSize*.5;
    const gx=Math.floor(mid+shadowPitch*(x*u[0]+y*u[1]+z*u[2])),
      gy=Math.floor(mid+shadowPitch*(x*v[0]+y*v[1]+z*v[2]));
    if(gx<0||gx>=shadowSize-1||gy<0||gy>=shadowSize-1)return 1;
    const along=x*n[0]+y*n[1]+z*n[2]+r*.95,base=gy*shadowSize+gx;
    let light=0;
    for(let oy=0;oy<2;oy++)for(let ox=0;ox<2;ox++)
      light+=1/(1+Math.max(0,shadowMap[base+oy*shadowSize+ox]-along)*1.7);
    return .25*light;
  }
  function bond(i,j){
    if(j<0||!p.mass[i]||!p.mass[j])return;
    const dx=p.x[j]-p.x[i],dy=p.y[j]-p.y[i],dz=p.z[j]-p.z[i],length=Math.hypot(dx,dy,dz);
    if(length<.0001)return;
    // The thin contact neck occupies only the interstitial gap between two
    // touching carriers. A broken edge has no drawn neck.
    const tip=p.radius[i]*.79,end=length-p.radius[j]*.79;
    if(end<tip)return;
    const r=Math.min(p.radius[i],p.radius[j])*.19;
    const count=Math.max(1,Math.ceil((end-tip)/Math.max(.025,1.3*r)));
    const pal=ROCK[1],shade=19+25*Math.min(shadowValues[i],shadowValues[j]);
    for(let n=0;n<=count;n++){
      const t=(tip+(end-tip)*n/count)/length;
      const q=project(p.x[i]+t*dx,p.y[i]+t*dy,p.z[i]+t*dz,temp);
      if(visible(q.x,q.y,q.z,r*scale))grain(q.x,q.y,q.z,Math.max(.47,r*scale),pal,shade,i+1);
    }
  }
  // Ray intersection with the same oriented envelope at every magnification.
  // Relief and optical grain resolve continuously as their footprint grows.
  function shell(x,y,z,r,a,d,f,sx,sy,sz,pal,base,id,body,film=null){
    const ix=1/(sx*sx),iy=1/(sy*sy),iz=1/(sz*sz);
    const quad=(u,v)=>u[0]*v[0]*ix+u[1]*v[1]*iy+u[2]*v[2]*iz;
    const ff=quad(f,f),af=quad(a,f)/ff,df=quad(d,f)/ff;
    const xx=quad(a,a)-af*af*ff,xy=quad(a,d)-af*df*ff,yy=quad(d,d)-df*df*ff;
    const yRadius=r/Math.sqrt(yy-xy*xy/xx);
    const lobe=body?.type==='plant',genes=body?.genes;
    const seal=genes?.shell??.45,proto=genes?.outline??.4;
    const cssRadius=r/ratio,detail=cellDetail*ease(cssRadius,28,96);
    const microWeight=(body?cellDetail:mineralDetail)*ease(cssRadius,54,170);
    const ribWeight=body?cellDetail*ease(cssRadius,18,70):mineralDetail*ease(cssRadius,20,75);
    const ribs=4+Math.floor(4*proto),forward=1/Math.sqrt(ff),inv=1/r;
    const low=Math.max(0,Math.ceil(y-yRadius)),high=Math.min(rows-1,Math.floor(y+yRadius));
    const ramp=ramps[pal],waterRamp=film?ramps[film.pal]:null,direction=body?.budSide??1;
    const limit=id===cutId?Infinity:cutId?Math.min(clip,cutDepth[0]):clip;
    const scaleLight=.51;
    for(let row=low;row<=high;row++){
      const v=(row-y)*inv,span=Math.sqrt(Math.max(0,(1-(yy-xy*xy/xx)*v*v)/xx)),mid=-xy/xx*v;
      const left=Math.max(0,Math.ceil(x+(mid-span)*r)),right=Math.min(cols-1,Math.floor(x+(mid+span)*r));
      let q=(left-x)*inv;
      for(let i=left,at=row*cols+left;i<=right;i++,q+=inv,at++){
        let h=Math.sqrt(Math.max(0,1-xx*q*q-2*xy*q*v-yy*v*v))*forward;
        const center=-af*q-df*v;
        let t=center+h,here=z+t*r;
        if(here<=depth[at]||here<backClip)continue;
        if(here>limit){t=center-h;here=z+t*r;if(here<=depth[at]||here<backClip||here>limit)continue;}
        let U=(q*a[0]+v*d[0]+t*f[0])/sx,V=(q*a[1]+v*d[1]+t*f[1])/sy,W=(q*a[2]+v*d[2]+t*f[2])/sz;
        // The rim apertures open through both sides of the physical envelope.
        // At long range the integrated colour already represents their area.
        let rim=0,facetAxis=0;
        if(!body){
          // A clast is rounded where unconstrained; fracture planes truncate
          // its exposed ends. Compacting a bed leaves weathered, finer facets.
          const uv=U*.69+V*.52-W*.55,dir=f[0]*.69/sx+f[1]*.52/sy-f[2]*.55/sz;
          let cut=0;
          const da=f[0]/sx,db=f[1]/sy,dc=f[2]/sz;
          if(Math.abs(U)>.84&&U*da>0){cut=(Math.abs(U)-.84)/Math.abs(da);facetAxis=U>0?1:-1;}
          if(Math.abs(V)>.89&&V*db>0){
            const q=(Math.abs(V)-.89)/Math.abs(db);if(q>cut){cut=q;facetAxis=V>0?2:-2;}
          }
          if(Math.abs(W)>.82&&W*dc>0){
            const q=(Math.abs(W)-.82)/Math.abs(dc);if(q>cut){cut=q;facetAxis=W>0?3:-3;}
          }
          if(Math.abs(uv)>.69&&uv*dir>0){
            const q=(Math.abs(uv)-.69)/Math.abs(dir);if(q>cut){cut=q;facetAxis=uv>0?4:-4;}
          }
          if(cut>0){
            t-=cut;if(t<center-h)continue;
            here=z+t*r;if(here<=depth[at]||here<backClip||here>limit)continue;
            U-=da*cut;V-=db*cut;W-=dc*cut;
          }
        }
        if(body&&detail>.002&&Math.abs(Math.abs(W)-.44)<.19){
          const angle=Math.atan2(V,U);
          const edge=(Math.abs(W)-.44-.025*Math.cos(4*angle))/(.125+.06*(1-seal));
          const opening=edge*edge+2.6*(1-Math.cos((10+ribs)*angle+.55*Math.sin(3*angle)));
          if(opening<detail){
            t=center-h;here=z+t*r;
            if(here<=depth[at]||here<backClip||here>limit)continue;
            U=(q*a[0]+v*d[0]+t*f[0])/sx;V=(q*a[1]+v*d[1]+t*f[1])/sy;W=(q*a[2]+v*d[2]+t*f[2])/sz;
            if(Math.abs(Math.abs(W)-.44)<.17)continue;
          }
          rim=5*detail*(1-ease(opening,1.1,2.1));
        }
        let uN=U/sx,vN=V/sy,wN=W/sz;
        if(facetAxis){
          const sign=Math.sign(facetAxis),axis=Math.abs(facetAxis);
          uN=uN*.30+sign*(axis===1?1:axis===4?.69:0)/sx;
          vN=vN*.30+sign*(axis===2?1:axis===4?.52:0)/sy;
          wN=wN*.30+sign*(axis===3?1:axis===4?-.55:0)/sz;
        }
        const nx=a[0]*uN+a[1]*vN+a[2]*wN,ny=d[0]*uN+d[1]*vN+d[2]*wN,nz=f[0]*uN+f[1]*vN+f[2]*wN;
        const normal=1/Math.sqrt(uN*uN+vN*vN+wN*wN);
        const light=normal*(-.43*nx-.67*ny+scaleLight*nz);
        let shade=base+(body?7+9*cellDetail:16)*light+rim;
        if(body&&ribWeight){
          const phase=U/(lobe?(.94+.39*V):1)*(lobe?2.45:1.55)*ribs+direction*.75*V;
          const ridge=Math.cos(phase);
          shade+=(lobe?7:3)*ribWeight*ridge*(.6+.4*Math.abs(W));
        }
        if(!body&&ribWeight)shade+=.68*ribWeight*microAt(U*.27,V*.27,W*.27);
        if(microWeight)shade+=microWeight*microAt(U,V,W)*(body?.78:.67);
        let ink=ramp[clamp(shade|0,0,63)];
        if(film){
          // The wetted face points towards the contact that holds the film.
          // Optical depth increases towards the narrow throat. A molecularly
          // thin fringe transmits the mineral beneath its wet sheen.
          const side=U*film.u+V*film.v+W*film.w;
          const path=saturate((side-film.edge)*film.invWidth);
          if(path>0){
            const alpha=film.opacity*path*path*(3-2*path);
            const water=waterRamp[clamp((shade*.76+3+8*Math.max(0,light))|0,0,63)];
            ink=blendInk(ink,water,alpha);
          }
        }
        pixels[at]=ink;depth[at]=here;ids[at]=id;
      }
    }
  }
  const mineralBasis=[new Float64Array(3),new Float64Array(3),new Float64Array(3)];
  let capillaryState=null,sharedWater=null,pockets=null;
  function accountWater(w){
    if(capillaryState?.[0]===p&&capillaryState[1]===p.revision&&capillaryState[2]===w.time)return;
    capillaryState=[p,p.revision,w.time];
    pockets=reconstructPoreWater(p);
    if(sharedWater?.length!==p.count)sharedWater=new Float32Array(p.count);
    else sharedWater.fill(0);
    const m=p.menisci;if(!m)return;
    for(let i=0;i<m.count;i++){
      const half=m.volume[i]*.5;sharedWater[m.a[i]]+=half;sharedWater[m.b[i]]+=half;
    }
  }
  // The mineral packet and the camera-independent part of each living pose
  // are stable across successive camera frames at one simulation instant.
  let poseEpoch=null,reusePose=false,clasts=[],bodies=[],throats=null;
  function preparePoseCache(w){
    reusePose=poseEpoch?.world===w&&poseEpoch.time===w.time&&poseEpoch.rev===p.revision&&poseEpoch.wrev===w.revision;
    if(!reusePose){
      if(poseEpoch?.world!==w){clasts=[];bodies=[];}
      poseEpoch={world:w,time:w.time,rev:p.revision,wrev:w.revision};
      throats=null;
    }
  }
  function clastFrame(w,i){
    const k=p.site[i],src=p.origin[i],h=noise(i+123),band=p.front?.[src]??0;
    const fine=p.fineMass?saturate(p.fineMass[i]/p.mass[i]):null;
    const mineral=fine===null?ROCK[((band*7+Math.floor((w.grain[src]??.5)*2))%6+6)%6]:
      ROCK[[2,5,0,4,1,3][Math.min(5,Math.floor(fine*6))]];
    let ux=p.bedX?.[k]??p.ux?.[k]??0,uy=p.bedY?.[k]??p.uy?.[k]??1,uz=p.bedZ?.[k]??p.uz?.[k]??0;
    if(Math.abs(ux)+Math.abs(uy)+Math.abs(uz)<1e-6){
      const fallback=points[k]??[0,1,0];[ux,uy,uz]=fallback;
    }
    let ex,ey,ez;
    if(Math.abs(uy)<.95){const n=1/Math.hypot(ux,uz);ex=uz*n;ey=0;ez=-ux*n;}
    else{const n=1/Math.hypot(uy,uz);ex=0;ey=-uz*n;ez=uy*n;}
    let nx=uy*ez-uz*ey,ny=uz*ex-ux*ez,nz=ux*ey-uy*ex;
    // The leading fracture is aligned to the nearest bonded neighbour in
    // the bedding plane. Loose clasts retain an individual resting angle.
    const j=p.bond[i],vx=j>=0?p.x[j]-p.x[i]:0,vy=j>=0?p.y[j]-p.y[i]:0,vz=j>=0?p.z[j]-p.z[i]:0;
    const dx=vx*ex+vy*ey+vz*ez,dy=vx*nx+vy*ny+vz*nz,norm=Math.hypot(dx,dy);
    const angle=TAU*h,co=norm>.04?dx/norm:Math.cos(angle),si=norm>.04?dy/norm:Math.sin(angle);
    const tx=ex*co+nx*si,ty=ey*co+ny*si,tz=ez*co+nz*si;
    nx=nx*co-ex*si;ny=ny*co-ey*si;nz=nz*co-ez*si;ex=tx;ey=ty;ez=tz;
    const width=.64+.29*noise(i+67),thickness=p.bound[i]?.49+.31*h:.69+.24*h;
    let film=null;
    const vol=Math.max(0,(p.film?.[i]??0)-sharedWater[i]);
    if(vol>0){
      const vx=p.wetX[i],vy=p.wetY[i],vz=p.wetZ[i],r2=p.radius[i]**2;
      const load=vol/Math.max(.0001,r2*.09);
      const width=.34+1.12*saturate(load);
      film={u:ex*vx+ey*vy+ez*vz,v:nx*vx+ny*vy+nz*vz,w:ux*vx+uy*vy+uz*vz,
        edge:1-width,invWidth:1/width,opacity:.60*load/(.55+load),pal:BLUE[(band>>>0)%4]};
    }
    return {epoch:poseEpoch,k,h,mineral,ex,ey,ez,nx,ny,nz,ux,uy,uz,width,thickness,film};
  }
  function drawMineral(w,i,layer,attachments=null){
    const r=p.radius[i]*scale;if(r<.09||p.mass[i]<=0)return;
    const q=project(p.x[i],p.y[i],p.z[i],temp),x=q.x,y=q.y,z=q.z;
    if(!visible(x,y,z,r*1.1))return;
    let g=clasts[i];
    if(g?.epoch!==poseEpoch){
      g=clastFrame(w,i);if(reusePose)clasts[i]=g;
    }
    const {ex,ey,ez,nx,ny,nz,ux,uy,uz,width,thickness,film}=g;
    const rock=fieldPalette(w,layer,g.k)??g.mineral;
    if(film)film.pal=layer==='terrain'||layer==='rivers'?BLUE[((p.front?.[p.origin[i]]??0)>>>0)%4]:rock;
    const lighting=17+24*shadowValues[i]+3*g.h-.12*Math.max(0,15-z/scale);
    for(let j=0;j<3;j++){
      const f=frame[j],v=mineralBasis[j];
      v[0]=ex*f[0]+ey*f[1]+ez*f[2];v[1]=nx*f[0]+ny*f[1]+nz*f[2];v[2]=ux*f[0]+uy*f[1]+uz*f[2];
    }
    if(attachments){
      for(const grip of attachments)contactSurface(grip,[p.x[i],p.y[i],p.z[i]],p.radius[i],g,1,width,thickness,true,rock,lighting,i+1);
    }else shell(x,y,z,r,mineralBasis[0],mineralBasis[1],mineralBasis[2],1,width,thickness,rock,lighting,i+1,null,film);
  }
  function menisci(w,layer){
    if(reusePose&&throats){for(const neck of throats)drawThroat(w,layer,neck);return;}
    if(reusePose)throats=[];
    const m=p.menisci;if(!m?.count)return;
    for(let edge=0;edge<m.count;edge++){
      const vol=pockets.neckVolume[edge];if(!(vol>0))continue;
      const i=m.a[edge],j=m.b[edge],dx=p.x[j]-p.x[i],dy=p.y[j]-p.y[i],dz=p.z[j]-p.z[i];
      const length=Math.hypot(dx,dy,dz);if(length<1e-5)continue;
      const ri=p.radius[i],rj=p.radius[j],split=length*ri/(ri+rj);
      // The visible neck overlaps the damp interior of each porous bead:
      // exterior radii on a compacted bed vary with bedding orientation.
      const k=p.site[i],l=p.site[j];
      const ni=Math.abs(dx*(p.bedX?.[k]??0)+dy*(p.bedY?.[k]??0)+dz*(p.bedZ?.[k]??0))/length;
      const nj=Math.abs(dx*(p.bedX?.[l]??0)+dy*(p.bedY?.[l]??0)+dz*(p.bedZ?.[l]??0))/length;
      const left=Math.min(ri*(.62-.31*ni),split*.82),right=Math.max(length-rj*(.62-.31*nj),split+.18*(length-split));
      // A cylinder with this cross-section and length holds the allocated
      // volume. Its ends disappear into the two wetted mineral faces.
      const radius=Math.min(.48*Math.min(ri,rj),Math.sqrt(vol/(Math.PI*Math.max(.2*Math.min(ri,rj),right-left))));
      if(!reusePose&&radius*scale<.24)continue;
      const at=t=>({x:p.x[i]+t*dx,y:p.y[i]+t*dy,z:p.z[i]+t*dz});
      const neck={i,j,a:at(left/length),b:at(right/length),radius};
      if(reusePose)throats.push(neck);
      drawThroat(w,layer,neck);
    }
  }
  // Rays accumulate only their actual path through paid, closed tetrahedra
  // in front of opaque material. Separate pockets behind one another never
  // acquire the intervening length of air.
  let opticalPath,waterFront,waterOwner,waterShade,waterSamples;
  function poreSurfaces(w,layer){
    if(!pockets?.count)return;
    const count=cols*rows;
    if(opticalPath?.length!==count){
      opticalPath=new Float32Array(count);waterFront=new Float32Array(count);
      waterOwner=new Uint32Array(count);waterShade=new Uint8Array(count);waterSamples=new Uint32Array(count);
    }
    const xyz=pockets.xyz,faces=Array.from({length:4},()=>({})),tri=[{},{},{}];
    const frontClip=cutId?Math.min(cutDepth[0],clip):clip;
    let samples=0;
    for(let i=0;i<pockets.count;i++){
      let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity,near=-Infinity,far=Infinity;
      let cx=0,cy=0,cz=0;
      for(let j=0;j<4;j++){
        for(let v=0;v<3;v++){
          const k=36*i+9*j+3*v,q=project(xyz[k],xyz[k+1],xyz[k+2],tri[v]);
          cx+=q.x/12;cy+=q.y/12;cz+=q.z/12;
          left=Math.min(left,q.x);right=Math.max(right,q.x);top=Math.min(top,q.y);bottom=Math.max(bottom,q.y);
          near=Math.max(near,q.z);far=Math.min(far,q.z);
        }
        const [a,b,c]=tri,ax=b.x-a.x,ay=b.y-a.y,az=b.z-a.z,bx=c.x-a.x,by=c.y-a.y,bz=c.z-a.z;
        const f=faces[j];
        f.nx=ay*bz-az*by;f.ny=az*bx-ax*bz;f.nz=ax*by-ay*bx;
        f.offset=f.nx*a.x+f.ny*a.y+f.nz*a.z;f.carrier=pockets.carrier[4*i+j];
      }
      left=Math.max(0,Math.ceil(left));right=Math.min(cols-1,Math.floor(right));
      top=Math.max(0,Math.ceil(top));bottom=Math.min(rows-1,Math.floor(bottom));
      if(left>right||top>bottom||near<backClip||far>frontClip)continue;
      for(const f of faces){
        f.side=Math.sign(f.nx*cx+f.ny*cy+f.nz*cz-f.offset);
        const length=Math.hypot(f.nx,f.ny,f.nz)||1,sign=Math.sign(f.nz);
        f.vertical=Math.abs(f.nz)<1e-9*length;
        f.upper=f.side*f.nz<0;
        f.shade=clamp(Math.round(18+24*shadowValues[f.carrier]+12*sign*(-.50*f.nx-.65*f.ny+.57*f.nz)/length),0,63);
      }
      for(let y=top;y<=bottom;y++)for(let x=left,at=y*cols+left;x<=right;x++,at++){
        const opaque=depth[at];if(opaque>=near)continue;
        let hi=Infinity,lo=Math.max(opaque,backClip),hit=null;
        for(const f of faces){
          const q=f.offset-f.nx*x-f.ny*y;
          if(f.vertical){if(q*f.side>0){hi=-Infinity;break;}continue;}
          const z=q/f.nz;
          if(f.upper){if(z<hi){hi=z;hit=f;}}else lo=Math.max(lo,z);
          if(hi<=lo)break;
        }
        hi=Math.min(hi,frontClip);
        if(!hit||hi<=lo)continue;
        if(!opticalPath[at]){waterSamples[samples++]=at;waterFront[at]=-Infinity;}
        opticalPath[at]+=(hi-lo)/scale;
        if(hi>waterFront[at]){waterFront[at]=hi;waterOwner[at]=hit.carrier;waterShade[at]=hit.shade;}
      }
    }
    for(let i=0;i<samples;i++){
      const at=waterSamples[i],carrier=waterOwner[at],path=opticalPath[at],alpha=-Math.expm1(-16*path);
      opticalPath[at]=0;
      const pal=layer==='terrain'||layer==='rivers'?BLUE[2]:fieldPalette(w,layer,p.site[carrier])??ROCK[1];
      if(alpha<1/255)continue;
      pixels[at]=blendInk(pixels[at],ramps[pal][waterShade[at]],alpha);
      if(alpha>.18){depth[at]=waterFront[at];ids[at]=carrier+1;}
    }
  }
  function drawThroat(w,layer,{i,j,a,b,radius}){
    if(radius*scale<.24)return;
    const pal=layer==='terrain'||layer==='rivers'?BLUE[2]:fieldPalette(w,layer,p.site[i])??ROCK[1];
    strand(a,b,radius,pal,18+25*Math.min(shadowValues[i],shadowValues[j]),i+1,j+1,1.12);
  }
  function strand(a,b,r,pal,base,id,endId=id,relief=1){
    const from=project(a.x,a.y,a.z),to=project(b.x,b.y,b.z),dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z;
    const radius=Math.max(.48,r*scale),length=Math.hypot(dx,dy,dz);
    if(length<.00001||Math.max(from.z,to.z)+radius<backClip||Math.min(from.z,to.z)-radius>clip||
      Math.max(from.x,to.x)+radius<0||Math.min(from.x,to.x)-radius>=cols||
      Math.max(from.y,to.y)+radius<0||Math.min(from.y,to.y)-radius>=rows)return;
    const tx=dx/length,ty=dy/length,tz=dz/length,A=tx*tx+ty*ty,r2=radius*radius,ramp=ramps[pal];
    const y0=Math.max(0,Math.ceil(Math.min(from.y,to.y)-radius)),y1=Math.min(rows-1,Math.floor(Math.max(from.y,to.y)+radius));
    const limit=id===cutId?Infinity:cutId?Math.min(clip,cutDepth[0]):clip;
    const grainWeight=mineralDetail*ease(radius/ratio,15,48);
    for(let row=y0;row<=y1;row++){
      const v=row-from.y;
      const t0=Math.abs(dy)>.001?saturate((v-radius)/dy):0,t1=Math.abs(dy)>.001?saturate((v+radius)/dy):1;
      const u0=dx*t0,u1=dx*t1;
      const left=Math.max(0,Math.ceil(from.x+Math.min(u0,u1)-radius)),end=Math.min(cols-1,Math.floor(from.x+Math.max(u0,u1)+radius));
      for(let x=left,at=row*cols+left;x<=end;x++,at++){
        const u=x-from.x,h=u*tx+v*ty;
        const disc=r2*A-(u*ty-v*tx)**2;
        let z=-Infinity,axial=0;
        if(A>.00001&&disc>=0){
          z=(h*tz+Math.sqrt(disc))/A;axial=h+tz*z;
          if(axial<0||axial>length)z=-Infinity;
        }
        if(z===-Infinity){
          const ra=r2-u*u-v*v,rb=r2-(u-dx)**2-(v-dy)**2;
          const za=ra>=0?Math.sqrt(ra):-Infinity,zb=rb>=0?dz+Math.sqrt(rb):-Infinity;
          z=Math.max(za,zb);if(!Number.isFinite(z))continue;axial=za>=zb?0:length;
        }
        const here=from.z+z;if(here<backClip||here>limit||here<=depth[at])continue;
        const N=(.52*(z-axial*tz)-.55*(u-axial*tx)-.65*(v-axial*ty))/radius;
        const tone=base+relief*(9*N+(grainWeight?grainWeight*microAt(axial/scale,(u-axial*tx)/scale,(z-axial*tz)/scale)*.64:0));
        pixels[at]=ramp[clamp(tone|0,0,63)];depth[at]=here;ids[at]=axial<length*.5?id:endId;
      }
    }
  }
  let skinMesh=null;
  function tissueSkin(net){
    if(skinMesh?.source===net.patches)return skinMesh;
    const patches=net.patches??[],edges=new Map(),corners=new Int32Array(3*patches.length);
    for(let i=0;i<corners.length;i++)corners[i]=i;
    function find(i){while(i!==corners[i]){corners[i]=corners[corners[i]];i=corners[i];}return i;}
    function join(i,j){corners[find(j)]=find(i);}
    // Each corner belongs to its own fan until the model supplies an actual
    // common edge. Coincident tips never weld distinct pieces of the sheet.
    for(let i=0;i<patches.length;i++){
      const p=patches[i],v=[p.a,p.b,p.c],pairs=[[0,1,2],[0,2,1],[1,2,0]];
      for(let j=0;j<3;j++){
        const [u,k,o]=pairs[j],id=p.ribs[j],side={u:v[u],v:v[k],op:v[o],a:3*i+u,b:3*i+k};
        const edge=edges.get(id);
        if(!edge){edges.set(id,{side,owner:p.ownerId,count:1,physicalMid:p.edgeMids?.[j]});continue;}
        if(edge.owner!==p.ownerId||edge.count!==1)continue;
        const old=edge.side;
        if(old.u===side.u&&old.v===side.v){join(old.a,side.a);join(old.b,side.b);}
        else if(old.u===side.v&&old.v===side.u){join(old.a,side.b);join(old.b,side.a);}
        else continue;
        edge.other=side;edge.count++;
      }
    }
    const fans=new Map(),pinned=new Set();
    for(const seg of net.segments)if(!edges.has(seg.id)||seg.petiole){
      pinned.add(seg.a);pinned.add(seg.b);
    }
    function fan(corner,pos){
      const key=find(corner);let f=fans.get(key);
      if(!f){f={pos,ring:new Set(),boundary:[]};fans.set(key,f);}return f;
    }
    for(const edge of edges.values()){
      const s=edge.side,fa=fan(s.a,s.u),fb=fan(s.b,s.v);
      fa.ring.add(s.v);fb.ring.add(s.u);
      if(edge.count===1){fa.boundary.push(s.v);fb.boundary.push(s.u);}
    }
    const half=(a,b)=>({x:(a.x+b.x)*.5,y:(a.y+b.y)*.5,z:(a.z+b.z)*.5});
    function limited(v,x,y,z,fraction,limit){
      const k=Math.min(fraction,limit/Math.max(1e-8,Math.hypot(x,y,z)));
      return {x:v.x+x*k,y:v.y+y*k,z:v.z+z*k};
    }
    for(const f of fans.values()){
      const v=f.pos,outer=f.boundary.length>0,ring=outer?f.boundary:f.ring;
      if(pinned.has(v)||v.anchor||outer&&f.boundary.length!==2){f.tip=v;continue;}
      let x=0,y=0,z=0,n=0,short=Infinity;
      for(const q of ring){const dx=q.x-v.x,dy=q.y-v.y,dz=q.z-v.z;
        x+=dx;y+=dy;z+=dz;n++;short=Math.min(short,Math.hypot(dx,dy,dz));}
      // A single Loop boundary stencil rounds a paid corner toward the two
      // connected sides. The movement is capped at 18% of the shortest edge.
      f.tip=limited(v,x,y,z,outer?.125:.24/Math.max(1,n),Math.min(.24,.18*short));
    }
    for(const edge of edges.values()){
      const e=edge.side,raw=half(e.u,e.v),o=edge.other;
      edge.mid=raw;
      if(o){
        const dx=e.op.x+o.op.x-2*raw.x,dy=e.op.y+o.op.y-2*raw.y,dz=e.op.z+o.op.z-2*raw.z;
        edge.mid=limited(raw,dx,dy,dz,.125,.065*Math.hypot(e.u.x-e.v.x,e.u.y-e.v.y,e.u.z-e.v.z));
      }
      if(edge.physicalMid)edge.mid=edge.physicalMid;
      edge.a=fans.get(find(e.a)).tip;edge.b=fans.get(find(e.b)).tip;
    }
    const faces=[];
    for(let i=0;i<patches.length;i++){
      const patch=patches[i],a=fans.get(find(3*i)).tip,b=fans.get(find(3*i+1)).tip,c=fans.get(find(3*i+2)).tip;
      const ab=edges.get(patch.ribs[0]).mid,ac=edges.get(patch.ribs[1]).mid,bc=edges.get(patch.ribs[2]).mid;
      // Curved edges and displaced centres are shared physical nodes.
      // Apertures have no faces. Older flat patches keep their four facets.
      const ring=[a,ab,b,bc,c,ac];
      const triangles=patch.center?ring.map((v,j)=>[v,ring[(j+1)%6],patch.center]):
        [[a,ab,ac],[ab,b,bc],[ac,bc,c],[ab,bc,ac]];
      for(const [u,v,w] of triangles)faces.push({patch,i,a:u,b:v,c:w});
      // Carry the physical thickness to the exposed cut edge. Twin skins
      // meet only where two patches identify the same paid side.
      if(patch.center&&patch.thickness>0){
        for(const [j,l,r] of [[0,0,2],[2,2,4],[1,4,0]]){
          const edge=edges.get(patch.ribs[j]);if(edge.count!==1)continue;
          for(const [a,b] of [[ring[l],edge.mid],[edge.mid,ring[r]]]){
            const c=patch.center,ax=b.x-a.x,ay=b.y-a.y,az=b.z-a.z,bx=c.x-a.x,by=c.y-a.y,bz=c.z-a.z;
            const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx;
            const d=patch.thickness/(Math.hypot(nx,ny,nz)||1);
            const a2={x:a.x-nx*d,y:a.y-ny*d,z:a.z-nz*d},b2={x:b.x-nx*d,y:b.y-ny*d,z:b.z-nz*d};
            faces.push({patch,i,a,b,c:b2,wall:true},{patch,i,a,b:b2,c:a2,wall:true});
          }
        }
      }
    }
    skinMesh={source:net.patches,edges,faces};return skinMesh;
  }
  // A local, low-resolution light-space depth buffer gives adjacent lobes
  // and supplied vessels a shared cast shadow. Its texels represent world
  // coordinates and can never add geometry or change the picking buffer.
  const reliefSize=192,reliefDepth=new Float32Array(reliefSize**2);
  function tissueLight(net,skin){
    const pitch=clamp(scale/8,2,32),centre=reliefSize/2,cache=new Map();
    const [u,v,n]=lightBasis;
    function coordinates(pos){
      let q=cache.get(pos);
      if(!q){
        const x=pos.x-focus[0],y=pos.y-focus[1],z=pos.z-focus[2];
        q=[centre+pitch*(x*u[0]+y*u[1]+z*u[2]),centre+pitch*(x*v[0]+y*v[1]+z*v[2]),x*n[0]+y*n[1]+z*n[2]];
        cache.set(pos,q);
      }
      return q;
    }
    function write(x,y,z){
      const k=y*reliefSize+x;if(z>reliefDepth[k])reliefDepth[k]=z;
    }
    reliefDepth.fill(-Infinity);
    for(const f of skin.faces){
      if(f.wall)continue;
      const a=coordinates(f.a),b=coordinates(f.b),c=coordinates(f.c);
      const x0=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0]))),x1=Math.min(reliefSize-1,Math.floor(Math.max(a[0],b[0],c[0])));
      const y0=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1]))),y1=Math.min(reliefSize-1,Math.floor(Math.max(a[1],b[1],c[1])));
      if(x0>x1||y0>y1)continue;
      const ax=b[0]-a[0],ay=b[1]-a[1],bx=c[0]-a[0],by=c[1]-a[1],det=ax*by-ay*bx;
      if(Math.abs(det)<.001)continue;
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
        const s=((x-a[0])*by-(y-a[1])*bx)/det,t=((y-a[1])*ax-(x-a[0])*ay)/det;
        if(s<0||t<0||s+t>1)continue;
        write(x,y,a[2]+s*(b[2]-a[2])+t*(c[2]-a[2]));
      }
    }
    for(const e of net.segments){
      if(!(e.vascular||e.petiole||e.midrib)||!e.radius)continue;
      const stops=e.mid?[e.a,e.mid,e.b]:[e.a,e.b];
      const r=e.radius*pitch;if(r<.28)continue;
      for(let j=1;j<stops.length;j++){
        const a=coordinates(stops[j-1]),b=coordinates(stops[j]);
        const x0=Math.max(0,Math.ceil(Math.min(a[0],b[0])-r)),x1=Math.min(reliefSize-1,Math.floor(Math.max(a[0],b[0])+r));
        const y0=Math.max(0,Math.ceil(Math.min(a[1],b[1])-r)),y1=Math.min(reliefSize-1,Math.floor(Math.max(a[1],b[1])+r));
        const dx=b[0]-a[0],dy=b[1]-a[1],rr=r*r,len=dx*dx+dy*dy||1;
        for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
          const t=saturate(((x-a[0])*dx+(y-a[1])*dy)/len),d=(x-a[0]-t*dx)**2+(y-a[1]-t*dy)**2;
          if(d<rr)write(x,y,a[2]+(b[2]-a[2])*t+Math.sqrt(rr-d)/pitch);
        }
      }
    }
    function shadow(x,y,z,bias){
      const l=Math.floor(x),t=Math.floor(y);
      if(l<0||t<0||l>=reliefSize-1||t>=reliefSize-1)return 0;
      const fx=x-l,fy=y-t,k=t*reliefSize+l;
      const amount=d=>saturate((d-z-bias)*pitch*.9);
      return (1-fy)*((1-fx)*amount(reliefDepth[k])+fx*amount(reliefDepth[k+1]))+
        fy*((1-fx)*amount(reliefDepth[k+reliefSize])+fx*amount(reliefDepth[k+reliefSize+1]));
    }
    return {coordinates,shadow,pitch};
  }
  function membranes(w){
    const net=w.livingNetwork;if(!net?.patches?.length)return;
    const queue=[],normalFields=new Map(),projected=new Map(),skin=tissueSkin(net);
    const lamp=tissueLight(net,skin);
    function projection(node){
      let q=projected.get(node);if(!q){q=project(node.x,node.y,node.z);projected.set(node,q);}return q;
    }
    function smoothed(owner,node,nx,ny,nz){
      let field=normalFields.get(owner);
      if(!field){field=new Map();normalFields.set(owner,field);}
      let n=field.get(node);
      if(!n){n=[0,0,0];field.set(node,n);}
      const sign=n[0]*nx+n[1]*ny+n[2]*nz<0?-1:1;
      n[0]+=sign*nx;n[1]+=sign*ny;n[2]+=sign*nz;
      return n;
    }
    for(const face of skin.faces){
      const {patch,i,a,b,c,wall}=face;if(!(patch.mass>0))continue;
      const pa=projection(a),pb=projection(b),pc=projection(c);
      if(Math.max(pa.x,pb.x,pc.x)<0||Math.min(pa.x,pb.x,pc.x)>=cols||
        Math.max(pa.y,pb.y,pc.y)<0||Math.min(pa.y,pb.y,pc.y)>=rows||
        Math.max(pa.z,pb.z,pc.z)<backClip||Math.min(pa.z,pb.z,pc.z)>clip)continue;
      const ax=pb.x-pa.x,ay=pb.y-pa.y,az=pb.z-pa.z,bx=pc.x-pa.x,by=pc.y-pa.y,bz=pc.z-pa.z;
      const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx;
      if(Math.abs(nz)<.012)continue;
      const normals=wall?Array(3).fill([nx,ny,nz]):[a,b,c].map(node=>smoothed(patch.ownerId,node,nx,ny,nz));
      queue.push({patch,i,a,b,c,wall,pa,pb,pc,normals,z:pa.z+pb.z+pc.z});
    }
    queue.sort((a,b)=>a.z-b.z);
    const limit=cutId?Math.min(cutDepth[0],clip):clip;
    for(const {patch,i,a,b,c,wall,pa,pb,pc,normals} of queue){
      const ax=pb.x-pa.x,ay=pb.y-pa.y,az=pb.z-pa.z,bx=pc.x-pa.x,by=pc.y-pa.y,bz=pc.z-pa.z;
      let nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx;
      const norm=Math.hypot(nx,ny,nz);if(Math.abs(nz)<.012||!norm)continue;
      const det=nz,sign=Math.sign(nz)/norm;nx*=sign;ny*=sign;nz*=sign;
      const density=patch.thickness??patch.mass/Math.max(.001,patch.restArea);
      const opacity=1-Math.exp(-density*(wall?120:78)/Math.max(.25,nz));
      if(opacity<.012)continue;
      const ramp=ramps[family(w,{lineageId:patch.family,x:0,y:0})];
      const incident=lightAt((a.x+b.x+c.x)/3,(a.y+b.y+c.y)/3,(a.z+b.z+c.z)/3,.06);
      const polarity=patch.polarity,look=frame[2];
      const underside=polarity&&polarity.x*look[0]+polarity.y*look[1]+polarity.z*look[2]<0;
      const faceLight=-.50*nx-.65*ny+.57*nz;
      const corner=normals.map(n=>{
        const length=Math.hypot(...n)||1,sign=n[0]*nx+n[1]*ny+n[2]*nz<0?-1:1;
        const light=sign*(-.50*n[0]-.65*n[1]+.57*n[2])/length;
        return (.09*faceLight+.91*light)*(18+7*incident);
      });
      const tone=(wall?10:underside?14:18)+12*incident+3*nz;
      const fine=mineralDetail*ease(Math.sqrt(Math.abs(det))/ratio,36,125);
      const id=p.count+net.segments.length+i+1;
      const la=lamp.coordinates(a),lb=lamp.coordinates(b),lc=lamp.coordinates(c);
      const bias=Math.max(.026,1.1/lamp.pitch,1.1*density);
      const low=Math.max(0,Math.ceil(Math.min(pa.y,pb.y,pc.y))),high=Math.min(rows-1,Math.floor(Math.max(pa.y,pb.y,pc.y)));
      const left=Math.max(0,Math.ceil(Math.min(pa.x,pb.x,pc.x))),end=Math.min(cols-1,Math.floor(Math.max(pa.x,pb.x,pc.x)));
      for(let row=low;row<=high;row++)for(let x=left,at=row*cols+left;x<=end;x++,at++){
        const u=((x-pa.x)*by-(row-pa.y)*bx)/det,v=((row-pa.y)*ax-(x-pa.x)*ay)/det;
        if(u<0||v<0||u+v>1)continue;
        const z=pa.z+u*az+v*bz;if(z>limit||z<backClip||z<=depth[at])continue;
        const occ=lamp.shadow(la[0]+u*(lb[0]-la[0])+v*(lc[0]-la[0]),
          la[1]+u*(lb[1]-la[1])+v*(lc[1]-la[1]),la[2]+u*(lb[2]-la[2])+v*(lc[2]-la[2]),bias);
        const shade=tone+corner[0]+u*(corner[1]-corner[0])+v*(corner[2]-corner[0])-17*occ+
          (fine?.52*fine*microAt(a.x+u*(b.x-a.x)+v*(c.x-a.x),a.y+u*(b.y-a.y)+v*(c.y-a.y),
            a.z+u*(b.z-a.z)+v*(c.z-a.z)):0);
        const ink=ramp[clamp(shade|0,0,63)];
        pixels[at]=blendInk(pixels[at],ink,opacity);depth[at]=z;
        if(opacity>.18)ids[at]=id;
      }
    }
  }
  function livingThreads(w){
    const net=w.livingNetwork,segments=net?.segments??[];
    for(let j=0;j<segments.length;j++){
      const seg=segments[j];if(!(seg.mass>0&&seg.radius>0))continue;
      const pal=family(w,{lineageId:seg.family,x:0,y:0});
      const a=seg.a,b=seg.b,light=lightAt((a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2,seg.radius);
      const sk=net.patches?.length?tissueSkin(net).edges.get(seg.id):null;
      const primary=seg.vascular??(seg.midrib||seg.petiole),embedded=sk?.count===2,seam=seg.kind==='seam';
      const flow=saturate(seg.flux??seg.supply??0);
      const crest=primary?1:embedded?(seam?.11:.22+.26*flow):seam?.53:.87;
      const radius=seg.radius*crest,base=primary?19+16*light+5*flow:19+17*light;
      const relief=primary?1.85:embedded?(seam?.12:.35):.68,id=p.count+j+1;
      const mid=seg.mid??sk?.mid;
      if(mid){
        strand(sk?.a??a,mid,radius,pal,base,id,id,relief);
        strand(mid,sk?.b??b,radius,pal,base,id,id,relief);
      }else strand(a,b,radius,pal,base,id,id,relief);
    }
  }
  let gripEpoch=null,grainGrips=new Map(),cellGrips=new Map();
  function contactPatches(w){
    if(gripEpoch===poseEpoch)return;
    gripEpoch=poseEpoch;grainGrips.clear();cellGrips.clear();
    const bodies=new Map(w.animals.map(b=>[b.id,b])),parts=new Map();
    function part(body,index){
      if(!parts.has(body))parts.set(body,body.parts??bodyParts(body));
      return parts.get(body)[index];
    }
    function add(map,key,attachment){
      const list=map.get(key);if(list)list.push(attachment);else map.set(key,[attachment]);
    }
    for(const body of w.animals){
      const grip=body.crawl?.support;if(!grip?.point||!grip.normal)continue;
      const foot=part(body,grip.foot),carrier=grip.kind==='cell'?bodies.get(grip.id):null;
      const otherRadius=carrier?part(carrier,grip.part)?.r:p.mass[grip.id]>0?p.radius[grip.id]:0;
      if(!(foot?.r>0&&otherRadius>0)||grip.kind==='cell'&&!carrier)continue;
      const footprint=.16*Math.min(foot.r,otherRadius);
      add(cellGrips,body.id*32+grip.foot,{grip,sign:-1,footprint});
      add(carrier?cellGrips:grainGrips,carrier?carrier.id*32+grip.part:grip.id,{grip,sign:1,footprint});
    }
  }
  // The collision solver supplies a common contact point and normal. Only
  // a sector around it unfolds from the ordinary optical shell to a small
  // common tangent disk. Both owners terminate at the very same disk.
  const contactSides=10;
  const meridians=Array.from({length:contactSides},(_,i)=>[Math.cos(TAU*i/contactSides),Math.sin(TAU*i/contactSides)]);
  const contactFaces=[];
  for(let j=0;j<contactSides;j++){
    const k=(j+1)%contactSides;contactFaces.push([0,1+j,1+k]);
    for(let ring=0;ring<3;ring++){
      const a=1+contactSides*ring,b=a+contactSides;
      contactFaces.push([a+j,b+j,b+k],[a+j,b+k,a+k]);
    }
  }
  function contactMesh(attachment,centre,r,g,sx,sy,sz,mineral){
    const {grip,sign,footprint}=attachment,q=grip.point,n=grip.normal;
    const px=q.x-centre[0],py=q.y-centre[1],pz=q.z-centre[2];
    const distance=Math.hypot(px,py,pz);
    // Drop stale constraints immediately if either carrier has moved away.
    if(Math.abs(distance-r)>.035*r+.006)return [];
    const key=Math.abs(n.y)<.9?[0,1,0]:[1,0,0];
    const tx=n.y*key[2]-n.z*key[1],ty=n.z*key[0]-n.x*key[2],tz=n.x*key[1]-n.y*key[0];
    const tl=Math.hypot(tx,ty,tz)||1,T=[tx/tl,ty/tl,tz/tl];
    const S=[n.y*T[2]-n.z*T[1],n.z*T[0]-n.x*T[2],n.x*T[1]-n.y*T[0]];
    const vertices=[{x:q.x,y:q.y,z:q.z,nx:0,ny:0,nz:0}];
    const inner=Math.atan2(footprint,distance),outer=.83;
    for(const t of [0,.28,.62,1]){
      const angle=inner+(outer-inner)*t,ca=Math.cos(angle),sa=Math.sin(angle);
      const blend=1-t*t*(3-2*t);
      for(const [co,si] of meridians){
        const vx=T[0]*co+S[0]*si,vy=T[1]*co+S[1]*si,vz=T[2]*co+S[2]*si;
        let x,y,z;
        if(!t){x=q.x+footprint*vx;y=q.y+footprint*vy;z=q.z+footprint*vz;}
        else{
          const dx=n.x*sign*ca+vx*sa,dy=n.y*sign*ca+vy*sa,dz=n.z*sign*ca+vz*sa;
          const u=(dx*g.ex+dy*g.ey+dz*g.ez)/sx,v=(dx*g.nx+dy*g.ny+dz*g.nz)/sy,
            w=(dx*g.ux+dy*g.uy+dz*g.uz)/sz;
          let shell=1/Math.hypot(u,v,w);
          if(mineral)shell=Math.min(shell,.84/Math.abs(u),.89/Math.abs(v),.82/Math.abs(w),.69/Math.abs(.69*u+.52*v-.55*w));
          const radial=r*shell+(distance/Math.cos(inner)-r*shell)*blend;
          x=centre[0]+radial*dx;y=centre[1]+radial*dy;z=centre[2]+radial*dz;
        }
        vertices.push({x,y,z,nx:0,ny:0,nz:0});
      }
    }
    for(const [i,j,k] of contactFaces){
      const a=vertices[i],b=vertices[j],c=vertices[k];
      const ax=b.x-a.x,ay=b.y-a.y,az=b.z-a.z,bx=c.x-a.x,by=c.y-a.y,bz=c.z-a.z;
      let nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx;
      if(nx*(a.x-centre[0])+ny*(a.y-centre[1])+nz*(a.z-centre[2])<0){nx=-nx;ny=-ny;nz=-nz;}
      for(const v of [a,b,c]){v.nx+=nx;v.ny+=ny;v.nz+=nz;}
    }
    for(const v of vertices){
      const length=Math.hypot(v.nx,v.ny,v.nz)||1;v.nx/=length;v.ny/=length;v.nz/=length;
    }
    return vertices;
  }
  function contactSurface(attachment,centre,r,g,sx,sy,sz,mineral,pal,base,id){
    if(r*scale<.5)return;
    // Many physical contacts sit behind the mineral skeleton. This bound
    // encloses the displaced shell and permits exact rejection before its
    // world vertices are generated or projected.
    const q=project(...centre,temp),reach=(1.06*r+.008)*scale,nearest=q.z+reach;
    const left=Math.max(0,Math.ceil(q.x-reach)),right=Math.min(cols-1,Math.floor(q.x+reach));
    const top=Math.max(0,Math.ceil(q.y-reach)),bottom=Math.min(rows-1,Math.floor(q.y+reach));
    let exposed=false;
    for(let y=top;y<=bottom&&!exposed;y++)for(let x=left,at=y*cols+left;x<=right;x++,at++){
      if(depth[at]<nearest){exposed=true;break;}
    }
    if(!exposed)return;
    const vertices=attachment.vertices??=contactMesh(attachment,centre,r,g,sx,sy,sz,mineral);
    if(!vertices.length)return;
    const lamp=lightBasis[2],strength=mineral?16:7+9*cellDetail;
    for(const v of vertices){
      v.screen=project(v.x,v.y,v.z,v.screen);
      v.screen.shade=base+strength*(v.nx*lamp[0]+v.ny*lamp[1]+v.nz*lamp[2]);
    }
    const ramp=ramps[pal],limit=id===cutId?Infinity:cutId?Math.min(clip,cutDepth[0]):clip;
    for(const [i,j,k] of contactFaces){
      const a=vertices[i].screen,b=vertices[j].screen,c=vertices[k].screen;
      const ax=b.x-a.x,ay=b.y-a.y,bx=c.x-a.x,by=c.y-a.y,det=ax*by-ay*bx;
      if(Math.abs(det)<.001)continue;
      const top=Math.max(0,Math.ceil(Math.min(a.y,b.y,c.y))),bottom=Math.min(rows-1,Math.floor(Math.max(a.y,b.y,c.y)));
      const left=Math.max(0,Math.ceil(Math.min(a.x,b.x,c.x))),right=Math.min(cols-1,Math.floor(Math.max(a.x,b.x,c.x)));
      for(let y=top;y<=bottom;y++)for(let x=left,at=y*cols+left;x<=right;x++,at++){
        const u=((x-a.x)*by-(y-a.y)*bx)/det,v=((y-a.y)*ax-(x-a.x)*ay)/det;
        if(u<0||v<0||u+v>1)continue;
        const z=a.z+u*(b.z-a.z)+v*(c.z-a.z);
        if(z<=depth[at]||z>limit||z<backClip)continue;
        pixels[at]=ramp[clamp((a.shade+u*(b.shade-a.shade)+v*(c.shade-a.shade))|0,0,63)];depth[at]=z;ids[at]=id;
      }
    }
  }
  function drawBody(w,b,bi){
    let pose=bodies[bi];
    if(pose?.epoch!==poseEpoch||pose.b!==b){
      pose={epoch:poseEpoch,b,pos:bodyPosition(w,b),parts:b.parts??bodyParts(b),basis:null};
      if(reusePose)bodies[bi]=pose;
    }
    const count=b.cells??1,parts=pose.parts,alive=!b.sourceId,plant=b.type==='plant';
    const life=alive?1:Math.cbrt(Math.max(.005,b.fraction??1)),pos=pose.pos;
    const px=pos.x,py=pos.y,pz=pos.z;
    const home=project(px,py,pz,temp),rootX=home.x,rootY=home.y,rootZ=home.z;
    if(!visible(rootX,rootY,rootZ,parts[0].r*scale*(2+count)))return;
    const palette=alive?family(w,b):HUMUS;
    const basis=pose.basis??=bodyFrame(w,b);
    const co=Math.cos(b.angle??0),si=Math.sin(b.angle??0);
    const ex=basis.ex*co+basis.nx*si,ey=basis.ey*co+basis.ny*si,ez=basis.ez*co+basis.nz*si;
    const nx=basis.nx*co-basis.ex*si,ny=basis.ny*co-basis.ey*si,nz=basis.nz*co-basis.ez*si;
    const oriented=f=>[ex*f[0]+ey*f[1]+ez*f[2],nx*f[0]+ny*f[1]+nz*f[2],
      basis.ux*f[0]+basis.uy*f[1]+basis.uz*f[2]];
    const a=oriented(frame[0]),d=oriented(frame[1]),f=oriented(frame[2]);
    if(alive&&parts.length>1){
      for(let ci=1;ci<parts.length;ci++){
        const pi=b.cellSites?.[ci]?.parent??ci-1;
        if(!parts[pi])continue;
        if(cutId===-1-bi*32-pi || cutId===-1-bi*32-ci)continue;
        const u=partPosition(w,b,pi,parts),v=partPosition(w,b,ci,parts);
        const dx=v[0]-u[0],dy=v[1]-u[1],dz=v[2]-u[2],dist=Math.hypot(dx,dy,dz);
        if(dist>1.17*(parts[pi].r+parts[ci].r)||dist<1e-6)continue;
        const point=t=>({x:u[0]+t*dx,y:u[1]+t*dy,z:u[2]+t*dz});
        strand(point(.26),point(.74),Math.min(parts[pi].r,parts[ci].r)*.22,palette,
          20+24*lightAt(px,py,pz,parts[ci].r),-1-bi*32-pi,-1-bi*32-ci);
      }
    }
    for(let ci=0;ci<parts.length;ci++){
      const part=parts[ci],lift=part.z??0,x=rootX+scale*(part.x*a[0]+part.y*a[1]+lift*a[2]);
      const y=rootY+scale*(part.x*d[0]+part.y*d[1]+lift*d[2]),z=rootZ+scale*(part.x*f[0]+part.y*f[1]+lift*f[2]);
      const r=part.r*scale*life,id=-1-bi*32-ci;
      if(!visible(x,y,z,r))continue;
      const g=b.genes??{},light=Math.max(id===cutId?.70:0,lightAt(px,py,pz,part.r));
      const sx=(plant?.71:.80)-.14*(g.elongation??.5),sy=.93;
      const sz=plant?.27+.19*(1-(g.leaf??.5)):.53+.2*(g.shell??.4);
      const base=22+20*light;
      shell(x,y,z,r,a,d,f,sx,sy,sz,palette,base,id,b);
      const grips=alive&&cellGrips.get(b.id*32+ci);
      if(grips){
        const orientation={ex,ey,ez,nx,ny,nz,ux:basis.ux,uy:basis.uy,uz:basis.uz};
        const centre=partPosition(w,b,ci,parts);
        for(const grip of grips)contactSurface(grip,centre,part.r,orientation,sx,sy,sz,false,palette,base,id);
      }

    }
  }
  function sectionDepth(cssScale){return .37+45000/(cssScale*cssScale);}
  function ring(x,y,r){
    ctx.save();ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
    for(const [color,weight] of [['rgba(4,8,7,.87)',3],['rgba(252,237,192,.94)',1]]){
      ctx.lineWidth=weight;ctx.strokeStyle=color;
      for(let i=0;i<4;i++){
        const a=i*Math.PI/2+.48;ctx.beginPath();ctx.arc(x,y,r,a,a+.20);ctx.stroke();
      }
      if(r>26){
        const q=Math.SQRT1_2;ctx.beginPath();ctx.moveTo(x+r*q,y-r*q);
        ctx.lineTo(x+(r+11)*q,y-(r+11)*q);ctx.lineTo(x+(r+11)*q+13,y-(r+11)*q);ctx.stroke();
      }
    }
    ctx.restore();
  }
  function traceOverlay(w,entries){
    if(!entries?.length)return;
    const seen=new Set(),marks=[];
    for(const entry of entries){
      const k=cell(entry.x/RADIUS,entry.y/LAT);if(seen.has(k))continue;
      seen.add(k);
      const q=project(p.x[k],p.y[k],p.z[k]);
      if(!visible(q.x,q.y,q.z,0))continue;
      const at=Math.floor(q.y)*cols+Math.floor(q.x);
      if(!Number.isFinite(depth[at])||depth[at]>q.z+(p.radius[k]+.13)*scale)continue;
      marks.push(q);
    }
    ctx.save();ctx.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
    // Mark measured addresses only. The ledger contains transactions, not a
    // continuous 3D trajectory through the space between folded deposits.
    for(const q of marks){
      const x=q.x/ratio,y=q.y/ry;
      ctx.beginPath();ctx.moveTo(x,y-4);ctx.lineTo(x+4,y);ctx.lineTo(x,y+4);ctx.lineTo(x-4,y);ctx.closePath();
      ctx.fillStyle='#ffdc8c';ctx.strokeStyle='#392714';ctx.lineWidth=1.5;ctx.fill();ctx.stroke();
    }
    ctx.restore();
  }
  function draw(w,basis,cssScale,wid,hei,now,objects,selection,layer='terrain',zoom=1,centre=null,selectedCell=0,interactive=false){
    latest=w;frame=basis;focus=centre??ORIGIN;width=wid;height=hei;p=w.particles;
    // At the tissue scale the family pigment is the cell's identifying cue.
    // Subcellular relief opens continuously on the logarithmic camera path.
    const magnification=Math.log(Math.max(1,zoom));
    cellDetail=ease(magnification,Math.log(5),Math.log(24));
    mineralDetail=ease(magnification,Math.log(6),Math.log(28));
    resize(width,height,interactive);scale=cssScale*ratio;clip=centre?sectionDepth(cssScale)*scale:Infinity;
    cutId=0;
    if(centre&&selection?.id&&zoom>9){
      const parts=bodyParts(selection),idx=clamp(selectedCell|0,0,parts.length-1);
      const q=project(...partPosition(w,selection,idx,parts)),r=parts[idx].r*scale;
      const bi=w.animals.indexOf(selection);
      if(bi>=0){
        cutId=-1-bi*32-idx;
        // A planar optical section exposes the focused specimen. All other
        // material is intersected by the same plane, including its junction.
        const t=ease(zoom,9,24);
        cutDepth.fill(clip*(1-t)+(q.z-r*1.08)*t);
      }
    }
    const rear=centre?-(.68+54000/(cssScale*cssScale))*scale:-Infinity;
    backClip=cutId?rear*(1-ease(zoom,9,24))+(cutDepth[0]-2.4*scale)*ease(zoom,9,24):rear;
    if(familyWorld!==w){families.clear();familyWorld=w;}
    pixels.fill(0xff000000);depth.fill(-Infinity);ids.fill(0);pointCount=0;
    if(p){
      prepareLight();accountWater(w);preparePoseCache(w);
      const state=[p,p.revision,pockets,p.stats?.meniscusWater,scale,...frame[0],...frame[2],...focus,cutId,
        clip,backClip,layer,layer==='terrain'?0:w.time,cutId?bodyParts(selection)[selectedCell]?.r:0];
      if(strata&&strata.every((v,i)=>v===state[i])){
        pixels.set(strataPixels);depth.set(strataDepth);ids.set(strataIds);
      }else{
        for(let i=0;i<(p.used??p.count);i++)if(p.bond[i]>=0&&p.bound[i])bond(i,p.bond[i]);
        for(const [i,j] of p.crossBonds??[])bond(i,j);
        for(let i=0;i<(p.used??p.count);i++)drawMineral(w,i,layer);
        menisci(w,layer);poreSurfaces(w,layer);
        strata=state;strataPixels.set(pixels);strataDepth.set(depth);strataIds.set(ids);
      }
      contactPatches(w);
      for(const [i,grips] of grainGrips)drawMineral(w,i,layer,grips);
      livingThreads(w);
      for(let bi=0;bi<w.animals.length;bi++)drawBody(w,w.animals[bi],bi);
      for(let i=0;i<w.remains.length;i++)drawBody(w,w.remains[i],w.animals.length+i);
      membranes(w);
    }
    out.putImageData(image,0,0);ctx.imageSmoothingEnabled=false;
    ctx.drawImage(raster,0,0,canvas.width,canvas.height);
    traceOverlay(w,selection?.trace);
    if(selection?.id||selection?.sourceId){
      const parts=selection.parts??bodyParts(selection),idx=clamp(selectedCell|0,0,parts.length-1);
      const point=partPosition(w,selection,idx,parts),q=project(...point);
      if(visible(q.x,q.y,q.z,parts[idx].r*scale))ring(q.x/ratio,q.y/ry,Math.max(7,parts[idx].r*cssScale+4));
    }
    draw.stats={raster:[cols,rows],contactGrainSamples:pointCount};
  }
  function hit(x,y){
    x=Math.floor(x*ratio);y=Math.floor(y*ry);
    return x>=0&&x<cols&&y>=0&&y<rows?ids[y*cols+x]:0;
  }
  function cellHit(id){
    if(id>=0||!latest)return null;
    const key=-id-1,bi=Math.floor(key/32),index=key%32;
    const body=bi<latest.animals.length?latest.animals[bi]:latest.remains[bi-latest.animals.length];
    if(!body)return null;
    return {body,index,point:partPosition(latest,body,index)};
  }
  draw.pickCell=(x,y)=>cellHit(hit(x,y));
  draw.pick=(x,y)=>draw.pickCell(x,y)?.body??null;
  draw.bodyPoint=(w,b,index=0)=>partPosition(w,b,index);
  draw.sitePoint=(w,x,y)=>vec(sitePosition(w,cell(x/RADIUS,y/LAT)));
  draw.sectionDepth=sectionDepth;
  draw.siteAt=(x,y)=>{
    const id=hit(x,y);if(!id)return null;
    const b=cellHit(id);
    if(b)return {x:b.body.x,y:b.body.y,point:b.point,grain:b.body.root??b.body.k};
    if(id>p.count){
      const net=latest.livingNetwork,idx=id-p.count-1;
      const patch=net?.patches?.[idx-(net?.segments.length??0)];
      if(patch){
        const site=addressOf(latest,patch.site);if(!site)return null;
        return {...site,grain:patch.site,patch:patch.id,point:[(patch.a.x+patch.b.x+patch.c.x)/3,
          (patch.a.y+patch.b.y+patch.c.y)/3,(patch.a.z+patch.b.z+patch.c.z)/3]};
      }
      const seg=net?.segments[idx];
      if(!seg)return null;
      const site=addressOf(latest,seg.site);if(!site)return null;
      return {...site,grain:seg.site,thread:seg.id,point:[(seg.a.x+seg.b.x)/2,(seg.a.y+seg.b.y)/2,(seg.a.z+seg.b.z)/2]};
    }
    const i=id-1,site=addressOf(latest,i);if(!site)return null;
    return {...site,grain:i,point:[p.x[i],p.y[i],p.z[i]]};
  };
  return draw;
}
