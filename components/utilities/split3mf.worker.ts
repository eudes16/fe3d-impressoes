// Estado e processamento pesado do separador de .3mf, fora da thread da tela.
import Module, { type ManifoldToplevel } from "manifold-3d"
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Sphere, Vector3 } from "three"
import { MeshBVH } from "three-mesh-bvh"

import { connectFace, type FaceConnectorParams } from "@/lib/split3mf/connect"
import { fitCut, type FitParams, type FitPlane } from "@/lib/split3mf/fit"
import {
  buildTopology,
  colorComponents,
  expandLeaves,
  faceNormals,
  leafArea,
  leafAtPoint,
  leafStartOf,
  spliceLeaves,
  triangleArea,
  vertexNormals,
  type Leaves,
  type Topology,
} from "@/lib/split3mf/mesh"
import { cutPlane, boundsOf, type CutSettings } from "@/lib/split3mf/plane"
import { CUT_FACE_EXTRUDER, read3mf, type Piece, type Project } from "@/lib/split3mf/read3mf"
import {
  KEEP,
  MIXED,
  fieldBrush,
  longestEdge,
  repaint,
  setLeaves,
  setWhole,
  slabBrush,
  sphereBrush,
  type Brush,
} from "@/lib/split3mf/repaint"
import { analyzeMesh, repairMesh, simplifyMesh, weldPieces, type MeshReport } from "@/lib/split3mf/repair"
import { sketchCut, type SketchRay } from "@/lib/split3mf/sketch"
import { centerOf, normalize, sub } from "@/lib/split3mf/geom"
import { cutPiece, splitPiece, subPiece, wholeRegions, type ConnectorParams, type SplitParams } from "@/lib/split3mf/split"
import { readObj, readStl, writeStl } from "@/lib/split3mf/stl-obj"
import { ThicknessProbe } from "@/lib/split3mf/thickness"
import { arrangement, write3mf } from "@/lib/split3mf/write3mf"

export type Vec3 = [number, number, number]

export type DisplayPiece = {
  id: string
  name: string
  /** 9 floats por folha (sub-triângulo pintado). */
  positions: Float32Array
  /** Filamento de cada folha. */
  extruders: Uint8Array
  baseExtruder: number
  /** Direção para afastar a peça na visualização (só peças separadas). */
  axis: Vec3 | null
}

export type PickRayMsg = { origin: Vec3; direction: Vec3; offsets: Record<string, Vec3> }

export type PaintClickTool = "fill" | "smart" | "height"

export type WorkerRequest = (
  | { type: "load"; buffer: ArrayBuffer; name: string; format: "3mf" | "stl" | "obj" }
  | ({ type: "pick"; mode: "region" | "color" } & PickRayMsg)
  | { type: "clear" }
  | { type: "split"; params: SplitParams }
  | { type: "cut"; pieceId: string; settings: CutSettings; params: ConnectorParams }
  | { type: "sketchCut"; rays: SketchRay[]; offsets: Record<string, Vec3> }
  | { type: "undo" }
  | { type: "reset" }
  | { type: "export"; inPlace: boolean; format: "3mf" | "stl" }
  | { type: "paintStroke"; rays: SketchRay[]; offsets: Record<string, Vec3>; begin: boolean; radius: number; extruder: number }
  | ({ type: "paintClick"; tool: PaintClickTool; extruder: number; angle: number; patchPct: number; band: number } & PickRayMsg)
  | ({ type: "adjustBoundary"; radius: number; bias: "grow" | "shrink" } & PickRayMsg)
  | { type: "redrawBoundary"; rays: SketchRay[]; offsets: Record<string, Vec3>; width: number }
  | { type: "palette"; index: number; color: string }
  | ({ type: "connect"; params: FaceConnectorParams } & PickRayMsg)
  | { type: "fit"; planes: FitPlane[]; params: FitParams }
  | { type: "analyze"; pieceId: string }
  | { type: "repair"; pieceId: string; removeLoose: boolean }
  | { type: "simplify"; pieceId: string; keepPct: number }
  | { type: "weld" }
) & {
  /** Número da requisição; o worker responde "done" com ele quando termina. */
  seq?: number
}

export type WorkerResponse =
  | { type: "progress"; stage: string }
  | { type: "error"; message: string; stack?: string }
  | {
      type: "scene"
      palette: string[]
      order: string[]
      added: DisplayPiece[]
      center: Vec3
      size: number
      canUndo: boolean
      /** Cena nova (arquivo aberto): a câmera reenquadra. */
      fresh: boolean
      warnings: string[]
      info: string[]
      /** As cores já vieram como peças separadas (sem pintura). */
      separateColors: boolean
    }
  | {
      type: "selection"
      pieceId: string | null
      leaves: Uint32Array
      extruder: number
      regions: number
      areaMm2: number
    }
  | { type: "exported"; data: Uint8Array; ext: "3mf" | "stl" | "zip" }
  | { type: "report"; pieceId: string; report: MeshReport }
  | { type: "done"; seq: number }

type PieceState = {
  piece: Piece
  leaves: Leaves
  axis: Vec3 | null
  topo?: Topology
  normals?: Float32Array
  faceNormals?: Float32Array
  probe?: ThicknessProbe
  /** BVH dos triângulos de origem (modo indireto: o índice do hit é o triângulo). */
  bvh?: MeshBVH
  /** Componentes por filamento, para o clique não recalcular. */
  components?: Map<number, Int32Array>
  /** Coordenadas baricêntricas abandonadas em `leaves.bary` por repinturas. */
  garbage?: number
}

const MAX_HISTORY = 25

let wasm: ManifoldToplevel | null = null
let palette: string[] = []
let scene: PieceState[] = []
let initial: PieceState[] = []
let history: PieceState[][] = []
let sentIds = new Set<string>()
let selection: { state: PieceState; mask: Uint8Array; labels: Int32Array; extruder: number } | null = null
let idCounter = 0
/** Estados criados pela operação em andamento (podem ser editados no lugar). */
let owned = new Set<PieceState>()
let historyPushed = false
let editBase: PieceState[] = []
let editChanged = false
let lastBrush: { state: PieceState; center: Vec3 } | null = null
/** id novo → id anterior da mesma peça (a tela pode mandar deslocamentos com o id antigo). */
const aliases = new Map<string, string>()
/** id antigo → id novo (repinturas renomeiam a peça; mensagens já na fila usam o antigo). */
const renamed = new Map<string, string>()

/** Estado da peça pelo id, seguindo renomeações. */
function findState(id: string) {
  let current = id
  for (let guard = 0; renamed.has(current) && guard < 10000; guard++) current = renamed.get(current)!
  return scene.find((s) => s.piece.id === current)
}

const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(msg, transfer)
const progress = (stage: string) => post({ type: "progress", stage })

async function manifold() {
  if (!wasm) {
    wasm = await Module()
    wasm.setup()
  }
  return wasm
}

function makeState(piece: Piece, axis: Vec3 | null): PieceState {
  return { piece: { ...piece, id: `p${++idCounter}` }, leaves: expandLeaves(piece), axis }
}

function topology(state: PieceState) {
  state.topo ??= buildTopology(state.piece, state.leaves)
  return state.topo
}

function bvh(state: PieceState) {
  if (!state.bvh) {
    const geometry = new BufferGeometry()
    geometry.setAttribute("position", new BufferAttribute(state.piece.positions, 3))
    geometry.setIndex(new BufferAttribute(state.piece.indices, 1))
    state.bvh = new MeshBVH(geometry, { indirect: true })
  }
  return state.bvh
}

function components(state: PieceState, extruder: number) {
  state.components ??= new Map()
  let labels = state.components.get(extruder)
  if (!labels) {
    labels = colorComponents(state.piece, state.leaves, topology(state), extruder)
    state.components.set(extruder, labels)
  }
  return labels
}

function pushHistory() {
  history.push(scene)
  if (history.length > MAX_HISTORY) history.shift()
}

function bounds() {
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const { piece } of scene) {
    const b = boundsOf(piece.positions)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], b.min[k])
      max[k] = Math.max(max[k], b.max[k])
    }
  }
  const center: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
  return { center, size: Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) }
}

/** Envia a cena; só manda os dados das peças que a tela ainda não tem. */
function sendScene({ warnings = [], info = [], fresh = false }: { warnings?: string[]; info?: string[]; fresh?: boolean } = {}) {
  const added: DisplayPiece[] = []
  const transfer: Transferable[] = []
  for (const s of scene) {
    if (sentIds.has(s.piece.id)) continue
    const positions = s.leaves.positions.slice()
    const extruders = s.leaves.extruder.slice()
    transfer.push(positions.buffer, extruders.buffer)
    added.push({ id: s.piece.id, name: s.piece.name, positions, extruders, baseExtruder: s.piece.baseExtruder, axis: s.axis })
  }
  sentIds = new Set(scene.map((s) => s.piece.id))
  const { center, size } = bounds()
  const separateColors =
    scene.length > 1 &&
    new Set(scene.map((s) => s.piece.baseExtruder)).size > 1 &&
    scene.every((s) => s.piece.paint.every((p) => !p))
  post(
    {
      type: "scene",
      palette,
      order: scene.map((s) => s.piece.id),
      added,
      center,
      size,
      canUndo: history.length > 0,
      fresh,
      warnings,
      info,
      separateColors,
    },
    transfer
  )
}

function clearSelection() {
  selection = null
  post({ type: "selection", pieceId: null, leaves: new Uint32Array(), extruder: 0, regions: 0, areaMm2: 0 })
}

/** Substitui estados da cena (com histórico) e manda a cena nova. */
function replace(map: Map<PieceState, PieceState[]>, extra: { warnings?: string[]; info?: string[] } = {}) {
  pushHistory()
  scene = scene.flatMap((s) => map.get(s) ?? [s])
  selection = null
  sendScene(extra)
  clearSelection()
}

/* ------------------------------------------------------------- raios */

/** Deslocamento da peça na tela; a tela pode ter mandado com um id anterior dela. */
function offsetOf(offsets: Record<string, Vec3>, state: PieceState): Vec3 | null {
  let id: string | undefined = state.piece.id
  for (let guard = 0; id && guard < 10000; guard++) {
    if (offsets[id]) return offsets[id]
    id = aliases.get(id)
  }
  return null
}

type Hit = { state: PieceState; t: number; point: Vec3; leaf: number; normal: Vec3 }

function hitScene(origin: Vec3, direction: Vec3, offsets: Record<string, Vec3>, only?: PieceState): Hit | null {
  const ray = new Ray()
  let best: (Hit & { distance: number }) | null = null
  for (const state of scene) {
    if (only && state !== only) continue
    const offset = offsetOf(offsets, state)
    if (!offset) continue // peça oculta
    ray.origin.set(origin[0] - offset[0], origin[1] - offset[1], origin[2] - offset[2])
    ray.direction.set(...direction).normalize()
    const hit = bvh(state).raycastFirst(ray, DoubleSide)
    if (!hit || hit.faceIndex == null || (best && hit.distance >= best.distance)) continue
    const t = hit.faceIndex
    const point = hit.point.toArray() as Vec3
    state.faceNormals ??= faceNormals(state.piece)
    const fn = state.faceNormals
    best = {
      state,
      t,
      point,
      leaf: leafAtPoint(state.piece, state.leaves, topology(state).leafStart, t, point),
      normal: [fn[t * 3], fn[t * 3 + 1], fn[t * 3 + 2]],
      distance: hit.distance,
    }
  }
  return best
}

function trianglesNear(state: PieceState, center: Vec3, radius: number, out = new Set<number>()) {
  const sphere = new Sphere(new Vector3(...center), radius)
  const target = new Vector3()
  bvh(state).shapecast({
    intersectsBounds: (box) => sphere.intersectsBox(box),
    intersectsTriangle: (tri, i) => {
      tri.closestPointToPoint(sphere.center, target)
      if (target.distanceTo(sphere.center) <= radius) out.add(i)
      return false
    },
  })
  return out
}

/* ----------------------------------------------------------- seleção */

function select(state: PieceState, leaf: number, mode: "region" | "color") {
  const extruder = state.leaves.extruder[leaf]
  if (extruder === CUT_FACE_EXTRUDER) {
    clearSelection()
    throw new Error("Essa é uma face de corte (tampa ou encaixe). Clique numa área pintada.")
  }
  const labels = components(state, extruder)
  const target = labels[leaf]
  const mask = new Uint8Array(state.leaves.count)
  const picked: number[] = []
  const regions = new Set<number>()
  let area = 0
  for (let l = 0; l < state.leaves.count; l++) {
    if (labels[l] < 0 || (mode === "region" && labels[l] !== target)) continue
    mask[l] = 1
    picked.push(l)
    regions.add(labels[l])
    area += leafArea(state.leaves, l)
  }
  selection = { state, mask, labels, extruder }
  const leaves = Uint32Array.from(picked)
  post({ type: "selection", pieceId: state.piece.id, leaves, extruder, regions: regions.size, areaMm2: area }, [leaves.buffer])
}

/* ----------------------------------------------------------- pintura */

/** Começa uma operação de edição: a próxima mudança empilha o histórico. */
function beginEdit() {
  owned = new Set()
  historyPushed = false
  editBase = scene
  editChanged = false
}

/** Cópia editável do estado (a original fica no histórico). */
function editable(state: PieceState): PieceState {
  if (owned.has(state)) return state
  if (!historyPushed) {
    pushHistory()
    historyPushed = true
  }
  const clone: PieceState = {
    ...state,
    piece: { ...state.piece, paint: state.piece.paint.slice() },
    components: undefined,
  }
  scene = scene.map((s) => (s === state ? clone : s))
  owned.add(clone)
  if (lastBrush?.state === state) lastBrush.state = clone
  return clone
}

/** Refaz as folhas dos triângulos alterados e troca o id (a tela recarrega a peça). */
function afterPaint(state: PieceState, changed: number[]) {
  if (!changed.length) return
  editChanged = true
  const triCount = state.piece.indices.length / 3
  const leafStart = state.topo?.leafStart ?? leafStartOf(state.leaves, triCount)
  let garbage = state.garbage ?? 0
  for (const t of changed) {
    for (let l = leafStart[t]; l < leafStart[t + 1]; l++) if (state.leaves.baryStart[l] >= 0) garbage += 9
  }
  let leaves = spliceLeaves(state.piece, state.leaves, leafStart, changed)
  if (garbage > 2_000_000 && garbage > leaves.bary.length / 2) {
    leaves = expandLeaves(state.piece)
    garbage = 0
  }
  state.leaves = leaves
  state.garbage = garbage
  const newStart = leafStartOf(leaves, triCount)
  state.topo = state.topo ? { neighbor: state.topo.neighbor, leafStart: newStart } : undefined
  state.components = undefined
  const next = `p${++idCounter}`
  aliases.set(next, state.piece.id)
  renamed.set(state.piece.id, next)
  state.piece = { ...state.piece, id: next }
}

/** Fim de uma edição; um clique que não mudou nada não deixa passo no histórico. */
function finishPaint({ info = [], revert = true }: { info?: string[]; revert?: boolean } = {}) {
  if (revert && historyPushed && !editChanged) {
    scene = editBase
    history.pop()
    owned = new Set()
    historyPushed = false
  }
  if (!owned.size) {
    sendScene({ info })
    return
  }
  selection = null
  sendScene({ info })
  clearSelection()
}

function paintStroke(rays: SketchRay[], offsets: Record<string, Vec3>, begin: boolean, radius: number, extruder: number) {
  if (begin) {
    beginEdit()
    lastBrush = null
  }
  const touched = new Map<PieceState, Set<number>>()
  for (const r of rays) {
    const hit = hitScene(r.origin, r.direction, offsets)
    if (!hit) {
      lastBrush = null
      continue
    }
    const state = editable(hit.state)
    let set = touched.get(state)
    if (!set) touched.set(state, (set = new Set()))
    // Pontos distantes no mesmo traço: preenche o caminho entre eles.
    const centers: Vec3[] = [hit.point]
    if (lastBrush?.state === state) {
      const from = lastBrush.center
      const d = Math.hypot(hit.point[0] - from[0], hit.point[1] - from[1], hit.point[2] - from[2])
      const steps = Math.min(40, Math.floor(d / (radius * 0.4)))
      for (let i = 1; i < steps; i++) {
        const f = i / steps
        centers.push([from[0] + (hit.point[0] - from[0]) * f, from[1] + (hit.point[1] - from[1]) * f, from[2] + (hit.point[2] - from[2]) * f])
      }
    }
    lastBrush = { state, center: hit.point }
    for (const c of centers) {
      const tris = trianglesNear(state, c, radius)
      const changed = repaint(state.piece, tris, sphereBrush(c, radius, extruder), {
        minEdge: Math.max(radius / 6, 0.05),
        maxDepth: 9,
      })
      for (const t of changed) set.add(t)
    }
  }
  for (const [state, set] of touched) afterPaint(state, [...set])
  // Um traço é enviado em vários lotes: só o histórico do traço todo conta.
  finishPaint({ revert: false })
}

function paintClick(msg: Extract<WorkerRequest, { type: "paintClick" }>) {
  const hit = hitScene(msg.origin, msg.direction, msg.offsets)
  if (!hit) return
  beginEdit()
  const state = editable(hit.state)
  const { piece } = state
  const triCount = piece.indices.length / 3
  const changed: number[] = []
  if (msg.tool === "fill") {
    // Região da cor clicada (como na seleção).
    const extruder = state.leaves.extruder[hit.leaf]
    const labels = components(state, extruder)
    const target = labels[hit.leaf]
    const leafStart = topology(state).leafStart
    for (let t = 0; t < triCount; t++) {
      const first = leafStart[t]
      let any = false
      for (let l = first; l < leafStart[t + 1]; l++) if (labels[l] === target) any = true
      if (!any) continue
      if (setLeaves(piece, t, (i) => labels[first + i] === target, msg.extruder)) changed.push(t)
    }
  } else if (msg.tool === "smart") {
    // Até as arestas vivas: vizinhos com ângulo entre normais ≤ limite.
    state.faceNormals ??= faceNormals(piece)
    const fn = state.faceNormals
    const neighbor = topology(state).neighbor
    const cos = Math.cos((msg.angle * Math.PI) / 180)
    const filled = new Uint8Array(triCount)
    const stack = [hit.t]
    filled[hit.t] = 1
    let area = 0
    while (stack.length) {
      const t = stack.pop()!
      area += triangleArea(piece, t)
      for (let e = 0; e < 3; e++) {
        const o = neighbor[t * 3 + e]
        if (o < 0 || filled[o]) continue
        const d = fn[t * 3] * fn[o * 3] + fn[t * 3 + 1] * fn[o * 3 + 1] + fn[t * 3 + 2] * fn[o * 3 + 2]
        if (d >= cos) {
          filled[o] = 1
          stack.push(o)
        }
      }
    }
    // Remendos pequenos cercados pelo preenchimento (até `patchPct`% da área) entram junto.
    if (msg.patchPct > 0) {
      const seen = filled.slice()
      for (let s = 0; s < triCount; s++) {
        if (seen[s]) continue
        const comp: number[] = []
        let compArea = 0
        const q = [s]
        seen[s] = 1
        while (q.length) {
          const t = q.pop()!
          comp.push(t)
          compArea += triangleArea(piece, t)
          for (let e = 0; e < 3; e++) {
            const o = neighbor[t * 3 + e]
            if (o >= 0 && !seen[o]) {
              seen[o] = 1
              q.push(o)
            }
          }
        }
        if (compArea <= (area * msg.patchPct) / 100) for (const t of comp) filled[t] = 1
      }
    }
    for (let t = 0; t < triCount; t++) if (filled[t] && setWhole(piece, t, msg.extruder)) changed.push(t)
  } else {
    // Faixa de altura em torno do ponto clicado.
    const z0 = hit.point[2] - msg.band / 2
    const z1 = hit.point[2] + msg.band / 2
    const { positions: P, indices: I } = piece
    const tris: number[] = []
    for (let t = 0; t < triCount; t++) {
      const za = P[I[t * 3] * 3 + 2], zb = P[I[t * 3 + 1] * 3 + 2], zc = P[I[t * 3 + 2] * 3 + 2]
      if (Math.max(za, zb, zc) >= z0 && Math.min(za, zb, zc) <= z1) tris.push(t)
    }
    changed.push(...repaint(piece, tris, slabBrush(z0, z1, msg.extruder), { minEdge: Math.max(msg.band / 8, 0.05), maxDepth: 9 }))
  }
  afterPaint(state, changed)
  finishPaint()
}

/** Folhas (centroide, área, cor) perto de um ponto, para votação. */
function votersNear(state: PieceState, tris: Set<number>) {
  const leafStart = topology(state).leafStart
  const P = state.leaves.positions
  const voters: { c: Vec3; a: number; e: number }[] = []
  for (const t of tris) {
    for (let l = leafStart[t]; l < leafStart[t + 1]; l++) {
      const e = state.leaves.extruder[l]
      if (e === CUT_FACE_EXTRUDER) continue
      const o = l * 9
      voters.push({
        c: [(P[o] + P[o + 3] + P[o + 6]) / 3, (P[o + 1] + P[o + 4] + P[o + 7]) / 3, (P[o + 2] + P[o + 5] + P[o + 8]) / 3],
        a: leafArea(state.leaves, l),
        e,
      })
    }
  }
  // Amostra se forem muitas (o campo é avaliado milhares de vezes).
  if (voters.length > 20000) {
    const step = voters.length / 20000
    return Array.from({ length: 20000 }, (_, i) => voters[Math.floor(i * step)])
  }
  return voters
}

/**
 * Ajustar borda: dentro do raio, cada ponto fica com a cor que predomina em
 * volta (média gaussiana), o que alisa o serrilhado; a cor clicada avança
 * (grow) ou recua (shrink) um pouco.
 */
function adjustBoundary(msg: Extract<WorkerRequest, { type: "adjustBoundary" }>) {
  const hit = hitScene(msg.origin, msg.direction, msg.offsets)
  if (!hit) return
  beginEdit()
  const state = editable(hit.state)
  const R = msg.radius
  const voters = votersNear(state, trianglesNear(state, hit.point, R * 1.6))
  const clicked = state.leaves.extruder[hit.leaf]
  if (!voters.length || clicked === CUT_FACE_EXTRUDER) return finishPaint()
  const colors = [...new Set(voters.map((v) => v.e))]
  if (colors.length < 2) throw new Error("Não há borda de cor perto do clique.")
  const sigma = R * 0.45
  const sigma2 = 2 * sigma * sigma
  const bias = msg.bias === "grow" ? 1.35 : 0.75
  // Grade espacial dos votantes: cada ponto só soma os que estão a até 2,5σ
  // (o peso gaussiano além disso é desprezível).
  const cell = sigma * 2.5
  const grid = new Map<string, number[]>()
  const key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`
  voters.forEach((v, i) => {
    const k = key(v.c[0], v.c[1], v.c[2])
    const list = grid.get(k)
    if (list) list.push(i)
    else grid.set(k, [i])
  })
  const weights = new Float64Array(256)
  const field = (p: Vec3) => {
    weights.fill(0)
    const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell), cz = Math.floor(p[2] / cell)
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const list = grid.get(`${cx + a},${cy + b},${cz + c}`)
      if (!list) continue
      for (const i of list) {
        const v = voters[i]
        const d2 = (p[0] - v.c[0]) ** 2 + (p[1] - v.c[1]) ** 2 + (p[2] - v.c[2]) ** 2
        weights[v.e] += v.a * Math.exp(-d2 / sigma2)
      }
    }
    let best = -1
    let bestW = 0
    for (let e = 1; e < weights.length; e++) {
      if (!weights[e]) continue
      const score = e === clicked ? weights[e] * bias : weights[e]
      if (score > bestW) [best, bestW] = [e, score]
    }
    return best < 0 ? KEEP : best
  }
  const tris = trianglesNear(state, hit.point, R)
  const changed = repaint(state.piece, tris, fieldBrush(hit.point, R, field, R / 6), { minEdge: R / 12, maxDepth: 9 })
  afterPaint(state, changed)
  finishPaint()
}

/**
 * Redesenhar borda: a linha traçada vira a nova divisa entre as duas cores
 * que estão de cada lado dela (numa faixa de `width`).
 */
function redrawBoundary(msg: Extract<WorkerRequest, { type: "redrawBoundary" }>) {
  const first = msg.rays.map((r) => hitScene(r.origin, r.direction, msg.offsets)).find((h) => h)
  if (!first) throw new Error("A linha precisa ser desenhada sobre o modelo.")
  const hits = msg.rays.map((r) => hitScene(r.origin, r.direction, msg.offsets, first.state)).filter((h): h is Hit => !!h)
  if (hits.length < 2) throw new Error("Desenhe uma linha mais longa sobre o modelo.")
  beginEdit()
  const state = editable(first.state)
  const W = msg.width
  // A linha (pontos do traço, com a normal) mede distância e lado; pontos
  // densos (passo W/3) só servem para achar os triângulos perto dela.
  const pts: { p: Vec3; n: Vec3 }[] = hits.map((h) => ({ p: h.point, n: h.normal }))
  const tris = new Set<number>()
  for (let i = 0; i < hits.length; i++) {
    const a = hits[i].point
    trianglesNear(state, a, W * 1.5, tris)
    const b = hits[i + 1]?.point
    if (!b) break
    const d = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    const steps = Math.min(200, Math.floor(d / (W / 3)))
    for (let k = 1; k < steps; k++) {
      const f = k / steps
      trianglesNear(state, [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f], W * 1.5, tris)
    }
  }

  /** Distância à polilinha e lado (+1 / −1). */
  const locate = (p: Vec3) => {
    let best = Infinity
    let side = 0
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i].p, b = pts[i + 1].p
      const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const len2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1
      const f = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / len2))
      const q: Vec3 = [a[0] + ab[0] * f, a[1] + ab[1] * f, a[2] + ab[2] * f]
      const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
      if (d < best) {
        best = d
        const n = pts[i].n
        const sideDir: Vec3 = [ab[1] * n[2] - ab[2] * n[1], ab[2] * n[0] - ab[0] * n[2], ab[0] * n[1] - ab[1] * n[0]]
        side = Math.sign((p[0] - q[0]) * sideDir[0] + (p[1] - q[1]) * sideDir[1] + (p[2] - q[2]) * sideDir[2]) || 1
      }
    }
    return { d: best, side }
  }

  const votes = { [1]: new Map<number, number>(), [-1]: new Map<number, number>() } as Record<number, Map<number, number>>
  for (const v of votersNear(state, tris)) {
    const { d, side } = locate(v.c)
    if (d > W) continue
    votes[side].set(v.e, (votes[side].get(v.e) ?? 0) + v.a)
  }
  const top = (m: Map<number, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])
  const left = top(votes[1])
  const right = top(votes[-1])
  if (!left.length || !right.length) throw new Error("A linha precisa passar perto da borda entre duas cores.")
  let colorL = left[0][0]
  let colorR = right[0][0]
  if (colorL === colorR) {
    // Mesmo vencedor dos dois lados: o lado onde ele é mais forte fica com ele.
    const l2 = left[1]?.[0]
    const r2 = right[1]?.[0]
    if (l2 === undefined && r2 === undefined) throw new Error("Só há uma cor perto da linha. Desenhe sobre a borda entre duas cores.")
    if (r2 === undefined || (l2 !== undefined && left[0][1] < right[0][1])) colorL = l2!
    else colorR = r2
  }
  const brush: Brush = {
    classify(c) {
      // Longe da linha (distância do centro menos o raio do triângulo): nada muda.
      const center: Vec3 = [(c[0][0] + c[1][0] + c[2][0]) / 3, (c[0][1] + c[1][1] + c[2][1]) / 3, (c[0][2] + c[1][2] + c[2][2]) / 3]
      const radius = Math.max(...c.map((p) => Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2])))
      if (locate(center).d > W + radius) return KEEP
      const values = [...c, center].map((p) => this.at(p))
      if (longestEdge(c) <= W / 6 && values.every((v) => v === values[0])) return values[0]
      return MIXED
    },
    at(p) {
      const { d, side } = locate(p)
      return d > W ? KEEP : side > 0 ? colorL : colorR
    },
  }
  const changed = repaint(state.piece, tris, brush, { minEdge: W / 12, maxDepth: 9 })
  afterPaint(state, changed)
  finishPaint()
}

/* --------------------------------------------------- cortes e conectores */

async function cut(pieceId: string, settings: CutSettings, params: ConnectorParams) {
  const state = findState(pieceId)
  if (!state) throw new Error("Escolha a peça a cortar.")
  const wasmModule = await manifold()
  progress("Preparando a malha")
  state.probe ??= new ThicknessProbe(state.piece)
  const { origin, normal } = cutPlane(boundsOf(state.piece.positions), settings)
  const result = cutPiece(wasmModule, state.piece, state.probe, { origin, normal }, params, progress)
  progress("Atualizando a visualização")
  replace(new Map([[state, result.parts.map((p) => makeState(p, p.axis))]]), { warnings: result.warnings })
}

async function sketch(rays: SketchRay[], offsets: Record<string, Vec3>) {
  const wasmModule = await manifold()
  const result = sketchCut(
    wasmModule,
    scene.map((s) => s.piece),
    scene.map((s) => offsetOf(offsets, s)),
    rays,
    progress
  )
  if (!result.replaced.size) throw new Error(result.warnings[0] ?? "A linha não atravessou nenhuma peça.")
  const map = new Map<PieceState, PieceState[]>()
  for (const [i, parts] of result.replaced) map.set(scene[i], parts.map((p) => makeState(p, p.axis)))
  replace(map, { warnings: result.warnings })
}

async function split(params: SplitParams) {
  if (!selection) throw new Error("Selecione uma região clicando numa cor.")
  const { state, mask, labels, extruder } = selection
  const used = scene.filter((s) => s.piece.name.startsWith(`Filamento ${extruder} ·`)).length
  const name = (i: number) => `Filamento ${extruder} · peça ${used + i + 1}`
  const center = centerOf(state.piece.positions)

  // Regiões sem borda (casca fechada inteira de uma cor) já são peças: saem
  // como estão, sem corte.
  progress("Preparando a malha")
  const whole = wholeRegions(state.piece, state.leaves, mask, labels)
  const out: PieceState[] = []
  let source = state
  let sourceMask = mask
  let sourceLabels = labels
  if (whole.size) {
    const triCount = state.piece.indices.length / 3
    const inWhole = new Uint8Array(triCount)
    const byRegion = new Map<number, Uint8Array>()
    for (let l = 0; l < state.leaves.count; l++) {
      if (!mask[l] || !whole.has(labels[l])) continue
      const t = state.leaves.tri[l]
      inWhole[t] = 1
      let keep = byRegion.get(labels[l])
      if (!keep) byRegion.set(labels[l], (keep = new Uint8Array(triCount)))
      keep[t] = 1
    }
    for (const keep of byRegion.values()) {
      const part = subPiece(state.piece, keep, { id: "", name: name(out.length), baseExtruder: state.piece.baseExtruder })
      const axis = normalize(sub(centerOf(part.positions), center))
      out.push(makeState(part, Math.hypot(...axis) > 0 ? axis : [0, 0, 1]))
    }
    const rest = inWhole.map((v) => (v ? 0 : 1))
    if (!rest.some((v) => v)) {
      // A peça inteira era a região: só muda o nome.
      replace(new Map([[state, out]]), { info: ["Essa cor já é uma peça separada: nada foi cortado."] })
      return
    }
    source = makeState(subPiece(state.piece, rest, { id: "", name: state.piece.name, baseExtruder: state.piece.baseExtruder }), state.axis)
    // Restante da seleção (modo "toda a cor"): as outras regiões dessa cor.
    sourceLabels = components(source, extruder)
    const selectedRegions = new Set<number>()
    for (let l = 0; l < mask.length; l++) if (mask[l]) selectedRegions.add(labels[l])
    sourceMask =
      selectedRegions.size > whole.size
        ? Uint8Array.from(sourceLabels, (v) => (v >= 0 ? 1 : 0))
        : new Uint8Array(source.leaves.count)
  }

  let warnings: string[] = []
  let info: string[] = []
  if (sourceMask.some((v) => v)) {
    const wasmModule = await manifold()
    source.normals ??= vertexNormals(source.piece)
    source.probe ??= new ThicknessProbe(source.piece)
    const result = splitPiece(wasmModule, source.piece, source.leaves, topology(source), source.normals, sourceMask, sourceLabels, source.probe, extruder, params, progress)
    progress("Atualizando a visualização")
    warnings = result.warnings
    const body = makeState({ ...result.body, name: state.piece.name }, state.axis)
    const parts = result.parts.map((p, i) => makeState({ ...p, name: name(out.length + i) }, p.axis))
    out.unshift(body)
    out.push(...parts)
  } else {
    out.unshift(source)
    info = [whole.size > 1 ? `${whole.size} peças inteiras separadas, sem corte.` : "Peça inteira separada, sem corte."]
  }
  replace(new Map([[state, out]]), { warnings, info })
}

async function connect(msg: Extract<WorkerRequest, { type: "connect" }>) {
  const hit = hitScene(msg.origin, msg.direction, msg.offsets)
  if (!hit) return
  const wasmModule = await manifold()
  progress("Adicionando o conector")
  const index = scene.indexOf(hit.state)
  const result = connectFace(
    wasmModule,
    scene.map((s) => s.piece),
    index,
    hit.t,
    topology(hit.state).neighbor,
    hit.point,
    msg.params
  )
  const B = scene[result.other]
  replace(
    new Map([
      [hit.state, [makeState(result.a, hit.state.axis)]],
      [B, [makeState(result.b, B.axis)]],
    ]),
    { warnings: result.warnings, info: ["Conector adicionado."] }
  )
}

async function fit(planes: FitPlane[], params: FitParams) {
  if (!planes.length) throw new Error("O modelo já cabe na impressora: não há cortes a fazer.")
  const wasmModule = await manifold()
  const result = fitCut(wasmModule, scene.map((s) => s.piece), planes, params, progress)
  progress("Atualizando a visualização")
  pushHistory()
  scene = result.pieces.map((p) => makeState(p, p.axis))
  selection = null
  const connectors = result.pieces.filter((p) => p.name.startsWith("Conector")).length
  sendScene({
    warnings: result.warnings,
    info: [
      `${result.pieces.length - connectors} parte(s)${connectors ? ` e ${connectors} conector(es) para imprimir à parte` : ""}.`,
    ],
  })
  clearSelection()
}

/* ------------------------------------------------------- reparo */

async function analyze(pieceId: string) {
  const state = findState(pieceId)
  if (!state) return
  progress("Verificando a malha")
  const report = analyzeMesh(state.piece, await manifold())
  post({ type: "report", pieceId: state.piece.id, report }, [report.openEdges.buffer])
}

async function repairPiece(pieceId: string, removeLoose: boolean) {
  const state = findState(pieceId)
  if (!state) throw new Error("Escolha a peça.")
  const wasmModule = await manifold()
  progress("Reparando")
  const { piece, fixed } = repairMesh(state.piece, wasmModule, { removeLoose })
  const next = makeState(piece, state.axis)
  replace(new Map([[state, [next]]]), { info: fixed })
  await analyze(next.piece.id)
}

async function simplifyPiece(pieceId: string, keepPct: number) {
  const state = findState(pieceId)
  if (!state) throw new Error("Escolha a peça.")
  const result = simplifyMesh(state.piece, await manifold(), keepPct, progress)
  const next = makeState(result.piece, state.axis)
  replace(new Map([[state, [next]]]), {
    info: [`${result.before.toLocaleString("pt-BR")} → ${result.after.toLocaleString("pt-BR")} triângulos.`],
  })
  await analyze(next.piece.id)
}

async function weld() {
  if (scene.length < 2) throw new Error("Só há uma peça.")
  progress("Juntando as peças")
  const piece = weldPieces(scene.map((s) => s.piece), await manifold())
  pushHistory()
  scene = [makeState(piece, null)]
  selection = null
  sendScene({ info: ["Peças juntadas num modelo colorido. Agora clique numa cor para separar."] })
  clearSelection()
}

/* --------------------------------------------------------- arquivo */

function parse(buffer: ArrayBuffer, name: string, format: "3mf" | "stl" | "obj"): Promise<Project> | Project {
  if (format === "stl") return readStl(buffer, name)
  if (format === "obj") return readObj(buffer, name)
  return read3mf(buffer)
}

/** Já deixa pronto o que o primeiro clique vai precisar. */
function warmUp() {
  setTimeout(() => {
    for (const s of scene) {
      topology(s)
      bvh(s)
    }
  }, 0)
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data
  // Cada mensagem é uma operação nova, menos a continuação de um traço do pincel.
  if (msg.type !== "paintStroke" || msg.begin) beginEdit()
  try {
    switch (msg.type) {
      case "load": {
        progress("Lendo o arquivo")
        const project = await parse(msg.buffer, msg.name, msg.format)
        progress("Expandindo a pintura")
        palette = project.palette
        scene = project.pieces.map((p) => makeState(p, null))
        initial = scene
        history = []
        sentIds = new Set()
        selection = null
        sendScene({ fresh: true })
        clearSelection()
        void manifold()
        warmUp()
        break
      }
      case "pick": {
        const hit = hitScene(msg.origin, msg.direction, msg.offsets)
        if (hit) select(hit.state, hit.leaf, msg.mode)
        else clearSelection()
        break
      }
      case "clear":
        clearSelection()
        break
      case "split":
        await split(msg.params)
        break
      case "cut":
        await cut(msg.pieceId, msg.settings, msg.params)
        break
      case "sketchCut":
        await sketch(msg.rays, msg.offsets)
        break
      case "paintStroke":
        paintStroke(msg.rays, msg.offsets, msg.begin, msg.radius, msg.extruder)
        break
      case "paintClick":
        paintClick(msg)
        break
      case "adjustBoundary":
        adjustBoundary(msg)
        break
      case "redrawBoundary":
        redrawBoundary(msg)
        break
      case "palette": {
        if (msg.index >= 16) throw new Error("O limite é de 16 cores.")
        palette = palette.slice()
        while (palette.length < msg.index) palette.push("#E0E0E0")
        palette[msg.index] = msg.color
        sendScene()
        break
      }
      case "connect":
        await connect(msg)
        break
      case "fit":
        await fit(msg.planes, msg.params)
        break
      case "analyze":
        await analyze(msg.pieceId)
        break
      case "repair":
        await repairPiece(msg.pieceId, msg.removeLoose)
        break
      case "simplify":
        await simplifyPiece(msg.pieceId, msg.keepPct)
        break
      case "weld":
        await weld()
        break
      case "reset": {
        if (initial.length && history.length) {
          scene = initial
          history = []
          selection = null
          sendScene()
          clearSelection()
        }
        break
      }
      case "undo": {
        const previous = history.pop()
        if (previous) {
          scene = previous
          selection = null
          sendScene()
          clearSelection()
        }
        break
      }
      case "export": {
        const pieces = scene.map((s) => s.piece)
        if (msg.format === "stl") {
          progress("Gerando o STL")
          const offsets = msg.inPlace ? pieces.map(() => [0, 0, 0]) : arrangement(pieces)
          const { data, zip } = await writeStl(pieces, offsets)
          post({ type: "exported", data, ext: zip ? "zip" : "stl" }, [data.buffer as ArrayBuffer])
        } else {
          progress("Gerando o .3mf")
          const data = await write3mf(pieces, { inPlace: msg.inPlace })
          post({ type: "exported", data, ext: "3mf" }, [data.buffer as ArrayBuffer])
        }
        break
      }
    }
  } catch (err) {
    // Fica no console do worker e vai junto para a tela (o aviso só mostra a mensagem).
    console.error("[separar-3mf]", msg.type, err)
    // Estouro de pilha vem de dentro do Manifold (WASM) em cortes muito
    // complexos; a mensagem crua não diz nada para quem usa.
    const message =
      err instanceof RangeError && /call stack/i.test(err.message)
        ? "O corte ficou complexo demais para o navegador. Tente uma região menor, menos suavização ou o método Casca."
        : err instanceof Error
          ? err.message
          : String(err)
    // Uma pintura que falhou no meio não deixa a cena pela metade na tela.
    if (historyPushed && !editChanged) {
      scene = editBase
      history.pop()
      historyPushed = false
      owned = new Set()
    }
    if (owned.size) sendScene()
    post({ type: "error", message, stack: err instanceof Error ? err.stack : undefined })
  } finally {
    if (msg.seq !== undefined) post({ type: "done", seq: msg.seq })
  }
}
