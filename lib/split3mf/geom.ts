import type { Manifold, ManifoldToplevel, Mat4, Vec3 } from "manifold-3d"

import type { Bary } from "@/lib/split3mf/paint"
import type { Piece } from "@/lib/split3mf/read3mf"

// Quanto as ferramentas de corte passam para fora da superfície, para o corte
// não ficar coplanar com ela.
export const OUTSET = 0.05

/** Contexto de uma operação: objetos WASM criados são liberados no final. */
export type Ctx = { wasm: ManifoldToplevel; trash: Manifold[] }

export function keep<T extends Manifold>(ctx: Ctx, m: T): T {
  ctx.trash.push(m)
  return m
}

export function release(ctx: Ctx) {
  for (const m of ctx.trash) {
    try {
      m.delete()
    } catch {
      // já liberado
    }
  }
  ctx.trash.length = 0
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
export function dot(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
export function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / len, v[1] / len, v[2] / len]
}
export function addScaled(p: Vec3, d: Vec3, s: number): Vec3 {
  return [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s]
}

/** Base ortonormal (u, v) do plano perpendicular a n, com u × v = n. */
export function planeBasis(n: Vec3): [Vec3, Vec3] {
  const helper: Vec3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
  const u = normalize(cross(helper, n))
  return [u, cross(n, u)]
}

/** Matriz (coluna) que leva o eixo Z local para `axis`, com origem em `origin`. */
export function frame(axis: Vec3, origin: Vec3): Mat4 {
  const z = normalize(axis)
  const [x, y] = planeBasis(z)
  return [x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, origin[0], origin[1], origin[2], 1]
}

/** Ponto e normal (interpolada, não normalizada) num baricentro do triângulo t. */
export function surfacePoint(piece: Piece, normals: Float32Array, t: number, b: Bary) {
  const { positions: P, indices: I } = piece
  const p: Vec3 = [0, 0, 0]
  const n: Vec3 = [0, 0, 0]
  for (let c = 0; c < 3; c++) {
    const v = I[t * 3 + c] * 3
    for (let axis = 0; axis < 3; axis++) {
      p[axis] += b[c] * P[v + axis]
      n[axis] += b[c] * normals[v + axis]
    }
  }
  return { p, n }
}

export function centerOf(positions: Float32Array): Vec3 {
  const c: Vec3 = [0, 0, 0]
  const n = positions.length / 3 || 1
  for (let i = 0; i < positions.length; i += 3) {
    c[0] += positions[i]
    c[1] += positions[i + 1]
    c[2] += positions[i + 2]
  }
  return [c[0] / n, c[1] / n, c[2] / n]
}

/**
 * Bordas de uma superfície aberta (arestas a→b sem a oposta b→a), encadeadas
 * em laços. `pinched` indica vértice com mais de uma borda saindo (a região
 * encosta em si mesma), quando os laços ficam ambíguos.
 */
export function boundaryLoops(tris: number[], count: number) {
  const directed = new Set<number>()
  for (let i = 0; i < tris.length; i += 3) {
    for (let e = 0; e < 3; e++) directed.add(tris[i + e] * count + tris[i + ((e + 1) % 3)])
  }
  const next = new Map<number, number>()
  const pinchPoints = new Set<number>()
  for (let i = 0; i < tris.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = tris[i + e]
      const b = tris[i + ((e + 1) % 3)]
      if (directed.has(b * count + a)) continue
      if (next.has(a)) pinchPoints.add(a)
      next.set(a, b)
    }
  }
  const loops: number[][] = []
  const seen = new Set<number>()
  for (const start of next.keys()) {
    if (seen.has(start)) continue
    const loop: number[] = []
    let v: number | undefined = start
    while (v !== undefined && !seen.has(v)) {
      seen.add(v)
      loop.push(v)
      v = next.get(v)
    }
    if (v !== start && v !== undefined) pinchPoints.add(v)
    if (loop.length >= 3) loops.push(loop)
  }
  return { loops, pinched: pinchPoints.size > 0, pinchPoints }
}

/**
 * Suaviza as bordas (laços) de uma superfície, tirando o serrilhado da
 * pintura: cada vértice de borda anda em direção à média dos vizinhos no
 * laço, só no plano tangente (para não sair da superfície). `strength` 0–100.
 */
export function smoothLoops(pos: Float64Array, dir: Float64Array, loops: number[][], strength: number) {
  const iterations = Math.round((strength / 100) * 30)
  for (let it = 0; it < iterations; it++) {
    for (const loop of loops) {
      const m = loop.length
      const moved = loop.map((v, i) => {
        const a = loop[(i + m - 1) % m]
        const b = loop[(i + 1) % m]
        const d: Vec3 = [0, 1, 2].map((k) => ((pos[a * 3 + k] + pos[b * 3 + k]) / 2 - pos[v * 3 + k]) * 0.5) as Vec3
        const n: Vec3 = [dir[v * 3], dir[v * 3 + 1], dir[v * 3 + 2]]
        const along = dot(d, n)
        return [d[0] - n[0] * along, d[1] - n[1] * along, d[2] - n[2] * along] as Vec3
      })
      loop.forEach((v, i) => {
        for (let k = 0; k < 3; k++) pos[v * 3 + k] += moved[i][k]
      })
    }
  }
}

/** Segmentos do polígono 2D se cruzam? (O(n²), polígonos de borda são pequenos) */
export function isSimplePolygon(pts: [number, number][]) {
  const n = pts.length
  const orient = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  for (let i = 0; i < n; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % n]
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      const c = pts[j]
      const d = pts[(j + 1) % n]
      if (orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0) return false
    }
  }
  return true
}

export function signedArea(pts: [number, number][]) {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i]
    const [x1, y1] = pts[(i + 1) % pts.length]
    s += x0 * y1 - x1 * y0
  }
  return s / 2
}
