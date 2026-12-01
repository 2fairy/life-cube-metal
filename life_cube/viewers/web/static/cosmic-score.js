export const scenes = ['Орбитальный рассвет','Двойная звезда','Лунный прилив','Хор туманности','Созвездия','Дальний маяк','Тень планеты','Кольца Сатурна','Кометный след','Новогодняя орбита'];
export const parts=[
  {kind:'lead',label:'Солист',area:-.15},
  {kind:'key',label:'Клавиши',area:-.50},
  {kind:'crystal',label:'Кристаллы',area:.62},
  {kind:'choir',label:'Хор',area:.24}
];
export const ambientDefaults = {mode:9, seed:217, seconds:60, density:52, space:69, brightness:68, motion:58, after:1,noise:48,texture:45,variation:70,weights:null,locks:[0,0,0,0]};
export function readAmbient(value) {
  const result={...ambientDefaults};
  for(const key of Object.keys(result)){
    if(key==='weights'||key==='locks')continue;
    const [min,max]=key==='after'?[0,2]:key==='mode'?[0,9]:key==='seconds'?[10,300]:key==='seed'?[1,999999]:[0,100];
    if(Number.isInteger(value?.[key]) && value[key]>=min && value[key]<=max)result[key]=value[key];
  }
  const validList=(list,count,max)=>Array.isArray(list)&&list.length===count&&list.every(v=>Number.isInteger(v)&&v>=0&&v<=max);
  if(validList(value?.weights,10,100))result.weights=value.weights.slice();
  result.locks=validList(value?.locks,4,3)?value.locks.slice():[0,0,0,0];
  return result;
}
const roots=[50,48,45,51,55,50,46,53,48,50];
const major=[[0,7,14,16,23],[-5,7,12,16,21],[-3,4,9,12,19],[-7,5,9,14,21]];
const minor=[[0,7,10,14,19],[-4,3,7,10,15],[-2,5,10,14,17],[-5,2,7,10,14]];

// Each scene supplies a lead instrument and three related scale-degree cells.
const recipes=[
  {order:[0,3,1,2],stretch:1.4,cells:[[2,4,4],[5,4,2],[4,2,0]]},
  {order:[1,0,3,2],stretch:.94,cells:[[0,2,4],[5,3,4],[2,1,0]]},
  {order:[0,1,3,2],stretch:1.15,cells:[[-3,0,2,4],[4,3,1],[2,0,-3]]},
  {order:[3,0,1,2],stretch:1.36,cells:[[0,1,3],[2,4,5],[4,2,0]]},
  {order:[2,1,0,3],stretch:.70,cells:[[0,4,2,6],[5,1,4],[6,4,2]]},
  {order:[1,0,2,3],stretch:.97,cells:[[1,3,0],[4,2],[1,0]]},
  {order:[3,1,0,2],stretch:1.48,cells:[[4,3,1],[2,0,-2],[1,-1,-3]]},
  {order:[2,1,3,0],stretch:.82,cells:[[0,4,2,4],[5,2,4],[3,1,0,1]]},
  {order:[0,2,1,3],stretch:1.12,cells:[[6,5,4],[5,3,2,1],[4,1,0]]},
  {order:[1,3,2,0],stretch:1.04,cells:[[2,3,1,0],[0,2,4],[3,1,0]]}
];
const patterns=[
  [[1.6,.8,2.1],[.85,1.8,1.1],[2.2,1.1,2.5]],
  [[.75,1.75,.65,1.4],[1.3,.55,2],[.8,1.5,2.1]],
  [[.45,.8,1.25,.65],[.55,1.15,.85],[1.3,.55,1.65]],
  [[2.2,1.5,2],[1.4,2.4,1.5],[1.8,1.55,2.5]]
];

// Two four-bar sentences in D major. Each pair is an onset in quarter notes
// and a semitone offset from the upper D. The last bar lands on the tonic.
const winterTune=[
  [[0,2],[.5,4],[1,7],[2,9]], [[0,11],[1.5,9],[2,7]],
  [[0,6],[.5,7],[1,9],[2,6]], [[0,4],[1,2]],
  [[0,2],[.5,4],[1,7],[2,12]], [[0,11],[1,9],[2,7]],
  [[0,4],[.5,6],[1,7],[2,2]], [[0,0]]
];
const winterHarmony=[[0,4,7],[7,11,14],[-1,2,6],[-5,1,4],
  [0,4,7],[7,11,14],[-5,2,7],[0,4,7]];
// Keep the opening and cadence recognisable across three orchestrations.
const waltzOnsets=[[0,.75,1.5,2.5],[0,.5,1,2],[0,.5,1.5,2]];
function winterPart(note,t,beat,bar,part,s,random){
  const arrangement=s.seed%3;
  const chord=winterHarmony[bar%8], lock=s.locks?.[part]||0;
  const phrase=lock?([0,2,4][lock-1]+bar%2):bar%8;
  if(part===1){
    const melody=winterTune[phrase];
    const onsets=melody.length===4?waltzOnsets[arrangement]:melody.map(pair=>pair[0]);
    melody.forEach(([,pitch],i)=>{
      const at=onsets[i],gap=(onsets[i+1]??3)-at;
      const octave=arrangement===2 && bar%4===1?24:12;
      note(t+at*beat,octave+pitch,beat*gap*(arrangement===0?.70:.96),.21*(i===0?1:.86),-.25,'key');
    });
  }else if(part===2 && arrangement===2 && !lock){
    note(t+.75*beat,24+chord[1],beat*.72,.094,.52,'crystal');
    note(t+2*beat,24+chord[2],beat*.85,.081,.38,'crystal');
  }else if(part===2 && (bar%2===1 || s.density>75)){
    const grace=lock===3 || (!lock && random()<s.variation/150);
    if(grace)note(t+2*beat,24+chord[1],beat*.44,.078,.52,'crystal');
    note(t+2.5*beat,24+chord[2],beat*.9,.093,.43,'crystal');
  }else if(part===0 && arrangement===0 && !lock && bar%2===0){
    note(t+.5*beat,12+chord[1],beat*1.35,.126,-.13,'lead');
    note(t+2*beat,12+chord[2],beat*.85,.11,-.06,'lead');
  }else if(part===0 && (bar%4===3 || s.density>60 && bar%2===1)){
    note(t+beat,12+chord[lock?lock-1:1],beat*1.65,.115,-.1,'lead');
  }else if(part===3 && bar%4===0){
    note(t+.15*beat,12+chord[lock?lock-1:0],beat*2.7,.07,.27,'choir');
  }
}

export function winterBeatSeconds(motion){return 60/(86+.28*motion);}

export function cosmicScore(s){
  const events=[], m=s.mode, length=s.seconds;
  let seed=s.seed+m*7919;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  function note(t,n,d,g,pan,kind,glide=0){
    if(t<length)events.push({t,hz:440*2**((roots[m]+n-69)/12),d,g,pan,kind,glide,phase:random()});
  }
  const winterBeat=winterBeatSeconds(s.motion);
  const span=m===9?3*winterBeat:[12,14,11,15,12,17,13,16,14,12][m]/(.75+.004*s.motion);
  const chords=[2,3,5,6,8].includes(m)?minor:major;
  for(let k=0;k*span<(m===9?length:length-4);k++){
    if(m===9){
      const chord=winterHarmony[k%8], t=k*span;
      note(t,chord[0]-12,span*.89,.19,0,'bass');
      chord.slice(1).forEach((n,j)=>note(t+(j+1)*winterBeat,n,winterBeat*1.5,.071,j?.38:-.38,'choir'));
      continue;
    }
    const t=k*span,[bass,...chord]=chords[k%4];
    note(t,bass-12,span*1.18,.24,0,'bass');
    chord.forEach((n,j)=>{
      if(m!==6 || j<=3-Math.abs(2-k%5))note(t+.52*j,n,span*1.29,m===3?.111:.085,[-.62,.36,-.21,.66][j],m===3||m===9?'choir':'cloud');
    });
  }
  const scale=chords===minor?[0,2,3,5,7,10,12]:[0,2,4,7,9,11,12];
  const weights=s.weights??scenes.map((_,i)=>Number(i===m));
  const sum=weights.reduce((a,b)=>a+b,0);
  if(sum===0)return events.sort((a,b)=>a.t-b.t);
  function source(draw){
    let threshold=draw*sum;
    for(let i=0;i<weights.length;i++){threshold-=weights[i];if(threshold<0)return i;}
    return m;
  }
  // Instrument cells share a scale and a clock, so fragments from different
  // scenes can answer each other without stacking ten full arrangements.
  const beat=(1.34-.005*s.density)/(.85+.002*s.motion);
  const wander=(s.variation??70)/100;
  const previous=[-1,-1,-1,-1];
  for(let bar=0,t=m===9?.08:1.65;t<length-1;bar++,t+=m===9?span:beat*6){
    for(let j=0;j<parts.length;j++){
      const scene=source(random()), recipe=recipes[scene], part=parts[j];
      if(m===9 && scene===9){winterPart(note,t,winterBeat,bar,j,s,random);continue;}
      const role=recipe.order.indexOf(j);
      if(role>0 && (bar+role)%4!==0 && random()>.16+s.density*.004+(.16*Number(role===1)))continue;
      let cell=bar%3;
      if(random()<wander)cell=(previous[j]+1+Math.floor(random()*2))%3;
      if(s.locks?.[j])cell=s.locks[j]-1;
      previous[j]=cell;
      const contour=recipe.cells[cell], rhythm=patterns[j][cell];
      let time=t+(role===0?0:(role*.8+.5*random())*beat);
      for(let i=0;i<contour.length;i++){
        const degree=contour[i]+[0,0,2,-2][j];
        const interval=scale[(degree%7+7)%7]+12*Math.floor(degree/7);
        const register=j===2?24:j===3?12:12;
        const duration=beat*rhythm[i%rhythm.length]*(j===3?2.85:j===0?1.7:1.45);
        const gain=[.18,.215,.105,.115][j]*(role===0?1:.72)*(.83+.17*random());
        note(time,register+interval,duration,gain,Math.max(-.9,Math.min(.9,part.area+.26*(random()-.5))),part.kind,scene===8&&j===0?-.029:0);
        time+=beat*rhythm[i%rhythm.length]*recipe.stretch;
      }
    }
  }
  return events.sort((a,b)=>a.t-b.t);
}
