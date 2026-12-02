// A physical carrier is a parcel of fines and coarse mineral. At a bonded
// solid contact a finite part of each carrier's fines forms a shared grain.
// The carrier retains its total inertial mass and broad-phase collision radius.
const sphereVolume = 4 * Math.PI / 3;
export function soilContactGrains(p) {
  const count = p.used ?? p.count, paid = new Float64Array(count);
  const a = [], b = [], volumes = [], strengths = new Float32Array(count);
  function contact(i, j) {
    if (i < 0 || j < 0 || i === j || !p.bound[i] || !p.bound[j]) return;
    const r = Math.min(p.radius[i], p.radius[j]);
    if (!(r > 0 && p.mass[i] > 0 && p.mass[j] > 0)) return;
    const gap = Math.hypot(p.x[i]-p.x[j],p.y[i]-p.y[j],p.z[i]-p.z[j])-p.radius[i]-p.radius[j];
    if (gap > r * .006) return;
    const compressed = Math.min(1, Math.max(0, -gap / r));
    const wet = Math.min(1, (p.water[i]/p.mass[i]+p.water[j]/p.mass[j])*4);
    const strength = (.25+.75*(p.conditions?.cohesion??.5))*(.45+.35*wet+.2*compressed);
    a.push(i); b.push(j); volumes.push(strength);
    strengths[i] += strength; strengths[j] += strength;
  }
  for (let i=0;i<count;i++) if (p.bond[i]>=0) contact(i,p.bond[i]);
  for (const [i,j] of p.crossBonds??[]) {
    if (p.bond[i]!==j && p.bond[j]!==i) contact(i,j);
  }
  for (let e=0;e<a.length;e++) {
    const i=a[e], j=b[e], strength=volumes[e];
    const share=k=>Math.min(p.mass[k],p.fineMass?.[k]??0)*.26*strength/Math.max(1,strengths[k]);
    const v=Math.min(share(i),share(j));
    paid[i]+=v; paid[j]+=v; volumes[e]=2*v;
  }
  return {a,b,volumes,paid};
}

// A tile of touching, rounded micrograins. Each sample has a stable pigment
// and a surface relief from its actual position in the nearest grain. The
// parcel shader samples this in three dimensions when the observer rotates.
const wrap=x=>x&31;
function random(i) {
  let n=Math.imul(i^0x5e931,0x27d4eb2d);
  n=Math.imul(n^(n>>>15),0x85ebca6b);
  return ((n^(n>>>16))>>>0)/4294967296;
}
export function soilGrainField() {
  const count=32**3, nearest=new Float32Array(count).fill(Infinity);
  const pigment=new Uint8Array(count), relief=new Uint8Array(count);
  for(let k=0;k<8;k++)for(let j=0;j<8;j++)for(let i=0;i<8;i++){
    const seed=13*(i+8*j+64*k);
    const x=4*i+1+2*random(seed),y=4*j+1+2*random(seed+1),z=4*k+1+2*random(seed+2);
    const r=2.2+.65*random(seed+3),tone=Math.floor(256*random(seed+4));
    for(let iz=Math.floor(z)-5;iz<=z+5;iz++)for(let iy=Math.floor(y)-5;iy<=y+5;iy++){
      for(let ix=Math.floor(x)-5;ix<=x+5;ix++){
        const dx=ix-x,dy=iy-y,dz=iz-z,score=(dx*dx+dy*dy+dz*dz)/(r*r);
        const at=wrap(ix)+32*wrap(iy)+1024*wrap(iz);
        if(score>=nearest[at])continue;
        nearest[at]=score;pigment[at]=tone;
        relief[at]=Math.round(255*Math.max(0,1-Math.sqrt(score)));
      }
    }
  }
  return {pigment,relief};
}
export function soilCoreRadius(p,grain,paid){
  return p.radius[grain]*Math.cbrt(Math.max(0,1-paid[grain]/p.mass[grain]));
}
export function soilNeckRadius(volume) {return Math.cbrt(volume/sphereVolume);}

// Fill the surface depression between the two remaining cores. The material
// occupies a circular collar only outside their union. Integrating each
// spherical cap gives the added volume without counting solid already there.
export function soilCollar(distance, left, right, volume) {
  if (!(volume > 0 && left > 0 && right > 0 && distance > Math.abs(left-right))) return null;
  const gap = Math.max(0,distance-left-right);
  const seam = .5*(distance+(left-right)*(left+right)/distance);
  if (gap===0 && (seam<=0 || seam>=distance)) return null;
  const endLeft = Math.min(left,seam), endRight = Math.min(right,distance-seam);
  let lo=Math.sqrt(Math.max(0,left*left-endLeft*endLeft)),hi=Math.min(left,right);
  function added(r) {
    const a=Math.sqrt(Math.max(0,left*left-r*r)),b=Math.sqrt(Math.max(0,right*right-r*r));
    const l=endLeft-a,h=endRight-b;
    return Math.PI*(gap*r*r+l*l*(a+l/3)+h*h*(b+h/3));
  }
  if (added(hi)<volume) return null;
  for (let i=0;i<15;i++) {
    const r=(lo+hi)*.5;
    if (added(r)<volume) lo=r; else hi=r;
  }
  const radius=(lo+hi)*.5;
  return {radius,from:Math.sqrt(Math.max(0,left*left-radius*radius)),
    to:distance-Math.sqrt(Math.max(0,right*right-radius*radius))};
}
