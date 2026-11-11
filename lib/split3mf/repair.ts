import type { ManifoldToplevel, Vec2 } from "manifold-3d"

import { decodeTree, encodeState, forEachLeaf, isLeaf, rotatePaint } from "@/lib/split3mf/paint"
import { CUT_FACE, type Piece } from "@/lib/split3mf/read3mf"
import { inheritPaint, pieceManifold, toPiece, type MeshGL } from "@/lib/split3mf/split"
import { keep, release, type Ctx } from "@/lib/split3mf/geom"

type Vec3 = [number, number, number]

export type MeshReport = {
  triangles: number
  holes: number
  flipped: number
  nonManifoldEdges: number
  zeroArea: number
  loosePieces: number
  /** Malha aceita pelo Manifold (fechada e consistente)? */
  closed: boolean
  /** Arestas abertas para desenhar: 6 floats por aresta. */
  openEdges: Float32Array
}

const AREA_EPS = 1e-10

function vtx(P: Float32Array, i: number): Vec3 {
  return [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]
}

function area2(P: Float32Array, a: number, b: number, c: number) {
  const A = vtx(P, a), B = vtx(P, b), C = vtx(P, c)
  const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]]
  const v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]]
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
}

/** Arestas não orientadas → triângulos (com o sentido em que cada um a percorre). */
function edgeMap(I: Uint32Array, vertexCount: number) {
  const map = new Map<number, number[]>()
  for (let t = 0; t < I.length / 3; t++) {
    for (let e = 0; e < 3; e++) {
      const a = I[t * 3 + e]
      const b = I[t * 3 + ((e + 1) % 3)]
      if (a === b) continue
      const key = Math.min(a, b) * vertexCount + Math.max(a, b)
      let list = map.get(key)
      if (!list) map.set(key, (list = []))
      // sinal: + se o triângulo vai do menor para o maior
      list.push(a < b ? t + 1 : -(t + 1))
    }
  }
  return map
}

/** Componentes conectados por vértice. */
function components(I: Uint32Array, vertexCount: number, alive?: Uint8Array) {
  const parent = new Int32Array(vertexCount).map((_, i) => i)
  const find = (x: number) => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]]
    return x
  }
  for (let t = 0; t < I.length / 3; t++) {
    if (alive && !alive[t]) continue
    const a = find(I[t * 3]), b = find(I[t * 3 + 1]), c = find(I[t * 3 + 2])
    parent[a] = b
    parent[find(c)] = find(b)
  }
  const label = new Int32Array(I.length / 3)
  const ids = new Map<number, number>()
  for (let t = 0; t < I.length / 3; t++) {
    const r = find(I[t * 3])
    let id = ids.get(r)
    if (id === undefined) ids.set(r, (id = ids.size))
    label[t] = id
  }
  return { label, count: ids.size }
}

/**
 * Orienta os triângulos de forma consistente (busca em largura pelas arestas
 * com exatamente dois triângulos) e devolve quais precisam ser virados;
 * componentes fechados com volume negativo (do avesso) são virados inteiros.
 */
function orientation(P: Float32Array, I: Uint32Array, edges: Map<number, number[]>, vertexCount: number) {
  const triCount = I.length / 3
  const flip = new Int8Array(triCount).fill(-1)
  const neighbors = (t: number) => {
    const out: [number, boolean][] = []
    for (let e = 0; e < 3; e++) {
      const a = I[t * 3 + e]
      const b = I[t * 3 + ((e + 1) % 3)]
      const list = edges.get(Math.min(a, b) * vertexCount + Math.max(a, b))
      if (!list || list.length !== 2) continue
      const [x, y] = list
      const other = Math.abs(x) - 1 === t ? y : x
      // Mesmo sentido na aresta compartilhada = orientação oposta.
      out.push([Math.abs(other) - 1, Math.sign(x) === Math.sign(y)])
    }
    return out
  }
  const compTris: number[][] = []
  for (let seed = 0; seed < triCount; seed++) {
    if (flip[seed] >= 0) continue
    flip[seed] = 0
    const queue = [seed]
    const members: number[] = []
    while (queue.length) {
      const t = queue.pop()!
      members.push(t)
      for (const [o, inconsistent] of neighbors(t)) {
        if (flip[o] >= 0) continue
        flip[o] = inconsistent ? 1 - flip[t] : flip[t]
        queue.push(o)
      }
    }
    // Fica a orientação da maioria; o volume decide se o componente está do avesso.
    const flipped = members.filter((t) => flip[t] === 1).length
    if (flipped > members.length / 2) for (const t of members) flip[t] = 1 - flip[t]
    let volume = 0
    for (const t of members) {
      const [a, b, c] = flip[t] ? [I[t * 3], I[t * 3 + 2], I[t * 3 + 1]] : [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]]
      const A = vtx(P, a), B = vtx(P, b), C = vtx(P, c)
      volume += A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0])
    }
    if (volume < 0) for (const t of members) flip[t] = 1 - flip[t]
    compTris.push(members)
  }
  return flip
}

export function analyzeMesh(piece: Piece, wasm: ManifoldToplevel): MeshReport {
  const { positions: P, indices: I } = piece
  const vertexCount = P.length / 3
  const triCount = I.length / 3
  const edges = edgeMap(I, vertexCount)
  let nonManifold = 0
  const open: number[] = []
  for (const [key, list] of edges) {
    if (list.length > 2) nonManifold++
    if (list.length === 1) {
      const lo = Math.floor(key / vertexCount)
      const hi = key - lo * vertexCount
      open.push(...vtx(P, lo), ...vtx(P, hi))
    }
  }
  let zeroArea = 0
  for (let t = 0; t < triCount; t++) if (area2(P, I[t * 3], I[t * 3 + 1], I[t * 3 + 2]) < AREA_EPS) zeroArea++
  const flip = orientation(P, I, edges, vertexCount)
  let flipped = 0
  for (const f of flip) flipped += f
  const { count } = components(I, vertexCount)
  const holes = countLoops(boundaryEdges(I, edges, vertexCount))

  let closed = false
  const ctx: Ctx = { wasm, trash: [] }
  try {
    pieceManifold(ctx, piece)
    closed = true
  } catch {
    closed = false
  } finally {
    release(ctx)
  }
  return {
    triangles: triCount,
    holes,
    flipped,
    nonManifoldEdges: nonManifold,
    zeroArea,
    loosePieces: Math.max(0, count - 1),
    closed,
    openEdges: Float32Array.from(open),
  }
}

/** Arestas abertas, no sentido do triângulo que as tem. */
function boundaryEdges(I: Uint32Array, edges: Map<number, number[]>, vertexCount: number) {
  const out: [number, number][] = []
  for (const [key, list] of edges) {
    if (list.length !== 1) continue
    const lo = Math.floor(key / vertexCount)
    const hi = key - lo * vertexCount
    out.push(list[0] > 0 ? [lo, hi] : [hi, lo])
  }
  return out
}

function chainLoops(open: [number, number][]) {
  const next = new Map<number, number[]>()
  for (const [a, b] of open) {
    const list = next.get(a)
    if (list) list.push(b)
    else next.set(a, [b])
  }
  const loops: number[][] = []
  for (const [a] of open) {
    while (next.get(a)?.length) {
      const loop = [a]
      let v = next.get(a)!.pop()!
      let guard = 0
      while (v !== a && guard++ < open.length) {
        loop.push(v)
        const list = next.get(v)
        if (!list?.length) break
        v = list.pop()!
      }
      if (v === a && loop.length >= 3) loops.push(loop)
    }
  }
  return loops
}

function countLoops(open: [number, number][]) {
  return chainLoops(open).length || (open.length ? 1 : 0)
}

/** Estado predominante de um triângulo pintado (para triângulos refeitos). */
function dominant(paint: string | null): string | null {
  if (!paint || paint === CUT_FACE) return paint
  const tree = decodeTree(paint)
  if (isLeaf(tree)) return paint
  const votes = new Map<number, number>()
  forEachLeaf(tree, [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const, (leaf, c) => {
    // Área baricêntrica (proporcional à área real).
    const a = Math.abs((c[1][1] - c[0][1]) * (c[2][2] - c[0][2]) - (c[2][1] - c[0][1]) * (c[1][2] - c[0][2]))
    votes.set(leaf.s, (votes.get(leaf.s) ?? 0) + a)
  })
  const best = [...votes.entries()].sort((x, y) => y[1] - x[1])[0][0]
  return encodeState(best)
}

export type RepairResult = { piece: Piece; fixed: string[] }

/**
 * Conserta a malha: tira triângulos degenerados e duplicados (dividindo o
 * vizinho de lascas de área zero), desfaz faces invertidas, fecha furos e,
 * opcionalmente, remove pedacinhos soltos. A pintura dos triângulos que
 * ficam é mantida.
 */
export function repairMesh(piece: Piece, wasm: ManifoldToplevel, { removeLoose }: { removeLoose: boolean }): RepairResult {
  const P = Array.from(piece.positions)
  let tris: number[] = Array.from(piece.indices)
  let paint: (string | null)[] = piece.paint.slice()
  const fixed: string[] = []
  const pos = () => Float32Array.from(P)
  const vcount = () => P.length / 3

  // 1. Degenerados: índice repetido sai; lasca de área zero divide o vizinho.
  {
    const positions = pos()
    let removed = 0
    let splits = 0
    for (let pass = 0; pass < 3; pass++) {
      const I = Uint32Array.from(tris)
      const edges = edgeMap(I, vcount())
      const alive = new Uint8Array(I.length / 3).fill(1)
      const extra: number[] = []
      const extraPaint: (string | null)[] = []
      let changed = false
      for (let t = 0; t < I.length / 3; t++) {
        const [a, b, c] = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]]
        if (a === b || b === c || a === c) {
          alive[t] = 0
          removed++
          changed = true
          continue
        }
        if (area2(positions, a, b, c) >= AREA_EPS) continue
        // Vértice do meio da lasca (colinear) e a aresta longa oposta a ele.
        const len = (x: number, y: number) => Math.hypot(...vtx(positions, x).map((v, k) => v - vtx(positions, y)[k]))
        const sides: [number, number, number][] = [
          [a, b, c],
          [b, c, a],
          [c, a, b],
        ]
        const [p, q, mid] = sides.sort((x, y) => len(y[0], y[1]) - len(x[0], x[1]))[0]
        const list = edges.get(Math.min(p, q) * vcount() + Math.max(p, q)) ?? []
        const other = list.map((s) => Math.abs(s) - 1).find((o) => o !== t && alive[o])
        alive[t] = 0
        removed++
        changed = true
        if (other === undefined) continue
        const O = [I[other * 3], I[other * 3 + 1], I[other * 3 + 2]]
        const k = O.findIndex((v, i) => v === q && O[(i + 1) % 3] === p) // o vizinho percorre q→p
        if (k < 0) continue
        const r = O[(k + 2) % 3]
        alive[other] = 0
        extra.push(q, mid, r, mid, p, r)
        const kept = dominant(paint[other])
        extraPaint.push(kept, kept)
        splits++
      }
      if (!changed) break
      const nextTris: number[] = []
      const nextPaint: (string | null)[] = []
      for (let t = 0; t < I.length / 3; t++) {
        if (!alive[t]) continue
        nextTris.push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2])
        nextPaint.push(paint[t])
      }
      tris = nextTris.concat(extra)
      paint = nextPaint.concat(extraPaint)
    }
    if (removed) fixed.push(`${removed} triângulo(s) degenerado(s) removido(s)${splits ? `, ${splits} vizinho(s) refeito(s)` : ""}`)
  }

  // 2. Duplicados (mesmos 3 vértices).
  {
    const seen = new Set<string>()
    const nextTris: number[] = []
    const nextPaint: (string | null)[] = []
    for (let t = 0; t < tris.length / 3; t++) {
      const key = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]].sort((x, y) => x - y).join(",")
      if (seen.has(key)) continue
      seen.add(key)
      nextTris.push(tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2])
      nextPaint.push(paint[t])
    }
    const dup = tris.length / 3 - nextTris.length / 3
    if (dup) fixed.push(`${dup} triângulo(s) duplicado(s) removido(s)`)
    tris = nextTris
    paint = nextPaint
  }

  // 3. Pedaços soltos pequenos (menos de 2% da área do maior).
  if (removeLoose) {
    const I = Uint32Array.from(tris)
    const positions = pos()
    const { label, count } = components(I, vcount())
    if (count > 1) {
      const areas = new Float64Array(count)
      for (let t = 0; t < I.length / 3; t++) areas[label[t]] += area2(positions, I[t * 3], I[t * 3 + 1], I[t * 3 + 2])
      const biggest = Math.max(...areas)
      const nextTris: number[] = []
      const nextPaint: (string | null)[] = []
      let dropped = 0
      const droppedComps = new Set<number>()
      for (let t = 0; t < I.length / 3; t++) {
        if (areas[label[t]] < biggest * 0.02) {
          droppedComps.add(label[t])
          dropped++
          continue
        }
        nextTris.push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2])
        nextPaint.push(paint[t])
      }
      if (dropped) fixed.push(`${droppedComps.size} pedaço(s) solto(s) removido(s)`)
      tris = nextTris
      paint = nextPaint
    }
  }

  // 4. Orientação consistente, para fora.
  {
    const I = Uint32Array.from(tris)
    const flip = orientation(pos(), I, edgeMap(I, vcount()), vcount())
    let n = 0
    for (let t = 0; t < flip.length; t++) {
      if (!flip[t]) continue
      n++
      ;[tris[t * 3 + 1], tris[t * 3 + 2]] = [tris[t * 3 + 2], tris[t * 3 + 1]]
      // A pintura é relativa à ordem dos cantos: trocar dois deles a deixa
      // espelhada; fica a cor predominante.
      paint[t] = dominant(paint[t])
    }
    if (n) fixed.push(`${n} face(s) invertida(s) corrigida(s)`)
  }

  // 5. Furos: cada laço de borda vira uma tampa (triangulação projetada, ou leque).
  {
    const I = Uint32Array.from(tris)
    const loops = chainLoops(boundaryEdges(I, edgeMap(I, vcount()), vcount()))
    for (const loop of loops) {
      // Furo: percorre ao contrário das arestas existentes.
      const hole = loop.slice().reverse()
      const pts = hole.map((i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]] as Vec3)
      // Normal de Newell.
      const n: Vec3 = [0, 0, 0]
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length]
        n[0] += (a[1] - b[1]) * (a[2] + b[2])
        n[1] += (a[2] - b[2]) * (a[0] + b[0])
        n[2] += (a[0] - b[0]) * (a[1] + b[1])
      }
      const len = Math.hypot(...n) || 1
      const N: Vec3 = [n[0] / len, n[1] / len, n[2] / len]
      const helper: Vec3 = Math.abs(N[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
      const ux = helper[1] * N[2] - helper[2] * N[1], uy = helper[2] * N[0] - helper[0] * N[2], uz = helper[0] * N[1] - helper[1] * N[0]
      const ul = Math.hypot(ux, uy, uz) || 1
      const u: Vec3 = [ux / ul, uy / ul, uz / ul]
      const v: Vec3 = [N[1] * u[2] - N[2] * u[1], N[2] * u[0] - N[0] * u[2], N[0] * u[1] - N[1] * u[0]]
      const flat = pts.map((p) => [p[0] * u[0] + p[1] * u[1] + p[2] * u[2], p[0] * v[0] + p[1] * v[1] + p[2] * v[2]] as Vec2)
      let cap: Vec3[] | null = null
      try {
        cap = wasm.triangulate([flat])
        if (cap.length !== hole.length - 2) cap = null
      } catch {
        cap = null
      }
      if (cap) {
        for (const [a, b, c] of cap) {
          tris.push(hole[a], hole[b], hole[c])
          paint.push(null)
        }
      } else {
        const c: Vec3 = [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length) as Vec3
        const ci = P.length / 3
        P.push(...c)
        for (let i = 0; i < hole.length; i++) {
          tris.push(hole[i], hole[(i + 1) % hole.length], ci)
          paint.push(null)
        }
      }
    }
    if (loops.length) fixed.push(`${loops.length} furo(s) fechado(s)`)
  }

  if (!fixed.length) fixed.push("Nada para consertar")
  return { piece: { ...piece, positions: Float32Array.from(P), indices: Uint32Array.from(tris), paint }, fixed }
}

/**
 * Simplifica até ~`keepPct`% dos triângulos. Usa o simplify do Manifold
 * (remove primeiro onde a superfície mexe menos, ou seja, nas áreas planas),
 * com faceID = classe de cor: bordas de cor e faces de corte não se mexem.
 * Triângulos com pintura subdividida ganham uma classe própria cada.
 */
export function simplifyMesh(
  piece: Piece,
  wasm: ManifoldToplevel,
  keepPct: number,
  onProgress: (stage: string) => void = () => {}
): { piece: Piece; before: number; after: number } {
  const ctx: Ctx = { wasm, trash: [] }
  try {
    const triCount = piece.indices.length / 3
    const classOf = new Map<string, number>()
    const classPaint: (string | null)[] = []
    const classTri: number[] = []
    const faceID = new Uint32Array(triCount)
    for (let t = 0; t < triCount; t++) {
      const p = piece.paint[t]
      const whole = p === null || p === CUT_FACE || isLeaf(decodeTree(p))
      const key = whole ? `w${p ?? "base"}` : `t${t}`
      let id = classOf.get(key)
      if (id === undefined) {
        id = classPaint.length
        classOf.set(key, id)
        classPaint.push(p)
        classTri.push(whole ? -1 : t)
      }
      faceID[t] = id
    }
    const id = wasm.Manifold.reserveIDs(1)
    let source
    try {
      const mesh = new wasm.Mesh({
        numProp: 3,
        vertProperties: piece.positions,
        triVerts: piece.indices,
        faceID,
        runIndex: Uint32Array.from([0, piece.indices.length]),
        runOriginalID: Uint32Array.from([id]),
      })
      mesh.merge()
      source = keep(ctx, new wasm.Manifold(mesh))
    } catch {
      throw new Error("A malha não é fechada. Use Reparar antes de simplificar.")
    }
    const target = Math.max(4, Math.round((triCount * keepPct) / 100))
    const size = (() => {
      const b = source.boundingBox()
      return Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2])
    })()
    // Busca binária da tolerância que chega perto do alvo.
    let lo = 0
    let hi = size * 0.02
    let best = source
    let bestCount = triCount
    for (let it = 0; it < 14; it++) {
      onProgress(`Simplificando (${it + 1}/14)`)
      const tol = (lo + hi) / 2
      const r = keep(ctx, source.simplify(tol))
      const n = r.numTri()
      if (n > target) lo = tol
      else hi = tol
      if (Math.abs(n - target) < Math.abs(bestCount - target)) {
        best = r
        bestCount = n
      }
      if (Math.abs(n - target) <= Math.max(50, target * 0.02)) break
    }
    const { positions: P, indices: I } = piece
    const out = toPiece(best, { id: piece.id, name: piece.name, baseExtruder: piece.baseExtruder }, (mesh: MeshGL, t: number) => {
      const cls = mesh.faceID[t]
      const f = classTri[cls]
      if (f < 0) return classPaint[cls]
      // Pintura subdividida: só vale se o triângulo ficou igual; senão, a cor predominante.
      const same = [0, 1, 2].every((c) => {
        const o = I[f * 3 + c] * 3
        return [0, 1, 2].some((k) => {
          const v = mesh.triVerts[t * 3 + k] * mesh.numProp
          return (
            Math.abs(mesh.vertProperties[v] - P[o]) + Math.abs(mesh.vertProperties[v + 1] - P[o + 1]) + Math.abs(mesh.vertProperties[v + 2] - P[o + 2]) < 1e-5
          )
        })
      })
      if (!same) return dominant(piece.paint[f])
      // Mesmos cantos, mas a ordem pode ter girado: a árvore é relativa ao 1º canto.
      const first = mesh.triVerts[t * 3] * mesh.numProp
      const k = [0, 1, 2].findIndex((c) => {
        const o = I[f * 3 + c] * 3
        return Math.abs(mesh.vertProperties[first] - P[o]) + Math.abs(mesh.vertProperties[first + 1] - P[o + 1]) + Math.abs(mesh.vertProperties[first + 2] - P[o + 2]) < 1e-5
      })
      return k < 0 ? dominant(piece.paint[f]) : rotatePaint(piece.paint[f], k)
    })
    return { piece: out, before: triCount, after: out.indices.length / 3 }
  } finally {
    release(ctx)
  }
}

/**
 * Junta as peças num modelo só, cada uma com a sua cor pintada — para
 * modelos em que as cores já vêm como peças separadas. Peças que se tocam ou
 * se sobrepõem viram um sólido; as afastadas ficam como cascas do mesmo objeto.
 */
export function weldPieces(pieces: Piece[], wasm: ManifoldToplevel): Piece {
  const ctx: Ctx = { wasm, trash: [] }
  try {
    const sources = new Map<number, { piece: Piece; paint: ReturnType<typeof inheritPaint> }>()
    const parts = pieces.map((p) => {
      const { m, id } = pieceManifold(ctx, p)
      sources.set(id, { piece: p, paint: inheritPaint(p, id) })
      return m
    })
    const union = parts.length === 1 ? parts[0] : keep(ctx, wasm.Manifold.union(parts))
    const base = pieces[0].baseExtruder
    return toPiece(union, { id: pieces[0].id, name: pieces[0].name, baseExtruder: base }, (mesh, t, run) => {
      const s = sources.get(mesh.runOriginalID[run])
      if (!s) return null
      const p = s.paint(mesh, t, run)
      // null = cor base da peça de origem, que pode não ser a do modelo novo.
      if (p === null) return s.piece.baseExtruder === base ? null : encodeState(s.piece.baseExtruder)
      return p === CUT_FACE ? null : p
    })
  } finally {
    release(ctx)
  }
}
