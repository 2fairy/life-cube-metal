import {points, size} from './surface.js?v=geodesic2';

const MAX_POOLS = 2048, MAX_PORTIONS_PER_POOL = 4, MAX_EVENTS = 4096;
const MIN_PORTION = .0002;

const location = site => {
  if (!Number.isInteger(site) || site < 0 || site >= size) return {lon: null, lat: null};
  const [x, y, z] = points[site];
  return {lon: Math.atan2(x, z), lat: Math.asin(y)};
};

function addEvent(trace, event) {
  const result = {id: ++trace.nextId, ...event, ...location(event.site)};
  if (trace.events.length < MAX_EVENTS) trace.events.push(result);
  else {
    trace.events[trace.eventStart] = result;
    trace.eventStart = (trace.eventStart + 1) % MAX_EVENTS;
    trace.truncated = true;
  }
  return result.id;
}

function put(trace, key, portion) {
  let pool = trace.pools.get(key);
  if (!pool) {
    if (trace.pools.size >= MAX_POOLS) {
      trace.droppedAmount += portion.amount;
      return;
    }
    pool = [];
    trace.pools.set(key, pool);
  }
  if (pool.length < MAX_PORTIONS_PER_POOL) pool.push(portion);
  else {
    let smallest = 0;
    for (let i = 1; i < pool.length; i++) if (pool[i].amount < pool[smallest].amount) smallest = i;
    if (pool[smallest].amount < portion.amount) {
      trace.droppedAmount += pool[smallest].amount;
      pool[smallest] = portion;
    } else trace.droppedAmount += portion.amount;
  }
}

// Begin observing a real, bounded subset of the selected site's current pool.
// Earlier provenance is deliberately unknown, even if the pool contains food.
export function watchMaterialSite(w, site) {
  if (!Number.isInteger(site) || site < 0 || site >= size) throw RangeError('site');
  const source = w.food[site] > 0 ? `food:${site}` : `detritus:${site}`;
  const amount = Math.min(2, source.startsWith('food') ? w.food[site] : w.detritus[site]);
  const trace = w.materialTrace = {site, originAmount: amount, nextId: 0,
    events: [], eventStart: 0, pools: new Map(), droppedAmount: 0, truncated: false};
  if (amount > 0) {
    const id = addEvent(trace, {parentId: null, time: w.time, kind: 'origin',
      amount, site, from: null, to: source, sourceId: null, recipientId: null});
    put(trace, source, {amount, eventId: id});
  }
  return materialTraceAt(w, site);
}

// `sourceBefore` is the actual reservoir quantity immediately before the
// physical transfer. The marked fraction follows the same mixing ratio.
export function traceTransfer(w, from, to, amount, sourceBefore, kind, site, sourceId = null, recipientId = null) {
  const trace = w.materialTrace;
  if (!trace || !(amount > 0) || !(sourceBefore > 0)) return;
  const pool = trace.pools.get(from);
  if (!pool) return;
  const fraction = Math.min(1, amount / sourceBefore);
  for (let i = pool.length - 1; i >= 0; i--) {
    const portion = pool[i], moved = portion.amount * fraction;
    portion.amount -= moved;
    if (portion.amount < MIN_PORTION) {
      trace.droppedAmount += portion.amount;
      pool.splice(i, 1);
    }
    if (moved < MIN_PORTION) {
      trace.droppedAmount += moved;
      continue;
    }
    const eventId = addEvent(trace, {parentId: portion.eventId, time: w.time,
      kind, amount: moved, site, from, to, sourceId, recipientId});
    if (to) put(trace, to, {amount: moved, eventId});
    else trace.droppedAmount += moved;
  }
  if (!pool.length) trace.pools.delete(from);
}

export function materialTraceAt(w, site, {limit = 256} = {}) {
  const trace = w.materialTrace;
  if (!trace || trace.site !== site) return {site, watched: false, events: []};
  let trackedAmount = 0;
  for (const pool of trace.pools.values()) for (const portion of pool) trackedAmount += portion.amount;
  const count = Math.max(0, Math.min(MAX_EVENTS, limit, trace.events.length));
  const events = trace.truncated
    ? Array.from({length: count}, (_, i) => trace.events[(trace.eventStart + trace.events.length - count + i) % trace.events.length])
    : count ? trace.events.slice(-count) : [];
  return {site, watched: true, originAmount: trace.originAmount, trackedAmount,
    droppedAmount: trace.droppedAmount, truncated: trace.truncated,
    hasMore: trace.nextId > count,
    events};
}

export const materialTraceLimits = {maxPools: MAX_POOLS, maxPortionsPerPool: MAX_PORTIONS_PER_POOL,
  maxEvents: MAX_EVENTS, minPortion: MIN_PORTION};
