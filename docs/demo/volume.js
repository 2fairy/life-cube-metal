import {anatomy,bodySize} from './morph.js';
// Orthographic presentation: x and y belong to the simulation; z is elevation.
import {W,H} from './colony.js';
import {R,NX,NY,deltaX,latitude} from './planet.js';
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
uniform float pixelRatio, strength;
uniform highp int shape;
out vec4 outColor;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float soilNoise(vec2 p){
 vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
void main(){
 vec3 n=normalize(surface),light=normalize(vec3(-.5,-.6,.8));
 if(shape==3){
   float r=dot(disk,disk);if(r>1.)discard;
   n=normalize(vec3(disk.x,disk.y,sqrt(1.-r)));
 }
 float diffuse=clamp(dot(n,light),0.,1.);
 float ink=.16+.64*pow(1.-diffuse,1.35);
 vec2 grid=gl_FragCoord.xy/(3.25*pixelRatio);
 if(shape==0){
   ink=.07+.65*pow(1.-diffuse,2.)+.07*soilNoise(location.xy*.017);

 }else if(shape==4){
   // Rows follow the flared mouth, the curved neck and the inner wall.
   grid=etch;
   ink=.045+.51*pow(1.-diffuse,1.8)+.22*step(.52,etch.y/38.);
 }else if(shape==3){
   ink=.38+.56*(1.-diffuse);
 }else{
   ink+=.18*(.6-dot(color,vec3(.30,.59,.11)));
 }
 grid.x+=.5*mod(floor(grid.y),2.);
 float radius=sqrt(clamp(ink,0.,.94)/3.14159);
 float dist=length(fract(grid)-.5);
 float aa=clamp(.65*max(fwidth(dist),.03),.025,.24);
 float mark=1.-smoothstep(radius-aa,radius+aa,dist);
 if(shape==4){
   float footprint=max(length(dFdx(etch)),length(dFdy(etch)));
   mark=mix(mark,ink,smoothstep(.35,1.,footprint));
 }
 if(shape==3)mark=mix(mark,ink,.65);
 if(shape==0)mark*=.70;
 outColor=vec4(vec3(mix(.991,.045,strength*clamp(mark,0.,1.))),1.);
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
// A closed tube wall with a rolled lip. The open bore continues through the body.
function pore(sides){
  const vertices=[];
  const profile=[[-1,.61],[-.83,.77],[-.48,.88],[0,.77],[.45,.82],[.86,1],[1,.97],[1.02,.79],[.82,.73],[.39,.60],[0,.52],[-.45,.61],[-.85,.56],[-1,.46],[-1,.61]];
  function vertex(i,j){
    const [z,r]=profile[j],angle=i*2*Math.PI/sides;
    const before=profile[(j+profile.length-2)%(profile.length-1)],after=profile[(j+1)%(profile.length-1)];
    const dz=after[0]-before[0],dr=after[1]-before[1],norm=Math.hypot(dz,dr)||1;
    const x=Math.cos(angle),y=Math.sin(angle);
    // Incline the mouth outward while keeping the foot attached to the adjacent segment.
    vertices.push(x*r+.48*z,y*r,z,dz*x/norm,dz*y/norm,-dr/norm,i*54/sides,j*38/(profile.length-1));
  }
  for(let i=0;i<sides;i++)for(let j=0;j<profile.length-1;j++){
    vertex(i,j);vertex(i+1,j);vertex(i,j+1);vertex(i+1,j);vertex(i+1,j+1);vertex(i,j+1);
  }
  return vertices;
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
  const u=Object.fromEntries(['camera','pixelScale','tilt','phase','shape','pixelRatio','strength','soil','frame','centerHeight'].map(k=>[k,gl.getUniformLocation(program,k)]));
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
  const tube=mesh(pore(32),true);
  const crowd=mesh(card),sphere=mesh(ball()),terrain=mesh(land()),palette=new Map();
  let buffer=new Float32Array(40000),used=0;
  function add(x,y,z,a,b,c,hex,angle=0){
    let rgb=palette.get(hex);
    if(!rgb){const n=parseInt(hex.slice(1),16);rgb=[(n>>16)/255,((n>>8)&255)/255,(n&255)/255];palette.set(hex,rgb);}
    if(used+10>buffer.length){const next=new Float32Array(buffer.length*2);next.set(buffer);buffer=next;}
    buffer[used++]=x;buffer[used++]=y;buffer[used++]=z;buffer[used++]=a;buffer[used++]=b;buffer[used++]=c;
    buffer[used++]=rgb[0];buffer[used++]=rgb[1];buffer[used++]=rgb[2];buffer[used++]=angle;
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
    gl.uniform1f(u.pixelRatio,canvas.width/cw);gl.clearColor(.991,.991,.991,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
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
    const detailed=[],bins=new Set();
    for(const b of w.bodies){
      if(!visible(b))continue;
      const size=bodySize(b);
      const dx=(b.x-cx)*scale,dy=(b.y-cy)*scale*cos;
      const bin=Math.floor((dx+cw)/32)+Math.ceil(2*cw/32)*Math.floor((dy+ch)/32);
      if(b===follow || (!follow && scale>7) || (!follow && scale*size>1.8 && Math.abs(dx)<200 && Math.abs(dy)<150 && !bins.has(bin))){
        detailed.push(b);bins.add(bin);continue;
      }
      add(b.x,b.y,1.3*size,(2+b.morph.segments.length*.55)*b.morph.length*size,2*b.morph.width*size,1.6*size,b.root?'#c5da8e':b.morph.color,b.angle);
    }
    if(follow)gl.uniform1f(u.strength,.12);
    if(scale>7)flush(tube,4);else flush(crowd,3);
    gl.uniform1f(u.strength,1);

    const pores=[];
    for(const b of detailed){
      const co=Math.cos(b.angle),si=Math.sin(b.angle);
      const put=(x,y,z,a,d,h,col,turn=0,isPore=false)=>{
        const wx=b.x+x*co-y*si,wy=b.y+x*si+y*co;
        if(isPore)pores.push([wx,wy,z,a,d,h,col,b.angle+turn]);else add(wx,wy,z,a,d,h,col,b.angle+turn);
      };
      const size=bodySize(b);

      anatomy(b,w.time,scale,put);
    }
    flush(sphere,1);
    for(const item of pores)add(...item);
    flush(tube,4);
  };
}
