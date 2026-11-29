import type { Vec2 } from "manifold-3d"

/** Máscara de cobertura (alfa 0–255), uma linha após a outra, Y para baixo. */
export type Mask = { width: number; height: number; alpha: Uint8Array }

const ISO = 127.5

/**
 * Contornos fechados da máscara (marching squares com interpolação linear do
 * alfa — o antisserrilhado do canvas vira precisão de subpixel). Coordenadas
 * em pixels, Y para cima. Furos e contornos externos saem misturados: use
 * preenchimento EvenOdd.
 */
export function traceMask({ width, height, alpha }: Mask): Vec2[][] {
  // Borda de 1 px transparente: todo contorno fecha dentro da grade.
  const W = width + 2
  const H = height + 2
  const v = (x: number, y: number) =>
    x <= 0 || y <= 0 || x > width || y > height ? 0 : alpha[(y - 1) * width + (x - 1)]

  // Chave de aresta: horizontal (x,y)→(x+1,y) = par; vertical (x,y)→(x,y+1) = ímpar.
  const hKey = (x: number, y: number) => (y * W + x) * 2
  const vKey = (x: number, y: number) => (y * W + x) * 2 + 1
  const point = new Map<number, Vec2>()
  const segA: number[] = []
  const segB: number[] = []
  const byEdge = new Map<number, number[]>()

  const edgePoint = (key: number, x0: number, y0: number, x1: number, y1: number) => {
    if (!point.has(key)) {
      const a = v(x0, y0)
      const b = v(x1, y1)
      const t = a === b ? 0.5 : (ISO - a) / (b - a)
      point.set(key, [x0 + (x1 - x0) * t, -(y0 + (y1 - y0) * t)])
    }
    return key
  }
  const addSeg = (a: number, b: number) => {
    const id = segA.length
    segA.push(a)
    segB.push(b)
    for (const k of [a, b]) {
      const list = byEdge.get(k)
      if (list) list.push(id)
      else byEdge.set(k, [id])
    }
  }

  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const tl = v(x, y) > ISO
      const tr = v(x + 1, y) > ISO
      const br = v(x + 1, y + 1) > ISO
      const bl = v(x, y + 1) > ISO
      if (tl === tr && tr === br && br === bl) continue
      const T = tl !== tr ? edgePoint(hKey(x, y), x, y, x + 1, y) : -1
      const B = bl !== br ? edgePoint(hKey(x, y + 1), x, y + 1, x + 1, y + 1) : -1
      const L = tl !== bl ? edgePoint(vKey(x, y), x, y, x, y + 1) : -1
      const R = tr !== br ? edgePoint(vKey(x + 1, y), x + 1, y, x + 1, y + 1) : -1
      const crossings = [T, R, B, L].filter((k) => k >= 0)
      if (crossings.length === 2) {
        addSeg(crossings[0], crossings[1])
      } else if (crossings.length === 4) {
        // Sela: o centro decide quais cantos se ligam.
        const center = (v(x, y) + v(x + 1, y) + v(x + 1, y + 1) + v(x, y + 1)) / 4 > ISO
        if (tl === center) {
          addSeg(T, R)
          addSeg(B, L)
        } else {
          addSeg(L, T)
          addSeg(R, B)
        }
      }
    }
  }

  // Encadeia os segmentos em laços pelas arestas compartilhadas.
  const used = new Uint8Array(segA.length)
  const loops: Vec2[][] = []
  for (let s = 0; s < segA.length; s++) {
    if (used[s]) continue
    used[s] = 1
    const start = segA[s]
    let edge = segB[s]
    const loop: Vec2[] = [point.get(start)!]
    for (let guard = 0; edge !== start && guard < segA.length; guard++) {
      loop.push(point.get(edge)!)
      const next = byEdge.get(edge)!.find((id) => !used[id])
      if (next === undefined) break
      used[next] = 1
      edge = segA[next] === edge ? segB[next] : segA[next]
    }
    if (loop.length >= 3) loops.push(loop)
  }
  return loops
}
