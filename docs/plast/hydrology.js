import {materialContact} from './particle-world.js';
import {points, neighbors, area, size} from './surface.js?v=geodesic2';

// Surface water is a volume. Sea water remains in world.freeWater and its
// volume determines world.sea. All terrain transfers use area-weighted volume.
export function initializeHydrology(w) {
  w.surfaceWater = new Float64Array(size);
  w.riverFlux = new Float32Array(size);
  w.riverTo = new Int32Array(size).fill(-1);
  w.riverCatchment = new Float32Array(size);
  w.riverConnected = new Uint8Array(size);
  w.riverPotential = new Float64Array(size);
  w.riverOrder = Uint16Array.from({length:size},(_,k)=>k);
  w.coreHeat = new Float32Array(size);
  w.tectonicDrift = new Float32Array(size);
  w.hydrologyClock = 0;
  w.hydrologyStats = {rain: 0, runoff: 0, erosion: 0, tectonicTransport: 0, coastalNutrients: 0};
  for (let k = 0; k < size; k++) {
    const [x, y, z] = points[k];
    w.coreHeat[k] = Math.max(0, Math.min(1,
      .5 + .27 * Math.sin(3.1 * x + 2.7 * z) * Math.cos(2.4 * y - z)
         + .17 * Math.sin(5.2 * y + 1.8 * x - 2.3 * z)));
  }
  // The deep source feeds the mantle. Heat spreads between neighbouring cells
  // while the overlying crust loses heat to the surface.
  w.deepSource = w.coreHeat.slice();
  w.mantleNext = new Float32Array(size);
}

function convection(w, dt) {
  const change = new Float64Array(size);
  let transported = 0;
  for (let k = 0; k < size; k++) {
    const [x, y, z] = points[k], heat = w.coreHeat[k];
    // Tangential convection; warmer mantle cells move relief a little faster.
    let heatSum=0,thermalContacts=0;
    for(const n of neighbors[k]){
      if(!materialContact(w.particles,k,n))continue;
      heatSum+=w.coreHeat[n];thermalContacts++;
    }
    const meanHeat=thermalContacts?heatSum/thermalContacts:heat;
    const loss = w.height[k]<w.sea ? .0017 : .0011;
    w.mantleNext[k] = heat + dt*(.003*w.deepSource[k]*(1-heat) - loss*heat + .016*(meanHeat-heat));
    const ax = .3 + .45 * heat, ay = .85 - .3 * heat, az = .2;
    const vx = ay * z - az * y, vy = az * x - ax * z, vz = ax * y - ay * x;
    let target = -1, best = 0;
    for (const n of neighbors[k]) {
      if(!materialContact(w.particles,k,n))continue;
      const p = points[n];
      const score = vx * (p[0] - x) + vy * (p[1] - y) + vz * (p[2] - z);
      if (score > best) { best = score; target = n; }
    }
    if (target < 0) continue;
    // Transport the signed relief anomaly so both continents and sea basins
    // migrate, without creating or removing substrate.
    const volume = (w.height[k] - 4.25) * area[k] * dt * .00012 * (.6 + heat);
    change[k] -= volume / area[k];
    change[target] += volume / area[target];
    transported += Math.abs(volume);
  }
  for (let k = 0; k < size; k++) {
    w.height[k] += change[k];
    w.tectonicDrift[k] += Math.abs(change[k]);
  }
  [w.coreHeat,w.mantleNext] = [w.mantleNext,w.coreHeat];
  w.hydrologyStats.tectonicTransport += transported;
}

// Allocate from the exposed fine fraction present before this runoff step.
// Water carries a bounded load to its receiving, physically touching grain.
function entrainFines(p, source, volume, head, area) {
  if (!p?.fineMass || !(head > 0 && volume > 0 && area > 0)) return 0;
  const stock = p.fineMass[source], mass = p.mass[source];
  if (!(stock > 0 && mass > 0)) return 0;
  const fine = Math.min(1, stock / mass);
  const cohesion = p.conditions?.cohesion ?? .5;
  const wet = Math.min(1, p.water[source] / (.25 * mass));
  const shear = volume / area * head;
  const yieldHead = (.003 + .018 * cohesion) * (1 - .5 * wet);
  const loose = Math.max(0, shear - yieldHead) / (shear + yieldHead);
  return Math.min(stock, mass * .06, volume * .30 * fine * loose);
}

function runoff(w, dt) {
  const water = w.surfaceWater, change = new Float64Array(size);
  const terrain = new Float64Array(size), moved = new Float64Array(size);
  const nutrients = w.food ? new Float64Array(size) : null;
  let rain = 0, runoff = 0, erosion = 0, ocean = 0;
  w.riverTo.fill(-1);
  // Most flows are clear. A nonzero entry records this interval's dry sand
  // delivered to riverTo[k]. Apply all transfers after choosing every route.
  const p=w.particles, fines=p?.fineMass?new Float64Array(size):null;
  if(fines)(w.bedload??=new Float64Array(size)).fill(0);
  let carried=0;
  for (let k = 0; k < size; k++) {
    if (w.height[k] < w.sea) {
      ocean += water[k];
      water[k] = 0;
      w.riverPotential[k] = w.sea;
      continue;
    }
    const cloud = Math.max(0, w.cloud[k]);
    const amount = Math.min(Math.max(0, w.freeWater - rain),
      area[k] * dt * .0035 * cloud * cloud);
    water[k] += amount;
    rain += amount;
    w.riverPotential[k] = w.height[k] + water[k] / area[k];
  }
  w.freeWater += ocean - rain;
  for (let k = 0; k < size; k++) {
    if (w.height[k] < w.sea || water[k] <= 0) continue;
    const level = w.riverPotential[k];
    let target = -1, lowest = level;
    for (const n of neighbors[k]) {
      if(!materialContact(w.particles,k,n))continue;
      const candidate = w.riverPotential[n];
      if (candidate < lowest - 1e-8) { lowest = candidate; target = n; }
    }
    if (target < 0) continue; // A closed depression fills until it can spill.
    const slope = level - lowest;
    const volume = water[k] * Math.min(.82, .25 + 2 * slope);
    change[k] -= volume;
    if (w.height[target] >= w.sea) change[target] += volume;
    if (w.height[target] < w.sea) w.freeWater += volume;
    if(nutrients){
      // Dissolved food follows the same water as it leaves catchments for the sea.
      const dissolved=w.food[k]*Math.min(.20,.08*volume/area[k]);
      nutrients[k]-=dissolved;nutrients[target]+=dissolved;
      if(w.height[target]<w.sea)w.hydrologyStats.coastalNutrients+=dissolved;
    }
    moved[k] = volume / dt;
    w.riverTo[k] = target;
    runoff += volume;
    // Flow cuts its present bed and deposits the same substrate downhill.
    const loose=fines?entrainFines(p,k,volume,slope,area[k]):volume*Math.min(1,slope)*.0012;
    const soil=Math.min(area[k]*Math.max(0,w.height[k]-.05),loose);
    if(fines&&soil>0){
      fines[k]-=soil;fines[target]+=soil;
      w.bedload[k]=soil;carried+=soil;
    }
    terrain[k] -= soil / area[k];
    terrain[target] += soil / area[target];
    erosion += soil;
  }
  let changed = false;
  for (let k = 0; k < size; k++) {
    water[k] += change[k];
    if(fines?.[k]){
      p.mass[k]+=fines[k];p.fineMass[k]+=fines[k];
      p.radius[k]=Math.cbrt(p.mass[k]/(4*Math.PI/3));
    }
    if(nutrients)w.food[k]+=nutrients[k];
    if (water[k] < 0 && water[k] > -1e-12) water[k] = 0;
    w.riverFlux[k] = .7 * w.riverFlux[k] + .3 * moved[k];
    if (terrain[k]) { w.height[k] += terrain[k]; changed = true; }
  }
  // Every chosen edge descends in the same pre-flow potential. Sorting that
  // potential gives a directed, acyclic catchment graph without inventing
  // streams where no water moved.
  const catchment=w.riverCatchment,connected=w.riverConnected,order=w.riverOrder;
  for(let k=0;k<size;k++){catchment[k]=w.height[k]<w.sea?0:area[k];connected[k]=0;}
  order.sort((a,b)=>w.riverPotential[b]-w.riverPotential[a]);
  for(const k of order){const to=w.riverTo[k];if(to>=0)catchment[to]+=catchment[k];}
  for(let i=size-1;i>=0;i--){
    const k=order[i],to=w.riverTo[k];
    if(to>=0)connected[k]=w.height[to]<w.sea||connected[to]?1:0;
  }
  w.hydrologyStats.rain += rain;
  w.hydrologyStats.runoff += runoff;
  w.hydrologyStats.erosion += erosion;
  w.hydrologyStats.bedload=(w.hydrologyStats.bedload??0)+carried;
  if(carried)p.revision++;
  return changed;
}

export function advanceHydrology(w, dt) {
  w.hydrologyClock += dt;
  while (w.hydrologyClock >= 1 - 1e-9) {
    w.hydrologyClock -= 1;
    convection(w, 1);
    runoff(w, 1);
    w.revision++;
  }
}
