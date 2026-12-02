import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeHydrology, advanceHydrology} from '../docs/plast/hydrology.js';
import {neighbors,size} from '../docs/plast/surface.js?v=geodesic2';

const ball=4*Math.PI/3, from=0, to=neighbors[from][0];
function bed({fines=.4, volume=.3, depth=0}={}) {
  const pos=Float32Array.from({length:size},(_,k)=>k+40);
  pos[from]=0;pos[to]=1.8;
  const p={mass:new Float64Array(size).fill(ball),fineMass:new Float64Array(size),
    x:pos,y:new Float32Array(size),z:new Float32Array(size),radius:new Float32Array(size).fill(1),
    water:new Float64Array(size),conditions:{cohesion:.4},revision:0};
  p.fineMass[from]=fines;p.z[to]=depth;
  const w={particles:p,height:new Float64Array(size).fill(17),cloud:new Float32Array(size),sea:2,
    freeWater:0,time:1,revision:0};
  w.height[from]=8;w.height[to]=4;initializeHydrology(w);w.surfaceWater[from]=volume;
  return w;
}
test('a stream cuts and deposits the same mineral fines at its 3D outlet',()=>{
  const w=bed(),p=w.particles;advanceHydrology(w,1);
  const m=w.bedload[from];
  assert.ok(m>0);assert.equal(w.riverTo[from],to);
  assert.ok(Math.abs((ball-p.mass[from])-m)<1e-12);
  assert.ok(Math.abs((p.mass[to]-ball)-m)<1e-12);
  assert.ok(Math.abs(.4-p.fineMass[from]-m)<1e-12);assert.equal(p.fineMass[to],m);
  assert.ok(p.radius[from]<1&&p.radius[to]>1);
  assert.equal(w.hydrologyStats.bedload,m);
});
test('a dry bed, bare coarse grain and projection across a gap transport no fines',()=>{
  for(const settings of [{volume:0},{fines:0},{depth:6}]){
    const w=bed(settings);advanceHydrology(w,1);assert.equal(w.hydrologyStats.bedload,0);
    assert.equal(w.particles.mass[from],ball);assert.equal(w.particles.mass[to],ball);
  }
});
