// The first twelve indices are stable identifiers from saved particle worlds.
const legacy=[
  [135,150,25],[125,143,23],[145,155,27],[151,158,28],
  [236,68,38],[227,60,36],[242,76,39],[222,58,36],
  [156,26,192],[176,28,207],[140,25,185],[193,28,207]
];
const founderInks=[
  [242,78,79],[244,144,63],[207,196,56],[139,205,62],
  [76,210,105],[57,210,155],[45,204,205],[64,153,224],
  [100,109,232],[165,104,235],[216,83,205],[236,93,150]
];
const inks=legacy.concat(founderInks);

export function pigmentRGB(pigment,shift=0){
  const rgb=inks[pigment];
  if(!Number.isInteger(pigment)||!rgb)return null;
  if(!Number.isFinite(shift)||!shift)return [...rgb];
  const [r,g,b]=rgb,peak=Math.max(r,g,b),base=Math.min(r,g,b),chroma=peak-base;
  const h=peak===r?(g-b)/chroma:peak===g?(b-r)/chroma+2:(r-g)/chroma+4;
  const hue=(h+Math.max(-12,Math.min(12,shift))/60+6)%6,sector=Math.floor(hue),t=hue-sector;
  const rising=Math.round(base+chroma*t),falling=Math.round(peak-chroma*t);
  return [[peak,rising,base],[falling,peak,base],[base,peak,rising],
    [base,falling,peak],[rising,base,peak],[peak,base,falling]][sector];
}

// A mixed founding inoculum samples spectrally distinct strains. Separation
// applies only at settlement; established siblings never recolour each other.
export function founderPigment(body,seed,neighbours){
  const n=founderInks.length,count=new Uint16Array(n);
  for(const other of neighbours){
    const i=other.pigment-legacy.length;
    if(i>=0&&i<n)count[i]++;
  }
  const start=((seed>>>0)+body.root+Math.floor(n*body.genes.signal))%n;
  let best=start,highest=-Infinity;
  for(let k=0;k<n;k++){
    const i=(start+k)%n;
    let distance=n;
    for(let j=0;j<n;j++){
      if(!count[j])continue;
      const d=Math.abs(i-j);distance=Math.min(distance,d,n-d);
    }
    const score=distance-count[i]/(1+count[i]);
    if(score>highest){best=i;highest=score;}
  }
  return legacy.length+best;
}

// Relative allelic changes tint the whole body. Identical inheritance keeps
// the exact parental tint, and distant generations remain within one family.
export function inheritedPigmentShift(parent,child){
  const delta=key=>(child.genes?.[key]??.5)-(parent.genes?.[key]??.5);
  return Math.max(-12,Math.min(12,(parent.pigmentShift??0)+72*delta('signal')+27*delta('outline')));
}
