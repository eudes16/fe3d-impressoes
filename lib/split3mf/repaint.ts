import { childCorners, collapse, decodeTree, encodeTree, forEachLeaf, isLeaf, type PaintNode } from "@/lib/split3mf/paint"
import { CUT_FACE, type Piece } from "@/lib/split3mf/read3mf"

export type Vec3 = [number, number, number]
type Tri = readonly [Vec3, Vec3, Vec3]

/** Estado alvo: KEEP = mantém o que já está pintado ali. */
export const KEEP = -1
/** O triângulo tem partes com alvos diferentes: subdivide. */
export const MIXED = -2

/**
 * Pincel genérico: `classify` diz o alvo do triângulo inteiro (ou MIXED) e
 * `at` o alvo num ponto (usado quando não dá mais para subdividir).
 */
export type Brush = {
  classify(c: Tri): number
  at(p: Vec3): number
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const dist2 = (a: Vec3, b: Vec3) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
const centroid = (c: Tri): Vec3 => [(c[0][0] + c[1][0] + c[2][0]) / 3, (c[0][1] + c[1][1] + c[2][1]) / 3, (c[0][2] + c[1][2] + c[2][2]) / 3]

export function longestEdge(c: Tri) {
  return Math.sqrt(Math.max(dist2(c[0], c[1]), dist2(c[1], c[2]), dist2(c[2], c[0])))
}

/** Ponto do triângulo mais próximo de p (Ericson, Real-Time Collision Detection 5.1.5). */
export function closestOnTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a)
  const d1 = dot(ab, ap), d2 = dot(ac, ap)
  if (d1 <= 0 && d2 <= 0) return a
  const bp = sub(p, b)
  const d3 = dot(ab, bp), d4 = dot(ac, bp)
  if (d3 >= 0 && d4 <= d3) return b
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3)
    return [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v]
  }
  const cp = sub(p, c)
  const d5 = dot(ab, cp), d6 = dot(ac, cp)
  if (d6 >= 0 && d5 <= d6) return c
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6)
    return [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w]
  }
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
    return [b[0] + (c[0] - b[0]) * w, b[1] + (c[1] - b[1]) * w, b[2] + (c[2] - b[2]) * w]
  }
  const denom = 1 / (va + vb + vc)
  const v = vb * denom
  const w = vc * denom
  return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]
}

/** Esfera (pincel): tudo a até `radius` do centro recebe `state`. */
export function sphereBrush(center: Vec3, radius: number, state: number): Brush {
  const r2 = radius * radius
  return {
    classify(c) {
      if (c.every((p) => dist2(p, center) <= r2)) return state
      return dist2(closestOnTriangle(center, c[0], c[1], c[2]), center) > r2 ? KEEP : MIXED
    },
    at: (p) => (dist2(p, center) <= r2 ? state : KEEP),
  }
}

/** Faixa de altura: z entre `z0` e `z1`. */
export function slabBrush(z0: number, z1: number, state: number): Brush {
  return {
    classify(c) {
      const lo = Math.min(c[0][2], c[1][2], c[2][2])
      const hi = Math.max(c[0][2], c[1][2], c[2][2])
      if (lo >= z0 && hi <= z1) return state
      if (hi < z0 || lo > z1) return KEEP
      return MIXED
    },
    at: (p) => (p[2] >= z0 && p[2] <= z1 ? state : KEEP),
  }
}

/**
 * Campo genérico dentro de uma esfera de influência: `field(p)` dá o alvo.
 * Triângulos grandes (ou com alvos diferentes nos pontos de amostra) são
 * subdivididos; os pequenos e uniformes recebem o alvo direto.
 */
export function fieldBrush(center: Vec3, radius: number, field: (p: Vec3) => number, resolution: number): Brush {
  const r2 = radius * radius
  return {
    classify(c) {
      if (dist2(closestOnTriangle(center, c[0], c[1], c[2]), center) > r2) return KEEP
      if (!c.every((p) => dist2(p, center) <= r2)) return MIXED
      if (longestEdge(c) > resolution) return MIXED
      const values = [...c, centroid(c)].map(field)
      return values.every((v) => v === values[0]) ? values[0] : MIXED
    },
    at: (p) => (dist2(p, center) <= r2 ? field(p) : KEEP),
  }
}

export type RepaintOptions = {
  /** Não subdivide abaixo deste tamanho de aresta (mm). */
  minEdge: number
  maxDepth: number
  /** Estado que significa "filamento do objeto" (vira 0 na árvore). */
  baseExtruder: number
}

function normalizeState(state: number, base: number) {
  return state === base ? 0 : state
}

function paintNode(node: PaintNode, c: Tri, brush: Brush, opt: RepaintOptions, depth: number): PaintNode {
  if (!isLeaf(node)) {
    const children = childCorners(node.split, node.special, c[0], c[1], c[2])
    let changed = false
    const kids = node.kids.map((k, i) => {
      const next = paintNode(k, children[i], brush, opt, depth + 1)
      if (next !== k) changed = true
      return next
    })
    return changed ? collapse({ ...node, kids }) : node
  }
  let target = brush.classify(c)
  if (target === MIXED) {
    if (depth < opt.maxDepth && longestEdge(c) > opt.minEdge) {
      const split: PaintNode = { split: 3, special: 0, kids: [0, 1, 2, 3].map(() => ({ s: node.s })) }
      const out = paintNode(split, c, brush, opt, depth)
      return out === split ? node : out
    }
    target = brush.at(centroid(c))
  }
  if (target === KEEP || target === MIXED) return node
  const s = normalizeState(target, opt.baseExtruder)
  return s === node.s ? node : { s }
}

function corners(piece: Piece, t: number): Tri {
  const { positions: P, indices: I } = piece
  const v = (k: number): Vec3 => {
    const i = I[t * 3 + k] * 3
    return [P[i], P[i + 1], P[i + 2]]
  }
  return [v(0), v(1), v(2)]
}

/**
 * Aplica o pincel nos triângulos dados, mudando `piece.paint` no lugar.
 * Devolve os triângulos que mudaram. Face de corte pintada vira pintura;
 * se nada mudar, continua face de corte.
 */
export function repaint(piece: Piece, tris: Iterable<number>, brush: Brush, opt: Omit<RepaintOptions, "baseExtruder">): number[] {
  const changed: number[] = []
  const full = { ...opt, baseExtruder: piece.baseExtruder }
  for (const t of tris) {
    const before = piece.paint[t]
    const tree = decodeTree(before === CUT_FACE ? null : before)
    const after = paintNode(tree, corners(piece, t), brush, full, 0)
    if (after === tree) continue
    const encoded = encodeTree(after)
    piece.paint[t] = encoded === null && before === CUT_FACE ? CUT_FACE : encoded
    if (piece.paint[t] !== before) changed.push(t)
  }
  return changed
}

/**
 * Define o estado de folhas específicas de um triângulo (na ordem de
 * `expandLeaves`). `pick(i)` diz se a i-ésima folha muda.
 */
export function setLeaves(piece: Piece, t: number, pick: (i: number) => boolean, state: number): boolean {
  const before = piece.paint[t]
  const tree = decodeTree(before === CUT_FACE ? null : before)
  const s = normalizeState(state, piece.baseExtruder)
  let i = 0
  let changed = false
  forEachLeaf(tree, [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const, (leaf) => {
    if (pick(i++) && leaf.s !== s) {
      leaf.s = s
      changed = true
    }
  })
  if (!changed) return false
  const tidy = (n: PaintNode): PaintNode => (isLeaf(n) ? n : collapse({ ...n, kids: n.kids.map(tidy) }))
  const encoded = encodeTree(tidy(tree))
  piece.paint[t] = encoded === null && before === CUT_FACE ? CUT_FACE : encoded
  return piece.paint[t] !== before
}

/** Pinta o triângulo inteiro, descartando a subdivisão. */
export function setWhole(piece: Piece, t: number, state: number): boolean {
  const before = piece.paint[t]
  const encoded = encodeTree({ s: normalizeState(state, piece.baseExtruder) })
  piece.paint[t] = encoded
  return before !== encoded
}
