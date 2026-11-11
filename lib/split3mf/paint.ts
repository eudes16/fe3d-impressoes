/**
 * Pintura multicolor do Bambu Studio / OrcaSlicer / PrusaSlicer
 * (`paint_color` ou `slic3rpe:mmu_segmentation` em cada <triangle>).
 *
 * Cada triângulo carrega uma árvore de subdivisão serializada em hex — mesmo
 * algoritmo de TriangleSelector::deserialize/perform_split do OrcaSlicer:
 * - a string é lida do último caractere para o primeiro, um nibble por vez;
 * - nibble = xxyy: yy = nº de lados divididos (0 = folha);
 *   folha: xx = estado (0b11 → próximo nibble + 3; se esse for 0xF, mais um + 18);
 *   nó: xx = lado especial; os filhos vêm serializados em ordem inversa.
 * Estado 0 = sem pintura (usa o filamento do objeto); n = filamento n.
 */

/** Coordenadas baricêntricas em relação aos 3 cantos do triângulo de origem. */
export type Bary = readonly [number, number, number]

export type PaintLeaf = { a: Bary; b: Bary; c: Bary; state: number }

const CORNERS: [Bary, Bary, Bary] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

function hexValue(ch: number) {
  if (ch >= 48 && ch <= 57) return ch - 48 // 0-9
  if (ch >= 65 && ch <= 70) return ch - 55 // A-F
  if (ch >= 97 && ch <= 102) return ch - 87 // a-f
  return -1
}

class CorruptPaint extends Error {}

/**
 * Árvore de subdivisão de um triângulo. Folha: `s` = estado. Nó: `split` =
 * nº de lados divididos, `special` = lado especial, `kids` na ordem
 * geométrica de `childCorners` (a serialização os grava do último ao primeiro).
 */
export type PaintNode = { s: number } | { split: 1 | 2 | 3; special: number; kids: PaintNode[] }

export const isLeaf = (n: PaintNode): n is { s: number } => "s" in n

type Vec = readonly [number, number, number]
type Tri<T> = readonly [T, T, T]

function midpoint<T extends Vec>(p: T, q: T): T {
  return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2] as unknown as T
}

/** Cantos dos filhos de um nó (serve para baricentros ou posições 3D). */
export function childCorners<T extends Vec>(split: 1 | 2 | 3, special: number, v0: T, v1: T, v2: T): [T, T, T][] {
  const tri = [v0, v1, v2]
  const v = [tri[special], tri[(special + 1) % 3], tri[(special + 2) % 3]]
  if (split === 1) {
    const L = [v[0], v[1], midpoint(v[2], v[1]), v[2]]
    return [
      [L[0], L[1], L[2]],
      [L[2], L[3], L[0]],
    ]
  }
  if (split === 2) {
    const L = [v[0], midpoint(v[1], v[0]), v[1], v[2], midpoint(v[0], v[2])]
    return [
      [L[0], L[1], L[4]],
      [L[1], L[2], L[4]],
      [L[2], L[3], L[4]],
    ]
  }
  const L = [v[0], midpoint(v[1], v[0]), v[1], midpoint(v[2], v[1]), v[2], midpoint(v[0], v[2])]
  return [
    [L[0], L[1], L[5]],
    [L[1], L[2], L[3]],
    [L[3], L[4], L[5]],
    [L[1], L[3], L[5]],
  ]
}

/** Lê a árvore de um triângulo. Dados corrompidos viram triângulo sem pintura, como no slicer. */
export function decodeTree(hex: string | null | undefined): PaintNode {
  if (!hex) return { s: 0 }
  let pos = hex.length - 1
  const next = () => {
    if (pos < 0) throw new CorruptPaint()
    const v = hexValue(hex.charCodeAt(pos--))
    if (v < 0) throw new CorruptPaint()
    return v
  }
  const node = (): PaintNode => {
    const code = next()
    const split = code & 0b11
    if (split === 0) {
      let state = code >> 2
      if (state === 3) {
        const n = next()
        state = n === 0b1111 ? next() + 18 : n + 3
      }
      return { s: state }
    }
    const special = split === 3 ? 0 : code >> 2
    if (special === 3) throw new CorruptPaint()
    const kids: PaintNode[] = new Array(split + 1)
    // Serializados do último filho para o primeiro.
    for (let k = split; k >= 0; k--) kids[k] = node()
    return { split: split as 1 | 2 | 3, special, kids }
  }
  try {
    return node()
  } catch (err) {
    if (err instanceof CorruptPaint) return { s: 0 }
    throw err
  }
}

const HEX = "0123456789ABCDEF"

/** Serializa a árvore no formato do slicer; folha única de estado 0 = null. */
export function encodeTree(root: PaintNode): string | null {
  if (isLeaf(root)) return encodeState(root.s)
  const nibbles: number[] = []
  const visit = (n: PaintNode) => {
    if (isLeaf(n)) {
      if (n.s < 3) nibbles.push(n.s << 2)
      else if (n.s <= 17) nibbles.push(0b1100, n.s - 3)
      else nibbles.push(0b1100, 0b1111, n.s - 18)
      return
    }
    nibbles.push(((n.split === 3 ? 0 : n.special) << 2) | n.split)
    for (let k = n.kids.length - 1; k >= 0; k--) visit(n.kids[k])
  }
  visit(root)
  let out = ""
  for (let i = nibbles.length - 1; i >= 0; i--) out += HEX[nibbles[i]]
  return out
}

/** Junta filhos que ficaram todos com o mesmo estado. */
export function collapse(n: PaintNode): PaintNode {
  if (isLeaf(n)) return n
  const first = n.kids[0]
  if (!isLeaf(first)) return n
  for (const k of n.kids) if (!isLeaf(k) || k.s !== first.s) return n
  return { s: first.s }
}

/**
 * A mesma subdivisão vista com os cantos girados: cantos (v_k, v_k+1, v_k+2).
 * Nós de 1 ou 2 lados só trocam o lado especial (os filhos saem iguais); no
 * de 3 lados (lado especial sempre 0) os filhos trocam de lugar e giram.
 */
export function rotateTree(n: PaintNode, k: number): PaintNode {
  k = ((k % 3) + 3) % 3
  if (k === 0 || isLeaf(n)) return n
  if (n.split !== 3) return { ...n, special: (n.special - k + 3) % 3 }
  if (k === 2) return rotateTree(rotateTree(n, 1), 1)
  // Cantos (A,B,C) → (B,C,A): c0' = c1 girado 1, c1' = c2, c2' = c0 girado 2, c3' = c3 girado 1.
  const [c0, c1, c2, c3] = n.kids
  return { split: 3, special: 0, kids: [rotateTree(c1, 1), c2, rotateTree(c0, 2), rotateTree(c3, 1)] }
}

/** Pintura de um triângulo depois que seus cantos foram girados `k` posições. */
export function rotatePaint(hex: string | null, k: number): string | null {
  if (!hex || k % 3 === 0) return hex
  const tree = decodeTree(hex)
  return isLeaf(tree) ? hex : encodeTree(rotateTree(tree, k))
}

/**
 * Folhas da árvore na ordem em que o slicer as lê — a mesma de `decodePaint`
 * e, portanto, das folhas de `expandLeaves`.
 */
export function forEachLeaf<T extends Vec>(n: PaintNode, corners: Tri<T>, fn: (leaf: { s: number }, corners: Tri<T>) => void) {
  if (isLeaf(n)) return fn(n, corners)
  const children = childCorners(n.split, n.special, corners[0], corners[1], corners[2])
  for (let k = n.kids.length - 1; k >= 0; k--) forEachLeaf(n.kids[k], children[k], fn)
}

/**
 * Decodifica a pintura de um triângulo em folhas (sub-triângulos com estado).
 * Dados corrompidos viram o triângulo inteiro sem pintura, como no slicer.
 */
export function decodePaint(hex: string): PaintLeaf[] {
  const leaves: PaintLeaf[] = []
  forEachLeaf(decodeTree(hex), CORNERS, (leaf, [a, b, c]) => leaves.push({ a, b, c, state: leaf.s }))
  return leaves
}

/** Codifica um triângulo inteiro de um único estado (sem subdivisão). */
export function encodeState(state: number): string | null {
  if (state <= 0) return null
  if (state < 3) return (state << 2).toString(16).toUpperCase()
  if (state <= 17) return `${(state - 3).toString(16).toUpperCase()}C`
  return `${(state - 18).toString(16).toUpperCase()}FC`
}
