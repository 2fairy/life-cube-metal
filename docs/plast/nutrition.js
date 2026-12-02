// Diet values are assimilated material. Every transfer debits its actual source.
import {traceTransfer} from './material-trace.js';
export const emptyDiet = () => ({nutrient: 0, detritus: 0, plant: 0, prey: 0});
const labels = {nutrient: 'питание участка', detritus: 'перегной', plant: 'растения', prey: 'живая добыча'};

export function describeDiet(b) {
  const entries = Object.entries(b.diet ?? {}).filter(([, amount]) => amount > 0);
  if (!entries.length) return 'Питание ещё не наблюдалось';
  const total = entries.reduce((sum, [, amount]) => sum + amount, 0);
  // Round cumulative shares so the displayed lifetime diet adds up to 100%.
  let cumulative = 0, shown = 0;
  const shares = entries.sort((a, c) => c[1] - a[1]).map(([kind, amount]) => {
    cumulative += amount;
    const percent = Math.round(100 * cumulative / total) - shown;
    shown += percent;
    return `${labels[kind]} ${percent}%`;
  });
  return 'Рацион за жизнь · ' + shares.join(' · ');
}

function assimilate(w, b, kind, amount, site, sourceId = null) {
  if (!(amount > 0)) return;
  b.energy += amount;
  b.diet[kind] += amount;
  // The inspector keeps lifetime totals. The map shows recent feeding.
  if (b.type !== 'plant') {
    const decay = Math.exp(-Math.max(0, w.time - (b.lastMeal?.time ?? w.time)) / 9);
    const recent = b.recentDiet;
    recent.plant *= decay; recent.prey *= decay;
    recent.nutrient *= decay; recent.detritus *= decay;
    recent[kind] += amount;
    const floor = Math.max(recent.nutrient, recent.detritus);
    b.type = recent.prey > floor && recent.prey >= recent.plant ? 'hunter' : recent.plant > floor ? 'grazer' : b.origin;
  }
  const meal = b.lastMeal ??= {recipientId: b.id};
  meal.kind = kind; meal.amount = amount; meal.site = site;
  meal.sourceId = sourceId; meal.time = w.time;
}

export function absorbAtRoot(w, b, capacity, k=b.root, ambientAvailable=true) {
  const stock=b.rootStock;
  const delivered = stock ? Math.min(capacity, stock.amount) : 0;
  if (delivered > 0) {
    traceTransfer(w, `stock:${b.id}`, `energy:${b.id}`, delivered, stock.amount,
      'root_delivery', k, stock.carrierId, b.id);
    stock.amount -= delivered;
    b.cultivatedUptake += delivered;
    w.cultivatedUptake += delivered;
    b.lastCultivation = {sourceSite: stock.sourceSite, carrierId: stock.carrierId, site: k,
      recipientId: b.id, deliveredAt: stock.time, time: w.time, amount: delivered};
    if (!stock.amount) b.rootStock = null;
  }
  const ambient = ambientAvailable ? Math.min(w.food[k], capacity - delivered) : 0;
  traceTransfer(w, `food:${k}`, `energy:${b.id}`, ambient, w.food[k],
    'root_uptake', k, null, b.id);
  w.food[k] -= ambient;
  assimilate(w, b, 'nutrient', ambient + delivered, k);
  w.photosynthesis += ambient + delivered;
  b.uptake = ambient + delivered;
}

export function forageAtRest(w, b, k, dt, fit) {
  const scale = dt * Math.sqrt(b.cells);
  const broken = Math.min(w.detritus[k], scale * (.24 + .59 * b.genes.shell));
  const detritusBefore = w.detritus[k];
  traceTransfer(w, `detritus:${k}`, `food:${k}`, broken * .65, detritusBefore,
    'mineralize', k, null, null);
  traceTransfer(w, `detritus:${k}`, `energy:${b.id}`, broken * .35,
    detritusBefore - broken * .65, 'eat_detritus', k, null, b.id);
  w.detritus[k] -= broken;
  w.food[k] += broken * .65;
  w.recycled += broken * .65;
  assimilate(w, b, 'detritus', broken * .35, k);
  b.breakingDown = broken > .0001;
  const meal = Math.min(w.food[k], scale * fit * (.4 + .44 * (1 - b.genes.attack)), Math.max(0, 7 - b.energy));
  traceTransfer(w, `food:${k}`, `energy:${b.id}`, meal, w.food[k],
    'eat_nutrient', k, null, b.id);
  w.food[k] -= meal;
  assimilate(w, b, 'nutrient', meal, k);
}

export function gatherCompost(w, b, site, dug) {
  if (!(dug > 0) || (b.nutrientLoad > 0 && b.sourceSite !== site)) return;
  const amount = Math.min(w.detritus[site], 6 * dug);
  if (!(amount > 0)) return;
  traceTransfer(w, `detritus:${site}`, `load:${b.id}`, amount, w.detritus[site],
    'gather_organic', site, null, b.id);
  w.detritus[site] -= amount;
  b.nutrientLoad += amount;
  b.sourceSite = site;
}

export function deliverCompost(w, b, site, root) {
  const amount = b.nutrientLoad;
  if (!(amount > 0)) return;
  if (site !== b.sourceSite && root?.energy > 0 && !root.rootStock) {
    traceTransfer(w, `load:${b.id}`, `stock:${root.id}`, amount, amount,
      'deliver_organic', site, b.id, root.id);
    root.rootStock = {amount, carrierId: b.id, sourceSite: b.sourceSite, time: w.time};
    b.lastDelivery = {site, recipientId: root.id, ...root.rootStock};
    w.delivered += amount;
  } else {
    traceTransfer(w, `load:${b.id}`, `detritus:${site}`, amount, amount,
      'drop_organic', site, b.id, null);
    w.detritus[site] += amount;
  }
  b.nutrientLoad = 0;
}

// Called once per pair by the body solver, after movement. Habitat and recent
// diet never gate access to a food source. Strength and armour affect yield.
export function feedOnContact(w, a, b, dt, siteOf) {
  if (a.energy <= 0 || b.energy <= 0 || !(dt > 0)) return;
  if (a.type === 'plant' && b.type === 'plant') return;
  const plant = a.type === 'plant' ? a : b.type === 'plant' ? b : null;
  let eater, source, kind, available, rate, efficiency;
  if (plant) {
    eater = plant === a ? b : a;
    source = plant;
    kind = 'plant';
    const reserve = plant.genes.shell > .65 && plant.lifetime > 8 ? .45 + .55 * plant.genes.shell : 0;
    available = Math.max(0, plant.energy - reserve);
    rate = .65 + .85 * eater.genes.leaf;
    efficiency = .9;
  } else {
    if (a.bonds.has(b) || (a.group && a.group === b.group)) return;
    const force = body => Math.sqrt(body.cells) * (.55 + body.genes.attack) / (.65 + body.energy / 8);
    [eater, source] = force(a) > force(b) ? [a, b] : [b, a];
    if (eater.digestion > 0 || source.scar > 0) return;
    rate = 3 * Math.max(0, force(eater) - Math.sqrt(source.cells) * (.42 + .48 * source.genes.shell));
    available = source.energy;
    kind = 'prey'; efficiency = .82;
  }
  const amount = Math.min(available, rate * dt, Math.max(0, (7 - eater.energy) / efficiency));
  if (!(amount > 0)) return;
  const site = siteOf(source.x, source.y);
  const before = source.energy;
  traceTransfer(w, `energy:${source.id}`, `detritus:${site}`, amount * (1 - efficiency), before,
    'feeding_waste', site, source.id, null);
  traceTransfer(w, `energy:${source.id}`, `energy:${eater.id}`, amount * efficiency,
    before - amount * (1 - efficiency), plant ? 'eat_plant' : 'eat_prey', site, source.id, eater.id);
  source.energy -= amount;
  w.detritus[site] += amount * (1 - efficiency);
  assimilate(w, eater, kind, amount * efficiency, site, source.id);
  eater.lastContactFeed={sourceId:source.id,recipientId:eater.id,time:w.time,
    amount:amount*efficiency,kind};
  if (plant) {
    eater.grazing = .5;
    w.grazed += amount;
  } else {
    eater.digestion = 1.4; source.scar = 1.8;
    eater.hunting = .7; eater.prey = source; eater.biteTime = w.time;
    source.rest = 0; w.bites++;
  }
}
