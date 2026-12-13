import type { CitationGraphNode, CitationGraphResult } from '@scholarweave/research-engine';

export interface PlotPoint {
  x: number;
  y: number;
  r: number;
  labelWidth: number;
}
type Edges = CitationGraphResult['edges'];
type Coordinate = Pick<PlotPoint, 'x' | 'y'>;
export const ORBIT_LIMIT = 36;

// Rank the *visible* network by actual link count. This changes where things
// sit, never the engine's PageRank, citation direction, or definition of a link.
export function connectedFirst(nodes: CitationGraphNode[], edges: Edges) {
  const degree = new Map(nodes.map((n) => [n.id, 0]));
  for (const { source, target } of edges) {
    if (!degree.has(source) || !degree.has(target)) continue;
    degree.set(source, degree.get(source)! + 1);
    degree.set(target, degree.get(target)! + 1);
  }
  return nodes
    .slice()
    .sort((a, b) => degree.get(b.id)! - degree.get(a.id)! || b.pageRank - a.pageRank);
}

function slots(count: number, width: number, height: number, narrow: boolean) {
  const points: Coordinate[] = [];
  const cx = width / 2,
    cy = height / 2 - 8;
  if (count === 1) return [{ x: cx, y: cy }];
  if (count === 2)
    return [
      { x: width * 0.32, y: cy },
      { x: width * 0.68, y: cy },
    ];
  // Portrait canvases need staggered rows to keep labels legible. Fill from
  // the center out; no simulation, viewport-sized physics loop or random seed.
  if (narrow) {
    const columns = Math.max(
      2,
      Math.min(5, Math.ceil(Math.sqrt(((count * width) / height) * 0.72))),
    );
    const rows = Math.ceil(count / columns);
    for (let row = 0; row < rows; row++) {
      const n = Math.min(columns, count - row * columns);
      for (let col = 0; col < n; col++) {
        const px =
          (width / (columns + 0.18)) * (col + 0.5 + (columns - n) / 2 + (row % 2 ? 0.18 : 0));
        const py = (height - 85) * ((row + (col % 2) * 0.15) / Math.max(1, rows - 0.85)) + 34;
        points.push({ x: px, y: rows === 1 ? cy : py });
      }
    }
    const distance = (p: Coordinate) => Math.hypot(p.x - cx, p.y - cy);
    return points.sort((a, b) => distance(a) - distance(b));
  }
  points.push({ x: cx, y: cy });
  const rings =
    count <= 11
      ? [count - 1]
      : count <= 26
        ? [Math.round((count - 1) / 3), count - 1 - Math.round((count - 1) / 3)]
        : [6, 11, count - 18];
  for (let ring = 0; ring < rings.length; ring++) {
    const n = rings[ring]!;
    const radius = (ring + 1) / rings.length;
    for (let i = 0; i < n; i++) {
      const angle = ((i + (ring % 2 ? 0.22 : -0.1)) * Math.PI * 2) / n;
      const spread = radius * (0.96 + 0.04 * Math.cos(i * 2.71));
      points.push({
        x: cx + (cx - 54) * Math.cos(angle) * spread,
        y: cy + (cy - 35) * Math.sin(angle) * spread,
      });
    }
  }
  return points;
}

// A bounded assignment pass shortens long arcs and keeps related literature
// near each other. Shuffling positions does not change focus / DOM order.
function assign(nodes: CitationGraphNode[], edges: Edges, points: Coordinate[]) {
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const weights = nodes.map((a) => nodes.map((b) => (a.community === b.community ? 0.16 : 0)));
  for (const { source, target } of edges) {
    const a = index.get(source),
      b = index.get(target);
    if (a === undefined || b === undefined) continue;
    weights[a]![b]! += 1;
    weights[b]![a]! += 1;
  }
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (let i = 1; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = points[i]!,
          b = points[j]!;
        let improvement = 0;
        for (let k = 0; k < nodes.length; k++) {
          if (k === i || k === j) continue;
          const delta = weights[i]![k]! - weights[j]![k]!;
          if (!delta) continue;
          const p = points[k]!;
          improvement +=
            delta * (Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(p.x - b.x, p.y - b.y));
        }
        if (improvement > 0.01) {
          points[i] = b;
          points[j] = a;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
}

export function placeNetwork(
  nodes: CitationGraphNode[],
  edges: Edges,
  size: { width: number; height: number },
) {
  const narrow = size.width < 550;
  const scale = Math.max(
    1,
    (narrow ? 344 : 660) / size.width,
    (narrow
      ? Math.max(230, Math.ceil(nodes.length / 4) * 65)
      : nodes.length > 26
        ? 478
        : nodes.length > 11
          ? 350
          : 226) / size.height,
  );
  const width = size.width * scale,
    height = size.height * scale;
  const sorted = connectedFirst(nodes, edges);
  const points = slots(sorted.length, width, height, narrow);
  assign(sorted, edges, points);
  const grid = new Map<string, PlotPoint>();
  const max = Math.max(0.001, ...nodes.map((n) => n.pageRank));
  sorted.forEach((node, i) => {
    const p = points[i]!;
    let half = Math.min(p.x - 2, width - p.x - 2, narrow ? 46 : width > 950 ? 75 : 55);
    for (const other of points) {
      if (other === p) continue;
      const dy = other.y - p.y;
      if (Math.abs(dy) < 24) half = Math.min(half, Math.abs(p.x - other.x) / 2 - 2);
      else if (dy > 0 && dy < 48) half = Math.min(half, Math.abs(p.x - other.x) - 18);
    }
    const r = (narrow ? 5 : 6) + Math.sqrt(Math.max(0, node.pageRank) / max) * (narrow ? 6 : 9);
    grid.set(node.id, { ...p, r, labelWidth: 2 * Math.max(18, half) });
  });
  return { width, height, grid };
}

// Avoid routing a link through a third paper or its caption. A quadratic
// curve ends on the target's perimeter, so its arrow always names the cited paper.
export function networkCurve(
  from: PlotPoint,
  to: PlotPoint,
  grid: Map<string, PlotPoint>,
  width: number,
  height: number,
) {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const nearest = Math.min(26, len * 0.1);
  let best = Infinity,
    cx = 0,
    cy = 0;
  const offsets = grid.size <= ORBIT_LIMIT ? [nearest, -nearest, 0, 56, -56, 103, -103] : [nearest];
  for (const distance of offsets) {
    const x = (from.x + to.x) / 2 - (dy * distance) / len;
    const y = (from.y + to.y) / 2 + (dx * distance) / len;
    let score = Math.abs(distance) * 0.04;
    if (x < 5 || x > width - 5 || y < 5 || y > height - 5) score += 30;
    for (const p of grid.values()) {
      if (p === from || p === to) continue;
      const t = Math.max(
        0.02,
        Math.min(0.98, ((p.x - from.x) * dx + (p.y - from.y) * dy) / (len * len)),
      );
      const sx = from.x + t * dx - (2 * t * (1 - t) * dy * distance) / len;
      const sy = from.y + t * dy + (2 * t * (1 - t) * dx * distance) / len;
      if (Math.hypot(sx - p.x, sy - p.y) < p.r + 5) score += 50;
      if (Math.abs(sx - p.x) < p.labelWidth / 2 && sy > p.y + p.r && sy < p.y + p.r + 25)
        score += 12;
    }
    if (score < best) {
      best = score;
      cx = x;
      cy = y;
    }
    if (score < 1.1) break;
  }
  const stop = (to.r + 6) / Math.max(0.01, Math.hypot(cx - to.x, cy - to.y));
  return `M${from.x} ${from.y} Q${cx} ${cy} ${to.x + (cx - to.x) * stop} ${to.y + (cy - to.y) * stop}`;
}
