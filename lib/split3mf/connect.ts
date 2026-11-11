import type { ManifoldToplevel } from "manifold-3d"

import type { Anchor } from "@/lib/split3mf/caps"
import { addScaled, cross, dot, normalize, planeBasis, release, sub, type Ctx } from "@/lib/split3mf/geom"
import { Grid } from "@/lib/split3mf/raster"
import { CUT_FACE, type Piece } from "@/lib/split3mf/read3mf"
import {
  addConnectors,
  connectorSize,
  inheritPaint,
  pieceManifold,
  toPiece,
  type ConnectorParams,
  type ConnectorShape,
} from "@/lib/split3mf/split"
import { ThicknessProbe } from "@/lib/split3mf/thickness"

type Vec3 = [number, number, number]

export type FaceConnectorParams = {
  connector: Exclude<ConnectorShape, "none">
  /** "clicked": pino na peça clicada; "other": pino na peça do outro lado. */
  side: "clicked" | "other"
  /** "best": ponto com mais folga da face; "click": onde o usuário clicou. */
  placement: "best" | "click"
  connectorArea: number
  length: number
  tolerance: number
}

// Faces de corte coplanares: normal e distância ao plano.
const NORMAL_EPS = 1e-3
const PLANE_EPS = 0.02

function triNormal(piece: Piece, t: number): Vec3 {
  const { positions: P, indices: I } = piece
  const v = (k: number): Vec3 => [P[I[t * 3 + k] * 3], P[I[t * 3 + k] * 3 + 1], P[I[t * 3 + k] * 3 + 2]]
  return normalize(cross(sub(v(1), v(0)), sub(v(2), v(0))))
}

/** Triângulos de corte de `piece` no plano (n, d), com normal `sign`·n. */
function planarCutTris(piece: Piece, n: Vec3, d: number, sign: 1 | -1, seed?: { t: number; neighbor: Int32Array }) {
  const { positions: P, indices: I } = piece
  const onPlane = (t: number) => {
    if (piece.paint[t] !== CUT_FACE) return false
    if (dot(triNormal(piece, t), n) * sign < 1 - NORMAL_EPS) return false
    for (let k = 0; k < 3; k++) {
      const i = I[t * 3 + k] * 3
      if (Math.abs(P[i] * n[0] + P[i + 1] * n[1] + P[i + 2] * n[2] - d) > PLANE_EPS) return false
    }
    return true
  }
  const out: number[] = []
  if (seed) {
    // Só a face conectada ao triângulo clicado.
    const seen = new Uint8Array(I.length / 3)
    const stack = [seed.t]
    seen[seed.t] = 1
    while (stack.length) {
      const t = stack.pop()!
      out.push(t)
      for (let e = 0; e < 3; e++) {
        const o = seed.neighbor[t * 3 + e]
        if (o >= 0 && !seen[o] && onPlane(o)) {
          seen[o] = 1
          stack.push(o)
        }
      }
    }
    return out
  }
  for (let t = 0; t < I.length / 3; t++) if (onPlane(t)) out.push(t)
  return out
}

function flatten(piece: Piece, tris: number[], origin: Vec3, u: Vec3, v: Vec3) {
  const { positions: P, indices: I } = piece
  const out = new Float64Array(tris.length * 6)
  tris.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const j = I[t * 3 + k] * 3
      const d: Vec3 = [P[j] - origin[0], P[j + 1] - origin[1], P[j + 2] - origin[2]]
      out[i * 6 + k * 2] = dot(d, u)
      out[i * 6 + k * 2 + 1] = dot(d, v)
    }
  })
  return out
}

/** Malha com os triângulos de `piece`, menos os de `skip` (para juntar duas peças numa sonda). */
function without(piece: Piece, skip: Set<number>) {
  const out: number[] = []
  for (let t = 0; t < piece.indices.length / 3; t++) {
    if (!skip.has(t)) out.push(piece.indices[t * 3], piece.indices[t * 3 + 1], piece.indices[t * 3 + 2])
  }
  return out
}

/**
 * Conector numa face de corte clicada: acha a face plana (triângulos de corte
 * coplanares conectados), a peça encostada do outro lado e o ponto; pino de
 * um lado, encaixe com folga do outro.
 */
export function connectFace(
  wasm: ManifoldToplevel,
  pieces: Piece[],
  clicked: number,
  t: number,
  neighbor: Int32Array,
  hit: Vec3,
  params: FaceConnectorParams
): { a: Piece; b: Piece; other: number; warnings: string[] } {
  const A = pieces[clicked]
  if (A.paint[t] !== CUT_FACE) throw new Error("Clique numa face de corte (a parte cinza deixada por uma divisão ou corte).")
  const n = triNormal(A, t)
  const { positions: P, indices: I } = A
  const d = P[I[t * 3] * 3] * n[0] + P[I[t * 3] * 3 + 1] * n[1] + P[I[t * 3] * 3 + 2] * n[2]
  const faceA = planarCutTris(A, n, d, 1, { t, neighbor })
  const origin = addScaled([0, 0, 0], n, d)
  const [u, v] = planeBasis(n)
  const flatA = flatten(A, faceA, origin, u, v)
  const grid = Grid.around(flatA)
  for (let i = 0; i < faceA.length; i++) grid.fillTriangle(flatA, i * 6)

  // Peça do outro lado: faces de corte no mesmo plano, viradas ao contrário,
  // sobrepostas a esta.
  let other = -1
  let otherTris: number[] = []
  let bestOverlap = 0
  let overlapGrid: Grid | null = null
  pieces.forEach((B, i) => {
    if (i === clicked) return
    const tris = planarCutTris(B, n, d, -1)
    if (!tris.length) return
    const flat = flatten(B, tris, origin, u, v)
    const g = grid.blank()
    for (let k = 0; k < tris.length; k++) g.fillTriangle(flat, k * 6)
    let overlap = 0
    for (let k = 0; k < g.cells.length; k++) {
      g.cells[k] &= grid.cells[k]
      overlap += g.cells[k]
    }
    if (overlap > bestOverlap) {
      bestOverlap = overlap
      other = i
      otherTris = tris
      overlapGrid = g
    }
  })
  if (other < 0 || !overlapGrid) {
    throw new Error("Não achei a peça encostada nessa face. Conectores só vão entre duas peças cortadas que ainda se tocam.")
  }
  const face = overlapGrid as Grid
  const B = pieces[other]
  const warnings: string[] = []

  const dist = face.distance()
  const area = face.area
  let size = connectorSize(params.connector, params.connectorArea, area)
  let point: [number, number]
  let room: number
  if (params.placement === "click") {
    const h = sub(hit, origin)
    point = [dot(h, u), dot(h, v)]
    const cell = face.cellAt(point[0], point[1])
    if (cell < 0 || !face.cells[cell]) throw new Error("O clique ficou fora da área em que as duas peças se tocam.")
    room = dist[cell]
  } else {
    let best = 0
    for (let k = 0; k < dist.length; k++) if (dist[k] > dist[best]) best = k
    point = [face.x(best % face.nx), face.y(Math.floor(best / face.nx))]
    room = dist[best]
  }
  // Raio que cabe: metade do lado + folga + 0,8 mm de parede até a borda.
  const half = params.connector === "box" ? size / Math.SQRT2 : params.connector === "triangle" ? size / Math.sqrt(3) : size / 2
  const maxHalf = room - params.tolerance - 0.8
  if (half > maxHalf) {
    if (maxHalf < 0.75) throw new Error("Não há espaço para conector aqui. Clique mais longe da borda ou diminua a área.")
    size *= maxHalf / half
    warnings.push(`O conector foi reduzido para ${size.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mm para caber na face.`)
  }

  const ctx: Ctx = { wasm, trash: [] }
  try {
    const { m: mA, id: idA } = pieceManifold(ctx, A)
    const { m: mB, id: idB } = pieceManifold(ctx, B)
    // Sonda das duas peças juntas, sem as faces encostadas (senão os raios
    // contariam a junta como superfície).
    const positions = new Float32Array(A.positions.length + B.positions.length)
    positions.set(A.positions)
    positions.set(B.positions, A.positions.length)
    const ia = without(A, new Set(faceA))
    const ib = without(B, new Set(otherTris))
    const indices = new Uint32Array(ia.length + ib.length)
    indices.set(ia)
    const shift = A.positions.length / 3
    for (let k = 0; k < ib.length; k++) indices[ia.length + k] = ib[k] + shift
    const merged: Piece = { ...A, positions, indices }
    const probe = new ThicknessProbe(merged)
    const anchor: Anchor = { inner: addScaled(addScaled(origin, u, point[0]), v, point[1]), normal: n, refArea: area, size }
    // A normal sai de A para B: B é a "peça" (lado da normal), A o "corpo".
    const state = { part: mB, rest: mA }
    const connector: ConnectorParams = {
      connector: params.connector,
      plug: params.side === "clicked" ? "body" : "part",
      connectorArea: params.connectorArea,
      length: params.length,
      tolerance: params.tolerance,
    }
    addConnectors(ctx, probe, [anchor], connector, state, warnings)
    return {
      a: toPiece(state.rest, { id: A.id, name: A.name, baseExtruder: A.baseExtruder }, inheritPaint(A, idA)),
      b: toPiece(state.part, { id: B.id, name: B.name, baseExtruder: B.baseExtruder }, inheritPaint(B, idB)),
      other,
      warnings,
    }
  } finally {
    release(ctx)
  }
}
