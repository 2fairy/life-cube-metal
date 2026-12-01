import {bodySize} from './morph.js';
// Orthographic presentation: x and y belong to the simulation; z is elevation.
import {W,H} from './colony.js';
import {NX,NY,deltaX,latitude} from './planet.js';
const vertex=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 center;
layout(location=3) in vec3 radius;
layout(location=4) in vec3 pigment;
layout(location=5) in float angle;
layout(location=6) in vec2 engraving;
uniform vec2 camera, pixelScale, tilt;
uniform float phase;
uniform highp int shape;
out vec3 color, surface, location;
out vec2 disk,etch;
uniform mat3 frame;
uniform sampler2D soil;
uniform float centerHeight;
vec3 radial(vec2 p){
 float a=p.x/509.29582,b=(p.y/1875.-.5)*3.14159265;
 return vec3(sin(a)*cos(b),sin(b),cos(a)*cos(b));
}
float dirt(ivec2 k){return texelFetch(soil,ivec2((k.x%256+256)%256,clamp(k.y,0,127)),0).r;}
float height(vec2 p){
 vec3 v=radial(p);vec2 uv=p/vec2(3200.,1875.)*vec2(256,128);ivec2 i=ivec2(floor(uv));vec2 f=fract(uv);
 float h=mix(mix(dirt(i),dirt(i+ivec2(1,0)),f.x),mix(dirt(i+ivec2(0,1)),dirt(i+ivec2(1,1)),f.x),f.y);
 return h+13.*sin(5.*v.x+phase)*cos(6.*v.y-2.*v.z)+5.*sin(12.*v.z+2.*v.y+phase);
}
void main(){
  disk=position.xy;etch=engraving;
  vec3 v=position*radius;
  mat2 rot=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
  v.xy=rot*v.xy;
  if(shape!=0){v.x/=max(.045,cos((center.y/1875.-.5)*3.14159));v.y*=1.171875;}
  v+=center;
  v.z+=height(shape==1||shape==3||shape==4?center.xy:v.xy);
  vec3 n=normal/radius;
  n.xy=rot*n.xy;
  if(shape==0 && normal.z>.5)n=vec3(height(v.xy)-height(v.xy+vec2(1,0)),height(v.xy)-height(v.xy+vec2(0,1)),1);
  vec3 up=radial(v.xy);
  float lon=v.x/509.29582;
  vec3 east=vec3(cos(lon),0.,-sin(lon)),south=cross(up,east);
  vec3 view=transpose(frame)*(up*(509.29582+v.z));
  surface=transpose(frame)*normalize(east*n.x+south*n.y+up*n.z);
  color=pigment;location=v;
  gl_Position=vec4(view.x*pixelScale.x,-(view.y+centerHeight*tilt.y)*pixelScale.y,-view.z/1024.,1.);

}`;
const fragment=`#version 300 es
precision highp float;
in vec3 color,surface,location;
in vec2 disk,etch;
uniform float pixelRatio, strength, simTime;
uniform highp int shape;
out vec4 outColor;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float soilNoise(vec2 p){
 vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float capsule(vec2 p,vec2 a,vec2 b,float ra,float rb){
 vec2 v=b-a;float t=clamp(dot(p-a,v)/max(dot(v,v),.0001),0.,1.);
 return length(p-a-t*v)-mix(ra,rb,t);
}
float joinGel(float a,float b,float k){
 float h=max(k-abs(a-b),0.)/k;
 return min(a,b)-h*h*k*.25;
}
void main(){
 vec3 n=normalize(surface);
 float light=clamp(dot(n,normalize(vec3(-.4,-.6,.8))),0.,1.);
 vec3 navy=vec3(.035,.076,.175);
 if(shape==0){
   float clouds=.55*soilNoise(location.xy*.006)+.30*soilNoise(location.xy*.023)+.15*soilNoise(location.xy*.11);
   outColor=vec4(mix(navy,vec3(.11,.22,.33),clouds*(.4+.65*light)),1.);return;
 }
 if(shape==2){
   outColor=vec4(mix(navy,vec3(.10,.24,.31)+color*.13,.5+.42*light),1.);return;
 }
 vec2 p=disk;float seed=color.r*61., spread=color.g;
 float wave=sin(simTime*1.35+seed);
 float d;
 if(shape==3){
   float a=atan(p.y,p.x);
   d=length(p)-(.65+.13*sin(3.*a+seed)+.08*cos(5.*a-seed));
 }else{
   // Warp a connected network of tapered veins; soft unions produce pools at junctions.
   p+=.045*vec2(sin(p.y*8.+seed+wave),sin(p.x*7.-seed+.6*wave));
   d=length(p*vec2(1.05,1.35))-(.12+.05*color.b);
   int arms=3+int(color.b*3.99);
   for(int i=0;i<6;i++){
     if(i>=arms)break;
     float f=float(i),theta=6.28318*(f+.18*sin(seed+f))/float(arms)+seed;
     vec2 u=vec2(cos(theta),sin(theta)),v=vec2(-u.y,u.x);
     float bend=sin(seed*2.+f*2.7),len=.50+.24*fract(seed*.51+f*.618)+.09*spread;
     vec2 a=u*len*.44+v*(.105*bend+.03*wave);
     vec2 b=u*len*.77-v*.12*bend,tip=u*len+v*.08*bend;
     float arm=capsule(p,vec2(0),a,.11,.057);
     arm=joinGel(arm,capsule(p,a,b,.057,.032),.06);
     arm=joinGel(arm,capsule(p,b,tip,.032,.052+.021*sin(seed+f)),.045);
     vec2 fork=b+u*.06+v*(.11+.12*spread)*(bend>0.?1.:-1.);
     arm=joinGel(arm,capsule(p,b,fork,.037,.026),.045);
     if(spread>.45 && i%2==0){
       vec2 elbow=a+v*.23;
       arm=joinGel(arm,capsule(p,a,elbow,.046,.026),.04);
       arm=joinGel(arm,capsule(p,elbow,fork,.026,.034),.04);
     }
     d=joinGel(d,arm,.09);
   }
 }
 float aa=max(.001,fwidth(d));if(d>aa*.5)discard;
 float edge=1.-smoothstep(-aa,aa,d),depth=smoothstep(0.,shape==3?.45:.11,-d);
 float veins=.55*soilNoise(p*8.+seed)+.3*soilNoise(p*23.-seed)+.15*soilNoise(p*64.);
 float pigment=clamp(veins*2.15-.62+color.b*.13,0.,1.);
 vec3 flesh=mix(vec3(.22,.38,.07),vec3(.98,.82,.075),pigment);
 flesh=mix(vec3(.82,.83,.17),flesh,depth);
 float gleam=exp(-pow((d+.022)/.015,2.))*(.5+.5*sin(p.x*9.+seed));
 flesh+=vec3(.18,.15,.035)*gleam;
 outColor=vec4(mix(navy,flesh,edge*strength),1.);

}`;
function ball(){
  const data=[];
  function vertex(i,j){
    const a=2*Math.PI*i/10,b=Math.PI*j/6-Math.PI/2;
    const v=[Math.cos(b)*Math.cos(a),Math.cos(b)*Math.sin(a),Math.sin(b)];
    data.push(...v,...v);
  }
  for(let i=0;i<10;i++)for(let j=0;j<6;j++){
    vertex(i,j);vertex(i+1,j);vertex(i,j+1);vertex(i+1,j);vertex(i+1,j+1);vertex(i,j+1);
  }
  return data;
}
function land(){
  const data=[],nx=256,ny=128;
  const vert=(x,y,z,n)=>data.push(x,y,z,...n);
  function quad(a,b,c,d,n){for(const v of [a,b,c,b,d,c])vert(...v,n);}
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const x=i*W/nx,y=j*H/ny,xx=(i+1)*W/nx,yy=(j+1)*H/ny;
    quad([x,y,0],[xx,y,0],[x,yy,0],[xx,yy,0],[0,0,1]);
  }
  return data;
}
export function volume(canvas){
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:true});
  if(!gl)return null;
  const program=gl.createProgram();
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const u=Object.fromEntries(['camera','pixelScale','tilt','phase','shape','pixelRatio','strength','simTime','soil','frame','centerHeight'].map(k=>[k,gl.getUniformLocation(program,k)]));
  const soil=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,soil);
  gl.texStorage2D(gl.TEXTURE_2D,1,gl.R32F,NX,NY);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
  let lastWorld=null,version=-1;
  const instances=gl.createBuffer();
  function mesh(data,uv=false){
    const stride=uv?32:24;
    const vao=gl.createVertexArray();gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
    for(let i=0;i<2;i++){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,3,gl.FLOAT,false,stride,i*12);}
    if(uv){gl.enableVertexAttribArray(6);gl.vertexAttribPointer(6,2,gl.FLOAT,false,stride,24);}
    gl.bindBuffer(gl.ARRAY_BUFFER,instances);
    for(let i=2;i<=5;i++){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,i===5?1:3,gl.FLOAT,false,40,(i-2)*12);gl.vertexAttribDivisor(i,1);}
    return {vao,count:data.length/(stride/4)};
  }
  const card=[];
  for(const [x,y] of [[-1,-1],[1,-1],[-1,1],[1,-1],[1,1],[-1,1]])card.push(x,y,0,0,0,1);

  const crowd=mesh(card),sphere=mesh(ball()),terrain=mesh(land()),palette=new Map();
  let buffer=new Float32Array(40000),used=0;
  function add(x,y,z,a,b,c,hex,angle=0,seed=0,spread=0,form=0){
    let rgb=palette.get(hex);
    if(hex && !rgb){const n=parseInt(hex.slice(1),16);rgb=[(n>>16)/255,((n>>8)&255)/255,(n&255)/255];palette.set(hex,rgb);}
    if(used+10>buffer.length){const next=new Float32Array(buffer.length*2);next.set(buffer);buffer=next;}
    buffer[used++]=x;buffer[used++]=y;buffer[used++]=z;buffer[used++]=a;buffer[used++]=b;buffer[used++]=c;
    buffer[used++]=rgb?rgb[0]:seed;buffer[used++]=rgb?rgb[1]:spread;buffer[used++]=rgb?rgb[2]:form;buffer[used++]=angle;
  }
  function flush(mesh,shape){
    if(!used)return;
    gl.uniform1i(u.shape,shape);gl.bindVertexArray(mesh.vao);gl.bindBuffer(gl.ARRAY_BUFFER,instances);
    gl.bufferData(gl.ARRAY_BUFFER,buffer.subarray(0,used),gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLES,0,mesh.count,used/10);used=0;
  }
  return function render(w,{cx,cy,scale,cw,ch,phase,cos,sin,follow,frame,centerHeight}){
    gl.uniform1f(u.strength,1);
    if(w!==lastWorld || w.soilVersion!==version){
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,NX,NY,gl.RED,gl.FLOAT,w.soil);lastWorld=w;version=w.soilVersion;
    }
    gl.uniformMatrix3fv(u.frame,false,frame.flat());gl.uniform1f(u.centerHeight,centerHeight);
    gl.viewport(0,0,canvas.width,canvas.height);gl.enable(gl.DEPTH_TEST);
    gl.uniform1f(u.pixelRatio,canvas.width/cw);gl.uniform1f(u.simTime,w.time);gl.clearColor(.021,.038,.090,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(u.camera,cx,cy);gl.uniform2f(u.pixelScale,2*scale/cw,2*scale/ch);
    gl.uniform2f(u.tilt,cos,sin);gl.uniform1f(u.phase,phase);
    add(0,0,0,1,1,1,'#405544');flush(terrain,0);
    const visible=(p,pad=30)=>(scale<2 || (Math.abs(deltaX(p.x-cx))*Math.cos(latitude(cy))<cw/scale+pad+120 && Math.abs(p.y-cy)<ch/scale/cos+pad+120));
    for(const p of w.water)if(visible(p,75)){
      const r=66*Math.sqrt(p.life);add(p.x,p.y,.3,r,r,.65,'#538f89');
    }
    for(const r of w.routes){
      const dx=r.b.x-r.a.x,dy=r.b.y-r.a.y,n=Math.ceil(Math.hypot(dx,dy)/9);
      for(let i=0;i<n;i++){const x=r.a.x+dx*i/n,y=r.a.y+dy*i/n;if(visible({x,y}))add(x,y,.6,2.1,1.2,.35,'#85977c',Math.atan2(dy,dx));}
    }
    for(const c of w.colonies){
      if(!visible(c,110))continue;
      add(c.x,c.y,1,6+c.stock*.12,5,3+c.stock*.12,c.color);
      for(const p of c.pits){add(p.x,p.y,.1,5,4,.65,'#273b32');add(p.x-2,p.y-2,1.1,2.9,1.8,1.4,'#be9973');}
      if(scale<.62 && c.works.length){add(c.x+3,c.y,1,10,9,3+c.works.length*.025,'#af8767');}
      else for(let i=0;i<c.works.length;i++){
        const s=c.works[i];add(s.x,s.y,1+i%3*.45,3.8,2.2,2+i%3*.45,'#bc906e',s.a+1.57);
      }
    }
    for(const r of w.regions)if(r.clay && visible(r.granary))
      add(r.granary.x,r.granary.y,1,5+r.clay*.25,4+r.clay*.18,2+r.clay*.32,'#d7b783');
    // Thin wet patches and trails conform to the relief across their footprint.
    // Ground-following shapes are drawn separately from rigid volumes below.
    if(follow)gl.uniform1f(u.strength,.22);
    flush(sphere,2);
    gl.uniform1f(u.strength,1);
    const detailed=[];
    function gel(b){
      const size=bodySize(b),m=b.morph,g=b.spread;
      const length=(4+m.segments.length*.72)*m.length*size*(1-.18*g);
      const width=(2.8+3.4*g)*m.width*size;
      const seed=((b.id*37+b.c.formOffset*11)%251)/251;
      const form=Math.min(.99,(m.segments.length+m.fin+m.jaw)/15);
      add(b.x,b.y,.85, length,width,.5,null,b.angle,seed,g,form);
    }
    for(const b of w.bodies){
      if(!visible(b))continue;
      if(b===follow)continue;
      if(scale*bodySize(b)>1.65)detailed.push(b);
      else gel(b);
    }
    if(follow)gl.uniform1f(u.strength,.36);
    flush(crowd,3);
    for(const b of detailed)gel(b);
    flush(crowd,4);
    if(follow){
      gl.uniform1f(u.strength,1);gel(follow);flush(crowd,4);
    }
  };
}
