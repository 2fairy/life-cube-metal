// Fixed material coordinates for a paid wall. Each row gives two barycentric
// coordinates and a share of the sampled subface's volume. Deformation moves
// the centres with their actual subface; zoom never regenerates the grains.
const patterns=new Map();
export function wallPattern(restArea,faceId,facet){
  const n=Math.max(2,Math.min(16,Math.ceil(Math.sqrt(restArea/6)*14)));
  const seed=(Math.imul(faceId,19)+facet*7)&15,key=n*16+seed;
  if(patterns.has(key))return patterns.get(key);
  let state=(key+1)*347123;
  const rand=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const a=new Float32Array(3*n*(n+1)/2);let j=0,total=0;
  for(let row=0;row<n;row++)for(let col=0;col<n-row;col++){
    a[j++]=(row+.33+(rand()-.5)*.27)/n;
    a[j++]=(col+.33+(rand()-.5)*.27)/n;
    const weight=.65+.70*rand();a[j++]=weight;total+=weight;
  }
  for(let k=2;k<a.length;k+=3)a[k]=Math.cbrt(a[k]/total);
  patterns.set(key,a);return a;
}
