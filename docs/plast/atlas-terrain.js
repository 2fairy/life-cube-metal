import {points, neighbors, faces, size, area} from './surface.js?v=geodesic2';
import {RADIUS} from './world.js?v=geodesic2';

const layers = {terrain:0, sun:1, heat:2, cloud:3, food:4, organic:5, rivers:6, core:7};

export function terrainSheet() {
  const sheet = document.createElement('canvas');
  const gl = sheet.getContext('webgl', {alpha:false, antialias:true, depth:true});
  if (!gl) throw Error('Для объёмной карты требуется WebGL.');
  const derivatives = gl.getExtension('OES_standard_derivatives');
  const program = gl.createProgram();
  function shader(type, source) {
    const s = gl.createShader(type);
    gl.shaderSource(s, source); gl.compileShader(s);
    if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program,s);
  }
  shader(gl.VERTEX_SHADER,`
    attribute vec3 unit, data;
    attribute float field;
    uniform mat3 view;
    uniform vec2 scale;
    uniform float radius, sea;
    varying vec3 info, normal;
    varying float value;
    void main() {
      info=data; value=field;
      normal=view*unit;
      vec3 p=normal*(radius+max(sea,data.x));
      gl_Position=vec4(p.x*scale.x,-p.y*scale.y,-p.z/90.,1.);
    }`);
  shader(gl.FRAGMENT_SHADER,(derivatives?'#extension GL_OES_standard_derivatives : enable\n':'')+`
    precision highp float;
    uniform float sea, layer, px, dpr;
    varying vec3 info, normal;
    varying float value;
    void main() {
      float h=info.x-sea;
      float fw=${derivatives?'max(.00025,fwidth(h)*dpr)':'max(.00025,.25/px)'};
      vec3 paper=vec3(.960,.925,.832), ink=vec3(.245,.275,.232);
      vec3 tint;
      if (layer<.5 || (layer>5.5 && layer<6.5)) {
        float grove=smoothstep(.20,1.50,info.y);
        vec3 land=mix(paper,vec3(.64,.69,.45),grove*.72);
        land-=vec3(.025,.028,.034)*clamp(h/2.,0.,1.);
        vec3 water=mix(vec3(.794,.858,.817),vec3(.517,.706,.695),smoothstep(.0,2.4,-h));
        water=mix(water,vec3(.51,.68,.57),grove*.55);
        tint=mix(water,land,smoothstep(-fw,fw,h));
        // Two ink plates delineate concentrations of rooted living cells.
        float edge=max(.008,${derivatives?'fwidth(info.y)*dpr':'.05'});
        float groveEdge=1.-smoothstep(edge*.08,edge*1.1,abs(info.y-1.10));
        tint=mix(tint,vec3(.40,.48,.33),groveEdge*.48);
        float stepSize=h<0. ? .60 : .68;
        float dist=abs(fract(h/stepSize+.5)-.5)*stepSize;
        float contour=1.-smoothstep(.12*fw,1.10*fw,dist);
        tint=mix(tint,h<0.?vec3(.270,.445,.440):vec3(.490,.475,.350),contour*.54);
        float coast=1.-smoothstep(.28*fw,1.65*fw,abs(h));
        tint=mix(tint,ink,coast*.86);
        tint*=.96+.04*info.z;
      } else {
        vec3 low,high;
        if(layer<1.5){low=vec3(.24,.30,.43);high=vec3(.98,.80,.31);}
        else if(layer<2.5){low=vec3(.24,.51,.79);high=vec3(.92,.67,.26);}
        else if(layer<3.5){low=vec3(.26,.47,.68);high=vec3(.91,.92,.95);}
        else if(layer<4.5){low=vec3(.88,.91,.80);high=vec3(.18,.52,.38);}
        else if(layer<5.5){low=vec3(.89,.86,.73);high=vec3(.34,.25,.16);}
        else{low=vec3(.92,.87,.71);high=vec3(.62,.20,.14); }
        tint=mix(low,high,clamp(value,0.,1.));
      }
      float facing=clamp(normal.z,0.,1.);
      tint*=.83+.17*sqrt(facing);
      // Fine screen-space grain stays the size of the paper fibres at every zoom.
      float grain=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy/dpr),vec2(.06711056,.00583715))));
      gl_FragColor=vec4(tint+(grain-.5)*.021,1.);
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const uniform = key=>gl.getUniformLocation(program,key);
  const locations = Object.fromEntries(['view','scale','radius','sea','layer','px','dpr'].map(k=>[k,uniform(k)]));
  function attribute(name, width, stride, offset) {
    const a=gl.getAttribLocation(program,name);
    gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a,width,gl.FLOAT,false,stride,offset);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(points.flat()),gl.STATIC_DRAW);
  attribute('unit',3,0,0);
  const fields=gl.createBuffer(), data=new Float32Array(size*4);
  gl.bindBuffer(gl.ARRAY_BUFFER,fields); attribute('data',3,16,0); attribute('field',1,16,12);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,faces,gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);
  const roots=new Float32Array(size),blur=new Float32Array(size);
  function rebuild(w, layer) {
    roots.fill(0);
    for (const b of w.animals) if (b.type==='plant') roots[b.root]+=b.cells/area[b.root];
    for(let k=0;k<size;k++) {
      let sum=0;
      for(const n of neighbors[k]) sum+=roots[n];
      blur[k]=.45*roots[k]+.55*sum/neighbors[k].length;
    }
    let i=0;
    for(let k=0;k<size;k++) {
      let sum=0;
      for(const n of neighbors[k]) sum+=blur[n];
      data[i++]=w.height[k];
      data[i++]=.38*blur[k]+.62*sum/neighbors[k].length;
      data[i++]=w.sun[k];
      data[i++]=layer==='sun'?w.sun[k]:layer==='heat'?w.temperature[k]/36:
        layer==='cloud'?w.cloud[k]:layer==='food'?w.food[k]/8:layer==='organic'?w.detritus[k]/4:layer==='core'?w.coreHeat[k]:0;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER,fields);gl.bufferData(gl.ARRAY_BUFFER,data,gl.DYNAMIC_DRAW);
  }
  let world, previousLayer, last=-Infinity, population=-1;
  return (w,frame,scale,width,height,now,layer,dpr)=>{
    const x=Math.round(width*dpr), y=Math.round(height*dpr);
    if(sheet.width!==x||sheet.height!==y){sheet.width=x;sheet.height=y;}
    if(w!==world||previousLayer!==layer||last>now||now-last>=280||population!==w.animals.length&&w.time===0) {
      rebuild(w,layer);world=w;previousLayer=layer;last=now;population=w.animals.length;
    }
    gl.viewport(0,0,x,y);gl.clearColor(.972,.953,.900,1);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix3fv(locations.view,false,[0,1,2].flatMap(i=>frame.map(v=>v[i])));
    gl.uniform2f(locations.scale,2*scale/width,2*scale/height);
    gl.uniform1f(locations.radius,RADIUS);gl.uniform1f(locations.sea,w.sea);
    gl.uniform1f(locations.layer,layers[layer]??0);gl.uniform1f(locations.px,scale);gl.uniform1f(locations.dpr,dpr);
    gl.drawElements(gl.TRIANGLES,faces.length,gl.UNSIGNED_SHORT,0);
    return sheet;
  };
}

// Each segment joins the source cell to the downhill neighbour chosen by runoff.
export function drawRivers(ctx,w,frame,scale,width,height,zoom,layer) {
  if ((layer!=='terrain' && layer!=='rivers') || !w.riverTo || !w.riverCatchment) return;
  const detail=layer==='rivers', threshold=detail?.002:.0035+(.003/Math.max(1,zoom));
  const minimumBasin=detail?(zoom>=12?5:7):(zoom>=12?8:11);
  const xy=(k,axis)=> {
    const p=points[k], a=frame[axis];
    return (p[0]*a[0]+p[1]*a[1]+p[2]*a[2])*(RADIUS+Math.max(w.sea,w.height[k]))*scale;
  };
  ctx.save();
  ctx.translate(width/2,height/2);
  ctx.lineCap='round';
  const bands=[new Path2D(),new Path2D(),new Path2D()];
  for(let k=0;k<size;k++){
    const q=w.riverFlux[k], to=w.riverTo[k],basin=w.riverCatchment[k];
    if(q<threshold || basin<minimumBasin || !w.riverConnected[k] ||
      to<0 || w.height[k]<w.sea || xy(k,2)<=0 || xy(to,2)<=0)continue;
    const x=xy(k,0), y=xy(k,1), ex=xy(to,0), ey=xy(to,1);
    if(Math.min(x,ex)>width/2 || Math.max(x,ex)<-width/2 ||
       Math.min(y,ey)>height/2 || Math.max(y,ey)<-height/2)continue;
    const band=bands[basin>20||q>.024?2:basin>12||q>.010?1:0];
    band.moveTo(x,y);band.lineTo(ex,ey);
  }
  ctx.strokeStyle=detail?'#17667e':'#367c87';
  ctx.globalAlpha=detail?.95:.8;
  for(let i=0;i<bands.length;i++){
    ctx.lineWidth=(detail?1.05:.75)*(1+i*.7)*Math.min(2.2,Math.max(1,Math.sqrt(zoom/4)));
    ctx.stroke(bands[i]);
  }
  ctx.restore();
}
