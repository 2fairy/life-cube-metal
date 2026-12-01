export const W=3200,H=1875,R=W/(2*Math.PI),NX=256,NY=128;
export const wrap=x=>((x%W)+W)%W;
export function deltaX(x){return x-W*Math.round(x/W);}
export function latitude(y){return (y/H-.5)*Math.PI;}
export function basis(x,y){
  const lon=x/R,lat=latitude(y),s=Math.sin(lon),c=Math.cos(lon),v=Math.sin(lat),u=Math.cos(lat);
  return [[c,0,-s],[-s*v,u,-c*v],[s*u,v,c*u]];
}
export function relief(x,y,phase){
  const [a,b,c]=basis(x,y)[2];
  return 13*Math.sin(5*a+phase)*Math.cos(6*b-2*c)+5*Math.sin(12*c+2*b+phase);
}
export function terrainAt(w,x,y){
  const gx=wrap(x)*NX/W,gy=Math.max(0,Math.min(NY-1,y*NY/H)),i=Math.floor(gx),j=Math.floor(gy),f=gx-i,g=gy-j;
  const at=(a,b)=>w.soil[Math.min(NY-1,b)*NX+(a%NX)];
  return (1-g)*((1-f)*at(i,j)+f*at(i+1,j))+g*((1-f)*at(i,j+1)+f*at(i+1,j+1));
}
export function sculpt(w,x,y,amount){
  const i=Math.round(wrap(x)*NX/W),j=Math.round(y*NY/H);
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    const row=j+dy;if(row<1||row>=NY-1)continue;
    const k=row*NX+(i+dx+NX)%NX;
    w.soil[k]=Math.max(-18,Math.min(18,w.soil[k]+amount/(1+dx*dx+dy*dy)));
  }
  w.soilVersion++;
}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export function viewFrame(x,y,t){
  const [east,south,up]=basis(x,y),c=Math.cos(t),s=Math.sin(t);
  return [east,south.map((n,i)=>n*c-up[i]*s),up.map((n,i)=>n*c+south[i]*s)];
}
export function project(w,p,frame,cyHeight,t){
  const u=basis(p.x,p.y)[2],r=R+relief(p.x,p.y,w.phase)+terrainAt(w,p.x,p.y);
  return {x:r*dot(u,frame[0]),y:r*dot(u,frame[1])+cyHeight*Math.sin(t),front:dot(u,frame[2])};
}
export function pick(w,x,y,frame,cyHeight,t){
  const sy=y-cyHeight*Math.sin(t),q=x*x+sy*sy;
  let r=R+32,p;
  for(let j=0;j<6;j++){
    if(q>r*r)return null;
    const z=Math.sqrt(r*r-q),u=frame[0].map((e,i)=>(e*x+frame[1][i]*sy+frame[2][i]*z)/r);
    p={x:wrap(Math.atan2(u[0],u[2])*R),y:H*(.5+Math.asin(Math.max(-1,Math.min(1,u[1])))/Math.PI)};
    r=R+relief(p.x,p.y,w.phase)+terrainAt(w,p.x,p.y);
  }
  return p;
}
