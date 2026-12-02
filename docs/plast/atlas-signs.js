// Small hand-drawn cartographic symbols. Zoom reveals density, not larger signs.
export const SIGN_PALETTE=Object.freeze({
  crown:'#4d7045',pine:'#3f6853',grass:'#648356',reed:'#607d50',
  algae:'#397f83',kelp:'#337c78',snag:'#756a55',
  grazer:'#99753d',hunter:'#b65a3f',soil:'#806f55',
  fish:'#397e89',fishHunter:'#b65a3f',amphibian:'#65815b',
  water:'#397e89',shore:'#65815b',wave:'#478a94',remains:'#797265'
});
export const SIGN_NAMES=Object.freeze({
  crown:'Лиственное дерево',pine:'Хвойное дерево',grass:'Трава',reed:'Тростник',
  algae:'Водоросль',kelp:'Ламинария',snag:'Затопленный ствол',
  grazer:'Пасущееся животное',hunter:'Охотник',soil:'Наземная особь',
  fish:'Водная особь',fishHunter:'Водный охотник',amphibian:'Береговая особь',
  water:'Вода',shore:'Берег',wave:'Волна',remains:'Останки'
});
const ink='#263b34',paper='#f7f1df',tau=Math.PI*2;
export const plantSign=b=>({algae:'algae',kelp:'kelp',reed:'reed',snag:'snag'})[b.plantForm]??
  (b.genes.outline<.30?'grass':b.genes.outline<.63?'pine':'crown');
export function animalSign(b){
  if(b.ecotype==='aquatic')return b.hunting||b.type==='hunter'?'fishHunter':'fish';
  if(b.ecotype==='amphibious')return 'amphibian';
  return b.hunting||b.type==='hunter'?'hunter':b.type==='grazer'?'grazer':'soil';
}
const line=(ctx,...points)=>{ctx.beginPath();ctx.moveTo(points[0],points[1]);
  for(let i=2;i<points.length;i+=2)ctx.lineTo(points[i],points[i+1]);ctx.stroke();};

export function printSign(ctx,kind,x,y,scale=1,fade=1,b=null,angle=0){
  const color=SIGN_PALETTE[kind]??ink;
  const genes=b?.genes??{},long=(genes.elongation??.5),swift=(genes.agility??.5);
  const angular=(genes.outline??.5)>.54,wet=(genes.wetness??.5);
  ctx.save();ctx.translate(x,y);if(b?.type!=='plant'&&angle)ctx.rotate(angle);
  ctx.scale(scale,scale);ctx.globalAlpha*=fade;
  ctx.lineWidth=1.35;ctx.lineCap='round';ctx.lineJoin='round';
  ctx.strokeStyle=color;ctx.fillStyle=color;
  if(kind==='crown'){
    line(ctx,0,5,0,1);ctx.beginPath();ctx.arc(0,-2.5,4.7,0,tau);ctx.fill();
    ctx.strokeStyle=paper;ctx.lineWidth=.85;line(ctx,-1.7,-3.6,-.6,-4.3);
  }else if(kind==='pine'){
    line(ctx,0,5,0,2);ctx.beginPath();ctx.moveTo(0,-6.5);ctx.lineTo(4.5,2);
    ctx.lineTo(-4.5,2);ctx.closePath();ctx.fill();
    ctx.strokeStyle=paper;ctx.lineWidth=.8;line(ctx,-1.3,-1.2,0,-3.8);
  }else if(kind==='grass'){
    line(ctx,-4,4,-2,-2,0,2,1,-5);line(ctx,0,4,3,-3,4,2);
  }else if(kind==='reed'){
    line(ctx,-3,5,-2,-4);line(ctx,1,5,2,-5);line(ctx,3,5,3,-1);
    ctx.fillRect(-2.8,-6,1.5,2.4);ctx.fillRect(1.3,-7,1.5,2.4);
  }else if(kind==='algae'||kind==='kelp'){
    for(let i=-1;i<=1;i++){
      ctx.beginPath();ctx.moveTo(i*2.7,4);ctx.bezierCurveTo(i*2.7-2,1,i*2.7+2,-2,i*2.7,-5+(i%2));ctx.stroke();
    }
    if(kind==='kelp'){line(ctx,-3,-1,-5,-2);line(ctx,2,0,5,-1);}
  }else if(kind==='snag'){
    line(ctx,0,5,0,-4,-3,-6);line(ctx,0,-3,3,-5);
  }else if(kind==='fish'||kind==='fishHunter'||kind==='water'){
    const length=3.1+1.5*long;
    if(angular)line(ctx,-length,0,-1,-2.4,length,0,-1,2.4,-length,0);
    else {ctx.beginPath();ctx.ellipse(.3,0,length,2.2,0,0,tau);ctx.stroke();}
    line(ctx,-length,0,-6,-2.1,-6,2.1,-length,0);
    ctx.beginPath();ctx.arc(2,-.55,.55,0,tau);ctx.fill();
    if(wet>.62)line(ctx,-.7,-2,1,-4);
  }else if(kind==='amphibian'){
    const length=3.5+long;
    if(angular)line(ctx,-length,0,-1,-2.7,length,0,-1,2.7,-length,0);
    else {ctx.beginPath();ctx.ellipse(0,0,length,2.5,0,0,tau);ctx.stroke();}
    line(ctx,-2,-1,-4,-3);line(ctx,-2,1,-4,3);
    if(swift>.6)line(ctx,0,2,2,4);
    ctx.beginPath();ctx.arc(2,-.5,.5,0,tau);ctx.fill();
  }else if(kind==='hunter'){
    const length=3+long;
    if(angular)line(ctx,length,0,-3.8,-4,-3.8,4,length,0);
    else {ctx.beginPath();ctx.moveTo(length,0);ctx.quadraticCurveTo(-.5,-4,-3.8,-3.8);
      ctx.lineTo(-3.8,3.8);ctx.quadraticCurveTo(-.5,4,length,0);ctx.stroke();}
    line(ctx,-1,0,1,0);
  }else if(kind==='grazer'){
    const length=3.5+long;
    if(angular)line(ctx,-length,2,-2,-2.2,2,-2.2,length,2);
    else {ctx.beginPath();ctx.ellipse(0,2,length,4,0,Math.PI,0,true);ctx.stroke();}
    line(ctx,-length,2,-length,4);line(ctx,length,2,length,4);
    if(swift>.65)line(ctx,-2,4,-.3,3);
  }else if(kind==='soil'){
    const diamond=(b?.genes?.outline??0)>.55;
    if(diamond)line(ctx,0,-4.2,4,0,0,4.2,-4,0,0,-4.2);
    else ctx.strokeRect(-3.8,-3.8,7.6,7.6);
    line(ctx,-1,1,1,-1);
  }else if(kind==='wave'){
    ctx.beginPath();ctx.moveTo(-5,-1);ctx.quadraticCurveTo(-2,-3,0,-1);ctx.quadraticCurveTo(3,1,5,-1);ctx.stroke();
    line(ctx,-3,3,3,3);
  }else if(kind==='remains'){
    ctx.strokeRect(-3,-3,6,6);line(ctx,-2,-2,2,2);
  }else if(kind==='shore'){
    line(ctx,-4,4,-2,-2,0,2,2,-4,4,4);
  }
  if(b?.cells>1){
    ctx.strokeStyle=ink;ctx.lineWidth=.9;
    for(let i=0;i<Math.min(3,b.cells-1);i++)line(ctx,-2+i*2,6,-1+i*2,6);
  }
  ctx.restore();
}

export function printCell(ctx,b,p,ax,ay){
  const kind=b.sourceId?'remains':b.type==='plant'?plantSign(b):animalSign(b);
  const angle=b.type==='plant'?0:Math.atan2(ay,ax);
  printSign(ctx,kind,p.x,p.y,1,1,b,angle);
}

// Fixed brackets mark selection; the physical contact ellipse still owns picking.
export function selectionRing(ctx,x,y,r,accent='#b65a3f'){
  const d=9;ctx.save();ctx.translate(x,y);ctx.strokeStyle=paper;ctx.lineWidth=3.5;
  for(const s of [-1,1])for(const t of [-1,1])line(ctx,s*d,t*(d-3),s*d,t*d,s*(d-3),t*d);
  ctx.strokeStyle=accent;ctx.lineWidth=1.7;
  for(const s of [-1,1])for(const t of [-1,1])line(ctx,s*d,t*(d-3),s*d,t*d,s*(d-3),t*d);
  ctx.restore();
}
