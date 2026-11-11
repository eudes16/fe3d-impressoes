import type { CrossSection, Manifold, Mat4, Vec2, Vec3 } from "manifold-3d"

import {
  OUTSET,
  addScaled,
  dot,
  boundaryLoops,
  cross,
  isSimplePolygon,
  keep,
  normalize,
  planeBasis,
  signedArea,
  smoothLoops,
  sub,
  surfacePoint,
  type Ctx,
} from "@/lib/split3mf/geom"
import { fillHoles, type Leaves, type Topology } from "@/lib/split3mf/mesh"
import type { Piece } from "@/lib/split3mf/read3mf"
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from "three"
import { MeshBVH } from "three-mesh-bvh"
import { selectionSurface } from "@/lib/split3mf/surface"

export const CAP_METHODS = ["patch", "interlock", "shell"] as const
export type CapMethod = (typeof CAP_METHODS)[number]

/** Formato da tampa no método Patch. */
export const LID_SHAPES = ["soap", "projected", "winding", "fan"] as const
export type LidShape = (typeof LID_SHAPES)[number]

export type CapParams = {
  lid: LidShape
  /** Área do plano projetado no Encaixe, em % da área da pegada (10–100). */
  planeArea: number
  /** Profundidade do plano projetado (Encaixe), em mm. */
  depth: number
  /** Suavização da borda, 0–100. */
  smooth: number
}

/** Onde e como o conector se apoia numa região já separada. */
export type Anchor = {
  /** Centro da tampa (fundo da peça). */
  inner: Vec3
  /** Direção para fora do corpo (unitária). */
  normal: Vec3
  /** Área de referência para o tamanho do conector (mm²). */
  refArea: number
  /** Lado/diâmetro do conector já decidido (mm); senão sai de `refArea`. */
  size?: number
}

export type LoopTool = {
  tool: Manifold
  anchor: Anchor
  /** Folhas de outras cores na "sombra" do encaixe, a proteger com parede. */
  guard: Uint8Array | null
  /** Região efetivamente usada (com os furos preenchidos). */
  region: Uint8Array
  /** O forro (espessura sob a superfície) tem que vir da casca uniforme. */
  liner?: boolean
}

/** Por que a região não aceitou tampa (quem chama usa a casca uniforme). */
export type LoopFailure = { failed: "vazia" | "borda" | "volta" | "projeção" | "malha" }

const fail = (failed: LoopFailure["failed"]): LoopFailure => ({ failed })

/** Parede mínima (mm) mantida entre o encaixe e superfícies de outra cor. */
export const GUARD_WALL = 1.2

// Anéis intermediários da tampa "filme de sabão" e passos de relaxamento.
const SOAP_RINGS = 8
const SOAP_ITERATIONS = 60

/** Matriz que leva (x, y, z) local para centro + x·u + y·v + z·N. */
function frameOf(center: Vec3, N: Vec3, u: Vec3, v: Vec3): Mat4 {
  return [u[0], u[1], u[2], 0, v[0], v[1], v[2], 0, N[0], N[1], N[2], 0, center[0], center[1], center[2], 1]
}

/**
 * Forma final do Encaixe a partir de R (tudo sob a superfície, paredes retas
 * ao longo de N até o fundo):
 * - A: a camada de `depth` logo abaixo da superfície, medida ao longo de N
 *   (R menos R deslocado `depth` para baixo) — numa cavidade (boca) a peça é
 *   esse forro, com a espessura escolhida;
 * - B: o que estiver acima do plano projetado (`depth` abaixo da borda),
 *   dentro do tronco que vai da pegada inteira na altura da borda até a
 *   pegada reduzida a `scale` no plano — numa cúpula (olho, barriga) é o
 *   tampão de fundo plano com laterais afuniladas.
 * Encaixe = A ∪ B. Devolve também o ponto do fundo no eixo central (âncora do
 * conector).
 */
function interlockShape(
  ctx: Ctx,
  r: Manifold,
  frame: Mat4,
  center: Vec3,
  N: Vec3,
  footprint: CrossSection,
  depth: number,
  lift: number,
  { scale, top, deepest }: { scale: number; top: number; deepest: number }
) {
  // Camada só com R exato. No relevo o topo é amostrado e, em paredes
  // íngremes, vira serrote: a camada sob ele deixava lâminas na peça. Ali o
  // forro vem da casca uniforme da região (quem chama, `liner`), que segue a
  // superfície exata.
  const layer = lift > 0 ? null : keep(ctx, r.subtract(keep(ctx, r.translate([-N[0] * depth, -N[1] * depth, -N[2] * depth]))))
  let block = keep(ctx, r.trimByPlane(N, dot(N, center) - depth))
  if (scale < 0.999 && !block.isEmpty()) {
    // Tronco em coordenadas locais (z ao longo de N, 0 na altura da borda):
    // escala 1 da borda para cima, afunila até `scale` no plano do fundo.
    const small = footprint.scale(scale)
    try {
      const parts = [
        keep(ctx, small.extrude(depth, 0, 0, [1 / scale, 1 / scale]).translate([0, 0, -depth])),
        keep(ctx, footprint.extrude(top + 1.01).translate([0, 0, -0.005])),
        keep(ctx, small.extrude(1.01).translate([0, 0, -depth - 1])),
      ]
      const frustum = keep(ctx, keep(ctx, ctx.wasm.Manifold.union(parts)).transform(frame))
      block = keep(ctx, block.intersect(frustum))
    } finally {
      small.delete()
    }
  }
  const tool = !layer ? block : block.isEmpty() ? layer : keep(ctx, layer.add(block))
  // Âncora: fundo do encaixe no eixo central (plano, ou a camada na cavidade).
  const floorH = Math.min(-depth, deepest - depth)
  return { tool, anchor: addScaled(center, N, deepest < -depth ? floorH : -depth) }
}

/**
 * Superfícies de outra cor que o bloco do encaixe atravessaria (ou deixaria
 * com parede fina): folhas fora da região cuja projeção cai dentro da borda
 * (ampliada `wall`) e que estão entre o fundo do encaixe e o topo da região.
 * As vizinhas da linha da cor (a menos de 2·wall dela, em 3D) ficam de fora —
 * protegê-las comeria a borda da própria peça. Numa cúpula (olho) normalmente
 * não sobra nenhuma; numa cavidade funda (boca) entram o fundo e as laterais
 * da cabeça, os olhos etc.
 */
function guardMask(
  leaves: Leaves,
  region: Uint8Array,
  center: Vec3,
  N: Vec3,
  u: Vec3,
  v: Vec3,
  polys: [number, number][][],
  seam: Vec3[],
  bottomH: number,
  topH: number,
  wall: number
): Uint8Array | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const poly of polys) {
    for (const [x, y] of poly) {
      minX = Math.min(minX, x - wall); maxX = Math.max(maxX, x + wall)
      minY = Math.min(minY, y - wall); maxY = Math.max(maxY, y + wall)
    }
  }
  if (!Number.isFinite(minX)) return null
  const h = Math.max(0.1, Math.max(maxX - minX, maxY - minY) / 300)
  const nx = Math.ceil((maxX - minX) / h) + 1
  const ny = Math.ceil((maxY - minY) / h) + 1
  // Rasteriza a pegada (contornos e furos, par-ímpar, por linha).
  let inside = new Uint8Array(nx * ny)
  for (let j = 0; j < ny; j++) {
    const y = minY + (j + 0.5) * h
    const xs: number[] = []
    for (const flat of polys) {
      for (let i = 0; i < flat.length; i++) {
        const [x0, y0] = flat[i]
        const [x1, y1] = flat[(i + 1) % flat.length]
        if ((y0 <= y && y < y1) || (y1 <= y && y < y0)) xs.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0))
      }
    }
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil((xs[k] - minX) / h - 0.5))
      const to = Math.min(nx - 1, Math.floor((xs[k + 1] - minX) / h - 0.5))
      for (let i = from; i <= to; i++) inside[j * nx + i] = 1
    }
  }
  // Amplia `wall` além da borda (dilatação), para proteger também o que fica
  // logo fora das paredes do encaixe.
  for (let step = 0; step < Math.ceil(wall / h); step++) {
    const next = new Uint8Array(nx * ny)
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i
        next[c] =
          inside[c] |
          (i > 0 ? inside[c - 1] : 0) |
          (i < nx - 1 ? inside[c + 1] : 0) |
          (j > 0 ? inside[c - nx] : 0) |
          (j < ny - 1 ? inside[c + nx] : 0)
      }
    }
    inside = next
  }
  // Pontos da linha da cor num hash espacial, para medir a distância a ela.
  const near = 2 * wall
  const cellKey = (x: number, y: number, z: number) =>
    `${Math.floor(x / near)},${Math.floor(y / near)},${Math.floor(z / near)}`
  const seamCells = new Map<string, Vec3[]>()
  for (const q of seam) {
    const key = cellKey(q[0], q[1], q[2])
    const list = seamCells.get(key)
    if (list) list.push(q)
    else seamCells.set(key, [q])
  }
  const nearSeam = (x: number, y: number, z: number) => {
    const cx = Math.floor(x / near), cy = Math.floor(y / near), cz = Math.floor(z / near)
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      for (const q of seamCells.get(`${cx + a},${cy + b},${cz + c}`) ?? []) {
        if ((q[0] - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2 < near * near) return true
      }
    }
    return false
  }

  const P = leaves.positions
  const guard = new Uint8Array(leaves.count)
  let any = false
  for (let l = 0; l < leaves.count; l++) {
    if (region[l]) continue
    const o = l * 9
    const dx = (P[o] + P[o + 3] + P[o + 6]) / 3 - center[0]
    const dy = (P[o + 1] + P[o + 4] + P[o + 7]) / 3 - center[1]
    const dz = (P[o + 2] + P[o + 5] + P[o + 8]) / 3 - center[2]
    const height = dx * N[0] + dy * N[1] + dz * N[2]
    if (height < bottomH - wall || height > topH) continue
    const i = Math.floor((dx * u[0] + dy * u[1] + dz * u[2] - minX) / h)
    const j = Math.floor((dx * v[0] + dy * v[1] + dz * v[2] - minY) / h)
    if (i < 0 || j < 0 || i >= nx || j >= ny || !inside[j * nx + i]) continue
    if (nearSeam(dx + center[0], dy + center[1], dz + center[2])) continue
    guard[l] = 1
    any = true
  }
  return any ? guard : null
}

/**
 * Versão simples (sem autointerseção, anti-horária) de um polígono 2D, com os
 * mesmos pontos na mesma ordem: suaviza a cópia (desfaz as dobras pequenas da
 * borda serrilhada) e, se não bastar, distribui os pontos num círculo pelo
 * comprimento de arco, que é sempre simples.
 */
export function untangle(flat: [number, number][]): [number, number][] {
  const ok = (pts: [number, number][]) => signedArea(pts) > 0 && isSimplePolygon(pts)
  if (ok(flat)) return flat
  const m = flat.length
  let cur = flat.map(([x, y]) => [x, y] as [number, number])
  for (let it = 1; it <= 120; it++) {
    const prev = cur
    cur = prev.map((p, i) => {
      const a = prev[(i + m - 1) % m]
      const b = prev[(i + 1) % m]
      return [p[0] + ((a[0] + b[0]) / 2 - p[0]) * 0.5, p[1] + ((a[1] + b[1]) / 2 - p[1]) * 0.5] as [number, number]
    })
    if (it % 10 === 0 && ok(cur)) return cur
  }
  const lengths = flat.map((p, i) => Math.hypot(flat[(i + 1) % m][0] - p[0], flat[(i + 1) % m][1] - p[1]))
  const total = lengths.reduce((s, l) => s + l, 0) || 1
  let acc = 0
  return flat.map((_, i) => {
    const a = (acc / total) * 2 * Math.PI
    acc += lengths[i]
    return [Math.cos(a), Math.sin(a)] as [number, number]
  })
}

/**
 * Filme de sabão fechando um laço: anéis da borda até o centro, relaxados com
 * a borda fixa. Acrescenta vértices em `verts` e triângulos em `triVerts`
 * (orientação contrária à da borda, para fechar a superfície). Devolve o
 * índice do vértice central.
 */
function soapCap(verts: number[], triVerts: number[], loop: number[]): number {
  const at = (i: number): Vec3 => [verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]]
  const m = loop.length
  let center: Vec3 = [0, 0, 0]
  let perimeter = 0
  for (let i = 0; i < m; i++) {
    const a = at(loop[i])
    const b = at(loop[(i + 1) % m])
    const len = Math.hypot(...sub(b, a))
    center = addScaled(center, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], len)
    perimeter += len
  }
  center = perimeter ? [center[0] / perimeter, center[1] / perimeter, center[2] / perimeter] : at(loop[0])
  const first = verts.length / 3
  const add = (p: Vec3) => {
    verts.push(...p)
    return verts.length / 3 - 1
  }
  const rings: number[][] = [loop]
  for (let r = 1; r < SOAP_RINGS; r++) {
    const t = r / SOAP_RINGS
    rings.push(loop.map((i) => add(addScaled(at(i), sub(center, at(i)), t))))
  }
  const c = add(center)
  const lidStart = triVerts.length
  for (let r = 0; r + 1 < rings.length; r++) {
    const outer = rings[r]
    const ring = rings[r + 1]
    for (let i = 0; i < m; i++) {
      const a = outer[i], b = outer[(i + 1) % m], qa = ring[i], qb = ring[(i + 1) % m]
      triVerts.push(b, a, qa, b, qa, qb)
    }
  }
  const last = rings[rings.length - 1]
  for (let i = 0; i < m; i++) triVerts.push(last[(i + 1) % m], last[i], c)

  const total = verts.length / 3
  const neighbors: Set<number>[] = Array.from({ length: total - first }, () => new Set())
  for (let i = lidStart; i < triVerts.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = triVerts[i + e]
      const b = triVerts[i + ((e + 1) % 3)]
      if (a >= first) neighbors[a - first].add(b)
      if (b >= first) neighbors[b - first].add(a)
    }
  }
  // Laços longos precisam de mais passos para o centro "sentir" a borda.
  const iterations = Math.max(SOAP_ITERATIONS, SOAP_RINGS * 12)
  for (let it = 0; it < iterations; it++) {
    for (let k = 0; k < neighbors.length; k++) {
      let x = 0, y = 0, z = 0
      for (const j of neighbors[k]) {
        x += verts[j * 3]
        y += verts[j * 3 + 1]
        z += verts[j * 3 + 2]
      }
      const n = neighbors[k].size || 1
      verts[(first + k) * 3] = x / n
      verts[(first + k) * 3 + 1] = y / n
      verts[(first + k) * 3 + 2] = z / n
    }
  }
  return c
}

/**
 * A superfície selecionada pronta para virar ferramenta de corte: uma casca
 * aberta com quantas bordas tiver. Furos (ilhas de outra cor) entram na
 * região; folhas que encostam em pontos onde a borda toca nela mesma saem
 * (e os furos que isso abrir são preenchidos de novo).
 */
type Region = {
  mask: Uint8Array
  /** Triângulos da superfície (índices dos pontos). */
  tris: number[]
  /** Bordas (laços de pontos), no sentido das arestas da superfície. */
  loops: number[][]
  /** Posição e normal de cada ponto (bordas já suavizadas). */
  pos: Float64Array
  dir: Float64Array
  area: number
  /** Direção de projeção: normal média por área, para fora. */
  N: Vec3
  u: Vec3
  v: Vec3
  /** Centro das bordas (ponderado pelo comprimento), a "altura da borda". */
  center: Vec3
}

function prepareRegion(
  piece: Piece,
  leaves: Leaves,
  topo: Topology,
  normals: Float32Array,
  region: Uint8Array,
  smooth: number
): Region | LoopFailure {
  const mask = region.slice()
  let surface = null
  let boundary = null
  for (let attempt = 0; attempt < 10; attempt++) {
    surface = selectionSurface(piece, leaves, mask)
    if (!surface) return fail("vazia")
    boundary = boundaryLoops(surface.tris, surface.points.length)
    if (boundary.loops.length > 1 && fillHoles(piece, leaves, topo, mask)) continue
    if (!boundary.pinched) break
    for (let i = 0; i < surface.tris.length; i++) {
      if (boundary.pinchPoints.has(surface.tris[i])) mask[surface.triLeaf[Math.floor(i / 3)]] = 0
    }
  }
  if (!surface || !boundary || boundary.pinched || !boundary.loops.length) return fail("borda")
  const { points, tris } = surface
  const count = points.length
  const pos = new Float64Array(count * 3)
  const dir = new Float64Array(count * 3)
  points.forEach(({ t, b }, i) => {
    const { p, n } = surfacePoint(piece, normals, t, b)
    pos.set(p, i * 3)
    dir.set(normalize(n), i * 3)
  })
  const loops = boundary.loops
  smoothLoops(pos, dir, loops, smooth)

  const at = (i: number): Vec3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
  let normalSum: Vec3 = [0, 0, 0]
  let area = 0
  for (let i = 0; i < tris.length; i += 3) {
    const n = cross(sub(at(tris[i + 1]), at(tris[i])), sub(at(tris[i + 2]), at(tris[i])))
    normalSum = [normalSum[0] + n[0], normalSum[1] + n[1], normalSum[2] + n[2]]
    area += Math.hypot(n[0], n[1], n[2]) / 2
  }
  // Região que dá a volta no modelo (normais se anulam): sem plano que sirva.
  if (Math.hypot(...normalSum) / 2 < area * 0.02) return fail("volta")
  const N = normalize(normalSum)
  const [u, v] = planeBasis(N)

  let center: Vec3 = [0, 0, 0]
  let perimeter = 0
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i++) {
      const a = at(loop[i])
      const b = at(loop[(i + 1) % loop.length])
      const len = Math.hypot(...sub(b, a))
      center = addScaled(center, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], len)
      perimeter += len
    }
  }
  center = [center[0] / perimeter, center[1] / perimeter, center[2] / perimeter]
  return { mask, tris, loops, pos, dir, area, N, u, v, center }
}

/** Vértices da superfície empurrados OUTSET para fora (o corte não fica coplanar). */
function outsetVerts(r: Region) {
  const verts: number[] = []
  const count = r.pos.length / 3
  for (let i = 0; i < count; i++) {
    verts.push(
      r.pos[i * 3] + r.dir[i * 3] * OUTSET,
      r.pos[i * 3 + 1] + r.dir[i * 3 + 1] * OUTSET,
      r.pos[i * 3 + 2] + r.dir[i * 3 + 2] * OUTSET
    )
  }
  return verts
}

function closedManifold(ctx: Ctx, verts: number[], triVerts: number[]): Manifold | null {
  try {
    const mesh = new ctx.wasm.Mesh({ numProp: 3, vertProperties: Float32Array.from(verts), triVerts: Uint32Array.from(triVerts) })
    mesh.merge()
    const m = keep(ctx, new ctx.wasm.Manifold(mesh))
    return m.isEmpty() || m.volume() <= 0 ? null : m
  } catch {
    return null
  }
}

/**
 * Patch: a superfície pintada fechada por tampas que passam pela linha da
 * cor. Uma borda: o formato escolhido (filme de sabão, contorno, enrolamento,
 * leque). Várias bordas (pintura que passa por cima de outra cor, como
 * ponte): um filme de sabão em cada uma.
 */
export function buildPatchTool(
  ctx: Ctx,
  piece: Piece,
  leaves: Leaves,
  topo: Topology,
  normals: Float32Array,
  region: Uint8Array,
  params: CapParams
): LoopTool | LoopFailure {
  const { wasm } = ctx
  const r = prepareRegion(piece, leaves, topo, normals, region, params.smooth)
  if ("failed" in r) return r
  const { loops, N, u, v, center, area } = r
  const verts = outsetVerts(r)
  const triVerts = [...r.tris]
  const at = (i: number): Vec3 => [verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]]
  const flatOf = (loop: number[]): [number, number][] =>
    loop.map((i) => {
      const d = sub(at(i), center)
      return [dot(d, u), dot(d, v)]
    })

  let anchor: Anchor
  if (loops.length === 1 && params.lid !== "soap") {
    const loop = loops[0]
    const m = loop.length
    const flat = flatOf(loop)
    const flatArea = signedArea(flat)
    const projectable = flatArea > 0 && isSimplePolygon(flat)
    const triangulate = (pts: [number, number][]) => {
      try {
        const cap = wasm.triangulate([pts.map(([x, y]) => [x, y] as Vec2)])
        return cap.length === m - 2 ? cap : null
      } catch {
        return null
      }
    }
    const cap = params.lid === "winding" ? triangulate(untangle(flat)) : params.lid === "projected" && projectable ? triangulate(flat) : null
    if (cap) {
      for (const [i0, i1, i2] of cap) triVerts.push(loop[i2], loop[i1], loop[i0])
    } else {
      // Leque do centro (também o recurso quando a borda não projeta limpa).
      verts.push(...center)
      const c = verts.length / 3 - 1
      for (let i = 0; i < m; i++) triVerts.push(loop[(i + 1) % m], loop[i], c)
    }
    anchor = { inner: center, normal: N, refArea: Math.max(flatArea, 0) || area / 2 }
  } else {
    let anchorCenter = -1
    let longest = -1
    for (const loop of loops) {
      const c = soapCap(verts, triVerts, loop)
      if (loop.length > longest) [longest, anchorCenter] = [loop.length, c]
    }
    anchor = { inner: at(anchorCenter), normal: N, refArea: area / 2 }
  }
  const tool = closedManifold(ctx, verts, triVerts)
  return tool ? { tool, anchor, guard: null, region: r.mask } : fail("malha")
}

/**
 * Quanto o topo do relevo fica acima da superfície (mm). Acima dela é ar; com
 * folga, o topo não cruza a superfície do corpo a cada curva entre amostras
 * (milhares de interseções quase coplanares deixavam o corte lento).
 */
const RELIEF_LIFT = 0.5

/** Raio ao longo de −N contra a peça inteira: onde está a próxima superfície de outra cor. */
type Below = (x: number, y: number, fromH: number) => number | null

/**
 * R como "sanduíche" sobre a pegada: o prisma da pegada, subdividido; em cada
 * coluna (ao longo de N) o topo é a superfície pintada mais alta e o fundo é
 * o plano `floorH` — ou, se antes dele houver uma superfície de outra cor
 * (cabelo sob uma pétala que pende), logo acima dela. Assim a projeção não
 * atravessa o ar sob a parte que pende nem leva o que está embaixo. Topo e
 * fundo são relevos sobre a mesma triangulação: a malha nunca se cruza
 * (fechar a casca ligando a superfície à sua cópia achatada dobrava sobre si
 * mesma nas partes que pendem, e as booleanas levavam minutos).
 */
// Deslocamentos (mm) para o raio de uma coluna na beirada da pegada.
const OFFSETS: [number, number][] = [[0, 0], ...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => [Math.cos((k * Math.PI) / 4) * 0.03, Math.sin((k * Math.PI) / 4) * 0.03] as [number, number])]

function reliefOver(ctx: Ctx, footprint: CrossSection, local: Float32Array, tris: number[], floorH: number, topH: number, below: Below): Manifold | null {
  let bottomH = Infinity
  for (let i = 2; i < local.length; i += 3) bottomH = Math.min(bottomH, local[i])
  const { wasm } = ctx
  // O topo fica acima da superfície (RELIEF_LIFT): não precisa de amostragem fina.
  const res = Math.min(1.5, Math.max(0.25, Math.sqrt(footprint.area()) / 50))
  const mesh = keep(ctx, keep(ctx, footprint.extrude(1)).refineToLength(res)).getMesh()
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new BufferAttribute(local, 3))
  geometry.setIndex(new BufferAttribute(Uint32Array.from(tris), 1))
  const bvh = new MeshBVH(geometry, { indirect: true })
  const ray = new Ray(new Vector3(), new Vector3(0, 0, -1))
  const probe = new Vector3()
  const nearest = { point: new Vector3(), distance: 0, faceIndex: 0 }
  const cache = new Map<string, [number, number]>()
  const columnAt = (x: number, y: number): [number, number] => {
    const key = `${x},${y}`
    let col = cache.get(key)
    if (!col) {
      let surface = NaN
      // Na beirada da pegada o raio pode passar raspando: tenta ao lado.
      for (let k = 0; k < OFFSETS.length && Number.isNaN(surface); k++) {
        ray.origin.set(x + OFFSETS[k][0], y + OFFSETS[k][1], topH + 5)
        const hit = bvh.raycastFirst(ray, DoubleSide)
        if (hit) surface = hit.point.z
      }
      if (Number.isNaN(surface)) {
        // Ponto da superfície mais perto NA HORIZONTAL (o mais perto em 3D de
        // um ponto no alto escolhia o topo da borda, longe dali, e a coluna
        // subia até lá levando uma lasca do corpo).
        let bestD = Infinity
        surface = floorH
        for (let k = 0; k <= 8; k++) {
          bvh.closestPointToPoint(probe.set(x, y, bottomH + ((topH - bottomH) * k) / 8), nearest)
          const d = Math.hypot(nearest.point.x - x, nearest.point.y - y)
          if (d < bestD) [bestD, surface] = [d, nearest.point.z]
        }
      }
      const top = Math.max(surface + RELIEF_LIFT, floorH + 0.1)
      const other = below(x, y, surface)
      const bottom = Math.min(Math.max(floorH, other === null ? floorH : other + 0.05), top - 0.05)
      col = [bottom, top]
      cache.set(key, col)
    }
    return col
  }
  const np = mesh.numProp
  const count = mesh.vertProperties.length / np
  for (let i = 0; i < count; i++) columnAt(mesh.vertProperties[i * np], mesh.vertProperties[i * np + 1])

  // Fundo dilatado: cada coluna usa o fundo mais alto num raio. Onde colunas
  // vizinhas alternam entre parar numa outra cor (dentes) e descer até o
  // plano, sobravam lâminas finas de material (aletas) na peça.
  const radius = Math.max(res * 1.5, 0.8)
  const cell = (v: number) => Math.floor(v / radius)
  const grid = new Map<string, [number, number, number][]>()
  for (const [key, [bottom]] of cache) {
    const [x, y] = key.split(",").map(Number)
    const k = `${cell(x)},${cell(y)}`
    const list = grid.get(k)
    if (list) list.push([x, y, bottom])
    else grid.set(k, [[x, y, bottom]])
  }
  const dilated = new Map<string, number>()
  for (const [key, [bottom, top]] of cache) {
    const [x, y] = key.split(",").map(Number)
    let b = bottom
    for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
      for (const [nx, ny, nb] of grid.get(`${cell(x) + a},${cell(y) + c}`) ?? []) {
        if (nb > b && (nx - x) ** 2 + (ny - y) ** 2 <= radius * radius) b = nb
      }
    }
    dilated.set(key, Math.min(b, top - 0.05))
  }

  const verts = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const x = mesh.vertProperties[i * np]
    const y = mesh.vertProperties[i * np + 1]
    const z = mesh.vertProperties[i * np + 2] // 0 (fundo) a 1 (topo)
    verts[i * 3] = x
    verts[i * 3 + 1] = y
    const top = columnAt(x, y)[1]
    const bottom = dilated.get(`${x},${y}`)!
    verts[i * 3 + 2] = bottom + z * (top - bottom)
  }
  try {
    const out = new wasm.Mesh({ numProp: 3, vertProperties: verts, triVerts: Uint32Array.from(mesh.triVerts) })
    out.merge()
    const m = keep(ctx, new wasm.Manifold(out))
    return m.isEmpty() ? null : m
  } catch {
    return null
  }
}

/**
 * Encaixe: a seleção por cor é uma casca aberta (com quantas bordas tiver —
 * furos, pontes, várias bordas); ela é fechada projetando-a ao longo de N
 * (normal média) até um plano bem abaixo, formando R. A pegada (projeção da
 * superfície) dá o tronco: inteira na altura da borda, reduzida a
 * `planeArea`% no plano projetado, `depth` abaixo. O recorte final é feito
 * em `interlockShape`.
 * R exato (superfície + cópia achatada + paredes nas bordas) quando a
 * projeção não dobra; relevo (`reliefOver`) quando partes da superfície
 * pendem — aí o forro vem da casca uniforme (`liner`).
 */
export function buildInterlockTool(
  ctx: Ctx,
  piece: Piece,
  leaves: Leaves,
  topo: Topology,
  normals: Float32Array,
  region: Uint8Array,
  params: CapParams
): LoopTool | LoopFailure {
  const { wasm } = ctx
  const r = prepareRegion(piece, leaves, topo, normals, region, params.smooth)
  if ("failed" in r) return r
  const { tris, loops, N, u, v, center } = r
  const verts = outsetVerts(r)
  const count = verts.length / 3
  const at = (i: number): Vec3 => [verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]]
  const height = (p: Vec3) => dot(sub(p, center), N)

  let deepest = 0
  let top = 0
  for (let i = 0; i < count; i++) {
    const h = height(at(i))
    deepest = Math.min(deepest, h)
    top = Math.max(top, h)
  }

  // Pegada: união das projeções dos triângulos (cada um virado para +N).
  const projected: Vec2[][] = []
  for (let i = 0; i < tris.length; i += 3) {
    const tri = [0, 1, 2].map((k) => {
      const d = sub(at(tris[i + k]), center)
      return [dot(d, u), dot(d, v)] as Vec2
    })
    const s = (tri[1][0] - tri[0][0]) * (tri[2][1] - tri[0][1]) - (tri[2][0] - tri[0][0]) * (tri[1][1] - tri[0][1])
    if (Math.abs(s) < 1e-12) continue
    projected.push(s > 0 ? tri : [tri[0], tri[2], tri[1]])
  }
  const raw = new wasm.CrossSection(projected, "NonZero")
  const footprint = raw.simplify(0.01)
  raw.delete()
  try {
    const footprintArea = footprint.area()
    if (!(footprintArea > 0)) return fail("projeção")
    const scale = Math.sqrt(Math.max(0.05, Math.min(1, params.planeArea / 100)))

    // Superfície em coordenadas locais (x, y na pegada, z ao longo de N).
    const local = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      const d = sub(at(i), center)
      local[i * 3] = dot(d, u)
      local[i * 3 + 1] = dot(d, v)
      local[i * 3 + 2] = dot(d, N)
    }
    const floorH = Math.min(0, deepest) - params.depth - 1
    // Triângulos da peça que são da região (alguma folha selecionada).
    const triCount = piece.indices.length / 3
    const isRegion = new Uint8Array(triCount)
    for (let l = 0; l < leaves.count; l++) if (r.mask[l]) isRegion[leaves.tri[l]] = 1
    const pieceGeometry = new BufferGeometry()
    pieceGeometry.setAttribute("position", new BufferAttribute(piece.positions, 3))
    pieceGeometry.setIndex(new BufferAttribute(piece.indices, 1))
    const pieceBvh = new MeshBVH(pieceGeometry, { indirect: true })
    const down = new Ray(new Vector3(), new Vector3(-N[0], -N[1], -N[2]))
    const below: Below = (x, y, fromH) => {
      const start = fromH - 0.01
      down.origin.set(
        center[0] + u[0] * x + v[0] * y + N[0] * start,
        center[1] + u[1] * x + v[1] * y + N[1] * start,
        center[2] + u[2] * x + v[2] * y + N[2] * start
      )
      // Só conta onde o raio ENTRA em material de outra cor (depois de um vão
      // de ar, como o cabelo sob uma pétala). Saindo do corpo por outra cor,
      // dali para baixo já é ar: não há o que proteger, e parar ali deixava o
      // fundo aos saltos entre colunas vizinhas (aletas na peça).
      let best: number | null = null
      const P = piece.positions
      const I = piece.indices
      for (const hit of pieceBvh.raycast(down, DoubleSide)) {
        const t = hit.faceIndex
        if (t == null || isRegion[t]) continue
        const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3
        const n = cross([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]])
        if (dot(n, N) <= 0) continue // normal para baixo: saindo do material
        const h = start - hit.distance
        if (best === null || h > best) best = h
      }
      return best
    }
    // Quanto da superfície está virada para baixo (em relação a N), em área.
    let downArea = 0
    let totalArea = 0
    for (let i = 0; i < tris.length; i += 3) {
      const n = cross(sub(at(tris[i + 1]), at(tris[i])), sub(at(tris[i + 2]), at(tris[i])))
      const a = Math.hypot(n[0], n[1], n[2])
      totalArea += a
      if (dot(n, N) < -0.05 * a) downArea += a
    }
    // Projeção que não dobra: R exato — a superfície + a cópia dela achatada
    // no fundo + paredes retas (ao longo de N) em todas as bordas. Segue a
    // superfície fielmente, inclusive em paredes íngremes de cavidade (onde
    // um relevo amostrado vira serrote e deixa lâminas na peça).
    // Partes que pendem (pétalas, abas) dobram ao projetar e essa malha se
    // autointersectaria: aí R é o relevo, que nunca se cruza.
    const folds = downArea > totalArea * 0.02
    let R: Manifold | null = null
    let lift = 0
    if (!folds) {
      const triVerts: number[] = []
      for (let i = 0; i < tris.length; i += 3) {
        const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]]
        triVerts.push(2 * a, 2 * b, 2 * c, 2 * c + 1, 2 * b + 1, 2 * a + 1)
      }
      for (const loop of loops) {
        for (let k = 0; k < loop.length; k++) {
          const a = loop[k]
          const b = loop[(k + 1) % loop.length]
          triVerts.push(2 * a, 2 * a + 1, 2 * b + 1, 2 * a, 2 * b + 1, 2 * b)
        }
      }
      const shell: number[] = []
      for (let i = 0; i < count; i++) {
        const p = at(i)
        shell.push(...p, ...addScaled(p, N, floorH - height(p)))
      }
      R = closedManifold(ctx, shell, triVerts)
    }
    if (!R) {
      const relief = reliefOver(ctx, footprint, local, tris, floorH, top, below)
      if (!relief) return fail("malha")
      R = keep(ctx, relief.transform(frameOf(center, N, u, v)))
      lift = RELIEF_LIFT
    }

    const seam = loops.flatMap((loop) => loop.map(at))
    const polys = footprint.toPolygons().map((poly) => poly.map(([x, y]) => [x, y] as [number, number]))
    const guard = guardMask(leaves, r.mask, center, N, u, v, polys, seam, Math.min(0, deepest) - params.depth, top + OUTSET, GUARD_WALL)
    const shaped = interlockShape(ctx, R, frameOf(center, N, u, v), center, N, footprint, params.depth, lift, { scale, top, deepest })
    return {
      tool: shaped.tool,
      anchor: { inner: shaped.anchor, normal: N, refArea: footprintArea * scale * scale },
      guard,
      region: r.mask,
      liner: lift > 0,
    }
  } finally {
    footprint.delete()
  }
}
