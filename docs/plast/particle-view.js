// Orthographic point rasterizer. The same depth/owner buffer used for display
// resolves a click, including grains seen through an opening in the front wall.
import {bodyParts} from './body.js';
import {pigmentRGB} from './pigment.js';
import {cell,points} from './surface.js?v=geodesic2';
import {bodyFrame,bodyPosition,sitePosition} from './particle-world.js';

const RADIUS=151/(2*Math.PI), LAT=150/Math.PI;
const ORIGIN=[0,0,0], TAU=2*Math.PI;
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const vec=p=>[p.x,p.y,p.z];
const saturate=x=>clamp(x,0,1);
const hex=(r,g,b)=>(255<<24)|(b<<16)|(g<<8)|r;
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
  const short=Math.min(width,height),fit=.445*short/reach,macro=Math.max(150,short*.64);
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
const ROCK=[[163,104,48],[183,129,64],[145,97,51],[177,117,51],[164,100,47],[135,89,47]].map(c=>palette(...c,true));
const MATRIX=palette(117,84,48,true);
const LOAM=palette(105,65,33,true),FOOD_DARK=palette(149,88,36,true),FOOD_LIGHT=palette(205,145,67,true);
// A permanent small 3D sampling lattice in the mineral frame. The camera
// reveals the same clumps from another side; pausing does not move the grit.
const grit=new Uint8Array(32*32*32);
for(let i=0;i<grit.length;i++)grit[i]=Math.floor(noise(i+17031)*256);
const BLUE=[[2,107,180],[1,148,203],[1,124,195],[2,133,188]].map(c=>palette(...c,true));
const cellInks=new Map();
function cellInk(pigment,shift){
  const degrees=Number.isFinite(shift)?clamp(Math.round(shift),-12,12):0;
  const key=pigment*25+degrees+12;
  if(cellInks.has(key))return cellInks.get(key);
  const rgb=pigmentRGB(pigment,degrees);
  if(!rgb)return null;
  const ink=palette(...rgb,true);cellInks.set(key,ink);return ink;
}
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

// A fixed, low-discrepancy set in the unit ball. An individual carrier
// retains its subsequence across every camera angle, zoom and simulation tick.
const sampleOffsets=new Float32Array(4096);
for(let i=0;i<1024;i++){
  const h=2*((i*.7548776662)%1)-1,theta=TAU*((i*.5698402910)%1);
  // Exposed grain faces retain a fixed rind of resolved mineral and
  // capillary points. The inner samples show through loose deposits.
  const radius=(i&3)===0?Math.cbrt(.08+.92*noise(i+193)):.93+.07*noise(i+193);
  const horizontal=radius*Math.sqrt(1-h*h);
  sampleOffsets[4*i]=Math.cos(theta)*horizontal;sampleOffsets[4*i+1]=h*radius;
  sampleOffsets[4*i+2]=Math.sin(theta)*horizontal;sampleOffsets[4*i+3]=noise(i+879);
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
  let image,pixels,depth,ids,pixelWidth=0,pixelHeight=0,ratio=1,ry=1;
  let latest=null,frame,focus,width,height,scale,p,cols,rows;
  let familyWorld=null;const families=new Map(),temp={};
  function resize(w,h){
    const sampling=Math.min(.60,820/w,580/h);
    cols=Math.max(1,Math.round(w*sampling));rows=Math.max(1,Math.round(h*sampling));
    ratio=cols/w;ry=rows/h;
    if(cols===pixelWidth&&rows===pixelHeight)return;
    raster.width=pixelWidth=cols;raster.height=pixelHeight=rows;
    image=out.createImageData(cols,rows);pixels=new Uint32Array(image.data.buffer);
    depth=new Float32Array(cols*rows);ids=new Int32Array(cols*rows);
    strata=null;baseInk=new Uint32Array(cols*rows);baseDepth=new Float32Array(cols*rows);baseIds=new Int32Array(cols*rows);
  }
  function project(x,y,z,target={}){
    x-=focus[0];y-=focus[1];z-=focus[2];
    target.x=cols*.5+scale*(x*frame[0][0]+y*frame[0][1]+z*frame[0][2]);
    target.y=rows*.5+scale*(x*frame[1][0]+y*frame[1][1]+z*frame[1][2]);
    target.z=scale*(x*frame[2][0]+y*frame[2][1]+z*frame[2][2]);
    return target;
  }
  function visible(x,y,z,r){
    return x+r>=0&&y+r>=0&&x-r<cols&&y-r<rows;
  }
  function family(w,b){
    const id=b.lineageId??w.genealogy?.get(b.sourceId)?.lineageId??b.sourceId;
    const known=b.pigment??families.get(id)??w.genealogy?.get(id)?.pigment;
    if(Number.isInteger(known)){
      families.set(id,known);
      const ink=cellInk(known,b.pigmentShift);
      if(ink!==null)return ink;
    }
    // Older unpigmented worlds retain the habitat ink of the founding family.
    const entry=w.genealogy?.get(id),birth=entry?.birthSite;
    const h=noise(id),a=(birth?.x??b.x??0)/RADIUS,t=(birth?.y??b.y??0)/LAT;
    const sign=Math.sin(3.1*a+2.2*t)+.7*Math.cos(4.3*t-1.6*a)+.24*((entry?.genes?.signal??h)-.5);
    const pigment=(sign<-.48?8:sign>.57?4:0)+Math.min(3,Math.floor(4*h));
    families.set(id,pigment);return cellInk(pigment,0);
  }
  // One fixed grid for motion and rest. Each coloured pixel carries the
  // same world owner used by the inspector.
  let strata=null,baseInk,baseDepth,baseIds;
  let rememberedWorld,rememberedTime,rememberedRevision,bodyGeometry=[],relicGeometry=[];
  let reach=24,gripByCell=new Map(),grainGrips=[];
  const levels=[16,26,36,47,56];
  function hue(pal,value){return ramps[pal][levels[clamp(Math.round(value),0,4)]];}
  function write(x,y,z,ink,id){
    if(x<0||y<0||x>=cols||y>=rows)return;
    const at=y*cols+x;
    if(z<depth[at])return;
    pixels[at]=ink;ids[at]=id;depth[at]=z;
  }
  function inkOver(under,ink,coverage){
    const r=under&255,g=(under>>>8)&255,b=(under>>>16)&255;
    return hex(Math.round(r+((ink&255)-r)*coverage),
      Math.round(g+(((ink>>>8)&255)-g)*coverage),
      Math.round(b+(((ink>>>16)&255)-b)*coverage));
  }
  function mark(x,y,z,r,ink,id){
    const size=Math.max(1,Math.round(r)),left=Math.round(x-(size-1)*.5),top=Math.round(y-(size-1)*.5);
    for(let j=Math.max(0,top);j<Math.min(rows,top+size);j++)for(let i=Math.max(0,left);i<Math.min(cols,left+size);i++){
      const at=j*cols+i;if(z<depth[at])continue;
      pixels[at]=ink;ids[at]=id;depth[at]=z;
    }
  }
  // Raster values express real depth over the fitted extent rather than
  // normal gradients on a sphere. Each material has five unblended tones.
  function depthTone(z){return 1.65+1.6*(z/scale+dot(focus,frame[2]))/reach;}
  function line(a,b,width,pal,id,coverage){
    const from=project(a.x,a.y,a.z),to=project(b.x,b.y,b.z);
    const dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z;
    if(!visible((from.x+to.x)/2,(from.y+to.y)/2,(from.z+to.z)/2,Math.max(Math.abs(dx),Math.abs(dy),Math.abs(dz))*.5+width))return;
    const n=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(dy))/Math.max(1,width*.65)));
    for(let i=0;i<=n;i++){
      const t=i/n,z=from.z+t*dz;
      const x=from.x+t*dx,y=from.y+t*dy,ink=hue(pal,depthTone(z)+.2);
      const size=Math.max(1,Math.round(width)),left=Math.round(x-(size-1)/2),top=Math.round(y-(size-1)/2);
      for(let v=Math.max(0,top);v<Math.min(rows,top+size);v++)for(let u=Math.max(0,left);u<Math.min(cols,left+size);u++){
        const at=v*cols+u;
        if(z<depth[at]||ids[at]===id)continue;
        pixels[at]=inkOver(pixels[at],ink,coverage);depth[at]=z;ids[at]=id;
      }
    }
  }
  function triangle(a,b,c,ink,id,opacity=1){
    const dx=b.x-a.x,dy=b.y-a.y,ex=c.x-a.x,ey=c.y-a.y,det=dx*ey-dy*ex;
    if(Math.abs(det)<.01)return;
    const left=Math.max(0,Math.ceil(Math.min(a.x,b.x,c.x))),right=Math.min(cols-1,Math.floor(Math.max(a.x,b.x,c.x)));
    const top=Math.max(0,Math.ceil(Math.min(a.y,b.y,c.y))),bottom=Math.min(rows-1,Math.floor(Math.max(a.y,b.y,c.y)));
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
      const u=((x-a.x)*ey-(y-a.y)*ex)/det,v=((y-a.y)*dx-(x-a.x)*dy)/det;
      if(u<0||v<0||u+v>1)continue;
      const z=a.z+u*(b.z-a.z)+v*(c.z-a.z),at=y*cols+x;
      if(z<depth[at])continue;
      if(opacity===1)pixels[at]=ink;
      else pixels[at]=inkOver(pixels[at],ink,opacity);
      ids[at]=id;depth[at]=z;
    }
  }
  let lastPacking=null,packing,gritOrigin,siteMass,foodBands,visibleSites,foodRevision=0;
  // A coarse, fixed-direction relief light reads the solid bed. Rasterize
  // sphere depths in light space once per mineral revision; no screen-space
  // outline, opacity, extra geometry or change to the picking buffer is needed.
  let relief,lightU,lightV,lightZ,roof;
  function updateBedRelief(){
    const n=p.used??p.count;
    if(relief?.length!==p.count){
      relief=new Float32Array(p.count);lightU=new Float32Array(p.count);
      lightV=new Float32Array(p.count);lightZ=new Float32Array(p.count);
    }
    let u0=Infinity,u1=-Infinity,v0=Infinity,v1=-Infinity;
    for(let i=0;i<n;i++)if(p.mass[i]>0){
      const x=p.x[i],y=p.y[i],z=p.z[i],r=p.radius[i];
      const u=lightU[i]=.6*x-.8*z,v=lightV[i]=.48*x+.8*y+.36*z;
      lightZ[i]=.64*x-.6*y+.48*z;
      u0=Math.min(u0,u-r);u1=Math.max(u1,u+r);v0=Math.min(v0,v-r);v1=Math.max(v1,v+r);
    }
    if(!Number.isFinite(u0))return;
    const pitch=Math.max(.31,(u1-u0)/256,(v1-v0)/256),unit=1/pitch;
    const ox=Math.floor(u0*unit)-2,oy=Math.floor(v0*unit)-2;
    const wid=Math.ceil(u1*unit)-ox+3,hei=Math.ceil(v1*unit)-oy+3;
    if(!roof||roof.length<wid*hei)roof=new Float32Array(wid*hei);
    roof.fill(-Infinity,0,wid*hei);
    for(let i=0;i<n;i++)if(p.mass[i]>0){
      const x=lightU[i]*unit-ox,y=lightV[i]*unit-oy,r=p.radius[i]*unit,rr=r*r,z=lightZ[i];
      for(let j=Math.ceil(y-r);j<=y+r;j++){
        const dy=j-y,rrRow=rr-dy*dy,h=Math.sqrt(rrRow),row=j*wid;
        for(let k=Math.ceil(x-h);k<=x+h;k++){
          const dx=k-x,top=z+pitch*Math.sqrt(Math.max(0,rrRow-dx*dx)),at=row+k;
          if(top>roof[at])roof[at]=top;
        }
      }
    }
    for(let i=0;i<n;i++)if(p.mass[i]>0){
      const x=Math.round(lightU[i]*unit)-ox,y=Math.round(lightV[i]*unit)-oy;
      const at=y*wid+x,r=p.radius[i],near=lightZ[i]+r+.12,inv=1/(.65+.65*r);
      // A five-tap footprint straddles both sides of a narrow crevice.
      const blocked=.36*saturate((roof[at]-near)*inv)+.16*(saturate((roof[at-1]-near)*inv)+
        saturate((roof[at+1]-near)*inv)+saturate((roof[at-wid]-near)*inv)+saturate((roof[at+wid]-near)*inv));
      const k=p.site[i],incidence=p.ux ? .64*p.ux[k]-.6*p.uy[k]+.48*p.uz[k]:0;
      relief[i]=.46+.76*incidence-1.62*blocked;
    }
  }
  function refreshFood(w){
    grainPacking(w);
    let changed=false;
    for(let k=0;k<foodBands.length;k++){
      // Grains sharing an address share its finite store in proportion to
      // their solid mass; the same portion cannot enrich multiple carriers.
      const mass=siteMass[k],stock=w.food[k];
      const band=mass>0&&stock>0?Math.round(15*stock/(stock+48*mass)):0;
      if(foodBands[k]===band)continue;
      foodBands[k]=band;if(visibleSites[k])changed=true;
    }
    if(changed)foodRevision++;
  }
  function grainPacking(w){
    if(lastPacking?.[0]===p&&lastPacking[1]===p.revision)return;
    // Fix each mineral's texture when this deposit first enters the view.
    // Moving a loose grain carries its grit and exposes another side on orbit.
    if(lastPacking?.[0]!==p)gritOrigin=[p.x.slice(),p.y.slice(),p.z.slice()];
    lastPacking=[p,p.revision];updateBedRelief();
    if(packing?.length===p.count)packing.fill(0);else packing=new Uint8Array(p.count);
    if(siteMass?.length!==w.food.length){
      siteMass=new Float32Array(w.food.length);foodBands=new Uint8Array(w.food.length);visibleSites=new Uint8Array(w.food.length);
    }else siteMass.fill(0);
    for(let i=0;i<(p.used??p.count);i++)siteMass[p.site[i]]+=p.mass[i];
    function touch(i,j){
      const dx=p.x[i]-p.x[j],dy=p.y[i]-p.y[j],dz=p.z[i]-p.z[j],span=p.radius[i]+p.radius[j];
      if(dx*dx+dy*dy+dz*dz>span*span*1.004||!p.mass[i]||!p.mass[j])return;
      if(packing[i]<255)packing[i]++;if(packing[j]<255)packing[j]++;
    }
    const g=p.menisci;
    if(g)for(let k=0;k<g.count;k++)touch(g.a[k],g.b[k]);
    else for(let i=0;i<(p.used??p.count);i++)if(p.bond[i]>=0)touch(i,p.bond[i]);
  }
  function packedCore(cx,cy,cz,r,inks,cuts,i){
    // Sample actual positions on the optically dense part of the carrier.
    // Contacts approach the collision surface, whereas loose sand has a
    // narrower opaque core. No fragment extends into a pore between grains.
    const top=Math.max(0,Math.ceil(cy-r)),bottom=Math.min(rows-1,Math.floor(cy+r)),rr=r*r;
    const px=gritOrigin[0][i]*13,py=gritOrigin[1][i]*13,pz=gritOrigin[2][i]*13,unit=13/scale;
    const ex=frame[0][0]*unit,ey=frame[0][1]*unit,ez=frame[0][2]*unit;
    const ux=frame[1][0]*unit,uy=frame[1][1]*unit,uz=frame[1][2]*unit;
    const nx=frame[2][0]*unit,ny=frame[2][1]*unit,nz=frame[2][2]*unit;
    for(let y=top;y<=bottom;y++){
      const dy=y-cy,half=Math.sqrt(rr-dy*dy),left=Math.max(0,Math.ceil(cx-half)),right=Math.min(cols-1,Math.floor(cx+half));
      let wx=px+dy*ux+(left-cx)*ex,wy=py+dy*uy+(left-cx)*ey,wz=pz+dy*uz+(left-cx)*ez;
      for(let x=left,at=y*cols+left;x<=right;x++,at++,wx+=ex,wy+=ey,wz+=ez){
        const dx=x-cx,h=Math.sqrt(Math.max(0,rr-dy*dy-dx*dx)),z=cz+h;
        if(z<depth[at])continue;
        const gx=Math.floor(wx+h*nx)&31,gy=Math.floor(wy+h*ny)&31,gz=Math.floor(wz+h*nz)&31;
        const v=grit[gx+32*gy+1024*gz];
        if(h<r*.42&&v<65)continue;
        pixels[at]=v<cuts?inks[0]:v<cuts*2.7?inks[1]:v>202?inks[2]:v>158?inks[4]:inks[3];
        ids[at]=i+1;depth[at]=z;
      }
    }
  }
  function minerals(w,layer){
    grainPacking(w);visibleSites.fill(0);
    const bound=p.used??p.count,inks=new Uint32Array(5);
    for(let i=0;i<bound;i++){
      if(!(p.mass[i]>0))continue;
      const r=p.radius[i],rp=r*scale,q=project(p.x[i],p.y[i],p.z[i],temp),cx=q.x,cy=q.y,cz=q.z;
      if(!visible(cx,cy,cz,rp+3))continue;
      const k=p.site[i],fine=p.fineMass?saturate(p.fineMass[i]/p.mass[i]):.5;
      visibleSites[k]=1;
      const band=layer==='terrain'?foodBands[k]:0;
      const palette=fieldPalette(w,layer,k)??ROCK[[2,5,0,4,1,3][Math.min(5,Math.floor(fine*6))]];
      const wet=p.film?.[i]??0,wetFraction=Math.min(.60,Math.pow(wet/Math.max(.00001,p.mass[i]),2/3));
      const n=Math.min(96,Math.max(1,Math.ceil(25*r*r))),offset=(i*67)&1023;
      const side=-.50*(p.x[i]*frame[0][0]+p.y[i]*frame[0][1]+p.z[i]*frame[0][2])/reach-
        .62*(p.x[i]*frame[1][0]+p.y[i]*frame[1][1]+p.z[i]*frame[1][2])/reach;
      const tone=depthTone(cz)+side+(layer==='terrain'?relief[i]:0),diameter=clamp(rp/(Math.sqrt(n)*.88),1,2.25*ratio+1);
      const fill=packing[i]? .70+.25*Math.min(1,packing[i]/4):.61;
      const core=layer==='terrain'?(band>=5?LOAM:MATRIX):palette;
      const matrixTone=tone-.68+.53*(fine-.5)+.28*(sampleOffsets[4*offset+3]-.5);
      inks[0]=hue(FOOD_LIGHT,matrixTone+.75);inks[1]=hue(FOOD_DARK,matrixTone+.34);
      inks[2]=hue(palette,matrixTone+.53);inks[3]=hue(core,matrixTone);inks[4]=hue(core,matrixTone-.74);
      packedCore(cx,cy,cz,rp*fill,inks,band*4.9,i);
      const wx=p.wetX?.[i]??0,wy=p.wetY?.[i]??0,wz=p.wetZ?.[i]??0;
      for(let j=0;j<n;j++){
        const s=((offset+j*93)&1023)*4,vx=sampleOffsets[s],vy=sampleOffsets[s+1],vz=sampleOffsets[s+2];
        const z=cz+rp*(vx*frame[2][0]+vy*frame[2][1]+vz*frame[2][2]);
        const x=cx+rp*(vx*frame[0][0]+vy*frame[0][1]+vz*frame[0][2]);
        const y=cy+rp*(vx*frame[1][0]+vy*frame[1][1]+vz*frame[1][2]);
        const waterPixel=wetFraction>0&&sampleOffsets[s+3]<wetFraction*(.55+1.75*Math.max(0,vx*wx+vy*wy+vz*wz));
        const pal=waterPixel&&layer==='terrain'?BLUE[2]:band>0&&sampleOffsets[s+3]<band*.043?
          (sampleOffsets[s+3]<band*.014?FOOD_LIGHT:FOOD_DARK):palette;
        mark(x,y,z,diameter,hue(pal,tone+.63*(vx*frame[2][0]+vy*frame[2][1]+vz*frame[2][2])+.23*(sampleOffsets[s+3]-.5)),i+1);
      }
    }
    const graph=p.menisci;
    if(!graph||layer!=='terrain'&&layer!=='rivers')return;
    // The total liquid belongs to an actual wet throat. Its stable volume
    // samples lie between the two carriers. No pore face is painted solid.
    for(let e=0;e<graph.count;e++){
      const v=graph.volume[e];if(!(v>.000005))continue;
      const i=graph.a[e],j=graph.b[e],ri=p.radius[i],rj=p.radius[j],t=ri/(ri+rj||1);
      const dx=p.x[j]-p.x[i],dy=p.y[j]-p.y[i],dz=p.z[j]-p.z[i],reach=Math.cbrt(v)*scale;
      const q=project(p.x[i]+t*dx,p.y[i]+t*dy,p.z[i]+t*dz,temp);
      if(!visible(q.x,q.y,q.z,reach+2))continue;
      const count=clamp(Math.ceil(95*Math.pow(v,2/3)),1,20),offset=((i*43+j*7)&1023);
      for(let k=0;k<count;k++){
        const s=((offset+k*93)&1023)*4,vx=sampleOffsets[s],vy=sampleOffsets[s+1],vz=sampleOffsets[s+2];
        const z=q.z+reach*(vx*frame[2][0]+vy*frame[2][1]+vz*frame[2][2]);
        mark(q.x+reach*(vx*frame[0][0]+vy*frame[0][1]+vz*frame[0][2]),q.y+reach*(vx*frame[1][0]+vy*frame[1][1]+vz*frame[1][2]),
          z,clamp(reach/Math.sqrt(count),1,1+1.7*ratio),hue(BLUE[2],depthTone(z)+.15),k%2?i+1:j+1);
      }
    }
  }
  function mineralBonds(w,layer){
    function join(i,j){
      if(i<0||j<0||!p.mass[i]||!p.mass[j])return;
      const dx=p.x[j]-p.x[i],dy=p.y[j]-p.y[i],dz=p.z[j]-p.z[i],t=p.radius[i]/(p.radius[i]+p.radius[j]);
      const at=project(p.x[i]+dx*t,p.y[i]+dy*t,p.z[i]+dz*t,temp);
      if(visible(at.x,at.y,at.z,1))mark(at.x,at.y,at.z,1,hue(fieldPalette(w,layer,p.site[i])??ROCK[1],depthTone(at.z)),i+1);
    }
    for(let i=0;i<(p.used??p.count);i++)if(p.bound[i]&&p.bond[i]>=0)join(i,p.bond[i]);
    for(const [i,j] of p.crossBonds??[])join(i,j);
  }
  function tissue(w){
    const net=w.livingNetwork;if(!net)return;
    const projected=new Map();
    function screen(n){let v=projected.get(n);if(!v){v=project(n.x,n.y,n.z);projected.set(n,v);}return v;}
    const patches=net.patches??[],segments=net.segments??[];
    const cover=new Map();
    for(const f of patches){
      if(!(f.mass>0&&f.thickness>0))continue;
      for(const rib of f.ribs??[]){
        const sides=cover.get(rib);
        if(sides){sides.count++;sides.depth=Math.min(sides.depth,.5*f.thickness);}
        else cover.set(rib,{count:1,depth:.5*f.thickness});
      }
    }
    for(let i=0;i<segments.length;i++){
      const e=segments[i];if(!(e.mass>0&&e.radius>0))continue;
      const pal=family(w,{lineageId:e.family}),id=p.count+i+1;
      const sides=cover.get(e.id),burial=sides?.count>=2?sides.depth:0;
      // A rib embedded between adjacent walls only exposes its protruding
      // circular segment. A free edge and an isolated filament remain exposed.
      const chord=2*Math.sqrt(Math.max(0,e.radius*e.radius-burial*burial));
      if(chord<=0)continue;
      const width=chord*scale;
      const coverage=Math.min(1,width)*(-Math.expm1(-24*chord));
      if(e.mid){line(e.a,e.mid,width,pal,id,coverage);line(e.mid,e.b,width,pal,id,coverage);}
      else line(e.a,e.b,width,pal,id,coverage);
    }
    const surfaces=[];
    for(let i=0;i<patches.length;i++){
      const f=patches[i];if(!(f.mass>0))continue;
      const a=screen(f.a),b=screen(f.b),c=screen(f.c);
      const r=Math.max(Math.abs(b.x-a.x),Math.abs(b.y-a.y),Math.abs(b.z-a.z),Math.abs(c.x-a.x),Math.abs(c.y-a.y),Math.abs(c.z-a.z))+(f.foldDepth??.5)*scale;
      if(!visible(a.x,a.y,a.z,r))continue;
      const pal=family(w,{lineageId:f.family}),id=p.count+segments.length+i+1;
      const thickness=f.thickness??f.mass/Math.max(.015,f.surfaceArea??f.restArea);
      const append=(u,v,t)=>{
        const x=v.x-u.x,y=v.y-u.y,z=v.z-u.z;
        const nx=y*(t.z-u.z)-z*(t.y-u.y),ny=z*(t.x-u.x)-x*(t.z-u.z),nz=x*(t.y-u.y)-y*(t.x-u.x);
        const length=Math.hypot(nx,ny,nz)||1,depth=(u.z+v.z+t.z)/3;
        const light=Math.sign(nz)*(-.46*nx-.50*ny+.60*nz)/length;
        const ink=hue(pal,depthTone(depth)-.65+1.35*light);
        // Light crosses more pigmented material at grazing incidence. A worn
        // wall transmits its actual background; it adds no invented holes.
        const opacity=-Math.expm1(-24*thickness/Math.max(.12,Math.abs(nz)/length));
        surfaces.push({u,v,t,depth,ink,id,opacity});
      };
      if(f.edgeMids&&f.center){
        const ring=[a,screen(f.edgeMids[0]),b,screen(f.edgeMids[2]),c,screen(f.edgeMids[1])],mid=screen(f.center);
        for(let j=0;j<6;j++)append(ring[j],ring[(j+1)%6],mid);
      }else append(a,b,c);
    }
    surfaces.sort((a,b)=>a.depth-b.depth);
    for(const f of surfaces)triangle(f.u,f.v,f.t,f.ink,f.id,f.opacity);
  }
  function prepareGrips(w){
    gripByCell=new Map();grainGrips=[];
    const bodies=new Map(w.animals.map(b=>[b.id,b])),parts=new Map();
    function part(body,index){
      if(!parts.has(body))parts.set(body,body.parts??bodyParts(body));
      return parts.get(body)[index];
    }
    function append(key,item){
      const set=gripByCell.get(key);if(set)set.push(item);else gripByCell.set(key,[item]);
    }
    for(const b of w.animals){
      const grip=b.crawl?.support;if(!grip?.point||!grip.normal)continue;
      const foot=part(b,grip.foot),carrier=grip.kind==='cell'?bodies.get(grip.id):null;
      const radius=carrier?part(carrier,grip.part)?.r:p.mass[grip.id]>0?p.radius[grip.id]:0;
      if(!(foot?.r>0&&radius>0)||grip.kind==='cell'&&!carrier)continue;
      const disk=.16*Math.min(foot.r,radius);
      append(b.id*32+grip.foot,{grip,sign:-1,disk});
      const support={grip,sign:1,disk};
      if(carrier)append(carrier.id*32+grip.part,support);else grainGrips.push(support);
    }
  }
  const capSides=8,capAngles=Array.from({length:capSides},(_,k)=>[Math.cos(k*TAU/capSides),Math.sin(k*TAU/capSides)]);
  function contactVertices({grip,sign,disk},c,r,g){
    const P=vec(grip.point),N=vec(grip.normal),distance=Math.hypot(P[0]-c[0],P[1]-c[1],P[2]-c[2]);
    if(Math.abs(distance-r)>.035*r+.006)return [];
    let t=Math.abs(N[1])<.9?[N[2],0,-N[0]]:[0,-N[2],N[1]];
    const length=Math.hypot(...t)||1;t=t.map(v=>v/length);
    const v=[N[1]*t[2]-N[2]*t[1],N[2]*t[0]-N[0]*t[2],N[0]*t[1]-N[1]*t[0]];
    const angle=Math.min(.76,9*disk/r),co=Math.cos(angle),si=Math.sin(angle);
    const vertices=[P];
    for(const [a,b] of capAngles){
      const u=t.map((q,i)=>q*a+v[i]*b);
      vertices.push(P.map((x,i)=>x+u[i]*disk));
      const d=u.map((q,i)=>q*si+sign*N[i]*co);
      const radius=g?r/Math.hypot(dot(d,g.e)/g.sx,dot(d,g.n)/g.sy,dot(d,g.u)/g.sz):r*.88;
      vertices.push(c.map((x,i)=>x+d[i]*radius));
    }
    return vertices;
  }
  function contactPad(item,centre,r,g,ink,id){
    const P=item.grip.point,q=project(P.x,P.y,P.z,temp);
    if(!visible(q.x,q.y,q.z,r*scale+1))return;
    const vertices=item.vertices??=contactVertices(item,centre,r,g);
    if(!vertices.length)return;
    const points=item.screen??=(vertices.map(()=>({})));
    for(let i=0;i<points.length;i++)project(...vertices[i],points[i]);
    for(let i=0;i<capSides;i++){
      const j=(i+1)%capSides,a=points[1+i*2],b=points[2+i*2],c=points[1+j*2],d=points[2+j*2];
      triangle(points[0],a,c,ink,id);triangle(a,b,d,ink,id);triangle(a,d,c,ink,id);
    }
  }
  function pose(w,b,alive){
    const parts=b.parts??bodyParts(b),centre=vec(bodyPosition(w,b)),f=bodyFrame(w,b),a=b.angle??0,co=Math.cos(a),si=Math.sin(a);
    const e=[f.ex*co+f.nx*si,f.ey*co+f.ny*si,f.ez*co+f.nz*si];
    const n=[f.nx*co-f.ex*si,f.ny*co-f.ey*si,f.nz*co-f.ez*si],u=[f.ux,f.uy,f.uz];
    const points=parts.map(p=>centre.map((v,i)=>v+e[i]*p.x+n[i]*p.y+u[i]*(p.z??0)));
    const genes=b.genes??{},elongation=genes.elongation??.5,outline=genes.outline??.5;
    // The projected dot keeps its body axes as the camera turns. Related cells
    // range from round grains to short rods; division creates actual neighbours.
    const long=.59+.33*elongation,short=.61-.28*elongation;
    return {body:b,parts,points,pal:alive?family(w,b):HUMUS,e,n,u,
      sx:long,sy:short,sz:.40+.22*outline,
      reserve:alive?saturate((b.energy??0)/(7*parts.length)):0};

  }
  function ellipse(g){
    const a=frame.map(row=>[dot(row,g.e)*g.sx,dot(row,g.n)*g.sy,dot(row,g.u)*g.sz]);
    const xx=dot(a[0],a[0]),xy=dot(a[0],a[1]),yy=dot(a[1],a[1]),xz=dot(a[0],a[2]),yz=dot(a[1],a[2]),zz=dot(a[2],a[2]);
    const det=xx*yy-xy*xy,dx=(yy*xz-xy*yz)/det,dy=(xx*yz-xy*xz)/det;
    return {ix:yy/det,iy:xx/det,cross:-xy/det,dx,dy,rz:Math.sqrt(Math.max(0,zz-dx*xz-dy*yz)),ry:Math.sqrt(yy),xx,xy,yy};
  }
  function organism(w,b,bi,cache,alive){
    let g=cache[bi];
    if(!g||g.body!==b){g=pose(w,b,alive);cache[bi]=g;}
    const life=alive?1:Math.cbrt(Math.max(.005,b.fraction??1));
    let shape=null;
    for(let k=0;k<g.parts.length;k++){
      const r=g.parts[k].r*scale*life,id=-1-bi*32-k,q=project(...g.points[k],temp);
      if(!visible(q.x,q.y,q.z,r+1))continue;
      const cx=q.x,cy=q.y,cz=q.z;
      // The entire cell uses one ink. Reserve per cell affects its brightness,
      // and the small depth term keeps cells on the back of a fold legible.
      const tone=clamp(Math.round(42+7*g.reserve+1.6*depthTone(cz)),42,56);
      const ink=alive?ramps[g.pal][tone]:hue(HUMUS,depthTone(cz));
      if(r<1.6){mark(cx,cy,cz,1,ink,id);continue;}
      shape??=ellipse(g);
      const top=Math.max(0,Math.ceil(cy-r*shape.ry)),bottom=Math.min(rows-1,Math.floor(cy+r*shape.ry));
      for(let y=top;y<=bottom;y++){
        const v=(y-cy)/r,half=Math.sqrt(Math.max(0,(1-v*v/shape.yy)/shape.ix));
        const mid=shape.xy*v/shape.yy,l=Math.max(0,Math.ceil(cx+(mid-half)*r)),h=Math.min(cols-1,Math.floor(cx+(mid+half)*r));
        for(let x=l;x<=h;x++){
          const u=(x-cx)/r,height=shape.dx*u+shape.dy*v+shape.rz*Math.sqrt(Math.max(0,1-shape.ix*u*u-2*shape.cross*u*v-shape.iy*v*v));
          write(x,y,cz+r*height,ink,id);
        }
      }
      const grips=alive&&gripByCell.get(b.id*32+k);
      if(grips)for(const item of grips)contactPad(item,g.points[k],g.parts[k].r,g,ink,id);
    }
  }
  // Test the same owner IDs that drive picking. A hidden cell stays in the
  // inspector without leaving a marker on the material occluding it.
  function visiblePart(id,q,r){
    const l=Math.max(0,Math.floor(q.x-r-1)),right=Math.min(cols-1,Math.ceil(q.x+r+1));
    const top=Math.max(0,Math.floor(q.y-r-1)),bottom=Math.min(rows-1,Math.ceil(q.y+r+1));
    for(let y=top;y<=bottom;y++)for(let x=l,at=y*cols+l;x<=right;x++,at++)if(ids[at]===id)return true;
    return false;
  }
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
    resize(width,height);scale=cssScale*ratio;reach=extents.get(w)??RADIUS;
    if(familyWorld!==w){families.clear();familyWorld=w;}
    if(rememberedWorld!==w||rememberedTime!==w.time||rememberedRevision!==w.revision){
      bodyGeometry=[];relicGeometry=[];prepareGrips(w);rememberedWorld=w;rememberedTime=w.time;rememberedRevision=w.revision;
    }
    if(p&&layer==='terrain')refreshFood(w);
    const state=[p,layer==='terrain'?foodRevision:0,p?.revision,p?.stats?.meniscusWater,scale,...frame[0],...frame[2],...focus,layer,layer==='terrain'?0:w.time];
    if(strata&&strata.every((v,i)=>v===state[i])){
      pixels.set(baseInk);depth.set(baseDepth);ids.set(baseIds);
    }else{
      pixels.fill(0xff000000);depth.fill(-Infinity);ids.fill(0);
      if(p){mineralBonds(w,layer);minerals(w,layer);}
      strata=state;baseInk.set(pixels);baseDepth.set(depth);baseIds.set(ids);
    }
    if(p){
      for(const grip of grainGrips){
        const i=grip.grip.id,c=[p.x[i],p.y[i],p.z[i]],q=project(...c,temp);
        contactPad(grip,c,p.radius[i],null,hue(fieldPalette(w,layer,p.site[i])??MATRIX,depthTone(q.z)-.8),i+1);
      }
      for(let i=0;i<w.animals.length;i++)organism(w,w.animals[i],i,bodyGeometry,true);
      for(let i=0;i<w.remains.length;i++)organism(w,w.remains[i],w.animals.length+i,relicGeometry,false);
      tissue(w);
    }
    out.putImageData(image,0,0);ctx.imageSmoothingEnabled=false;
    ctx.drawImage(raster,0,0,canvas.width,canvas.height);
    traceOverlay(w,selection?.trace);
    if(selection?.id||selection?.sourceId){
      const parts=selection.parts??bodyParts(selection),idx=clamp(selectedCell|0,0,parts.length-1);
      const point=partPosition(w,selection,idx,parts),q=project(...point);
      const i=selection.sourceId?w.remains.indexOf(selection):w.animals.indexOf(selection);
      const slot=selection.sourceId?w.animals.length+i:i;
      if(i>=0&&visiblePart(-1-slot*32-idx,q,parts[idx].r*scale))ring(q.x/ratio,q.y/ry,Math.max(7,parts[idx].r*cssScale+4));
    }
    draw.stats={raster:[cols,rows],materialTones:levels.length};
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
  draw.sectionDepth=()=>Infinity;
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
