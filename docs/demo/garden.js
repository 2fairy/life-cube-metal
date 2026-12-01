'use strict';
const canvas = document.getElementById('habitat');
const ctx = canvas.getContext('2d');
const terrain = document.createElement('canvas');
terrain.width = 120; terrain.height = 72;
const ground = terrain.getContext('2d');
const pixels = ground.createImageData(120,72);
const wet = new Float32Array(120*72), litter = new Float32Array(wet.length);
const soil = new Float32Array(wet.length);
let bodies=[], ticking=true, tick=0, last=0, cx=0.5, cy=0.5, pulse=-100;
function patch(x,y){return Math.min(119,Math.floor(x*120))+120*Math.min(71,Math.floor(y*72));}
function make(x,y,n=4){return {x,y,n,a:Math.random()*6.28,turn:Math.random()*13,open:0,root:false,energy:0,age:0};}
function restart(){
  wet.fill(0);litter.fill(0);bodies=[];tick=0;pulse=-100;
  const phase=Math.random()*6.28;
  for(let i=0;i<soil.length;i++)soil[i]=Math.sin(i%120*.083+phase)*Math.cos(Math.floor(i/120)*.075)+Math.random()*.36;
  for(let i=0;i<58;i++)bodies.push(make(i===0?.5:.03+.94*Math.random(),i===0?.5:.04+.92*Math.random(),3+Math.floor(Math.random()*5)));
  draw();
}
function pour(x,y){
  cx=x;cy=y;pulse=performance.now();
  for(let j=0;j<72;j++)for(let i=0;i<120;i++){
    const d=Math.hypot((i+.5)/120-x,((j+.5)/72-y)*.65);
    const f=Math.max(0,1-d/.13);
    const k=j*120+i;wet[k]+=(1-wet[k])*Math.sqrt(f)*.98;
  }
  draw();
}
function step(){
  tick++;for(let k=0;k<wet.length;k++){wet[k]*=.994;litter[k]*=.9998;}
  const count=bodies.length;
  for(let i=0;i<count;i++){
    const b=bodies[i],k=patch(b.x,b.y),moisture=wet[k];b.age++;
    if(!b.root && moisture>.38)b.root=true;
    if(b.root && moisture<.15)b.root=false;
    b.open+=((b.root?1:0)-b.open)*.055;
    if(!b.root){
      b.a+=.032*Math.sin(tick*.045+b.turn);
      b.x+=.0010*Math.cos(b.a);b.y+=.0014*Math.sin(b.a);
      if(b.x<.015||b.x>.985)b.a=Math.PI-b.a;
      if(b.y<.03||b.y>.97)b.a=-b.a;
      b.x=Math.min(.985,Math.max(.015,b.x));b.y=Math.min(.97,Math.max(.03,b.y));
    }else{
      b.energy+=moisture*.023;
      if(b.energy>=1 && b.n<14){b.n++;b.energy=0;}
      if(b.n>=9 && b.age>180 && bodies.length<120 && Math.random()<.008){
        b.n-=3;b.age=0;bodies.push(make(b.x,b.y,3));litter[k]+=.3;
      }
    }
  }
}
function draw(){
  const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
  const dpr=Math.min(2,window.devicePixelRatio||1);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
  ctx.setTransform(dpr,0,0,dpr,0,0);
  for(let i=0;i<wet.length;i++){
    const v=wet[i],t=soil[i],k=i*4;
    pixels.data[k]=50+12*t-27*v+8*litter[i];pixels.data[k+1]=57+8*t+38*v;pixels.data[k+2]=43+5*t+42*v;pixels.data[k+3]=255;
  }
  ground.putImageData(pixels,0,0);ctx.drawImage(terrain,0,0,w,h);
  const unit=Math.max(2.4,Math.min(w/165,h/82,5.6));
  for(const b of bodies){
    ctx.save();ctx.translate(b.x*w,b.y*h);ctx.rotate(b.a);
    for(let i=b.n-1;i>=0;i--){
      const t=i/Math.max(1,b.n-1),angle=2.4*i,r=i===0?0:Math.sqrt(i)*1.32;
      const x=unit*((.5-t)*b.n*.94*(1-b.open)+Math.cos(angle)*r*b.open);
      const y=unit*(.7*t*Math.sin(tick*.16+b.turn-5*t)*(1-b.open)+Math.sin(angle)*r*b.open);
      ctx.beginPath();ctx.ellipse(x,y,unit*(i===0?.84:.74),unit*.63,0,0,Math.PI*2);
      ctx.fillStyle='rgb('+Math.round(244-88*b.open)+','+Math.round(162+54*b.open)+','+Math.round(77+23*b.open)+')';ctx.fill();
    }
    ctx.restore();
  }
  const elapsed=performance.now()-pulse;
  if(elapsed>=0&&elapsed<850){ctx.beginPath();ctx.arc(cx*w,cy*h,(.025+.075*elapsed/850)*w,0,2*Math.PI);ctx.strokeStyle='rgba(180,240,240,'+(1-elapsed/850)+')';ctx.stroke();}
  document.getElementById('stats').textContent='Клеток: '+bodies.reduce((n,b)=>n+b.n,0)+' · Розеток: '+bodies.filter(b=>b.root).length;
}
function frame(now){if(now-last>=33){if(ticking)step();draw();last=now;}requestAnimationFrame(frame);}
function waterPointer(e){const r=canvas.getBoundingClientRect();pour((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height);}
canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);waterPointer(e);};
canvas.onpointermove=e=>{if(canvas.hasPointerCapture(e.pointerId)&&e.buttons)waterPointer(e);};
canvas.onkeydown=e=>{if(e.code==='Space'){e.preventDefault();pour(.5,.5);}};
document.getElementById('water').onclick=()=>pour(.5,.5);
document.getElementById('pause').onclick=e=>{ticking=!ticking;e.target.textContent=ticking?'Пауза':'Продолжить';};
document.getElementById('reset').onclick=restart;
restart();requestAnimationFrame(frame);
