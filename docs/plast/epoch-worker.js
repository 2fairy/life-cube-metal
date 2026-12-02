import {prepareWaterView} from './water-view.js?v=alluvium-1';
import {step} from './world.js?v=alluvium-1';

let world, seen, running=false, horizon, lastProgress, needWater=false, awaitingJunction=false;
function reachedStructure(kind){
  if(!kind)return false;
  return kind==='membrane'?world.livingNetwork?.junctionMembranes?.length:world.livingNetwork?.wallJunctions?.length;
}
function postSnapshot(message){
  const water=needWater&&world.particles?prepareWaterView(world):null;
  const transfer=water?[water.vertices.buffer,water.faces.buffer,water.streams.buffer,water.poreXYZ.buffer,water.poreCarrier.buffer]:[];
  self.postMessage({...message,world,water},transfer);
}
function finish(reason,event=null){
  running=false;
  postSnapshot({reason,eventId:event?.id});
  world=null;
}
function advance(){
  if(!running)return;
  // Bound each physics step and yield to cancellation between batches.
  const start=performance.now();
  do{
    step(world,.125);
    if(reachedStructure(awaitingJunction)){finish('junction');return;}
    const latest=world.events.at(-1);
    if(latest && latest.id>seen){
      const event=world.events.find(e=>e.id>seen && e.significant);
      if(event){finish('event',event);return;}
      seen=latest.id;
    }
    if(!world.animals.length || world.time>=horizon){finish('horizon');return;}
  }while(performance.now()-start<20);
  if(performance.now()-lastProgress>400){
    self.postMessage({time:world.time});lastProgress=performance.now();
  }
  setTimeout(advance,0);
}
self.onmessage=({data})=>{
  // The interactive clock and the event scanner use separate worker instances.
  // Keep the authoritative world here across clock batches; clone only the
  // completed snapshots the observer can actually display.
  if(data.kind==='clock'){
    needWater=!!data.needWater;
    if(data.world)world=data.world;
    const began=performance.now();let ticks=0;
    do{
      step(world,.125);ticks++;
      if(reachedStructure(data.awaitingJunction))break;
    }while(ticks<data.ticks && performance.now()-began<(data.budget??120));
    postSnapshot({kind:'clock',ticks});
    return;
  }
  if('watchJunction' in data){awaitingJunction=data.watchJunction;return;}
  if(data.pause){if(running)finish('pause');return;}
  needWater=!!data.needWater;awaitingJunction=data.awaitingJunction;world=data.world;running=true;seen=world.events.at(-1)?.id??0;
  horizon=world.time+100*world.orbit.year;lastProgress=performance.now();advance();
};
