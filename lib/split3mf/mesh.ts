import { decodePaint, type Bary } from "@/lib/split3mf/paint"
import { CUT_FACE, CUT_FACE_EXTRUDER, type Piece } from "@/lib/split3mf/read3mf"

/**
 * Pintura expandida: cada folha é um sub-triângulo de um triângulo de origem,
 * com o filamento já resolvido. Triângulos inteiros de uma cor viram uma folha
 * só, sem coordenadas próprias (baryStart = -1).
 */
export type Leaves = {
  count: number
  tri: Uint32Array
  extruder: Uint8Array
  /** Índice em `bary` (9 números por folha) ou -1 = triângulo inteiro. */
  baryStart: Int32Array
  bary: Float64Array
  /** Posições para exibição: 9 floats por folha. */
  positions: Float32Array
}

const WHOLE: [Bary, Bary, Bary] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

export function leafBary(leaves: Leaves, leaf: number): [Bary, Bary, Bary] {
  const start = leaves.baryStart[leaf]
  if (start < 0) return WHOLE
  const b = leaves.bary
  return [
    [b[start], b[start + 1], b[start + 2]],
    [b[start + 3], b[start + 4], b[start + 5]],
    [b[start + 6], b[start + 7], b[start + 8]],
  ]
}

export function expandLeaves(piece: Piece): Leaves {
  const triCount = piece.indices.length / 3
  const tri: number[] = []
  const extruder: number[] = []
  const baryStart: number[] = []
  const bary: number[] = []

  for (let t = 0; t < triCount; t++) {
    const paint = piece.paint[t]
    if (paint === CUT_FACE) {
      tri.push(t)
      extruder.push(CUT_FACE_EXTRUDER)
      baryStart.push(-1)
      continue
    }
    if (!paint) {
      tri.push(t)
      extruder.push(piece.baseExtruder)
      baryStart.push(-1)
      continue
    }
    const decoded = decodePaint(paint)
    if (decoded.length === 1) {
      tri.push(t)
      extruder.push(decoded[0].state || piece.baseExtruder)
      baryStart.push(-1)
      continue
    }
    for (const leaf of decoded) {
      tri.push(t)
      extruder.push(leaf.state || piece.baseExtruder)
      baryStart.push(bary.length)
      bary.push(...leaf.a, ...leaf.b, ...leaf.c)
    }
  }

  const count = tri.length
  const leaves: Leaves = {
    count,
    tri: Uint32Array.from(tri),
    extruder: Uint8Array.from(extruder),
    baryStart: Int32Array.from(baryStart),
    bary: Float64Array.from(bary),
    positions: new Float32Array(count * 9),
  }
  const { positions: P, indices: I } = piece
  for (let l = 0; l < count; l++) {
    const t = leaves.tri[l]
    const corners = leafBary(leaves, l)
    for (let c = 0; c < 3; c++) {
      const w = corners[c]
      for (let axis = 0; axis < 3; axis++) {
        leaves.positions[l * 9 + c * 3 + axis] =
          w[0] * P[I[t * 3] * 3 + axis] +
          w[1] * P[I[t * 3 + 1] * 3 + axis] +
          w[2] * P[I[t * 3 + 2] * 3 + axis]
      }
    }
  }
  return leaves
}

/** Início das folhas de cada triângulo (são contíguas): leafStart[t] até leafStart[t + 1]. */
export function leafStartOf(leaves: Leaves, triCount: number): Uint32Array {
  const leafStart = new Uint32Array(triCount + 1)
  for (let l = 0; l < leaves.count; l++) leafStart[leaves.tri[l] + 1]++
  for (let t = 0; t < triCount; t++) leafStart[t + 1] += leafStart[t]
  return leafStart
}

/**
 * Folhas novas só para os triângulos `changed` (pintura editada), copiando o
 * resto. As coordenadas baricêntricas antigas ficam no começo de `bary` (as
 * dos triângulos trocados viram lixo; quem chama compacta de vez em quando
 * com `expandLeaves`).
 */
export function spliceLeaves(piece: Piece, leaves: Leaves, leafStart: Uint32Array, changed: number[]): Leaves {
  const sorted = [...new Set(changed)].sort((a, b) => a - b)
  const fresh = sorted.map((t) => {
    const one = expandLeaves({ ...piece, indices: piece.indices.subarray(t * 3, t * 3 + 3), paint: [piece.paint[t]] })
    return { t, one }
  })
  let count = leaves.count
  let extraBary = 0
  for (const { t, one } of fresh) {
    count += one.count - (leafStart[t + 1] - leafStart[t])
    extraBary += one.bary.length
  }
  const out: Leaves = {
    count,
    tri: new Uint32Array(count),
    extruder: new Uint8Array(count),
    baryStart: new Int32Array(count),
    bary: new Float64Array(leaves.bary.length + extraBary),
    positions: new Float32Array(count * 9),
  }
  out.bary.set(leaves.bary)
  let src = 0
  let dst = 0
  let baryAt = leaves.bary.length
  const copy = (until: number) => {
    const n = until - src
    if (n <= 0) return
    out.tri.set(leaves.tri.subarray(src, until), dst)
    out.extruder.set(leaves.extruder.subarray(src, until), dst)
    out.baryStart.set(leaves.baryStart.subarray(src, until), dst)
    out.positions.set(leaves.positions.subarray(src * 9, until * 9), dst * 9)
    dst += n
    src = until
  }
  for (const { t, one } of fresh) {
    copy(leafStart[t])
    src = leafStart[t + 1]
    out.bary.set(one.bary, baryAt)
    for (let l = 0; l < one.count; l++) {
      out.tri[dst] = t
      out.extruder[dst] = one.extruder[l]
      out.baryStart[dst] = one.baryStart[l] < 0 ? -1 : one.baryStart[l] + baryAt
      dst++
    }
    out.positions.set(one.positions, (dst - one.count) * 9)
    baryAt += one.bary.length
  }
  copy(leaves.count)
  return out
}

/** Folha do triângulo t que contém o ponto (o mais próximo, se cair numa aresta). */
export function leafAtPoint(piece: Piece, leaves: Leaves, leafStart: Uint32Array, t: number, point: readonly number[]): number {
  const first = leafStart[t]
  const last = leafStart[t + 1]
  if (last - first <= 1) return first
  const { positions: P, indices: I } = piece
  const corner = (c: number) => [P[I[t * 3 + c] * 3], P[I[t * 3 + c] * 3 + 1], P[I[t * 3 + c] * 3 + 2]]
  const A = corner(0), B = corner(1), C = corner(2)
  const v0 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]]
  const v1 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]]
  const v2 = [point[0] - A[0], point[1] - A[1], point[2] - A[2]]
  const d = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const d00 = d(v0, v0), d01 = d(v0, v1), d11 = d(v1, v1), d20 = d(v2, v0), d21 = d(v2, v1)
  const den = d00 * d11 - d01 * d01 || 1
  const u = (d11 * d20 - d01 * d21) / den
  const w = (d00 * d21 - d01 * d20) / den
  let best = first
  let bestScore = -Infinity
  for (let l = first; l < last; l++) {
    const [a, b, c] = leafBary(leaves, l)
    const x1 = b[1] - a[1], y1 = b[2] - a[2]
    const x2 = c[1] - a[1], y2 = c[2] - a[2]
    const det = x1 * y2 - x2 * y1
    if (!det) continue
    const s = ((u - a[1]) * y2 - x2 * (w - a[2])) / det
    const r = (x1 * (w - a[2]) - (u - a[1]) * y1) / det
    const score = Math.min(s, r, 1 - s - r)
    if (score > bestScore) {
      bestScore = score
      best = l
    }
  }
  return best
}

/** Normal unitária de cada triângulo. */
export function faceNormals(piece: Piece): Float32Array {
  const { positions: P, indices: I } = piece
  const out = new Float32Array(I.length)
  for (let t = 0; t < I.length / 3; t++) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2]
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    out[t * 3] = nx / len
    out[t * 3 + 1] = ny / len
    out[t * 3 + 2] = nz / len
  }
  return out
}

/** Área de cada triângulo de origem (mm²). */
export function triangleArea(piece: Piece, t: number) {
  const { positions: P, indices: I } = piece
  const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3
  const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2]
  const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
}

/** Normais por vértice, ponderadas pela área das faces vizinhas. */
export function vertexNormals(piece: Piece): Float32Array {
  const { positions: P, indices: I } = piece
  const n = new Float64Array(P.length)
  for (let i = 0; i < I.length; i += 3) {
    const a = I[i] * 3
    const b = I[i + 1] * 3
    const c = I[i + 2] * 3
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2]
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    for (const v of [a, b, c]) {
      n[v] += nx
      n[v + 1] += ny
      n[v + 2] += nz
    }
  }
  const out = new Float32Array(P.length)
  for (let v = 0; v < n.length; v += 3) {
    const len = Math.hypot(n[v], n[v + 1], n[v + 2]) || 1
    out[v] = n[v] / len
    out[v + 1] = n[v + 1] / len
    out[v + 2] = n[v + 2] / len
  }
  return out
}

class UnionFind {
  parent: Int32Array
  constructor(size: number) {
    this.parent = new Int32Array(size).map((_, i) => i)
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]]
      x = this.parent[x]
    }
    return x
  }
  union(a: number, b: number) {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent[ra] = rb
  }
}

const EPS = 1e-9

/** Vizinhança entre triângulos de origem, calculada uma vez por peça. */
export type Topology = {
  /** 3 por triângulo: vizinho do outro lado da aresta (canto e → e+1), ou -1. */
  neighbor: Int32Array
  /** Folhas do triângulo t: leafStart[t] até leafStart[t + 1] (são contíguas). */
  leafStart: Uint32Array
}

export function buildTopology(piece: Piece, leaves: Leaves): Topology {
  const I = piece.indices
  const triCount = I.length / 3
  const vertexCount = piece.positions.length / 3
  const neighbor = new Int32Array(triCount * 3).fill(-1)
  const open = new Map<number, number>()
  for (let t = 0; t < triCount; t++) {
    for (let e = 0; e < 3; e++) {
      const a = I[t * 3 + e]
      const b = I[t * 3 + ((e + 1) % 3)]
      if (a === b) continue
      const key = Math.min(a, b) * vertexCount + Math.max(a, b)
      const other = open.get(key)
      if (other === undefined) {
        open.set(key, t * 3 + e)
      } else {
        neighbor[t * 3 + e] = Math.floor(other / 3)
        neighbor[other] = t
        open.delete(key)
      }
    }
  }
  return { neighbor, leafStart: leafStartOf(leaves, triCount) }
}

/**
 * Trechos das folhas do triângulo `t` (com o filamento dado) que caem sobre a
 * aresta global (va, vb), como intervalos [t0, t1] medidos a partir de va.
 */
function edgeIntervals(
  piece: Piece,
  leaves: Leaves,
  topo: Topology,
  t: number,
  va: number,
  vb: number,
  include: Uint8Array,
  out: number[]
) {
  const I = piece.indices
  const V = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]]
  const ia = V.indexOf(va)
  const ib = V.indexOf(vb)
  if (ia < 0 || ib < 0) return
  const k = 3 - ia - ib
  for (let l = topo.leafStart[t]; l < topo.leafStart[t + 1]; l++) {
    if (!include[l]) continue
    const c = leafBary(leaves, l)
    for (let e = 0; e < 3; e++) {
      const p = c[e]
      const q = c[(e + 1) % 3]
      if (p[k] !== 0 || q[k] !== 0) continue
      out.push(l, Math.min(p[ib], q[ib]), Math.max(p[ib], q[ib]))
    }
  }
}

/** Componentes conectados das folhas de um filamento (-1 = outra cor). */
export function colorComponents(piece: Piece, leaves: Leaves, topo: Topology, extruder: number): Int32Array {
  return components(piece, leaves, topo, leaves.extruder.map((e) => (e === extruder ? 1 : 0)))
}

/**
 * Componentes conectados (por aresta) das folhas marcadas em `include`. Lida
 * com as junções em "T" da subdivisão: duas folhas são vizinhas quando trechos
 * de aresta delas se sobrepõem, não só quando compartilham vértices.
 * Devolve o rótulo do componente por folha (-1 = não incluída).
 */
export function components(piece: Piece, leaves: Leaves, topo: Topology, include: Uint8Array): Int32Array {
  const I = piece.indices
  const triCount = I.length / 3
  const uf = new UnionFind(leaves.count)
  const isWhole = (t: number) =>
    topo.leafStart[t + 1] - topo.leafStart[t] === 1 && leaves.baryStart[topo.leafStart[t]] < 0
  const intervals: number[] = []

  for (let t = 0; t < triCount; t++) {
    const first = topo.leafStart[t]
    if (isWhole(t)) {
      if (!include[first]) continue
      for (let e = 0; e < 3; e++) {
        const n = topo.neighbor[t * 3 + e]
        // Vizinho subdividido é tratado a partir do lado dele.
        if (n > t && isWhole(n) && include[topo.leafStart[n]]) {
          uf.union(first, topo.leafStart[n])
        }
      }
      continue
    }

    // Triângulo subdividido: arestas internas entre as próprias folhas...
    const segs: number[] = []
    for (let l = first; l < topo.leafStart[t + 1]; l++) {
      if (!include[l]) continue
      const c = leafBary(leaves, l)
      for (let e = 0; e < 3; e++) {
        const p = c[e]
        const q = c[(e + 1) % 3]
        if ((p[0] === 0 && q[0] === 0) || (p[1] === 0 && q[1] === 0) || (p[2] === 0 && q[2] === 0)) continue
        segs.push(l, p[0], p[1], q[0], q[1])
      }
    }
    for (let i = 0; i < segs.length; i += 5) {
      const la = segs[i], ax = segs[i + 1], ay = segs[i + 2]
      const dx = segs[i + 3] - ax, dy = segs[i + 4] - ay
      const len2 = dx * dx + dy * dy
      for (let j = i + 5; j < segs.length; j += 5) {
        const lb = segs[j]
        if (la === lb || uf.find(la) === uf.find(lb)) continue
        const cx = segs[j + 1], cy = segs[j + 2], ex = segs[j + 3], ey = segs[j + 4]
        if (Math.abs(dx * (cy - ay) - dy * (cx - ax)) > EPS) continue
        if (Math.abs(dx * (ey - ay) - dy * (ex - ax)) > EPS) continue
        const s0 = ((cx - ax) * dx + (cy - ay) * dy) / len2
        const s1 = ((ex - ax) * dx + (ey - ay) * dy) / len2
        if (Math.min(1, Math.max(s0, s1)) - Math.max(0, Math.min(s0, s1)) > EPS) uf.union(la, lb)
      }
    }

    // ...e as arestas de origem, contra o triângulo vizinho (inteiro ou não).
    for (let e = 0; e < 3; e++) {
      const va = I[t * 3 + e]
      const vb = I[t * 3 + ((e + 1) % 3)]
      intervals.length = 0
      edgeIntervals(piece, leaves, topo, t, va, vb, include, intervals)
      const n = topo.neighbor[t * 3 + e]
      if (n >= 0) edgeIntervals(piece, leaves, topo, n, va, vb, include, intervals)
      if (intervals.length <= 3) continue
      const entries: [number, number, number][] = []
      for (let i = 0; i < intervals.length; i += 3) {
        entries.push([intervals[i], intervals[i + 1], intervals[i + 2]])
      }
      entries.sort((a, b) => a[1] - b[1])
      let active: [number, number, number][] = []
      for (const cur of entries) {
        active = active.filter((o) => o[2] > cur[1] + EPS)
        for (const o of active) uf.union(o[0], cur[0])
        active.push(cur)
      }
    }
  }

  const labels = new Int32Array(leaves.count).fill(-1)
  const ids = new Map<number, number>()
  for (let l = 0; l < leaves.count; l++) {
    if (!include[l]) continue
    const root = uf.find(l)
    let id = ids.get(root)
    if (id === undefined) ids.set(root, (id = ids.size))
    labels[l] = id
  }
  return labels
}

/** Área de cada folha (mm²). */
export function leafArea(leaves: Leaves, l: number) {
  const P = leaves.positions
  const o = l * 9
  const ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2]
  const vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2]
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
}

/**
 * Preenche os furos de uma seleção: pedaços do resto da peça totalmente
 * cercados por ela (ilhas de outra cor) passam a fazer parte da seleção.
 * O "lado de fora" é o maior componente (em área) do que não está selecionado.
 */
export function fillHoles(piece: Piece, leaves: Leaves, topo: Topology, mask: Uint8Array): number {
  const outside = components(piece, leaves, topo, mask.map((m) => (m ? 0 : 1)))
  const area = new Map<number, number>()
  for (let l = 0; l < leaves.count; l++) {
    if (outside[l] >= 0) area.set(outside[l], (area.get(outside[l]) ?? 0) + leafArea(leaves, l))
  }
  let largest = -1
  let best = -1
  for (const [label, a] of area) if (a > best) [largest, best] = [label, a]
  let filled = 0
  for (let l = 0; l < leaves.count; l++) {
    if (outside[l] >= 0 && outside[l] !== largest) {
      mask[l] = 1
      filled++
    }
  }
  return filled
}
