import {district,cell} from './surface.js?v=geodesic2';
import {RADIUS,LAT} from './world.js?v=geodesic2';

// A district describes an area of the map; its members are still separate bodies.
export function colonies(animals) {
  const regions = new Map();
  for (const b of animals) {
    const lon = b.x / RADIUS, lat = b.y / LAT;
    const site = b.type === 'plant' ? b.root : cell(lon, lat);
    const region = district[site], key = [region,b.type,b.ecotype,b.plantForm].join('/');
    let group = regions.get(key);
    if (!group) {
      group = {type:b.type, ecotype:b.ecotype, plantForm:b.plantForm, region, count:0, individuals:0, load:0, representative:b};
      regions.set(key, group);
    }
    group.count += b.cells;
    group.individuals++;
    group.load += b.load;
  }
  for (const g of regions.values()) {
    // Place a district sign on an actual member of the same ecotype. A centroid
    // of trees on opposite banks can fall into the middle of the water.
    g.x = g.representative.x;
    g.y = g.representative.y;
  }
  return [...regions.values()];
}
