import {traceTransfer} from './material-trace.js';

// The caller has just solved capillary contact. Each positive neck volume is
// the water shared locally by these two grains. The basal food inventory
// includes sorbed nutrients, so concentration uses the wet carrier mass.
export function diffusePoreFood(w, dt) {
  const p = w.particles, graph = p.menisci;
  if (!graph || !(dt > 0) || !w.food) return 0;
  let moved = 0;
  for (let e = 0; e < graph.count; e++) {
    const volume = graph.volume[e];
    if (!(volume > 0)) continue;
    const a = graph.a[e], b = graph.b[e];
    if (a >= p.substrateCount || b >= p.substrateCount) continue;
    if (w.height[a] < w.sea && w.height[b] < w.sea) continue;
    const ma = p.mass[a] + p.water[a], mb = p.mass[b] + p.water[b];
    if (!(ma > 0 && mb > 0)) continue;
    const gradient = w.food[a] / ma - w.food[b] / mb;
    if (!gradient) continue;
    const distance = Math.hypot(p.x[a] - p.x[b], p.y[a] - p.y[b], p.z[a] - p.z[b]);
    // Cross-section scales with neck volume to the power 2/3. Limit a single
    // exchange at equal concentration so long steps cannot reverse a gradient.
    const conductance = .55 * volume ** (2 / 3) / Math.max(.05, distance);
    const flux = gradient * Math.min(dt * conductance, ma * mb / (ma + mb));
    if (w.materialTrace) {
      const from = flux > 0 ? a : b, to = flux > 0 ? b : a;
      traceTransfer(w, 'food:' + from, 'food:' + to, Math.abs(flux), w.food[from], 'pore_diffusion', to);
    }
    w.food[a] -= flux;
    w.food[b] += flux;
    moved += Math.abs(flux);
  }
  return moved;
}
