// Nearest-neighbour displacements of a close-packed lattice. Each bond spans
// two radii. Keeping the same axes across divisions permits multiple contacts.
const bonds = [[2, 0, 0], [-2, 0, 0], [0, 2, 0], [0, -2, 0]];
for (const x of [1, -1]) for (const y of [1, -1]) for (const sign of [1, -1]) {
  bonds.push([x, y, sign * Math.SQRT2]);
}

const clamp = value => Math.max(0, Math.min(1, value));
const tolerance = 1e-8;

function nextSite(sites, genes, side, environment) {
  const elongation = clamp(genes.elongation ?? .5);
  const adhesion = clamp(genes.adhesion ?? .5);
  const packing = adhesion + clamp(environment.crowding ?? 0);
  const resource = environment.resourceDirection ?? {};
  const gx = resource.x ?? 0, gy = resource.y ?? 0, gz = resource.z ?? 0;
  const gradient = Math.hypot(gx, gy, gz);
  let best, highest = -Infinity;

  for (let parent = 0; parent < sites.length; parent++) {
    const p = sites[parent], prev = sites[p.parent];
    const ax = prev ? p.x - prev.x : 1;
    const ay = prev ? p.y - prev.y : side * (1 - elongation);
    const az = prev ? p.z - prev.z : .65 * (1 - elongation);
    const axisLength = Math.hypot(ax, ay, az) || 1;
    for (const [dx, dy, dz] of bonds) {
      const x = p.x + dx, y = p.y + dy, z = p.z + dz;
      let contacts = 0, blocked = false;
      for (let i = 0; i < sites.length; i++) {
        if (i === parent) continue;
        const q = sites[i];
        const d2 = (q.x - x) ** 2 + (q.y - y) ** 2 + (q.z - z) ** 2;
        if (d2 < 4 - tolerance) { blocked = true; break; }
        if (d2 <= 4 + tolerance) contacts++;
      }
      if (blocked) continue;
      const alignment = (dx * ax + dy * ay + dz * az) / (2 * axisLength);
      const towardResource = gradient ? (x * gx + y * gy + z * gz) / gradient : 0;
      // Tip extension increases axial reach. Adhesion and crowding favour
      // exposed pockets where a single new sphere can touch several cells.
      const score = 2 * elongation * alignment + .48 * elongation * x
        + packing * contacts + .32 * (1 - elongation) * (dy * side + dz)
        + 1.8 * towardResource;
      if (score > highest) {
        highest = score;
        best = {x, y, z, parent};
      }
    }
  }
  return best;
}

// count is the world's paid target, including the founding cell. Coordinates
// are body-local (z is outward); resourceDirection uses the same axes.
// crowding is a local occupied fraction [0,1]. No world RNG is consumed.
export function extendCellSites(b, count, environment = {}) {
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Invalid cell count');
  if (count === 0) return [];
  const sites = b.cellSites ??= [];
  if (!sites.length) sites.push({x: 0, y: 0, z: 0, parent: -1});
  for (let i = 0; i < Math.min(count, sites.length); i++) sites[i].z ??= 0;
  while (sites.length < count) {
    sites.push(nextSite(sites, b.genes ?? {}, b.budSide < 0 ? -1 : 1, environment));
  }
  return sites.length === count ? sites : sites.slice(0, count);
}
