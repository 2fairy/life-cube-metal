// Ecotypes are inherited. A shoreline can move, but a lineage cannot instantly
// become a water plant or a land animal when its home is flooded.
export const ECOTYPES = ['aquatic', 'amphibious', 'terrestrial'];

export function founderEcotype(height, sea, random = Math.random) {
  const elevation = height - sea;
  if (elevation < -.24) return 'aquatic';
  if (elevation > .28) return 'terrestrial';
  return random() < .68 ? 'amphibious' : elevation < 0 ? 'aquatic' : 'terrestrial';
}

export function inheritEcotype(parent, height, sea, random = Math.random) {
  if (!parent) return founderEcotype(height, sea, random);
  if (random() >= .012) return parent.ecotype;
  // Small heritable changes can cross only one ecological boundary per birth.
  const at = ECOTYPES.indexOf(parent.ecotype);
  const next = ECOTYPES[Math.max(0, Math.min(2, at + (random() < .5 ? -1 : 1)))];
  return next;
}

export function habitatFitness(ecotype, height, sea) {
  const elevation = height - sea;
  if (ecotype === 'aquatic') return elevation < 0 ? 1 : Math.exp(-5 * elevation - 1.5);
  if (ecotype === 'terrestrial') return elevation >= 0 ? 1 : Math.exp(5 * elevation - 1.5);
  // Amphibious founders inhabit a belt around the moving waterline.
  return Math.exp(-1.9 * Math.max(0, Math.abs(elevation) - .22));
}

export function adaptationFitness(ecotype,height,sea,genes) {
  const elevation=height-sea;
  const target=elevation<-.18?1:elevation>.19?0:.5;
  const wetness=genes?.wetness??(ecotype==='aquatic'?.88:ecotype==='terrestrial'?.12:.5);
  return habitatFitness(ecotype,height,sea)*(.58+.42*(1-Math.abs(wetness-target)));
}

export function canSettle(ecotype, height, sea) {
  const elevation = height - sea;
  return ecotype === 'aquatic' ? elevation < .08 :
    ecotype === 'terrestrial' ? elevation > -.08 : Math.abs(elevation) < .62;
}

export function canMoveTo(ecotype, fromHeight, toHeight, sea) {
  const from = fromHeight - sea, to = toHeight - sea;
  if (ecotype === 'aquatic') return to < .12 || (from >= .12 && to < from);
  if (ecotype === 'terrestrial') return to >= -.04 || (from < -.04 && to > from);
  return Math.abs(to) < .7 || Math.abs(to) < Math.abs(from);
}

export function plantForm(ecotype, height, sea, leaf = .5) {
  if (height < sea) {
    if (ecotype === 'terrestrial') return 'snag';
    if (ecotype === 'amphibious') return 'reed';
    return leaf > .7 ? 'kelp' : 'algae';
  }
  if (ecotype === 'aquatic') return 'algae';
  return ecotype === 'amphibious' ? 'reed' : 'tree';
}
