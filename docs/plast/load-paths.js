// Inspect paid walls on demand. A load travels along an intact rib, through a
// shared material node, or across a surviving paid wall junction. Coincident
// coordinates and common biological ownership do not establish a connection.
export function connectedWalls(net) {
  if (!net?.segments?.length) return [];
  const edges = net.segments.filter(e => e.mass > 0 && e.a && e.b && !e.encroached);
  const byId = new Map(edges.map((edge, i) => [edge.id, i]));
  const parents = edges.map((_, i) => i);
  const sizes = new Uint32Array(edges.length).fill(1);
  function root(i) {
    while (i !== parents[i]) {
      parents[i] = parents[parents[i]];
      i = parents[i];
    }
    return i;
  }
  function join(i, j) {
    let a = root(i), b = root(j);
    if (a === b) return;
    if (sizes[a] < sizes[b]) [a, b] = [b, a];
    parents[b] = a;
    sizes[a] += sizes[b];
  }

  const atNode = new Map();
  edges.forEach((edge, i) => {
    for (const point of [edge.a, edge.b]) {
      const first = atNode.get(point);
      if (first === undefined) atNode.set(point, i);
      else join(first, i);
    }
  });
  const junctions = (net.wallJunctions ?? []).filter(j => j.mass > 0 && j.radius > 0 &&
    !j.breakReason && !(j.strain > j.yieldStrain) && byId.has(j.edgeA) && byId.has(j.edgeB));
  const liveJunctions = new Set(junctions.map(j => j.id));
  for (const j of junctions) join(byId.get(j.edgeA), byId.get(j.edgeB));

  const groups = new Map();
  function groupOf(ribs) {
    if (!ribs?.length || !ribs.every(id => byId.has(id))) return;
    const id = root(byId.get(ribs[0]));
    if (!ribs.every(i => root(byId.get(i)) === id)) return;
    if (!groups.has(id)) groups.set(id, {
      faces: [], edges: [], junctions: [], membranes: [], owners: new Set(), builders: new Set(),
      area: 0, mass: 0, center: [0, 0, 0], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity]
    });
    return groups.get(id);
  }
  function addMaterial(g, part) {
    g.mass += part.mass;
    if (part.builders) {
      for (const b of part.builders) if (b.amount > 0 && Number.isFinite(b.bodyId)) g.builders.add(b.bodyId);
    } else if (Number.isFinite(part.ownerId)) {
      // Founder-built ribs and panels are charged directly to the owner's
      // energy. Only shared purchases have an itemized builders array.
      g.builders.add(part.ownerId);
    }
  }

  for (const face of net.patches ?? []) {
    if (!(face.mass > 0) || face.encroached) continue;
    const g = groupOf(face.ribs);
    if (!g) continue;
    const ring = face.center && face.edgeMids ?
      [face.a, face.edgeMids[0], face.b, face.edgeMids[2], face.c, face.edgeMids[1]] : null;
    if (ring) {
      for (let i = 0; i < ring.length; i++) triangle(g, ring[i], ring[(i + 1) % ring.length], face.center);
    } else triangle(g, face.a, face.b, face.c);
    g.faces.push(face);
    if (Number.isFinite(face.ownerId)) g.owners.add(face.ownerId);
    addMaterial(g, face);
  }
  for (const membrane of net.junctionMembranes ?? []) {
    if (!(membrane.mass > 0) || !membrane.triangles?.length || !membrane.junctions?.length ||
        !membrane.junctions.every(id => liveJunctions.has(id))) continue;
    const g = groupOf(membrane.edges);
    if (!g) continue;
    for (const t of membrane.triangles) triangle(g, t.a, t.b, t.c);
    g.membranes.push(membrane);
    for (const id of membrane.owners ?? []) if (Number.isFinite(id)) g.owners.add(id);
    addMaterial(g, membrane);
  }
  edges.forEach((edge, i) => {
    const g = groups.get(root(i));
    if (g) { g.edges.push(edge); addMaterial(g, edge); }
  });
  for (const j of junctions) {
    const g = groups.get(root(byId.get(j.edgeA)));
    if (g) { g.junctions.push(j); addMaterial(g, j); }
  }
  const walls = [];
  for (const {min, max, ...g} of groups.values()) {
    if (!(g.area > 0)) continue;
    g.center = g.center.map(v => v / g.area);
    g.extent = max.map((v, i) => v - min[i]);
    // Bounding-box diagonal is a linear-cost upper bound on the diameter
    // of the paid surfaces. Naked supporting stems do not change the framing.
    g.span = Math.hypot(...g.extent);
    g.owners = [...g.owners].sort((a, b) => a - b);
    g.builders = [...g.builders].sort((a, b) => a - b);
    walls.push(g);
  }
  return walls.sort((a, b) => b.area - a.area);
}

const axes = ['x', 'y', 'z'];

function triangle(g, a, b, c) {
  const x = b.x - a.x, y = b.y - a.y, z = b.z - a.z;
  const u = c.x - a.x, v = c.y - a.y, w = c.z - a.z;
  const area = Math.hypot(y * w - z * v, z * u - x * w, x * v - y * u) / 2;
  if (!(area > 0)) return;
  g.area += area;
  for (let i = 0; i < 3; i++) {
    const k = axes[i];
    g.center[i] += area * (a[k] + b[k] + c[k]) / 3;
    g.min[i] = Math.min(g.min[i], a[k], b[k], c[k]);
    g.max[i] = Math.max(g.max[i], a[k], b[k], c[k]);
  }
}
