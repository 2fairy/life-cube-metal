import {extendCellSites} from './cell-growth.js';

// Body-local movement units. Rotate x/y once by b.angle into east/north.
// Geometry is independent of group membership. The world owns the shared reserve.
export function cellRadius(b) {
  if(b.particleBody){
    // Structural biomass and the cell's share of stored nutrients establish a
    // volume. A loose producer frond encloses more pore space than a grazer.
    // A visible frond is paid for as many tissue elements. A single cell
    // occupies only a fraction of the footprint of a mineral carrier.
    const density=b.type==='plant'?25+15*(b.genes.shell??.5):77.5+22.5*(b.genes.shell??.5);
    const structural=1.5, reserve=.48*Math.max(0,b.energy??0)/(b.cells??1);
    const maturity=b.generation?.78+.22*Math.min(1,(b.lifetime??0)/3):1;
    return Math.cbrt((structural+reserve)/(4*Math.PI*density/3))*maturity;
  }
  const size = b.type === 'plant' ? .49 : .16 + .09 * (b.length ?? 1);
  const maturity = b.generation ? .52 + .48 * Math.min(1, (b.lifetime ?? 0) / 3) : 1;
  return size * Math.sqrt(Math.max(.01, b.mass ?? 1)) * maturity;
}

export function attachCell(b, environment) {
  const count = (b.cells ?? 1) + 1;
  extendCellSites(b, count, environment);
  b.cells = count;
}

export function bodyParts(b) {
  const count = b.cells ?? 1, r = cellRadius(b);
  if (count === 1) return [{x: 0, y: 0, r}];
  const sites = extendCellSites(b, count);
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < count; i++) {
    cx += sites[i].x / count;
    cy += sites[i].y / count;
    cz += sites[i].z / count;
  }
  return sites.slice(0, count).map(p => ({x: (p.x - cx) * r, y: (p.y - cy) * r, z: (p.z - cz) * r, r}));
}

const origin = {x: 0, y: 0};
const anchored = b => b.type === 'plant' || b.anchored === true;
const alive = b => b.energy === undefined || b.energy > 0;

// Snapshot all contact positions before resolving. Cartesian bins cover the
// date line and both poles without special neighbours or a polar projection.
const scratch = new WeakMap();
export function solveContacts(w, dt, {move, metric, RADIUS, LAT, position, basis, onContact}) {
  if (!(dt > 0)) return;
  const bodies = w.animals;
  let cache = scratch.get(w);
  if (!cache) {
    cache = {frames: [], cells: [], hits: new Map()};
    scratch.set(w, cache);
  }
  const {frames, cells, hits} = cache;
  let used = 0;
  let maxRadius = 0;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (!alive(b)) continue;
    const lon = b.x / RADIUS, lat = b.y / LAT;
    const sl = Math.sin(lon), cl = Math.cos(lon), st = Math.sin(lat), ct = Math.cos(lat);
    const frame = frames[i] ??= {};
    frame.sl = sl; frame.cl = cl; frame.st = st; frame.ct = ct;
    if(position)position(w,b,frame);
    if(basis)basis(w,b,frame);
    frame.east = 0; frame.north = 0; frame.start = used;
    const co = Math.cos(b.angle ?? 0), si = Math.sin(b.angle ?? 0);
    const r = cellRadius(b);
    maxRadius = Math.max(maxRadius, r);
    const parts = b.cells > 1 ? bodyParts(b) : null;
    for (let part = 0; part < (parts?.length ?? 1); part++) {
      const p = parts ? parts[part] : origin;
      const e = p.x * co - p.y * si, n = p.x * si + p.y * co;
      // Same normalized tangent offset as world.move.
      const k = RADIUS / Math.sqrt(RADIUS * RADIUS + e * e + n * n);
      const sphere = cells[used++] ??= {};
      sphere.x = k * ((RADIUS * ct - n * st) * sl + e * cl);
      sphere.y = k * (RADIUS * st + n * ct);
      sphere.z = k * ((RADIUS * ct - n * st) * cl - e * sl);
      if(position){
        const depth=p.z??0;
        sphere.x=frame.x+e*cl-n*st*sl+depth*ct*sl;
        sphere.y=frame.y+n*ct+depth*st;
        sphere.z=frame.z-e*sl-n*st*cl+depth*ct*cl;
      }
      if(basis){
        const depth=p.z??0;
        sphere.x=frame.x+e*frame.ex+n*frame.nx+depth*frame.ux;
        sphere.y=frame.y+e*frame.ey+n*frame.ny+depth*frame.uy;
        sphere.z=frame.z+e*frame.ez+n*frame.nz+depth*frame.uz;
      }
      sphere.r = r; sphere.owner = i;
    }
    frame.end = used;
  }
  if (!used) return;
  const pitch = Math.max(1, 2 * maxRadius);
  let extent=RADIUS;
  if(position)for(let i=0;i<used;i++){
    const p=cells[i];extent=Math.max(extent,Math.abs(p.x),Math.abs(p.y),Math.abs(p.z));
  }
  const side=Math.ceil(2*extent/pitch)+5;
  const bin = v => Math.floor((v + extent) / pitch) + 2;
  if (!cache.heads || cache.heads.length < side ** 3) cache.heads = new Int32Array(side ** 3);
  const heads = cache.heads;
  heads.fill(0);
  function push(frame, x, y, z, amount) {
    if(basis){
      frame.east+=amount*(x*frame.ex+y*frame.ey+z*frame.ez);
      frame.north+=amount*(x*frame.nx+y*frame.ny+z*frame.nz);
      return;
    }
    frame.east += amount * (x * frame.cl - z * frame.sl);
    frame.north += amount * (y * frame.ct - (x * frame.sl + z * frame.cl) * frame.st);
  }
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i], f = frames[i];
    if (!f || !alive(a)) continue;
    hits.clear();
    for (let j = f.start; j < f.end; j++) {
      const p = cells[j], reach = p.r + maxRadius;
      const x0 = bin(p.x - reach), x1 = bin(p.x + reach);
      const y0 = bin(p.y - reach), y1 = bin(p.y + reach);
      const z0 = bin(p.z - reach), z1 = bin(p.z + reach);
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) {
        const row = side * (y + side * z);
        for (let x = x0; x <= x1; x++) {
          for (let id = heads[row + x] - 1; id >= 0; id = cells[id].next) {
            const q = cells[id], dx = p.x - q.x, dy = p.y - q.y, dz = p.z - q.z;
            const d2 = dx * dx + dy * dy + dz * dz;
            const sum = p.r + q.r;
            // A disc radius is a surface distance. Compare its spherical chord.
            if (d2 > sum * sum + 1e-12) continue;
            const limit = position ? sum : 2 * RADIUS * Math.sin(sum / (2 * RADIUS));
            if (d2 > limit * limit + 1e-12) continue;
            const d = Math.sqrt(d2), depth = Math.max(0, limit - d);
            const prev = hits.get(q.owner);
            if (!prev || depth > prev.depth) hits.set(q.owner, {dx, dy, dz, d, depth});
          }
        }
      }
    }
    for (const [other, h] of hits) {
      const b = bodies[other];
      if (!alive(a) || !alive(b)) continue;
      onContact?.(a, b, dt);
      const wa = anchored(a) ? 0 : 1 / (a.cells ?? 1), wb = anchored(b) ? 0 : 1 / (b.cells ?? 1);
      if (!(wa + wb)) continue;
      let {dx, dy, dz} = h;
      if (h.d > 1e-9) {
        dx /= h.d; dy /= h.d; dz /= h.d;
      } else {
        const t = i * 2.399963 + other * 3.883222, e = Math.cos(t), n = Math.sin(t);
        dx = e * f.cl - n * f.st * f.sl; dy = n * f.ct; dz = -e * f.sl - n * f.st * f.cl;
      }
      const amount = h.depth / (wa + wb);
      push(f, dx, dy, dz, amount * wa);
      push(frames[other], dx, dy, dz, -amount * wb);
    }
    for (let j = f.start; j < f.end; j++) {
      const p = cells[j], key = bin(p.x) + side * (bin(p.y) + side * bin(p.z));
      p.next = heads[key] - 1;
      heads[key] = j + 1;
    }
  }
  for (let i = 0; i < bodies.length; i++) {
    const f = frames[i], b = bodies[i];
    if (!f || !alive(b) || !(f.east || f.north)) continue;
    const scale = Math.min(1, .6 / Math.hypot(f.east, f.north));
    move(w, b, f.east * scale / metric(b.y), f.north * scale * LAT / RADIUS);
  }
}
