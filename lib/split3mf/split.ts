import type { Manifold, ManifoldToplevel, Vec2, Vec3 } from "manifold-3d"

import { GUARD_WALL, buildInterlockTool, buildPatchTool, type Anchor, type CapMethod, type CapParams, type LoopFailure } from "@/lib/split3mf/caps"
import {
  OUTSET,
  addScaled,
  boundaryLoops,
  centerOf,
  cross,
  dot,
  frame,
  keep,
  normalize,
  planeBasis,
  release,
  smoothLoops,
  sub,
  surfacePoint,
  type Ctx,
} from "@/lib/split3mf/geom"
import { expandLeaves, leafArea, leafBary, type Leaves, type Topology } from "@/lib/split3mf/mesh"
import { decodePaint, encodeState, rotatePaint, type Bary } from "@/lib/split3mf/paint"
import { CUT_FACE, type Piece } from "@/lib/split3mf/read3mf"
import { selectionSurface } from "@/lib/split3mf/surface"
import type { ThicknessProbe } from "@/lib/split3mf/thickness"

export const CONNECTOR_SHAPES = ["none", "triangle", "cylinder", "box"] as const
export type ConnectorShape = (typeof CONNECTOR_SHAPES)[number]

export type ConnectorParams = {
  connector: ConnectorShape
  /** "part": pino na peça, encaixe no corpo; "body": o contrário. */
  plug: "part" | "body"
  /** Seção do pino em % da área da tampa/corte. */
  connectorArea: number
  /** Comprimento do pino (mm). */
  length: number
  /** Folga do encaixe, por lado (mm). */
  tolerance: number
}

export type SplitParams = CapParams & ConnectorParams & { cap: CapMethod }

export type SplitPart = Piece & { axis: Vec3 }
export type SplitResult = { body: Piece; parts: SplitPart[]; warnings: string[] }

// Pedaços menores que isso (mm³) não viram peça: voltam para o corpo.
export const MIN_PART_VOLUME = 0.5
// Lascas que somam menos que isso (mm³) são descartadas em vez de voltar ao corpo.
const MAX_DISCARDED_VOLUME = 2
// Menor lado/diâmetro de pino que vale a pena imprimir (mm).
const MIN_CONNECTOR = 1.5
// Quantos pontos de cada região a casca avalia na escolha do conector.
const ANCHOR_SAMPLES = 400

/* ------------------------------------------------------------------ malha */

export type MeshGL = ReturnType<Manifold["getMesh"]>

/** Manifold da peça com faceID = índice do triângulo (para reaplicar a pintura). */
export function pieceManifold(ctx: Ctx, piece: Piece) {
  const { wasm } = ctx
  // asOriginal() reagruparia os faceIDs; por isso o ID é reservado à mão.
  const id = wasm.Manifold.reserveIDs(1)
  try {
    const mesh = new wasm.Mesh({
      numProp: 3,
      vertProperties: piece.positions,
      triVerts: piece.indices,
      faceID: Uint32Array.from({ length: piece.indices.length / 3 }, (_, i) => i),
      runIndex: Uint32Array.from([0, piece.indices.length]),
      runOriginalID: Uint32Array.from([id]),
    })
    mesh.merge()
    return { m: keep(ctx, new wasm.Manifold(mesh)), id }
  } catch {
    throw new Error(
      "A malha deste objeto não é fechada (não-manifold). Repare-a no fatiador (Corrigir modelo) e tente de novo."
    )
  }
}

export function toPiece(
  m: Manifold,
  base: Omit<Piece, "positions" | "indices" | "paint">,
  paintFor: (mesh: MeshGL, tri: number, run: number) => string | null
): Piece {
  const mesh = m.getMesh()
  const triCount = mesh.triVerts.length / 3
  const positions = new Float32Array((mesh.vertProperties.length / mesh.numProp) * 3)
  for (let v = 0; v < positions.length / 3; v++) {
    positions[v * 3] = mesh.vertProperties[v * mesh.numProp]
    positions[v * 3 + 1] = mesh.vertProperties[v * mesh.numProp + 1]
    positions[v * 3 + 2] = mesh.vertProperties[v * mesh.numProp + 2]
  }
  const paint: (string | null)[] = new Array(triCount)
  let run = 0
  for (let t = 0; t < triCount; t++) {
    while (run + 1 < mesh.runIndex.length && t * 3 >= mesh.runIndex[run + 1]) run++
    paint[t] = paintFor(mesh, t, run)
  }
  return { ...base, positions, indices: Uint32Array.from(mesh.triVerts), paint }
}

/** Ponto dentro de qual folha do triângulo de origem? */
function leafAt(piece: Piece, f: number, point: Vec3): number {
  const paint = piece.paint[f]
  if (!paint) return 0
  const decoded = decodePaint(paint)
  if (decoded.length === 1) return decoded[0].state
  const { positions: P, indices: I } = piece
  const corner = (c: number): Vec3 => [P[I[f * 3 + c] * 3], P[I[f * 3 + c] * 3 + 1], P[I[f * 3 + c] * 3 + 2]]
  const A = corner(0)
  const v0 = sub(corner(1), A), v1 = sub(corner(2), A), v2 = sub(point, A)
  const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1)
  const den = d00 * d11 - d01 * d01 || 1
  const u = (d11 * d20 - d01 * d21) / den // peso de B
  const w = (d00 * d21 - d01 * d20) / den // peso de C
  let best = decoded[0].state
  let bestScore = -Infinity
  for (const leaf of decoded) {
    const x0 = leaf.a[1], y0 = leaf.a[2]
    const x1 = leaf.b[1] - x0, y1 = leaf.b[2] - y0
    const x2 = leaf.c[1] - x0, y2 = leaf.c[2] - y0
    const det = x1 * y2 - x2 * y1
    if (!det) continue
    const s = ((u - x0) * y2 - x2 * (w - y0)) / det
    const r = (x1 * (w - y0) - (u - x0) * y1) / det
    const score = Math.min(s, r, 1 - s - r) // ≥ 0 = dentro da folha
    if (score > bestScore) {
      bestScore = score
      best = leaf.state
    }
  }
  return best
}

/**
 * Pintura de um resultado: triângulos intactos da peça de origem mantêm a
 * pintura original; os cortados pegam a cor da folha onde está o centroide;
 * faces novas (tampas, encaixes) viram face de corte — se ficassem na cor
 * base, seriam selecionáveis junto com a pintura daquela cor.
 */
export function inheritPaint(piece: Piece, sourceId: number) {
  const P = piece.positions
  const I = piece.indices
  return (mesh: MeshGL, t: number, run: number): string | null => {
    if (mesh.runOriginalID[run] !== sourceId) return CUT_FACE
    const f = mesh.faceID[t]
    if (piece.paint[f] === CUT_FACE) return CUT_FACE
    const out: Vec3[] = [0, 1, 2].map((c) => {
      const v = mesh.triVerts[t * 3 + c] * mesh.numProp
      return [mesh.vertProperties[v], mesh.vertProperties[v + 1], mesh.vertProperties[v + 2]] as Vec3
    })
    const orig: Vec3[] = [0, 1, 2].map((c) => [P[I[f * 3 + c] * 3], P[I[f * 3 + c] * 3 + 1], P[I[f * 3 + c] * 3 + 2]] as Vec3)
    const close = (p: Vec3, o: Vec3) => Math.abs(p[0] - o[0]) + Math.abs(p[1] - o[1]) + Math.abs(p[2] - o[2]) < 1e-5
    const same = orig.every((o) => out.some((p) => close(p, o)))
    if (same) {
      // A árvore é relativa ao 1º canto; o Manifold pode girar a ordem dos cantos.
      const k = orig.findIndex((o) => close(out[0], o))
      return rotatePaint(piece.paint[f], k)
    }
    const centroid: Vec3 = [0, 1, 2].map((k) => (out[0][k] + out[1][k] + out[2][k]) / 3) as Vec3
    const state = leafAt(piece, f, centroid)
    return state === 0 || state === piece.baseExtruder ? null : encodeState(state)
  }
}

/** Normal média das faces que vieram da superfície original (a face visível). */
function visibleAxis(mesh: MeshGL, t: number, run: number, sourceId: number, axis: Vec3) {
  if (mesh.runOriginalID[run] !== sourceId) return
  const v = [0, 1, 2].map((c) => mesh.triVerts[t * 3 + c] * mesh.numProp)
  const at = (k: number): Vec3 => [mesh.vertProperties[v[k]], mesh.vertProperties[v[k] + 1], mesh.vertProperties[v[k] + 2]]
  const n = cross(sub(at(1), at(0)), sub(at(2), at(0)))
  axis[0] += n[0]
  axis[1] += n[1]
  axis[2] += n[2]
}

/**
 * Separa partes desconexas. As minúsculas são lascas da borda serrilhada da
 * pintura: se somam um volume desprezível, são descartadas; senão voltam para
 * `into` por composição (sem booleana) — agrupadas antes, porque compor
 * centenas de partes com um corpo de milhões de triângulos leva minutos e
 * chegou a estourar a pilha do WASM no navegador.
 */
function splitFragments(ctx: Ctx, m: Manifold, into: Manifold) {
  const fragments = m.decompose().map((f) => keep(ctx, f))
  const kept = fragments.filter((f) => f.volume() >= MIN_PART_VOLUME)
  const slivers = fragments.filter((f) => f.volume() < MIN_PART_VOLUME)
  const sliverVolume = slivers.reduce((sum, f) => sum + f.volume(), 0)
  if (!slivers.length || sliverVolume < MAX_DISCARDED_VOLUME) return { kept, merged: into }
  const group = slivers.length > 1 ? keep(ctx, ctx.wasm.Manifold.compose(slivers)) : slivers[0]
  return { kept, merged: keep(ctx, ctx.wasm.Manifold.compose([into, group])) }
}

const FAILURE_TEXT: Record<LoopFailure["failed"], string> = {
  vazia: "vazias",
  borda: "com mais de uma borda (anel) ou bordas que se tocam",
  volta: "que dão a volta no modelo",
  "projeção": "com borda que se dobra ao projetar no plano",
  malha: "em que a tampa ficou inválida",
}

/* ------------------------------------------------------------- casca */

/**
 * Casca uniforme: a superfície selecionada empurrada OUTSET para fora e `depth`
 * para dentro ao longo das normais, fechada por paredes na borda. Serve para
 * qualquer região (anéis, regiões que dão a volta no modelo).
 */
function buildShell(
  ctx: Ctx,
  piece: Piece,
  leaves: Leaves,
  normals: Float32Array,
  probe: ThicknessProbe,
  selected: Uint8Array,
  depth: number,
  smooth: number
): Manifold {
  const { wasm } = ctx
  const surface = selectionSurface(piece, leaves, selected)
  if (!surface) throw new Error("Nada selecionado.")
  const { points, tris } = surface

  const count = points.length
  const pos = new Float64Array(count * 3)
  const dir = new Float64Array(count * 3)
  points.forEach(({ t, b }, i) => {
    const { p, n } = surfacePoint(piece, normals, t, b)
    pos.set(p, i * 3)
    dir.set(normalize(n), i * 3)
  })

  const adjacency: number[][] = Array.from({ length: count }, () => [])
  let edgeSum = 0
  let edgeCount = 0
  for (let i = 0; i < tris.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = tris[i + e]
      const b = tris[i + ((e + 1) % 3)]
      adjacency[a].push(b)
      adjacency[b].push(a)
      edgeSum += Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 1] - pos[b * 3 + 1], pos[a * 3 + 2] - pos[b * 3 + 2])
      edgeCount++
    }
  }

  // Malhas ruidosas (escaneadas, geradas por IA) têm normais que variam muito
  // entre vizinhos; suaviza num raio da ordem da profundidade (difusão: raio ≈
  // aresta·√iterações) para o fundo não sair serrilhado.
  const edge = edgeCount ? edgeSum / edgeCount : depth
  const iterations = Math.max(2, Math.min(60, Math.round((depth / edge) ** 2)))
  let cur = dir
  let next = new Float64Array(count * 3)
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < count; i++) {
      let x = cur[i * 3], y = cur[i * 3 + 1], z = cur[i * 3 + 2]
      for (const j of adjacency[i]) {
        x += cur[j * 3]
        y += cur[j * 3 + 1]
        z += cur[j * 3 + 2]
      }
      const len = Math.hypot(x, y, z) || 1
      next[i * 3] = x / len
      next[i * 3 + 1] = y / len
      next[i * 3 + 2] = z / len
    }
    ;[cur, next] = [next, cur]
  }

  const { loops } = boundaryLoops(tris, count)
  smoothLoops(pos, cur, loops, smooth)

  // No máximo metade da espessura local (partes finas: as faces internas se
  // encontram em vez de se cruzar); depois só diminui, puxando para a média.
  const d = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    const p: Vec3 = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
    const n: Vec3 = [cur[i * 3], cur[i * 3 + 1], cur[i * 3 + 2]]
    d[i] = Math.min(depth, probe.inward(p, n) * 0.5)
  }
  for (let it = 0; it < 8; it++) {
    for (let i = 0; i < count; i++) {
      let sum = d[i]
      for (const j of adjacency[i]) sum += d[j]
      d[i] = Math.min(d[i], sum / (adjacency[i].length + 1))
    }
  }

  const verts = new Float32Array(count * 6)
  for (let i = 0; i < count; i++) {
    const p: Vec3 = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
    const n: Vec3 = [cur[i * 3], cur[i * 3 + 1], cur[i * 3 + 2]]
    verts.set(addScaled(p, n, OUTSET), i * 6)
    verts.set(addScaled(p, n, -d[i]), i * 6 + 3)
  }

  const triVerts: number[] = []
  const directed = new Set<number>()
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]]
    triVerts.push(2 * a, 2 * b, 2 * c, 2 * c + 1, 2 * b + 1, 2 * a + 1)
    directed.add(a * count + b).add(b * count + c).add(c * count + a)
  }
  for (let i = 0; i < tris.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = tris[i + e]
      const b = tris[i + ((e + 1) % 3)]
      if (directed.has(b * count + a)) continue
      triVerts.push(2 * a, 2 * a + 1, 2 * b + 1, 2 * a, 2 * b + 1, 2 * b)
    }
  }

  try {
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: verts, triVerts: Uint32Array.from(triVerts) })
    mesh.merge()
    return keep(ctx, new wasm.Manifold(mesh))
  } catch {
    // Borda que toca em si mesma num vértice etc.: envoltória convexa por
    // folha, levemente ampliada para as vizinhas se sobreporem na união.
    const hulls: Manifold[] = []
    for (let l = 0; l < leaves.count; l++) {
      if (!selected[l]) continue
      const t = leaves.tri[l]
      const corners = leafBary(leaves, l)
      const center = [0, 1, 2].map((k) => (corners[0][k] + corners[1][k] + corners[2][k]) / 3)
      const pts: Vec3[] = []
      for (const b of corners) {
        const grown = [0, 1, 2].map((k) => center[k] + (b[k] - center[k]) * 1.02) as [number, number, number]
        const { p, n } = surfacePoint(piece, normals, t, grown)
        pts.push(addScaled(p, n, OUTSET), addScaled(p, n, -depth))
      }
      const hull = keep(ctx, wasm.Manifold.hull(pts))
      if (!hull.isEmpty()) hulls.push(hull)
    }
    return keep(ctx, wasm.Manifold.union(hulls))
  }
}

/** Na casca: em cada região, o ponto mais espesso perto do centroide. */
function shellAnchors(
  piece: Piece,
  leaves: Leaves,
  normals: Float32Array,
  probe: ThicknessProbe,
  selected: Uint8Array,
  labels: Int32Array,
  params: SplitParams
): Anchor[] {
  const P = leaves.positions
  const acc = new Map<number, { area: number; c: Vec3; leaves: number[] }>()
  for (let l = 0; l < leaves.count; l++) {
    if (!selected[l]) continue
    const o = l * 9
    const a: Vec3 = [P[o], P[o + 1], P[o + 2]]
    const b: Vec3 = [P[o + 3], P[o + 4], P[o + 5]]
    const c: Vec3 = [P[o + 6], P[o + 7], P[o + 8]]
    const n = cross(sub(b, a), sub(c, a))
    const area = Math.hypot(n[0], n[1], n[2]) / 2
    let entry = acc.get(labels[l])
    if (!entry) acc.set(labels[l], (entry = { area: 0, c: [0, 0, 0], leaves: [] }))
    entry.area += area
    for (let k = 0; k < 3; k++) entry.c[k] += (area * (a[k] + b[k] + c[k])) / 3
    entry.leaves.push(l)
  }

  const out: Anchor[] = []
  for (const entry of acc.values()) {
    if (entry.area <= 0) continue
    const size = connectorSize(params.connector, params.connectorArea, entry.area)
    const needed = params.plug === "part" ? params.depth + params.length + 1.5 : params.depth + 1.5
    const centroid: Vec3 = [entry.c[0] / entry.area, entry.c[1] / entry.area, entry.c[2] / entry.area]
    const step = Math.max(1, Math.floor(entry.leaves.length / ANCHOR_SAMPLES))
    let best: Anchor | null = null
    let bestScore = -Infinity
    for (let i = 0; i < entry.leaves.length; i += step) {
      const l = entry.leaves[i]
      const [ba, bb, bc] = leafBary(leaves, l)
      const center: Bary = [(ba[0] + bb[0] + bc[0]) / 3, (ba[1] + bb[1] + bc[1]) / 3, (ba[2] + bb[2] + bc[2]) / 3]
      const { p, n } = surfacePoint(piece, normals, leaves.tri[l], center)
      const normal = normalize(n)
      // Espessura no eixo e em volta (raio do encaixe + 0,8 mm de parede).
      const thickness = probe.around(p, normal, size / 2 + params.tolerance + 0.8, params.depth)
      const dist = Math.hypot(p[0] - centroid[0], p[1] - centroid[1], p[2] - centroid[2])
      const score = Math.min(thickness, needed) * 1000 - dist
      if (score > bestScore) {
        bestScore = score
        const depth = Math.min(params.depth, probe.inward(p, normal) * 0.5)
        best = { inner: addScaled(p, normal, -depth), normal, refArea: entry.area }
      }
    }
    if (best) out.push(best)
  }
  return out
}

/* --------------------------------------------------------- conectores */

/** Lado (prismas) ou diâmetro (cilindro) para a seção ter `pct`% de `area`. */
export function connectorSize(shape: ConnectorShape, pct: number, area: number) {
  const a = (pct / 100) * area
  if (shape === "cylinder") return 2 * Math.sqrt(a / Math.PI)
  if (shape === "triangle") return Math.sqrt((4 * a) / Math.sqrt(3))
  return Math.sqrt(a)
}

function connectorSolid(ctx: Ctx, shape: ConnectorShape, size: number, height: number): Manifold {
  const { Manifold } = ctx.wasm
  if (shape === "cylinder") return keep(ctx, Manifold.cylinder(height, size / 2, size / 2, 48))
  if (shape === "box") {
    return keep(ctx, keep(ctx, Manifold.cube([size, size, height])).translate([-size / 2, -size / 2, 0]))
  }
  const r = size / Math.sqrt(3) // triângulo equilátero de lado `size`
  const tri: Vec2[] = [0, 1, 2].map((i) => {
    const a = Math.PI / 2 + (i * 2 * Math.PI) / 3
    return [r * Math.cos(a), r * Math.sin(a)] as Vec2
  })
  return keep(ctx, Manifold.extrude([tri], height))
}

/** Pino ou encaixe: sólido ao longo de `axis`, começando em `start`. */
export function placedConnector(ctx: Ctx, shape: ConnectorShape, size: number, start: Vec3, axis: Vec3, height: number) {
  return keep(ctx, connectorSolid(ctx, shape, size, height).transform(frame(axis, start)))
}

/**
 * O pino cabe no modelo original? Testa pontos na casca do encaixe (raio do
 * pino + folga + 0,4 mm de parede) ao longo do trecho que entra no corpo.
 * Raios na BVH: bem mais barato que uma booleana contra o modelo inteiro.
 */
function connectorFits(probe: ThicknessProbe, start: Vec3, axis: Vec3, from: number, to: number, radius: number) {
  const [u, v] = planeBasis(normalize(axis))
  for (const f of [0.15, 0.5, 0.95]) {
    const c = addScaled(start, axis, from + (to - from) * f)
    if (!probe.contains(c)) return false
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4
      const q = addScaled(addScaled(c, u, Math.cos(a) * radius), v, Math.sin(a) * radius)
      if (!probe.contains(q)) return false
    }
  }
  return true
}

/**
 * Pinos entre `part` (do lado da normal da âncora) e `rest`. Mede no modelo
 * original quanto material há acima e abaixo do ponto e encurta o pino para
 * caber com 1 mm de parede. Pinos e encaixes são somados e aplicados numa
 * operação só em cada lado (o corpo pode ter milhões de triângulos).
 */
export function addConnectors(
  ctx: Ctx,
  probe: ThicknessProbe,
  anchors: Anchor[],
  params: ConnectorParams,
  state: { part: Manifold; rest: Manifold },
  warnings: string[]
) {
  const tol = params.tolerance
  const partAdd: Manifold[] = []
  const partSub: Manifold[] = []
  const restAdd: Manifold[] = []
  const restSub: Manifold[] = []
  let small = 0
  let thin = 0
  let pierce = 0
  for (const anchor of anchors) {
    const size = anchor.size ?? connectorSize(params.connector, params.connectorArea, anchor.refArea)
    if (size < MIN_CONNECTOR) {
      small++
      continue
    }
    const out = anchor.normal
    const into: Vec3 = [-out[0], -out[1], -out[2]]
    const above = probe.inward(anchor.inner, into) // material da peça, para fora
    const below = probe.inward(anchor.inner, out) // material do corpo, para dentro
    if (!Number.isFinite(above) || !Number.isFinite(below)) {
      thin++
      continue
    }
    const wall = size / 2 + tol + 0.4
    if (params.plug === "part") {
      const length = Math.min(params.length, below - 1 - tol)
      if (length < 1) {
        thin++
        continue
      }
      const embed = Math.min(above * 0.5, 1)
      const start = addScaled(anchor.inner, into, -embed)
      if (!connectorFits(probe, start, into, embed, embed + length, wall)) pierce++
      partAdd.push(placedConnector(ctx, params.connector, size, start, into, length + embed))
      restSub.push(placedConnector(ctx, params.connector, size + 2 * tol, start, into, length + embed + tol))
    } else {
      const length = Math.min(params.length, above - 0.8)
      if (length < 0.8) {
        thin++
        continue
      }
      const start = addScaled(anchor.inner, out, -1) // 1 mm dentro do corpo
      if (!connectorFits(probe, start, out, 1, 1 + length, wall)) pierce++
      restAdd.push(placedConnector(ctx, params.connector, size, start, out, length + 1))
      partSub.push(placedConnector(ctx, params.connector, size + 2 * tol, start, out, length + 1 + tol))
    }
  }

  const all = (list: Manifold[]) => (list.length === 1 ? list[0] : keep(ctx, ctx.wasm.Manifold.union(list)))
  if (partAdd.length) state.part = keep(ctx, state.part.add(all(partAdd)))
  if (partSub.length) state.part = keep(ctx, state.part.subtract(all(partSub)))
  if (restSub.length) state.rest = keep(ctx, state.rest.subtract(all(restSub)))
  if (restAdd.length) state.rest = keep(ctx, state.rest.add(all(restAdd)))

  if (small) warnings.push(`${small} região(ões) pequena(s) demais ficaram sem conector. Aumente a área do conector.`)
  if (thin) {
    warnings.push(
      params.plug === "part"
        ? `${thin} região(ões) sem espessura para o pino ficaram sem conector.`
        : `${thin} região(ões) rasas demais para pino no corpo; aumente a profundidade.`
    )
  }
  if (pierce) warnings.push(`${pierce} conector(es) encostam na borda ou atravessam o modelo. Diminua o comprimento ou a área.`)
}

/* ---------------------------------------------- regiões que já são peças */

/**
 * Regiões da seleção sem borda nenhuma: a superfície selecionada é uma casca
 * fechada inteira (um objeto ou pedaço solto todo de uma cor, como uma concha
 * modelada à parte). Ela já é uma peça — não há o que cortar; tratar como
 * "mais de uma borda" escavava a peça com a casca uniforme.
 */
export function wholeRegions(piece: Piece, leaves: Leaves, selected: Uint8Array, labels: Int32Array): Set<number> {
  const regions = new Set<number>()
  for (let l = 0; l < leaves.count; l++) if (selected[l]) regions.add(labels[l])
  const whole = new Set<number>()
  for (const region of regions) {
    const mask = new Uint8Array(leaves.count)
    for (let l = 0; l < leaves.count; l++) if (selected[l] && labels[l] === region) mask[l] = 1
    const surface = selectionSurface(piece, leaves, mask)
    if (surface && boundaryLoops(surface.tris, surface.points.length).loops.length === 0) whole.add(region)
  }
  return whole
}

/** Submalha com os triângulos marcados (vértices compactados, pintura mantida). */
export function subPiece(piece: Piece, keepTri: Uint8Array, base: Omit<Piece, "positions" | "indices" | "paint">): Piece {
  const { positions: P, indices: I } = piece
  const remap = new Int32Array(P.length / 3).fill(-1)
  const positions: number[] = []
  const indices: number[] = []
  const paint: (string | null)[] = []
  for (let t = 0; t < I.length / 3; t++) {
    if (!keepTri[t]) continue
    for (let c = 0; c < 3; c++) {
      const v = I[t * 3 + c]
      if (remap[v] < 0) {
        remap[v] = positions.length / 3
        positions.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2])
      }
      indices.push(remap[v])
    }
    paint.push(piece.paint[t])
  }
  return { ...base, positions: Float32Array.from(positions), indices: Uint32Array.from(indices), paint }
}

/* ------------------------------------------------------- separar por cor */

export function splitPiece(
  wasm: ManifoldToplevel,
  piece: Piece,
  leaves: Leaves,
  topo: Topology,
  normals: Float32Array,
  selected: Uint8Array,
  labels: Int32Array,
  probe: ThicknessProbe,
  extruder: number,
  params: SplitParams,
  onProgress: (stage: string) => void = () => {}
): SplitResult {
  const ctx: Ctx = { wasm, trash: [] }
  const warnings: string[] = []
  try {
    const { m: body, id: bodyId } = pieceManifold(ctx, piece)

    onProgress("Montando as tampas")
    const tools: Manifold[] = []
    const anchors: Anchor[] = []
    const shellMask = new Uint8Array(leaves.count)
    let shellRegions = 0
    const failures = new Map<LoopFailure["failed"], number>()
    let guardMask: Uint8Array | null = null
    let interlockMask: Uint8Array | null = null
    // Cores que podem ir na peça: a selecionada e as ilhas cercadas por ela.
    const allowed = new Set<number>([extruder])

    const regions = new Set<number>()
    for (let l = 0; l < leaves.count; l++) if (selected[l]) regions.add(labels[l])

    for (const region of regions) {
      const mask = new Uint8Array(leaves.count)
      for (let l = 0; l < leaves.count; l++) if (selected[l] && labels[l] === region) mask[l] = 1
      const loop =
        params.cap === "patch"
          ? buildPatchTool(ctx, piece, leaves, topo, normals, mask, params)
          : params.cap === "interlock"
            ? buildInterlockTool(ctx, piece, leaves, topo, normals, mask, params)
            : null
      if (loop && "tool" in loop) {
        tools.push(loop.tool)
        anchors.push(loop.anchor)
        for (let l = 0; l < leaves.count; l++) if (loop.region[l]) allowed.add(leaves.extruder[l])
        if (params.cap === "interlock") {
          // A camada do encaixe é medida ao longo de N: onde a superfície é
          // íngreme (paredes de cavidade) ela fica fina, e a casca uniforme
          // da região garante a espessura. Só vale a pena se houver parede
          // íngreme de verdade (numa cúpula, a casca só pesaria o corte). A
          // casca é da região inteira: recortar só as folhas íngremes deixava
          // a borda dela serrilhada (aletas na peça).
          const N = loop.anchor.normal
          const P = leaves.positions
          let steep = 0
          let total = 0
          for (let l = 0; l < leaves.count; l++) {
            if (!loop.region[l]) continue
            const o = l * 9
            const n = cross([P[o + 3] - P[o], P[o + 4] - P[o + 1], P[o + 5] - P[o + 2]], [P[o + 6] - P[o], P[o + 7] - P[o + 1], P[o + 8] - P[o + 2]])
            const len = Math.hypot(n[0], n[1], n[2])
            total += len
            if (len > 0 && dot(n, N) / len < 0.3) steep += len
          }
          if (loop.liner || steep > total * 0.15) {
            interlockMask ??= new Uint8Array(leaves.count)
            for (let l = 0; l < leaves.count; l++) if (loop.region[l]) interlockMask[l] = 1
          }
        }
        if (loop.guard) {
          guardMask ??= new Uint8Array(leaves.count)
          for (let l = 0; l < leaves.count; l++) if (loop.guard[l]) guardMask[l] = 1
        }
      } else {
        if (loop) failures.set(loop.failed, (failures.get(loop.failed) ?? 0) + 1)
        for (let l = 0; l < leaves.count; l++) if (mask[l]) shellMask[l] = 1
        shellRegions++
      }
    }
    if (shellRegions) {
      tools.push(buildShell(ctx, piece, leaves, normals, probe, shellMask, params.depth, params.smooth))
      if (params.connector !== "none") {
        anchors.push(...shellAnchors(piece, leaves, normals, probe, shellMask, labels, params))
      }
      for (const [reason, n] of failures) {
        warnings.push(`${n} região(ões) ${FAILURE_TEXT[reason]}; separadas com casca uniforme.`)
      }
    }
    let cutter = tools.length === 1 ? tools[0] : keep(ctx, wasm.Manifold.union(tools))
    if (interlockMask) {
      // O encaixe mede a profundidade ao longo do eixo; onde a superfície é
      // quase paralela a ele (paredes de uma cavidade) a peça ficaria fina ou
      // furada. A casca garante a profundidade também perpendicular à superfície.
      onProgress("Garantindo a espessura")
      cutter = keep(ctx, cutter.add(buildShell(ctx, piece, leaves, normals, probe, interlockMask, params.depth, params.smooth)))
    }
    if (guardMask) {
      // O encaixe não atravessa outras cores: recorta uma casca de parede
      // mínima sob as superfícies que ficaram na "sombra" dele.
      onProgress("Protegendo as outras cores")
      // A parede é só uma margem: simplificada, a subtração fica bem mais leve.
      const wall = keep(ctx, buildShell(ctx, piece, leaves, normals, probe, guardMask, GUARD_WALL, 0).simplify(0.05))
      const before = cutter.volume()
      cutter = keep(ctx, cutter.subtract(wall))
      if (before - cutter.volume() > 1) {
        warnings.push(
          `O encaixe foi recortado para manter ${GUARD_WALL.toLocaleString("pt-BR")} mm de parede sob outras cores que estavam atrás dele.`
        )
      }
    }

    onProgress("Cortando o modelo")
    const [inside, outside] = body.split(cutter)
    const state = { part: keep(ctx, inside), rest: keep(ctx, outside) }
    if (state.part.isEmpty()) throw new Error("A seleção não gerou nenhuma peça. Aumente a profundidade.")

    if (params.connector !== "none") {
      onProgress("Adicionando conectores")
      addConnectors(ctx, probe, anchors, params, state, warnings)
    }

    const { kept, merged } = splitFragments(ctx, state.part, state.rest)
    if (!kept.length) throw new Error("A seleção não gerou nenhuma peça. Aumente a profundidade.")

    onProgress("Gerando as malhas")
    const bodyPiece = toPiece(merged, { id: piece.id, name: piece.name, baseExtruder: piece.baseExtruder }, inheritPaint(piece, bodyId))
    const bodyCenter = centerOf(piece.positions)
    // Peças herdam a pintura original: se o corte levou superfície de outra
    // cor (encaixe fundo atravessando o modelo), ela aparece e é avisada.
    const inherit = inheritPaint(piece, bodyId)
    const baseState = piece.baseExtruder === extruder ? null : encodeState(piece.baseExtruder)
    let selectedArea = 0
    for (let l = 0; l < leaves.count; l++) if (selected[l]) selectedArea += leafArea(leaves, l)
    let foreignArea = 0
    const parts: SplitPart[] = kept.map((m, i) => {
      const axis: Vec3 = [0, 0, 0]
      const p = toPiece(m, { id: `${piece.id}.${i}`, name: "", baseExtruder: extruder }, (mesh, t, run) => {
        visibleAxis(mesh, t, run, bodyId, axis)
        const paint = inherit(mesh, t, run)
        // null = cor base do objeto de origem, que pode não ser a da peça.
        return paint === null ? baseState : paint
      })
      const partLeaves = expandLeaves(p)
      for (let l = 0; l < partLeaves.count; l++) {
        const e = partLeaves.extruder[l]
        if (!allowed.has(e) && e !== 0) foreignArea += leafArea(partLeaves, l)
      }
      const fallback = sub(centerOf(p.positions), bodyCenter)
      return { ...p, axis: normalize(Math.hypot(...axis) > 1e-9 ? axis : fallback) }
    })
    if (foreignArea > Math.max(15, selectedArea * 0.05)) {
      warnings.push(
        `A peça levou ${(foreignArea / 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} cm² de outras cores: o corte atravessou outras partes do modelo. Diminua a profundidade ou a área do plano, ou use Casca.`
      )
    }
    return { body: bodyPiece, parts, warnings }
  } finally {
    release(ctx)
  }
}

/* ---------------------------------------------------------- corte manual */

export type CutPlane = { origin: Vec3; normal: Vec3 }

/** Centroide de polígonos com furos (CCW positivo, furos CW negativos). */
export function polygonsCentroid(polys: Vec2[][]) {
  let area = 0
  let cx = 0
  let cy = 0
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const [x0, y0] = poly[i]
      const [x1, y1] = poly[(i + 1) % poly.length]
      const c = x0 * y1 - x1 * y0
      area += c
      cx += (x0 + x1) * c
      cy += (y0 + y1) * c
    }
  }
  area /= 2
  return area ? { x: cx / (6 * area), y: cy / (6 * area), area } : null
}

/**
 * Corta uma peça por um plano, mantendo a pintura. Com conector, cada seção
 * do corte (pedaço da face cortada) ganha um pino no seu centro.
 */
export function cutPiece(
  wasm: ManifoldToplevel,
  piece: Piece,
  probe: ThicknessProbe,
  plane: CutPlane,
  params: ConnectorParams,
  onProgress: (stage: string) => void = () => {}
): { parts: SplitPart[]; warnings: string[] } {
  const ctx: Ctx = { wasm, trash: [] }
  const warnings: string[] = []
  try {
    const { m: body, id } = pieceManifold(ctx, piece)
    const n = normalize(plane.normal)
    onProgress("Cortando o modelo")
    const [above, below] = body.splitByPlane(n, dot(n, plane.origin))
    keep(ctx, above)
    keep(ctx, below)
    if (above.isEmpty() || below.isEmpty()) throw new Error("O plano não atravessa a peça. Mude a posição.")

    const state = { part: above, rest: below }
    if (params.connector !== "none") {
      onProgress("Adicionando conectores")
      // Seções do corte: leva o plano para z = 0 e fatia ali.
      const [u, v] = planeBasis(n)
      const inverse = [
        u[0], v[0], n[0], 0,
        u[1], v[1], n[1], 0,
        u[2], v[2], n[2], 0,
        -dot(u, plane.origin), -dot(v, plane.origin), -dot(n, plane.origin), 1,
      ] as Parameters<Manifold["transform"]>[0]
      const section = body.transform(inverse)
      keep(ctx, section)
      const slice = section.slice(0)
      const anchors: Anchor[] = []
      for (const part of slice.decompose()) {
        const c = polygonsCentroid(part.toPolygons())
        if (c && c.area > 0) {
          anchors.push({ inner: addScaled(addScaled(plane.origin, u, c.x), v, c.y), normal: n, refArea: c.area })
        }
        part.delete()
      }
      slice.delete()
      addConnectors(ctx, probe, anchors, params, state, warnings)
    }

    onProgress("Gerando as malhas")
    const paint = inheritPaint(piece, id)
    const sides: [Manifold, Vec3, string][] = [
      [state.part, n, "A"],
      [state.rest, [-n[0], -n[1], -n[2]], "B"],
    ]
    const parts: SplitPart[] = []
    for (const [m, axis, label] of sides) {
      const fragments = m.decompose().map((f) => keep(ctx, f)).filter((f) => f.volume() >= MIN_PART_VOLUME)
      fragments.forEach((f, i) => {
        const suffix = fragments.length > 1 ? `${label}${i + 1}` : label
        parts.push({
          ...toPiece(f, { id: `${piece.id}.${suffix}`, name: `${piece.name} (${suffix})`, baseExtruder: piece.baseExtruder }, paint),
          axis,
        })
      })
    }
    return { parts, warnings }
  } finally {
    release(ctx)
  }
}
