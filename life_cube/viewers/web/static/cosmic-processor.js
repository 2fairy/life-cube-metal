import {cosmicScore,readAmbient} from './cosmic-score.js';

const size=2048, mask=size-1;
const noiseBusGain=0.16; // Keep broadband texture behind the pitched voices, including in saved mixes.
const sine=Float32Array.from({length:size},(_,i)=>Math.sin(i/size*Math.PI*2));
function wave(phase){return sine[Math.floor(phase)&mask];}
const shapeTimes=[0,.15,.29,.34,.47,.61,.77,.88,1];
const shapeLevels=[.28,.6,.40,.22,1,.65,1.08,.70,.32];
function swell(t){
  let i=1;
  while(i<shapeTimes.length-1 && t>shapeTimes[i])i++;
  return shapeLevels[i-1]+(shapeLevels[i]-shapeLevels[i-1])*(t-shapeTimes[i-1])/(shapeTimes[i]-shapeTimes[i-1]);
}
const groupFor={bass:0,choir:1,cloud:1,lead:1,key:2,crystal:2};
const lampFor={bass:'drone',choir:'bowl',cloud:'bowl',lead:'rod',key:'pin',crystal:'pin'};

class CosmicProcessor extends AudioWorkletProcessor{
  constructor(options){
    super();
    const o=options.processorOptions;
    this.s=readAmbient(o.settings.cosmic);
    this.exporting=!!o.export;this.stem=o.stem??'mix';this.quad=!!o.quad||this.stem==='quad';
    this.frame=Math.round((o.offset??0)*sampleRate);
    this.wetL=new Float32Array(128);this.wetR=new Float32Array(128);
    this.notes=[];this.tables=new Map();this.loud=new Float64Array(4);
    this.space=this.s.space/100;this.bright=this.s.brightness/100;
    this.noise=this.s.noise/100;this.texture=this.s.texture/100;
    this.noiseState=this.s.seed;this.low=new Float64Array(2);this.mid=new Float64Array(2);
    this.dust=new Float64Array(2);
    this.lines=[.0593,.0731,.0893,.1079].map(time=>({buf:new Float32Array(Math.round(sampleRate*time)),i:0,damp:0}));
    this.rebuild(false);
    this.port.onmessage=({data})=>{
      if(data.stop)this.stopped=true;
      if(data.quad!==undefined)this.quad=data.quad;
      if(data.spatial)this.spatial=data.spatial;
      if(data.settings?.cosmic){
        const previous=this.s;
        this.s=readAmbient(data.settings.cosmic);
        if(previous.seed!==this.s.seed)this.noiseState=this.s.seed;
        const changedList=key=>(previous[key]??[]).join()!==(this.s[key]??[]).join();
        if(['mode','seconds','seed','motion','density','variation'].some(k=>previous[k]!==this.s[k])||changedList('weights')||changedList('locks')){
          this.rebuild(!data.transition && previous.mode!==this.s.mode,data.transition?1.8:.06);
        }
      }
    };
  }
  rebuild(restart,fade=.06){
    if(restart)this.frame=0;
    this.frame%=this.s.seconds*sampleRate;
    this.events=cosmicScore(this.s);this.index=0;
    for(const n of this.notes)if(n.release===null){n.release=fade;n.releaseSpan=fade;}
    this.fadeStart=fade>.06?this.frame:null;this.fadeSpan=fade;
    const time=this.frame/sampleRate;
    while(this.index<this.events.length && this.events[this.index].t<time){
      const event=this.events[this.index++];
      if(event.t+event.d>time)this.add(event,time-event.t,false);
    }
  }
  table(e){
    const key=e.kind+Math.round(e.hz);
    if(this.tables.has(key))return this.tables.get(key);
    const table=new Float32Array(size);
    for(let h=2;h<=Math.min(21,Math.floor(6000/e.hz));h++){
      const hz=h*e.hz;
      const weight=(Math.exp(-(((hz-780)/255)**2))+.56*Math.exp(-(((hz-1420)/360)**2)))*1.55/h;
      for(let i=0;i<size;i++)table[i]+=weight*wave(i*h);
    }
    this.tables.set(key,table);return table;
  }
  add(e,age,notify,index=0){
    const far=e.kind==='cloud'||e.kind==='choir', struck=e.kind==='key'||e.kind==='crystal';
    const group=groupFor[e.kind];
    const fadeProgress=this.fadeStart===null?1:Math.min(1,(this.frame+index-this.fadeStart)/(sampleRate*this.fadeSpan));
    this.notes.push({...e,age,far,struck,group,send:far?1.45:e.kind==='bass'?.07:struck?.36:.52,
      table:far?this.table(e):null,phase0:e.phase*size,release:null,entry:age>0?0:fadeProgress,entrySpan:this.fadeSpan});
    if(notify&&!this.exporting)this.port.postMessage({strike:true,group,type:lampFor[e.kind],hz:e.hz,level:e.g,
      duration:Math.min(e.d,8),seed:this.s.seed,pan:e.pan,audioTime:currentTime+index/sampleRate});
  }
  process(inputs,outputs){
    if(this.stopped)return false;
    const channels=outputs[0],count=channels[0].length,rate=sampleRate;
    const span=this.s.seconds*rate;
    const start=this.frame/rate;
    // Controls and forest placement glide between audio blocks.
    const blend=1-Math.exp(-count/(rate*.065));
    this.space+=(this.s.space/100-this.space)*blend;
    this.bright+=(this.s.brightness/100-this.bright)*blend;
    if(this.spatial){
      this.gains??=new Float32Array(this.spatial);
      for(let i=0;i<this.gains.length;i++)this.gains[i]+=(this.spatial[i]-this.gains[i])*blend;
    }
    const groupGains=this.gains;
    const notes=this.notes,level=this.loud;
    const mean=swell(Math.min(1,start/this.s.seconds));
    if(this.wetL.length!==count){this.wetL=new Float32Array(count);this.wetR=new Float32Array(count);}
    const wetL=this.wetL,wetR=this.wetR;wetL.fill(0);wetR.fill(0);
    while(this.index<this.events.length && this.events[this.index].t<(this.frame+count)/rate){
      const e=this.events[this.index++],delay=Math.max(0,Math.round((e.t-start)*rate));
      this.add(e,-delay/rate,true,delay);
    }
    for(let v=notes.length-1;v>=0;v--){
      const n=notes[v], offset=Math.max(0,Math.round(-n.age*rate));
      const age=Math.max(0,n.age), center=age+count/(2*rate),kind=n.kind;
      const pan=Math.max(-.95,Math.min(.95,n.pan+(n.glide?1.3*center/n.d-.65:n.far?.10*Math.sin(center*.22+n.t):0)));
      const gl=Math.sqrt((1-pan)*.5),gr=Math.sqrt((1+pan)*.5);
      const group=n.group;
      const dry=this.stem==='mix'||this.stem==='quad'||this.stem===['bass','voices','keys'][group];
      for(let ch=0;ch<4;ch++){
        const side=ch%2===0?gl:gr;
        const placed=this.quad?groupGains?.[6+group*4+ch]:groupGains?.[2*group+ch];
        level[ch]=dry?side*(placed==null?(ch<2?1:.32):.38+.62*placed)*(n.far?.64:1):0;
      }
      const attack=Math.min(n.d*.35,n.far?3.2:.85);
      const localLevel=n.g*(n.far?mean*1.22:kind==='bass'?mean*.82:.74+.36*mean);
      let phase=age*n.hz*size*(1+n.glide*age/(2*n.d)),step=n.hz*size/rate*(1+n.glide*center/n.d);
      const wobble=75*Math.sin(center*(.85+.015*this.s.motion)+n.phase*6.28);
      const bright=this.bright, attackColor=Math.exp(-center/.45), upperDecay=Math.exp(-center/1.1);
      let keyDecay=Math.exp(-age/(n.d*.21));
      const decayStep=Math.exp(-1/(rate*n.d*.21));
      for(let i=offset;i<count;i++){
        const t=age+(i-offset)/rate;
        if(t>=n.d)break;
        let signal,env;
        if(n.struck){
          env=Math.min(1,t/.016)*keyDecay;keyDecay*=decayStep;
          signal=wave(phase)+bright*(.34*wave(phase*2)+.18*wave(phase*(kind==='crystal'?2.71:3.997)))*upperDecay
            +bright*attackColor*(.26*wave(phase*3.01)+.17*wave(phase*5.43)+.09*wave(phase*7.13));
        }else{
          env=wave(512*Math.min(1,t/attack))**2*wave(512*Math.min(1,(n.d-t)/(n.d*.38)))**2;
          const p=phase+wobble;
          signal=.55*wave(p)+.28*wave(phase*1.0014+n.phase0)+.17*wave(phase*.9989);
          signal+=bright*(.24*wave(2*p)+.12*wave(3*p));
          if(n.far)signal+=bright*(.56*n.table[Math.floor(phase*1.0019+wobble)&mask]+.44*n.table[Math.floor(p)&mask]);
        }
        n.entry=Math.min(1,n.entry+1/(rate*n.entrySpan));
        if(n.release!==null)n.release=Math.max(0,n.release-1/rate);
        const mono=signal*env*localLevel*n.entry*(n.release===null?1:n.release/n.releaseSpan);
        channels[0][i]+=mono*level[0];channels[1][i]+=mono*level[1];
        if(this.quad && channels[3]){channels[2][i]+=mono*level[2];channels[3][i]+=mono*level[3];}
        if(this.stem==='mix'||this.stem==='quad'||this.stem==='room'){
          wetL[i]+=mono*n.send*gl;wetR[i]+=mono*n.send*gr;
        }
        phase+=step;
      }
      n.age+=count/rate;
      if(n.age>=n.d || n.release===0)notes.splice(v,1);
    }
    this.noise+=(this.s.noise/100-this.noise)*blend;
    this.texture+=(this.s.texture/100-this.texture)*blend;
    const wind=.47+.27*Math.sin(start*.37+this.s.mode)+.22*Math.sin(start*.79+this.s.seed);
    const lowPole=1-Math.exp(-2*Math.PI*(170+140*wind)/rate);
    const midPole=1-Math.exp(-2*Math.PI*(950+2800*this.texture+350*wind)/rate);
    const dustDecay=Math.exp(-1/(rate*.009));
    const noiseBus=['mix','quad','noise'].includes(this.stem);
    const lines=this.lines;
    for(let i=0;i<count;i++){
      if(noiseBus){
        for(let side=0;side<2;side++){
          this.noiseState=(Math.imul(this.noiseState,1664525)+1013904223)>>>0;
          const white=this.noiseState/2147483648-1;
          this.low[side]+=(white-this.low[side])*lowPole;
          this.mid[side]+=(white-this.mid[side])*midPole;
          this.dust[side]*=dustDecay;
          if(Math.abs(white)>1-(3+22*this.texture)/rate)this.dust[side]=white;
          const air=this.low[side]*.85+(this.mid[side]-this.low[side])*(.10+.35*this.texture);
          const grit=this.dust[side]*(this.mid[side]-white)*.17*this.texture;
          const noise=noiseBusGain*this.noise*(air*(.24+.52*wind)+grit);
          channels[side][i]+=noise;
          if(this.quad&&channels[side+2])channels[side+2][i]+=noise*.45;
        }
      }
      let total=0;
      for(const line of lines){line.damp+=.55*(line.buf[line.i]-line.damp);total+=line.damp;}
      const leftTail=lines[0].damp+lines[2].damp,rightTail=lines[1].damp+lines[3].damp;
      for(let j=0;j<4;j++){
        const line=lines[j];
        line.buf[line.i]=(j%2?wetR[i]:wetL[i])*.53+(total*.5-line.damp)*(.66+.19*this.space);
        line.i=(line.i+1)%line.buf.length;
      }
      const fade=Math.min(1,(this.frame+i)/(rate*.05),Math.max(0,(span-this.frame-i)/(rate*Math.min(4,this.s.seconds/4))));
      for(let ch=0;ch<channels.length;ch++){
        if(ch<2 || this.quad)channels[ch][i]=Math.tanh(1.7*(channels[ch][i]+(ch%2?rightTail:leftTail)*this.space*.46))*fade*.30;
      }
    }
    this.frame+=count;
    if(this.frame>=span){
      if(this.exporting)return false;
      this.notes.length=0;this.frame%=span;this.index=0;this.fadeStart=null;
      if(this.s.after)this.port.postMessage({cycle:true,mode:this.s.mode,seed:this.s.seed});
    }
    return true;
  }
}
registerProcessor('cosmic-field',CosmicProcessor);
