// The same body plan drives locomotion and both renderers.
const plans = [
  ['Панцирник', '#db866e', 0.9, 1.65],
  ['Ленточник', '#e9c172', 1.8, .68],
  ['Веерник', '#89c7ae', 1.0, 1.1],
  ['Ходулочник', '#bec984', 1.2, .8],
  ['Гребневик', '#aea1d7', 1.35, 1.0],
  ['Клешневик', '#7abdd4', 1.0, 1.28]
];
const ornaments = ['усики','боковые лопасти','хвостовая вилка'];
const between=(a,b)=>a+Math.random()*(b-a);
const bounded=(n,a,b)=>Math.max(a,Math.min(b,n));
const parts=['shell','flex','fin','leg','crest','claw'];
const founders=[
  ['flex','shell','shell','flex'], ['flex','flex','flex','flex','flex','flex'],
  ['fin','flex','fin','fin'], ['leg','flex','leg','leg'],
  ['crest','crest','flex','crest'], ['claw','shell','flex','flex']
];
function inheritBody(kind,parent){
  if(!parent)return founders[kind].map(type=>({type,radius:between(.88,1.12)}));
  const segments=parent.segments.slice();
  const index=Math.floor(Math.random()*segments.length);
  const old=segments[index], roll=Math.random();
  if(roll<.23 && segments.length<14)segments.splice(index,0,{...old});
  else if(roll<.33 && segments.length>2)segments.splice(index,1);
  else if(roll<.66){
    const choices=parts.filter(type=>type!==old.type);
    segments[index]={...old,type:choices[Math.floor(Math.random()*choices.length)]};
  }else if(roll<.83)segments[index]={...old,radius:bounded(old.radius*between(.7,1.4),.45,2)};
  return segments;
}
export function morphology(family, parent){
  const kind=parent?parent.kind:(family.formOffset+family.serial)%plans.length;
  const [name,color,length,width]=plans[kind];
  const change=(old,base)=>parent?bounded(old*between(.87,1.15),base*.54,base*1.85):base*between(.82,1.2);
  let extras=parent?.extras||0;
  if(parent && Math.random()<.30)extras^=1<<Math.floor(Math.random()*3);
  const segments=inheritBody(kind,parent);
  const mass=type=>segments.reduce((n,s)=>n+(s.type===type?s.radius:0),0);
  const leg=mass('leg'),fin=mass('fin'),flex=mass('flex');
  const gait=leg>=Math.max(fin,flex)*.8?'шагает':fin>flex*.7?'гребёт лопастями':flex>segments.length*.54?'извивается':'ползёт толчками';
  return {kind,name,color,segments,gait,fin,jaw:mass('claw'),armor:mass('shell'),
    tempo:bounded(5.2+leg*.7-fin*.4-segments.length*.12,2.4,9),
    sway:bounded((flex+.3*fin)/(segments.length+leg)*.62,.04,.62),
    stride:bounded((1+.12*leg+.06*fin)/(1+.055*mass('shell')+.025*segments.length),.55,1.65),length:change(parent?.length,length),width:change(parent?.width,width),
    size:parent?bounded(parent.size*Math.exp(between(-.40,.40)),.30,3.8):between(.65,1.35),extras,
    label:[name+' · '+segments.length+' сегм. · '+gait,...ornaments.filter((_,i)=>extras & (1<<i))].join(' · ')};
}
export function bodySize(b){
  return b.morph.size*(.52+.48*b.cells/70);
}
// Local ellipsoids are specified in walking order; omit subpixel anatomy at map scale.
export function anatomy(b,time,scale,put){
  const m=b.morph,n=m.segments.length;
  const t=b.phase;
  const body=b.root?'#c5da8e':m.color,mark=b.c.color;
  function part(x,y,z,a,d,h,col,turn=0,isPore=false){
    const size=bodySize(b);
    put(x*size,y*size,z*size,a*size,d*size,h*size,col,turn,isPore);
  }
  if(scale<.65){
    part(0,0,1.4,(2+n*.42)*m.length,2.1*m.width,2,body);
    return;
  }
  for(let i=n-1;i>=0;i--){
    const segment=m.segments[i],type=segment.type;
    const f=i/Math.max(1,n-1),r=Math.sqrt(i)*2.1;
    const x=b.root?Math.cos(i*2.4)*r:3.1-i*1.95*m.length*(1+.11*Math.cos(t-i*.6));
    const y=b.root?Math.sin(i*2.4)*r:Math.sin(t-i*.85)*f*(0.5+4*m.sway);
    const lift=type==='leg'?1.8:0,z=1.65+lift+.16*Math.cos(t-i*.6);
    const width=segment.radius*m.width*(1.15+.45*Math.sin(f*Math.PI));
    part(x,y,z,2.1*m.length,width,1.65*segment.radius,body,0,true);
    if(type==='shell')part(x,y,z+.9,2.5*m.length,width*1.6,2.3*segment.radius,mark,0,true);
    if(type==='crest')part(x,y,z+1.25,1.2,.46,1.1+2*Math.sin(f*Math.PI),mark);
    if(type==='fin' || type==='leg' || ((m.extras&2) && i%2===0)){
      for(const side of [-1,1]){
        const gait=Math.sin(t+i+side)*.36;
        if(type==='leg'){
          part(x,y+side*2.8,2.3,3.8,.47,.65,mark,side*(.95+gait));
          part(x-1,y+side*4.8,1,.65,.55,1.2,body);
        }else part(x-1,y+side*(width+1.3),z,2.8,1.35,.48,mark,side*(.65+gait*.35));
      }
    }
    if(type==='claw')for(const side of [-1,1]){
      part(x+2.6,y+side*2,z,2.3,.74,.85,mark,side*.4);
      part(x+4.4,y+side*2.2,z,1.4,.58,.7,body,-side*.65);
    }
    if(i===0 && (m.extras&1))for(const side of [-1,1])part(x+3,y+side*1.6,z+.6,2.4,.32,.4,mark,side*.5);
    if(i===n-1 && (m.extras&4))for(const side of [-1,1])part(x-1.6,y+side*1.35,z,2.2,.78,.65,mark,-side*.65);
    if(i===0)part(x+.95,y-.65,z+1,.49,.42,.4,'#293631');
  }
  if(b.cargo || (b.trip && !b.trip.returning))part(5.5,0,2.2,1.9,1.5,1.7,b.cargo?'#dca279':'#b8e288');
}
