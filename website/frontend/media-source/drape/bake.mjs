/**
 * Sews and drapes the T-shirt block from product_ingestion/clo_block/reference_dxf
 * on a body form, and bakes the result for the landing page.
 *
 *   node media-source/drape/bake.mjs   (from website/frontend)
 *
 * The solver is position based dynamics (XPBD with substeps): stretch and bend
 * constraints on the panel mesh, stitch constraints that close the seams, and
 * contact with a signed distance body. Units are centimetres.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import Delaunator from "delaunator";

const HERE = new URL(".", import.meta.url);
const OUT = new URL("../../public/mirra/drape/", HERE);
const panels = JSON.parse(readFileSync(new URL("panels.json", HERE)));

const SPACING = 1.35;
const NECK_Y = 151.5;
const FRAMES = 40;
const SCALE = 200; // Int16 steps per centimetre

/* ---------- body ---------- */

const ARM = (38 * Math.PI) / 180;
const JOINT = [16.6, 141.5, -1];
const DIR = [Math.sin(ARM), -Math.cos(ARM), 0];
const along = (t) => [JOINT[0] + DIR[0] * t, JOINT[1] + DIR[1] * t, JOINT[2]];

// height, half width, half depth, depth offset
const TORSO = [
  [70, 16.6, 10.2, -0.6],
  [88, 17.3, 11.2, -0.8],
  [96, 17.1, 11.2, -0.6],
  [104, 15.6, 10.2, 0],
  [111, 14.2, 9.4, 0.3],
  [118, 14.4, 9.7, 0.2],
  [126, 15.8, 10.8, 0.1],
  [133, 16.8, 11, 0],
  [139, 16.6, 9.8, -0.6],
  [144, 13.5, 7.6, -1.4],
  [148, 8.6, 6.4, -1.9],
  [152, 6, 5.8, -1.7],
  [162, 5.6, 5.8, -0.2],
  [170, 5.6, 5.8, 0.8],
];

function torsoAt(y) {
  let i = 0;
  while (i < TORSO.length - 2 && y > TORSO[i + 1][0]) i += 1;
  const p0 = TORSO[Math.max(0, i - 1)];
  const [p1, p2] = [TORSO[i], TORSO[i + 1]];
  const p3 = TORSO[Math.min(TORSO.length - 1, i + 2)];
  const t = Math.min(1, Math.max(0, (y - p1[0]) / (p2[0] - p1[0])));
  return [1, 2, 3].map((k) => {
    const h = p2[0] - p1[0];
    const m1 = ((p2[k] - p0[k]) / (p2[0] - p0[0] || 1)) * h;
    const m2 = ((p3[k] - p1[k]) / (p3[0] - p1[0] || 1)) * h;
    const [t2, t3] = [t * t, t * t * t];
    return (
      (2 * t3 - 3 * t2 + 1) * p1[k] +
      (t3 - 2 * t2 + t) * m1 +
      (-2 * t3 + 3 * t2) * p2[k] +
      (t3 - t2) * m2
    );
  });
}

const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * h * k * (1 / 6);
};

function capsule(x, y, z, a, b, ra, rb) {
  const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const t = Math.min(
    1,
    Math.max(
      0,
      ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / (dx * dx + dy * dy + dz * dz),
    ),
  );
  return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t, z - a[2] - dz * t) - ra - (rb - ra) * t;
}

function ellipsoid(x, y, z, c, r) {
  const [px, py, pz] = [(x - c[0]) / r[0], (y - c[1]) / r[1], (z - c[2]) / r[2]];
  const k0 = Math.hypot(px, py, pz);
  const k1 = Math.hypot(px / r[0], py / r[1], pz / r[2]);
  return k1 < 1e-6 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
}

const [ELBOW, WRIST] = [along(28), along(56)];

function body(xs, y, z) {
  const x = Math.abs(xs);
  const [a, b, cz] = torsoAt(y);
  const [px, pz] = [x, z - cz];
  // Slightly squared section, closer to a ribcage than an ellipse.
  const n = 2.25;
  const r = ((px / a) ** n + (Math.abs(pz) / b) ** n) ** (1 / n);
  const len = Math.hypot(px, pz);
  let d = r < 1e-4 ? -Math.min(a, b) : (1 - 1 / r) * len * 0.92;
  d = smin(d, capsule(x, y, z, [3, 153, -2.6], [14.5, 143.6, -1.8], 3, 3.9), 5);
  d = smin(d, ellipsoid(x, y, z, [17.4, 139.6, -1], [5.6, 6.6, 5.6]), 4);
  d = smin(d, capsule(x, y, z, JOINT, ELBOW, 5, 4), 4.5);
  d = smin(d, capsule(x, y, z, ELBOW, WRIST, 4.1, 2.8), 2);
  d = smin(d, ellipsoid(x, y, z, [7.6, 131.5, 6.4], [7.8, 6.2, 4.9]), 4.5);
  d = smin(d, ellipsoid(x, y, z, [8, 134, -6.2], [6.6, 8.6, 4.6]), 5);
  return Math.max(d, y - 163);
}

function gradient(x, y, z) {
  const e = 0.05;
  const g = [
    body(x + e, y, z) - body(x - e, y, z),
    body(x, y + e, z) - body(x, y - e, z),
    body(x, y, z + e) - body(x, y, z - e),
  ];
  const l = Math.hypot(...g) || 1;
  return g.map((v) => v / l);
}

/** Naive surface nets, then each vertex is pulled onto the exact surface. */
function bodyMesh() {
  const h = 1.15;
  const min = [-58, 62, -20];
  const size = [Math.ceil(116 / h), Math.ceil(108 / h), Math.ceil(40 / h)];
  const [nx, ny, nz] = size.map((s) => s + 1);
  const at = (i, j, k) => i + nx * (j + ny * k);
  const f = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k += 1)
    for (let j = 0; j < ny; j += 1)
      for (let i = 0; i < nx; i += 1)
        f[at(i, j, k)] = body(min[0] + i * h, min[1] + j * h, min[2] + k * h);
  const ids = new Int32Array(nx * ny * nz).fill(-1);
  const pos = [];
  for (let k = 0; k < nz - 1; k += 1)
    for (let j = 0; j < ny - 1; j += 1)
      for (let i = 0; i < nx - 1; i += 1) {
        let [count, sx, sy, sz] = [0, 0, 0, 0];
        for (let e = 0; e < 12; e += 1) {
          const axis = Math.floor(e / 4);
          const [u, v] = [e & 1, (e >> 1) & 1];
          const o = [0, 0, 0];
          o[(axis + 1) % 3] = u;
          o[(axis + 2) % 3] = v;
          const q = [...o];
          q[axis] = 1;
          const fa = f[at(i + o[0], j + o[1], k + o[2])];
          const fb = f[at(i + q[0], j + q[1], k + q[2])];
          if (fa < 0 === fb < 0) continue;
          const t = fa / (fa - fb);
          count += 1;
          sx += o[0] + (axis === 0 ? t : 0);
          sy += o[1] + (axis === 1 ? t : 0);
          sz += o[2] + (axis === 2 ? t : 0);
        }
        if (!count) continue;
        ids[at(i, j, k)] = pos.length / 3;
        pos.push(
          min[0] + (i + sx / count) * h,
          min[1] + (j + sy / count) * h,
          min[2] + (k + sz / count) * h,
        );
      }
  const index = [];
  for (let k = 1; k < nz - 1; k += 1)
    for (let j = 1; j < ny - 1; j += 1)
      for (let i = 1; i < nx - 1; i += 1)
        for (let axis = 0; axis < 3; axis += 1) {
          const n = [i, j, k];
          n[axis] += 1;
          const inside = f[at(i, j, k)] < 0;
          if (inside === f[at(...n)] < 0) continue;
          const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
          const cell = (du, dv) => {
            const c = [i, j, k];
            c[u] -= du;
            c[v] -= dv;
            return ids[at(...c)];
          };
          const quad = [cell(1, 1), cell(0, 1), cell(0, 0), cell(1, 0)];
          if (quad.includes(-1)) continue;
          if (!inside) quad.reverse();
          index.push(quad[0], quad[1], quad[2], quad[0], quad[2], quad[3]);
        }
  const normals = [];
  for (let i = 0; i < pos.length; i += 3) {
    for (let pass = 0; pass < 3; pass += 1) {
      const d = body(pos[i], pos[i + 1], pos[i + 2]);
      const g = gradient(pos[i], pos[i + 1], pos[i + 2]);
      for (let c = 0; c < 3; c += 1) pos[i + c] -= g[c] * d * 0.8;
    }
    normals.push(...gradient(pos[i], pos[i + 1], pos[i + 2]));
  }
  return { pos, normals, index };
}

/* ---------- panels ---------- */

const corners = {
  Front: [
    [388, 0],
    [523, 54],
    [580, 306],
    [560, 719],
    [20, 719],
    [0, 306],
    [57, 54],
    [192, 0],
  ],
  Back: [
    [393, 0],
    [528, 54],
    [580, 306],
    [560, 719],
    [20, 719],
    [0, 306],
    [52, 54],
    [187, 0],
  ],
  "Left sleeve": [
    [0, 120],
    [255, 0],
    [490, 120],
    [441, 245],
    [57, 245],
  ],
  "Right sleeve": [
    [490, 120],
    [235, 0],
    [0, 120],
    [49, 245],
    [433, 245],
  ],
};
const [SHOULDER_R, ARMHOLE_R, SIDE_R, HEM, SIDE_L, ARMHOLE_L, SHOULDER_L, NECK] = [
  0, 1, 2, 3, 4, 5, 6, 7,
];

// panel, edge, panel, edge, and whether the second edge runs the same way
const SEAMS = [
  [0, SHOULDER_R, 1, SHOULDER_R, true],
  [0, SHOULDER_L, 1, SHOULDER_L, true],
  [0, SIDE_R, 1, SIDE_R, true],
  [0, SIDE_L, 1, SIDE_L, true],
  [2, 1, 0, ARMHOLE_R, true],
  [2, 0, 1, ARMHOLE_R, false],
  [3, 1, 0, ARMHOLE_L, false],
  [3, 0, 1, ARMHOLE_L, true],
  [2, 2, 2, 4, false],
  [3, 2, 3, 4, false],
];

function edgePath(panel, edge) {
  const list = corners[panel.name];
  const find = ([x, y]) =>
    panel.outline.reduce(
      (best, p, i) => {
        const d = Math.hypot(p[0] - x, p[1] - y);
        return d < best[0] ? [d, i] : best;
      },
      [1e9, 0],
    )[1];
  const from = find(list[edge]);
  const to = find(list[(edge + 1) % list.length]);
  const n = panel.outline.length;
  const path = [];
  for (let i = from; ; i = (i + 1) % n) {
    path.push(panel.outline[i].map((v) => v / 10));
    if (i === to) break;
  }
  return path;
}

const pathLength = (path) =>
  path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0);

function resample(path, count) {
  const step = pathLength(path) / count;
  const out = [];
  let [i, walked] = [0, 0];
  for (let s = 0; s < count; s += 1) {
    const target = s * step;
    for (;;) {
      const len = Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]);
      if (walked + len >= target || i === path.length - 2) {
        const t = len ? (target - walked) / len : 0;
        out.push([
          path[i][0] + (path[i + 1][0] - path[i][0]) * t,
          path[i][1] + (path[i + 1][1] - path[i][1]) * t,
        ]);
        break;
      }
      walked += len;
      i += 1;
    }
  }
  return out;
}

function pointInside(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [[xi, yi], [xj, yj]] = [poly[i], poly[j]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function polyDistance(poly, x, y, closed = true) {
  let best = 1e9;
  for (let i = closed ? 0 : 1; i < poly.length; i += 1) {
    const a = poly[(i + poly.length - 1) % poly.length];
    const b = poly[i];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.min(
      1,
      Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)),
    );
    best = Math.min(best, Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t));
  }
  return best;
}

/** Cloth topology is shared by every size; only the rest shape is graded. */
function buildCloth() {
  const counts = panels.map((panel) =>
    corners[panel.name].map((_, e) => Math.round(pathLength(edgePath(panel, e)) / SPACING)),
  );
  SEAMS.forEach(([pa, ea, pb, eb]) => {
    counts[pb][eb] = counts[pa][ea];
  });
  const cloth = { uv: [], panel: [], trim: [], border: [], index: [], stitches: [], outlines: [] };
  const edgeVerts = [];
  panels.forEach((panel, p) => {
    const start = cloth.uv.length / 2;
    const poly = [];
    edgeVerts[p] = corners[panel.name].map((_, e) => {
      const first = poly.length;
      poly.push(...resample(edgePath(panel, e), counts[p][e]));
      return [first, counts[p][e]];
    });
    const points = [...poly];
    const dy = (SPACING * Math.sqrt(3)) / 2;
    for (let row = 0; row * dy < panel.height / 10; row += 1)
      for (let col = 0; col * SPACING < panel.width / 10 + SPACING; col += 1) {
        const x = (col + (row % 2) / 2) * SPACING;
        const y = row * dy;
        if (pointInside(poly, x, y) && polyDistance(poly, x, y) > SPACING * 0.62)
          points.push([x, y]);
      }
    const neck = p < 2 ? edgePath(panel, NECK) : null;
    const hem = edgePath(panel, p < 2 ? HEM : 3);
    points.forEach(([x, y]) => {
      cloth.uv.push(x, y);
      cloth.panel.push(p);
      cloth.border.push(polyDistance(poly, x, y));
      cloth.trim.push(
        neck ? Math.min(25, polyDistance(neck, x, y, false)) : 25,
        Math.min(25, polyDistance(hem, x, y, false)),
      );
    });
    const { triangles } = Delaunator.from(points);
    for (let t = 0; t < triangles.length; t += 3) {
      const tri = [triangles[t], triangles[t + 1], triangles[t + 2]];
      const [cx, cy] = [0, 1].map((c) => tri.reduce((s, i) => s + points[i][c], 0) / 3);
      if (!pointInside(poly, cx, cy)) continue;
      const [a, b, c] = tri.map((i) => points[i]);
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 0.02) continue;
      // Wind so that the outside of the garment faces out once arranged.
      const flip = area > 0 === (p === 0);
      cloth.index.push(...(flip ? [tri[0], tri[2], tri[1]] : tri).map((i) => i + start));
    }
    edgeVerts[p].ring = poly.length;
    edgeVerts[p].start = start;
    cloth.outlines.push([start, poly.length]);
  });
  const vert = (p, e, i) => {
    const [first] = edgeVerts[p][e];
    return edgeVerts[p].start + ((first + i) % edgeVerts[p].ring);
  };
  SEAMS.forEach(([pa, ea, pb, eb, same]) => {
    const n = counts[pa][ea];
    for (let i = 0; i <= n; i += 1)
      cloth.stitches.push(vert(pa, ea, i), vert(pb, eb, same ? i : n - i));
  });
  return cloth;
}

function arrange(cloth, w, l) {
  const n = cloth.panel.length;
  const pos = new Float64Array(n * 3);
  const rest = new Float64Array(n * 2);
  const radius = (49 * w) / (2 * Math.PI);
  for (let i = 0; i < n; i += 1) {
    const [u, v, p] = [cloth.uv[i * 2], cloth.uv[i * 2 + 1], cloth.panel[i]];
    rest[i * 2] = u * w;
    rest[i * 2 + 1] = v * l;
    if (p < 2) {
      const x = (u - 29) * w;
      const bow = 1 - (x / (29 * w)) ** 2;
      pos.set(
        [x, NECK_Y - v * l, (p === 0 ? 1 : -1) * (8 + 9 * Math.sqrt(Math.max(0, bow)))],
        i * 3,
      );
    } else {
      const side = p === 2 ? 1 : -1;
      const theta = ((u - 24.5) * w) / radius;
      const t = v * l + 5;
      const out = radius * Math.cos(theta);
      pos.set(
        [
          side * (JOINT[0] + DIR[0] * t + Math.cos(ARM) * out),
          JOINT[1] + DIR[1] * t + Math.sin(ARM) * out,
          JOINT[2] + side * radius * Math.sin(theta),
        ],
        i * 3,
      );
    }
  }
  return { pos, rest };
}

/* ---------- solver ---------- */

function simulate(cloth, { w, l, seconds, record }) {
  const { pos, rest } = arrange(cloth, w, l);
  const n = cloth.panel.length;
  const prev = pos.slice();
  const vel = new Float64Array(n * 3);
  const restLength = (a, b) =>
    Math.hypot(rest[a * 2] - rest[b * 2], rest[a * 2 + 1] - rest[b * 2 + 1]);

  const edges = new Map();
  for (let t = 0; t < cloth.index.length; t += 3)
    for (let e = 0; e < 3; e += 1) {
      const a = cloth.index[t + e];
      const b = cloth.index[t + ((e + 1) % 3)];
      const c = cloth.index[t + ((e + 2) % 3)];
      const key = a < b ? a * n + b : b * n + a;
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push(c);
    }
  const links = [];
  for (const [key, opposite] of edges) {
    const [a, b] = [Math.floor(key / n), key % n];
    links.push([a, b, restLength(a, b), 2e-7]);
    if (opposite.length === 2)
      links.push([opposite[0], opposite[1], restLength(...opposite), 1.4e-3]);
  }
  // Seam allowances are pressed open: the cloth on both sides of a seam lies flat.
  const seamLinks = [];
  const across = (a, b) => edges.get(a < b ? a * n + b : b * n + a)?.[0];
  for (let s = 0; s + 3 < cloth.stitches.length; s += 2) {
    const [a, b, a2, b2] = cloth.stitches.slice(s, s + 4);
    const [p, q] = [across(a, a2), across(b, b2)];
    if (p === undefined || q === undefined) continue;
    const reach = (i, j, k) => (restLength(i, k) + restLength(j, k)) / 2;
    seamLinks.push([p, q, (reach(a, a2, p) + reach(b, b2, q)) * 0.94]);
  }
  // Rows of hem and collar stitching are stiffer than plain jersey.
  for (const link of links) {
    const trim = Math.min(
      ...[link[0], link[1]].flatMap((i) => [cloth.trim[i * 2], cloth.trim[i * 2 + 1]]),
    );
    if (link[3] > 1e-5 && trim < 2) link[3] = 4e-5;
  }
  for (let i = links.length - 1; i > 0; i -= 1) {
    const j = (i * 7919 + 13) % (i + 1);
    [links[i], links[j]] = [links[j], links[i]];
  }
  const m = links.length;
  const la = Int32Array.from(links, (k) => k[0]);
  const lb = Int32Array.from(links, (k) => k[1]);
  const lr = Float64Array.from(links, (k) => k[2]);
  const lc = Float64Array.from(links, (k) => k[3]);
  const stitches = cloth.stitches;
  const gap = new Float64Array(stitches.length / 2);
  for (let s = 0; s < gap.length; s += 1) {
    const [a, b] = [stitches[s * 2] * 3, stitches[s * 2 + 1] * 3];
    gap[s] = Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
  }

  const solve = (a, b, length, compliance, h2) => {
    const [i, j] = [a * 3, b * 3];
    const dx = pos[j] - pos[i];
    const dy = pos[j + 1] - pos[i + 1];
    const dz = pos[j + 2] - pos[i + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 1e-9) return;
    const s = ((d - length) / d / (2 + compliance / h2)) * 1;
    pos[i] += dx * s;
    pos[i + 1] += dy * s;
    pos[i + 2] += dz * s;
    pos[j] -= dx * s;
    pos[j + 1] -= dy * s;
    pos[j + 2] -= dz * s;
  };

  const snapshots = [];
  const SUB = 24;
  const steps = Math.round(seconds * 60);
  const h = 1 / 60 / SUB;
  const h2 = h * h;
  const THICK = 0.55;
  const CELL = 1.1;
  const hash = new Map();
  for (let step = 0; step <= steps; step += 1) {
    if (record?.has(step)) snapshots.push(Float32Array.from(pos));
    if (step === steps) break;
    const time = step / 60;
    const close = Math.min(1, time / 0.75);
    const sewing = 1 - close * close * (3 - 2 * close);
    const gravity = -981 * Math.min(1, Math.max(0, (time - 0.35) / 0.5));
    const drag = time < 0.9 ? 0.985 : time > seconds - 1 ? 0.994 : 0.9985;

    // Cloth layers on different panels keep a small distance from each other.
    hash.clear();
    for (let i = 0; i < n; i += 1) {
      const key =
        (Math.floor(pos[i * 3] / CELL) + 512) * 1048576 +
        (Math.floor(pos[i * 3 + 1] / CELL) + 512) * 1024 +
        Math.floor(pos[i * 3 + 2] / CELL) +
        512;
      const cell = hash.get(key);
      if (cell) cell.push(i);
      else hash.set(key, [i]);
    }
    const near = [];
    if (close >= 1)
      for (const [key, cell] of hash)
        for (let ox = -1; ox <= 1; ox += 1)
          for (let oy = -1; oy <= 1; oy += 1)
            for (let oz = -1; oz <= 1; oz += 1) {
              const other = hash.get(key + ox * 1048576 + oy * 1024 + oz);
              if (!other) continue;
              for (const a of cell)
                for (const b of other)
                  if (
                    a < b &&
                    cloth.border[a] + cloth.border[b] > 5 &&
                    (cloth.panel[a] !== cloth.panel[b] || restLength(a, b) > 2.6)
                  ) {
                    const d = Math.hypot(
                      pos[a * 3] - pos[b * 3],
                      pos[a * 3 + 1] - pos[b * 3 + 1],
                      pos[a * 3 + 2] - pos[b * 3 + 2],
                    );
                    if (d > 0.35 && d < CELL) near.push(a, b);
                  }
            }

    for (let sub = 0; sub < SUB; sub += 1) {
      for (let i = 0; i < n * 3; i += 1) {
        prev[i] = pos[i];
        if (i % 3 === 1) vel[i] += gravity * h;
        pos[i] += vel[i] * h;
      }
      for (let k = 0; k < m; k += 1) solve(la[k], lb[k], lr[k], lc[k], h2);
      for (let s = 0; s < gap.length; s += 1)
        solve(stitches[s * 2], stitches[s * 2 + 1], gap[s] * sewing, close < 1 ? 1e-6 : 0, h2);
      if (time > 0.55) for (const [p, q, length] of seamLinks) solve(p, q, length, 1.5e-5, h2);
      for (let k = 0; k < near.length; k += 2) {
        const [a, b] = [near[k] * 3, near[k + 1] * 3];
        const d = Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
        if (d < 0.8) solve(near[k], near[k + 1], 0.8, 1e-6, h2);
      }
      for (let i = 0; i < n; i += 1) {
        const k = i * 3;
        const d = body(pos[k], pos[k + 1], pos[k + 2]);
        if (d >= THICK) continue;
        const g = gradient(pos[k], pos[k + 1], pos[k + 2]);
        for (let c = 0; c < 3; c += 1) pos[k + c] += g[c] * (THICK - d);
        // Friction: take back part of the sliding motion.
        const mv = [pos[k] - prev[k], pos[k + 1] - prev[k + 1], pos[k + 2] - prev[k + 2]];
        const vn = mv[0] * g[0] + mv[1] * g[1] + mv[2] * g[2];
        const mu = close < 1 ? 0.05 : 0.32;
        for (let c = 0; c < 3; c += 1) pos[k + c] -= (mv[c] - vn * g[c]) * mu;
      }
      for (let i = 0; i < n * 3; i += 1) {
        const v = ((pos[i] - prev[i]) / h) * drag ** (1 / 4);
        vel[i] = Math.max(-260, Math.min(260, v));
      }
    }
  }
  return { pos, snapshots };
}

/* ---------- bake ---------- */

const SECONDS = 4.2;
const SIZES = {
  S: { w: 0.92, l: 0.94 },
  M: { w: 1, l: 1 },
  L: { w: 1.09, l: 1.05 },
};
const record = new Set(
  Array.from({ length: FRAMES }, (_, i) => Math.round((i / (FRAMES - 1)) ** 1.35 * SECONDS * 60)),
);
const cloth = buildCloth();

if (!isMainThread) {
  parentPort.postMessage(
    simulate(cloth, {
      ...SIZES[workerData],
      seconds: SECONDS,
      record: workerData === "M" ? record : undefined,
    }),
  );
} else {
  const mesh = bodyMesh();
  const results = Object.fromEntries(
    await Promise.all(
      Object.keys(SIZES).map(
        (name) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(new URL(import.meta.url), { workerData: name });
            worker.once("message", (result) => resolve([name, result]));
            worker.once("error", reject);
          }),
      ),
    ),
  );
  for (const [name, { pos: p }] of Object.entries(results)) {
    let [open, deep] = [0, 0];
    for (let s = 0; s < cloth.stitches.length; s += 2) {
      const [a, b] = [cloth.stitches[s] * 3, cloth.stitches[s + 1] * 3];
      open = Math.max(open, Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]));
    }
    for (let i = 0; i < p.length; i += 3) deep = Math.min(deep, body(p[i], p[i + 1], p[i + 2]));
    console.log(name, "widest seam", open.toFixed(2), "cm, deepest contact", deep.toFixed(2), "cm");
  }
  write(mesh, results);
}

function write(mesh, results) {
  const chunks = [];
  const layout = {};
  let offset = 0;
  const add = (name, array) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    const pad = (4 - (offset % 4)) % 4;
    if (pad) chunks.push(Buffer.alloc(pad));
    offset += pad;
    layout[name] = [offset, array.length];
    chunks.push(bytes);
    offset += bytes.length;
  };
  const quantise = (values) => Int16Array.from(values, (v) => Math.round(v * SCALE));
  const frames = results.M.snapshots;

  add("bodyPosition", quantise(mesh.pos));
  add(
    "bodyNormal",
    Int8Array.from(mesh.normals, (v) => Math.round(v * 127)),
  );
  add("bodyIndex", Uint16Array.from(mesh.index));
  add("uv", quantise(cloth.uv));
  add("panel", Uint8Array.from(cloth.panel));
  add(
    "trim",
    Uint8Array.from(cloth.trim, (v) => Math.round(v * 10)),
  );
  add("index", Uint16Array.from(cloth.index));
  add("stitches", Uint16Array.from(cloth.stitches));
  add("frames", quantise(frames.flatMap((frame) => Array.from(frame))));
  add("sizeS", quantise(results.S.pos));
  add("sizeL", quantise(results.L.pos));

  mkdirSync(OUT, { recursive: true });
  writeFileSync(new URL("tee.bin", OUT), Buffer.concat(chunks));
  writeFileSync(
    new URL("tee.json", OUT),
    JSON.stringify({ scale: SCALE, frames: frames.length, outlines: cloth.outlines, layout }),
  );
  console.log(cloth.panel.length, "cloth vertices,", frames.length, "frames,", offset, "bytes");
}
