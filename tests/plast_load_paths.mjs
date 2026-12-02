import assert from 'node:assert/strict';
import test from 'node:test';
import {connectedWalls} from '../docs/plast/load-paths.js';
const at = (x,y,z=0) => ({x,y,z});
function panel(id,ownerId,z=0,corner=at(0,0,z)) {
  const points=[corner,at(2,0,z),at(0,1,z)];
  const edges=points.map((a,i)=>({id:id*10+i,ownerId,a,b:points[(i+1)%3],radius:.05,mass:.2}));
  const face={id,ownerId,mass:.4,a:points[0],b:points[1],c:points[2],ribs:edges.map(e=>e.id)};
  return {edges,face};
}
function scene(a,b) { return {segments:[...a.edges,...b.edges],patches:[a.face,b.face],wallJunctions:[]}; }
test('identical images at different depths and duplicate coordinates provide no load path',()=>{
  const a=panel(1,10),b=panel(2,20,1),c=panel(3,10);
  assert.equal(connectedWalls(scene(a,b)).length,2);
  assert.equal(connectedWalls(scene(a,c)).length,2);
});
test('a shared material node joins two actual plates across owners and budgets stay attributable',()=>{
  const a=panel(1,1), b=panel(2,2,1,a.face.a), w=scene(a,b);
  b.face.builders=[{bodyId:7,amount:.3},{bodyId:8,amount:.1},{bodyId:77,amount:0}];
  const [g]=connectedWalls(structuredClone(w));
  assert.equal(connectedWalls(w).length,1);assert.deepEqual(g.owners,[1,2]);assert.deepEqual(g.builders,[1,2,7,8]);
  assert.ok(Math.abs(g.mass-2)<1e-10);assert.ok(Math.abs(g.area-2.5)<1e-10);
  assert.deepEqual(g.extent,[2,1,1]);assert.ok(Math.abs(g.span-Math.sqrt(6))<1e-10);assert.equal(g.edges.length,6);
});
test('a paid seam joins the two paths only while both walls and the seam are intact',()=>{
  const a=panel(1,1),b=panel(2,2,1),w=scene(a,b);
  const j={id:1,mass:.02,radius:.05,strain:.02,yieldStrain:1,edgeA:10,edgeB:20,builders:[{bodyId:9,amount:.02}]};
  w.wallJunctions.push(j);let [g]=connectedWalls(w);
  assert.equal(g.junctions[0],j);assert.ok(Math.abs(g.mass-2.02)<1e-9);assert.ok(g.builders.includes(9));
  assert.ok(Math.abs(g.center[0]-2/3)<1e-9);assert.ok(Math.abs(g.center[2]-.5)<1e-9);
  j.breakReason='strain';assert.equal(connectedWalls(w).length,2);delete j.breakReason;
  j.strain=1.1;assert.equal(connectedWalls(w).length,2);j.strain=0;
  j.edgeA=999;assert.equal(connectedWalls(w).length,2);
  j.edgeA=10;j.mass=0;assert.equal(connectedWalls(w).length,2);
});
test('interwall membrane only contributes paid area while its prerequisite seam survives',()=>{
  const a=panel(1,1),b=panel(2,2,1),w=scene(a,b);
  w.wallJunctions=[{id:3,edgeA:10,edgeB:20,mass:.02,radius:.05}];
  w.junctionMembranes=[{id:4,mass:.2,owners:[1,2],edges:[10,20],junctions:[3],
    triangles:[{a:at(0,0),b:at(1,0),c:at(0,0,1)}],builders:[{bodyId:33,amount:.2}]}];
  const [g]=connectedWalls(w);assert.equal(g.area,2.5);assert.equal(g.membranes.length,1);assert.ok(g.builders.includes(33));
  w.wallJunctions=[];assert.ok(connectedWalls(w).every(x=>!x.membranes.length&&!x.builders.includes(33)));
  assert.deepEqual(connectedWalls(null),[]);assert.deepEqual(connectedWalls({segments:a.edges}),[]);
});
