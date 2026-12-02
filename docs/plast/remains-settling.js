import {bodyFrame,bodyPosition} from './particle-world.js?v=ground-contact';
import {nearestGroundSurface} from './volume-contacts.js?v=ground-contact';

// Dead tissue keeps its last rigid pose. As the shell shrinks, its contact
// envelope shrinks too. Take bounded steps towards the nearest solid face.
export function settleRemains(world,shell,ground,dt){
  if(!(dt>0)||!shell.parts?.length)return;
  if(shell.settleScale===undefined){
    const position=bodyPosition(world,shell),frame=bodyFrame(world,shell);
    shell.crawl={position,frame};shell.contactOffset=null;shell.settleScale=1;
  }
  const pos=shell.crawl.position,f=shell.crawl.frame,co=Math.cos(shell.angle??0),si=Math.sin(shell.angle??0);
  const fraction=Math.cbrt(Math.max(.005,shell.fraction));
  const shrink=fraction/shell.settleScale;
  shell.settleScale=fraction;
  let best=null,foot=null;
  for(const part of shell.parts){
    part.x*=shrink;part.y*=shrink;
    if(part.z!==undefined)part.z*=shrink;
    const e=part.x*co-part.y*si,n=part.x*si+part.y*co,u=part.z??0;
    const c={x:pos.x+e*f.ex+n*f.nx+u*f.ux,y:pos.y+e*f.ey+n*f.ny+u*f.uy,
      z:pos.z+e*f.ez+n*f.nz+u*f.uz,r:part.r*fraction};
    // Search near the surface first; widen only for an already detached shell.
    const hit=nearestGroundSurface(ground,c,.65)??nearestGroundSurface(ground,c,3);
    if(hit&&(!best||hit.gap<best.gap)){best=hit;foot=c;}
  }
  if(!best){
    // A wide cavity can have no nearby solid face. Only then consult the
    // whole deposit. Short steps keep intermediate walls in the local query.
    foot=pos;
    best=nearestGroundSurface(ground,{...pos,r:0},Infinity);
    if(!best)return;
  }
  if(!(best.distance>1e-8))return;
  const speed=Math.min(1.7,(shell.settleSpeed??0)+1.4*dt);
  const travel=best.gap<0?Math.max(best.gap,-1.7*dt):Math.min(best.gap,speed*dt,.5);
  shell.settleSpeed=best.gap<=speed*dt?0:speed;
  const k=travel/best.distance;
  pos.x+=k*(best.x-foot.x);pos.y+=k*(best.y-foot.y);pos.z+=k*(best.z-foot.z);
  if(Math.abs(best.gap-travel)<.001)shell.k=world.particles.site[best.id];
}
