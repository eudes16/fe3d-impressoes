import { leafBary, type Leaves } from "@/lib/split3mf/mesh"
import type { Bary } from "@/lib/split3mf/paint"
import type { Piece } from "@/lib/split3mf/read3mf"

type Classified =
  | { kind: "vertex"; v: number }
  | { kind: "edge"; lo: number; hi: number; s: number }
  | { kind: "inner" }

/** Onde um ponto baricêntrico cai no triângulo t: canto, aresta de origem ou interior. */
function classify(I: Uint32Array, t: number, b: Bary): Classified {
  const zeros = (b[0] === 0 ? 1 : 0) + (b[1] === 0 ? 1 : 0) + (b[2] === 0 ? 1 : 0)
  if (zeros >= 2) return { kind: "vertex", v: I[t * 3 + (b[0] !== 0 ? 0 : b[1] !== 0 ? 1 : 2)] }
  if (zeros === 1) {
    const k = b[0] === 0 ? 0 : b[1] === 0 ? 1 : 2
    const { lo, hi, hiCorner } = sourceEdge(I, t, k)
    return { kind: "edge", lo, hi, s: b[hiCorner] }
  }
  return { kind: "inner" }
}

/** Aresta de origem oposta ao canto k: vértices globais e qual canto é o de maior índice. */
function sourceEdge(I: Uint32Array, t: number, k: number) {
  const i = (k + 1) % 3
  const j = (k + 2) % 3
  const vi = I[t * 3 + i]
  const vj = I[t * 3 + j]
  const hiCorner = vi > vj ? i : j
  return { lo: Math.min(vi, vj), hi: Math.max(vi, vj), hiCorner, loCorner: hiCorner === i ? j : i }
}

/** Chave que identifica o mesmo ponto visto de triângulos vizinhos. */
function pointKey(I: Uint32Array, t: number, b: Bary) {
  const c = classify(I, t, b)
  if (c.kind === "vertex") return `v${c.v}`
  if (c.kind === "edge") return `e${c.lo},${c.hi},${c.s}`
  return `i${t},${b[1]},${b[2]}`
}

export type SelectionSurface = {
  /** Cada ponto: triângulo de origem + coordenadas baricêntricas. */
  points: { t: number; b: Bary }[]
  /** Triângulos (índices em `points`), mesma orientação da malha original. */
  tris: number[]
  /** Folha de origem de cada triângulo. */
  triLeaf: number[]
}

/**
 * Superfície selecionada como malha contínua. As folhas da pintura têm junções
 * em "T" (um lado da aresta subdividido, o outro não); cada aresta recebe os
 * pontos das folhas selecionadas que caem sobre ela, e folhas com pontos extras
 * viram um leque a partir do centroide. Assim as arestas internas casam dos
 * dois lados e só a borda da seleção fica aberta.
 */
export function selectionSurface(piece: Piece, leaves: Leaves, selected: Uint8Array): SelectionSurface | null {
  const I = piece.indices
  const sel: number[] = []
  for (let l = 0; l < leaves.count; l++) if (selected[l]) sel.push(l)
  if (!sel.length) return null

  // Vértices das folhas selecionadas sobre arestas de origem e no interior.
  const onEdge = new Map<string, Set<number>>()
  const inner = new Map<number, Bary[]>()
  for (const l of sel) {
    const t = leaves.tri[l]
    for (const b of leafBary(leaves, l)) {
      const c = classify(I, t, b)
      if (c.kind === "edge") {
        const key = `${c.lo},${c.hi}`
        let set = onEdge.get(key)
        if (!set) onEdge.set(key, (set = new Set()))
        set.add(c.s)
      } else if (c.kind === "inner") {
        let list = inner.get(t)
        if (!list) inner.set(t, (list = []))
        list.push(b)
      }
    }
  }

  const points: { t: number; b: Bary }[] = []
  const index = new Map<string, number>()
  const vertex = (t: number, b: Bary) => {
    const key = pointKey(I, t, b)
    let i = index.get(key)
    if (i === undefined) {
      i = points.length
      index.set(key, i)
      points.push({ t, b })
    }
    return i
  }

  const tris: number[] = []
  const triLeaf: number[] = []
  for (const l of sel) {
    const t = leaves.tri[l]
    const corners = leafBary(leaves, l)
    const loop: Bary[] = []
    for (let e = 0; e < 3; e++) {
      const p = corners[e]
      const q = corners[(e + 1) % 3]
      loop.push(p)
      let k = -1
      for (let c = 0; c < 3; c++) if (p[c] === 0 && q[c] === 0) k = c

      if (k >= 0) {
        // Sobre uma aresta de origem: pontos dos dois triângulos que a dividem.
        const { lo, hi, hiCorner, loCorner } = sourceEdge(I, t, k)
        const set = onEdge.get(`${lo},${hi}`)
        if (!set) continue
        const sp = p[hiCorner]
        const sq = q[hiCorner]
        const between = [...set].filter((s) => s > Math.min(sp, sq) && s < Math.max(sp, sq))
        between.sort((x, y) => (sp < sq ? x - y : y - x))
        for (const s of between) {
          const b: [number, number, number] = [0, 0, 0]
          b[hiCorner] = s
          b[loCorner] = 1 - s
          loop.push(b)
        }
      } else {
        // Aresta interna: pontos de outras folhas do mesmo triângulo sobre ela.
        const list = inner.get(t)
        if (!list) continue
        const dx = q[1] - p[1]
        const dy = q[2] - p[2]
        const len2 = dx * dx + dy * dy
        const found = new Map<string, { b: Bary; s: number }>()
        for (const b of list) {
          if (dx * (b[2] - p[2]) - dy * (b[1] - p[1]) !== 0) continue
          const s = ((b[1] - p[1]) * dx + (b[2] - p[2]) * dy) / len2
          if (s > 0 && s < 1) found.set(`${b[1]},${b[2]}`, { b, s })
        }
        for (const { b } of [...found.values()].sort((x, y) => x.s - y.s)) loop.push(b)
      }
    }

    if (loop.length === 3) {
      tris.push(vertex(t, loop[0]), vertex(t, loop[1]), vertex(t, loop[2]))
      triLeaf.push(l)
    } else {
      const center: Bary = [
        (corners[0][0] + corners[1][0] + corners[2][0]) / 3,
        (corners[0][1] + corners[1][1] + corners[2][1]) / 3,
        (corners[0][2] + corners[1][2] + corners[2][2]) / 3,
      ]
      const ci = vertex(t, center)
      const ids = loop.map((b) => vertex(t, b))
      for (let i = 0; i < ids.length; i++) {
        tris.push(ci, ids[i], ids[(i + 1) % ids.length])
        triLeaf.push(l)
      }
    }
  }
  return { points, tris, triLeaf }
}
