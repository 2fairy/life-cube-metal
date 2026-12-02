import {area, cell, neighbors, size} from './surface.js?v=geodesic2';

const TAU = Math.PI * 2;

function habitatWeights(w) {
  const totalFood = w.food.reduce((sum, food) => sum + food, 0);
  // Surface area is expressed in units of one mean cell.
  const meanFood = totalFood / size;
  return Float64Array.from(w.height, (height, k) => {
    const food = Math.max(0, w.food[k]) / area[k];
    const resources = meanFood > 0 ? food / (food + meanFood) : 0;
    const elevation = height - w.sea;
    const depth = Math.max(0, -elevation);
    const relief = neighbors[k].reduce((sum, n) => sum + Math.abs(w.height[n] - height), 0) / neighbors[k].length;
    const terrain = 1 / (1 + 4 * relief + depth * 1.4 + Math.max(0, elevation) * .35);
    return .025 + (.08 + .92 * resources ** 2) * terrain;
  });
}

// Sample equal-area spherical caps. A smaller cap nested inside a larger one
// gives settlements a dense core and a thinning fringe in every direction.
export function founderSites(w, count, {RADIUS, LAT, offset, rand}) {
  if (count <= 0) return [];
  const uniform = () => ({x: rand(-Math.PI, Math.PI) * RADIUS, y: Math.asin(rand(-1, 1)) * LAT});
  function around(center, radius) {
    const fraction = Math.min(rand(0, 1), rand(0, 1));
    const cosine = 1 - fraction * (1 - Math.cos(radius));
    const distance = RADIUS * Math.sqrt(1 - cosine * cosine) / cosine;
    const angle = rand(0, TAU);
    return offset(center.x, center.y, distance * Math.cos(angle), distance * Math.sin(angle));
  }

  const weights = habitatWeights(w);
  const ceiling = weights.reduce((best, weight) => Math.max(best, weight), 0);
  const regions = Array.from({length: Math.floor(rand(16, 29))}, () => ({
    ...uniform(), radius: rand(.22, .82)
  }));
  const patches = [];
  let total = 0;
  for (const region of regions) {
    const groves = Math.floor(rand(3, 10));
    for (let i = 0; i < groves; i++) {
      const radius = region.radius * rand(.15, .95);
      // Larger patches can host more inhabitants, with independent variation
      // in abundance so equal-sized groves need not have the same density.
      total += (1 - Math.cos(radius)) * rand(.35, 1.6);
      patches.push({...around(region, region.radius), radius, cumulative: total});
    }
  }

  const sites = [];
  for(let draws=0;sites.length<count&&draws<count*1000;draws++){
    let point;
    if (rand(0, 1) < .045) {
      point = uniform();
    } else {
      const draw = rand(0, total);
      let lo = 0, hi = patches.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (patches[mid].cumulative < draw) lo = mid + 1;
        else hi = mid;
      }
      point = around(patches[lo], patches[lo].radius);
    }
    const k = cell(point.x / RADIUS, point.y / LAT);
    if (rand(0, ceiling) < weights[k]) sites.push(point);
  }
  if(sites.length<count)throw Error('Не удалось выбрать допустимые места основателей.');
  return sites;
}
