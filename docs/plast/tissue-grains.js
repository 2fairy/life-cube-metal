// Fixed material coordinates inside one elastic wall facet. Equal-area
// sampling also gives each grain its finite share of the original material.
const patterns=new Map();
export function wallPattern(restArea,faceId,facet){
  const n=Math.max(2,Math.min(16,Math.ceil(Math.sqrt(restArea/6)*14)));
  const seed=(Math.imul(faceId,19)+facet*7)&31,key=n*32+seed;
  if(patterns.has(key))return patterns.get(key);
  let state=(key+1)*347123;
  function random(){state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;}
  const count=n*(n+1)/2,points=new Float32Array(3*count);
  // Best-candidate sampling avoids the rows of an aligned triangular lattice.
  // Distances are measured in the equilateral material triangle at deposition.
  for(let i=0;i<count;i++){
    let best=-1;
    for(let trial=0;trial<5;trial++){
      let u=random(),v=random();if(u+v>1){u=1-u;v=1-v;}
      let spacing=Infinity;
      for(let j=0;j<i;j++){
        const du=u-points[j*3],dv=v-points[j*3+1];
        spacing=Math.min(spacing,du*du+du*dv+dv*dv);
      }
      if(spacing>best){best=spacing;points[3*i]=u;points[3*i+1]=v;}
    }
  }
  // Integrate each material Voronoi cell with a uniform quadrature. Its
  // weight follows the amount of wall in that region, including at a margin.
  let total=0;const side=n*3;
  for(let row=0;row<side;row++)for(let col=0;col<side-row;col++){
    const u=(row+1/3)/side,v=(col+1/3)/side;
    let nearest=0,best=Infinity;
    for(let i=0;i<count;i++){
      const du=u-points[3*i],dv=v-points[3*i+1],d=du*du+du*dv+dv*dv;
      if(d<best){best=d;nearest=i;}
    }
    const weight=row+col===side-1?.5:1;points[3*nearest+2]+=weight;total+=weight;
  }
  for(let i=0;i<count;i++)points[3*i+2]=Math.cbrt(points[3*i+2]/total);
  patterns.set(key,points);return points;
}
