"use client"

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Canvas, useThree } from "@react-three/fiber"
import { OrbitControls } from "@react-three/drei"
import * as THREE from "three"
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib"

import { Hidden, ViewPiece } from "@/components/utilities/split3mf-view-data"
import type { Vec3 } from "@/components/utilities/split3mf.worker"

export type PickRay = { origin: Vec3; direction: Vec3; offsets: Record<string, Vec3> }

/**
 * - click: clique (sem arrastar) escolhe; botão direito também é avisado.
 * - brush: arrastar com o botão esquerdo pinta (gira com o direito).
 * - draw: arrastar desenha uma linha na tela (gira com o direito).
 */
export type Interaction = "click" | "brush" | "draw" | "none"

/** Cor do filamento em bytes no espaço linear (o que o three.js espera em vertexColors). */
function linearRgb(hex: string): [number, number, number] {
  const c = new THREE.Color().setStyle(hex.slice(0, 7))
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)]
}

// Tom do destaque da seleção (magenta, contrasta com as cores de filamento comuns).
const HIGHLIGHT = linearRgb("#ff2bd6")

const MISSING = "#ff00ff"
// Faces criadas pelos cortes (tampas, encaixes): neutras, não são pintura.
const CUT_FACE_COLOR = "#7c818c"

function PieceMesh({
  piece,
  palette,
  selected,
  offset,
}: {
  piece: ViewPiece
  palette: string[]
  selected: Hidden<Uint32Array> | null
  offset: Vec3
}) {
  // Cores base por vértice (3 vértices por folha), para restaurar ao trocar a seleção.
  const { geometry, base } = useMemo(() => {
    const leaves = piece.extruders.length
    const rgb = palette.map(linearRgb)
    const cutColor = linearRgb(CUT_FACE_COLOR)
    const missing = linearRgb(MISSING)
    // Peças de milhões de folhas são recriadas a cada pincelada: escrita direta,
    // sem `set` de arrays pequenos.
    const base = new Uint8Array(leaves * 9)
    const extruders = piece.extruders
    for (let l = 0; l < leaves; l++) {
      const e = extruders[l]
      const c = e === 0 ? cutColor : (rgb[e - 1] ?? missing)
      const r = c[0], g = c[1], b = c[2]
      const o = l * 9
      base[o] = base[o + 3] = base[o + 6] = r
      base[o + 1] = base[o + 4] = base[o + 7] = g
      base[o + 2] = base[o + 5] = base[o + 8] = b
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute("position", new THREE.BufferAttribute(piece.positions, 3))
    geometry.setAttribute("color", new THREE.BufferAttribute(base.slice(), 3, true))
    // Esfera envolvente pela caixa (em cache), em vez de varrer as posições de novo.
    const { min, max } = piece.bounds
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2),
      Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2
    )
    return { geometry, base }
  }, [piece, palette])

  useEffect(() => () => geometry.dispose(), [geometry])

  useEffect(() => {
    const attr = geometry.getAttribute("color") as THREE.BufferAttribute
    const colors = attr.array as Uint8Array
    colors.set(base)
    if (selected) {
      // Destaque: mistura a cor original com o tom de seleção.
      for (const l of selected.value) {
        for (let k = l * 9; k < l * 9 + 9; k++) colors[k] = base[k] * 0.35 + HIGHLIGHT[k % 3] * 0.65
      }
    }
    attr.needsUpdate = true
  }, [geometry, base, selected])

  return (
    <mesh geometry={geometry} position={offset}>
      <meshStandardMaterial vertexColors flatShading side={THREE.DoubleSide} roughness={0.55} metalness={0.05} />
    </mesh>
  )
}

/** Arestas abertas (furos) em vermelho, por cima de tudo. */
function EdgeLines({ segments, offset }: { segments: Hidden<Float32Array>; offset: Vec3 }) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.BufferAttribute(segments.value, 3))
    return g
  }, [segments])
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <lineSegments geometry={geometry} position={offset} renderOrder={2}>
      <lineBasicMaterial color="#ff3030" depthTest={false} />
    </lineSegments>
  )
}

export type PlanePreview = { origin: Vec3; normal: Vec3; size: number }

/** Plano de corte translúcido, com contorno. */
function CutPlaneMesh({ plane }: { plane: PlanePreview }) {
  const quaternion = useMemo(
    () => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...plane.normal).normalize()),
    [plane.normal]
  )
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.PlaneGeometry(plane.size, plane.size)), [plane.size])
  useEffect(() => () => edges.dispose(), [edges])
  return (
    <group position={plane.origin} quaternion={quaternion}>
      <mesh renderOrder={1}>
        <planeGeometry args={[plane.size, plane.size]} />
        <meshBasicMaterial color="#ff8a00" transparent opacity={0.22} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color="#ff8a00" />
      </lineSegments>
    </group>
  )
}

type Handlers = {
  onPick?: (ray: PickRay, button: number) => void
  onStroke?: (phase: "start" | "move" | "end", ray: PickRay | null) => void
  onDraw?: (rays: PickRay[]) => void
}

type Live = { offsets: Record<string, Vec3>; interaction: Interaction; handlers: Handlers; onTrail: (points: [number, number][]) => void }

/**
 * Eventos do ponteiro → raios no espaço do modelo. Lê o modo atual de `live`,
 * mantido pelo componente de fora: o conteúdo do Canvas é renderizado por
 * outro reconciliador, agendado à parte, e um clique logo depois de trocar
 * de ferramenta chegaria antes de ele ver o modo novo.
 */
function Pointer({ group, live }: { group: React.RefObject<THREE.Group | null>; live: React.RefObject<Live> }) {
  const { camera, gl } = useThree()
  const latest = live

  useEffect(() => {
    const el = gl.domElement
    const raycaster = new THREE.Raycaster()
    const rayAt = (e: PointerEvent): PickRay | null => {
      if (!group.current) return null
      const rect = el.getBoundingClientRect()
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      const ray = raycaster.ray.clone().applyMatrix4(group.current.matrixWorld.clone().invert())
      return {
        origin: ray.origin.toArray() as Vec3,
        direction: ray.direction.toArray() as Vec3,
        offsets: latest.current.offsets,
      }
    }
    let down: { x: number; y: number; button: number } | null = null
    let last: { x: number; y: number } | null = null
    let stroking = false
    let drawing: { rays: PickRay[]; trail: [number, number][] } | null = null

    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY, button: e.button }
      last = { x: e.clientX, y: e.clientY }
      const mode = latest.current.interaction
      if (e.button !== 0) return
      if (mode === "brush") {
        stroking = true
        el.setPointerCapture(e.pointerId)
        latest.current.handlers.onStroke?.("start", rayAt(e))
      } else if (mode === "draw") {
        const ray = rayAt(e)
        const rect = el.getBoundingClientRect()
        el.setPointerCapture(e.pointerId)
        drawing = { rays: ray ? [ray] : [], trail: [[e.clientX - rect.left, e.clientY - rect.top]] }
        latest.current.onTrail(drawing.trail)
      }
    }
    const onMove = (e: PointerEvent) => {
      if (!last || (!stroking && !drawing)) return
      if (Math.hypot(e.clientX - last.x, e.clientY - last.y) < (drawing ? 5 : 3)) return
      last = { x: e.clientX, y: e.clientY }
      if (stroking) latest.current.handlers.onStroke?.("move", rayAt(e))
      if (drawing) {
        const ray = rayAt(e)
        const rect = el.getBoundingClientRect()
        if (ray) drawing.rays.push(ray)
        drawing.trail = [...drawing.trail, [e.clientX - rect.left, e.clientY - rect.top]]
        latest.current.onTrail(drawing.trail)
      }
    }
    const onUp = (e: PointerEvent) => {
      if (stroking) {
        stroking = false
        latest.current.handlers.onStroke?.("end", null)
      }
      if (drawing) {
        const { rays } = drawing
        drawing = null
        latest.current.onTrail([])
        if (rays.length >= 2) latest.current.handlers.onDraw?.(rays)
      }
      const start = down
      down = null
      last = null
      if (!start || start.button !== e.button || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return
      if (latest.current.interaction !== "click") return
      const ray = rayAt(e)
      if (ray) latest.current.handlers.onPick?.(ray, e.button)
    }
    el.addEventListener("pointerdown", onDown)
    el.addEventListener("pointermove", onMove)
    el.addEventListener("pointerup", onUp)
    return () => {
      el.removeEventListener("pointerdown", onDown)
      el.removeEventListener("pointermove", onMove)
      el.removeEventListener("pointerup", onUp)
    }
  }, [camera, gl, group, latest])

  return null
}

/** Reposiciona a câmera quando um arquivo novo é carregado. */
function CameraFit({ size, fitKey }: { size: number; fitKey: string }) {
  const get = useThree((state) => state.get)
  useEffect(() => {
    const { camera, controls } = get()
    const d = Math.max(size, 1)
    camera.position.set(d * 0.9, d * 0.7, d * 1.4)
    camera.near = d / 1000
    camera.far = d * 50
    camera.updateProjectionMatrix()
    const orbit = controls as unknown as OrbitControlsImpl | null
    orbit?.target.set(0, 0, 0)
    orbit?.update()
  }, [get, size, fitKey])
  return null
}

// Pintando/desenhando, o botão esquerdo é da ferramenta: gira com o direito.
const TOOL_BUTTONS = { LEFT: -1 as THREE.MOUSE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE }
const ORBIT_BUTTONS = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }

export function Split3mfViewer({
  pieces,
  palette,
  center,
  size,
  fitKey,
  selection,
  explode,
  hidden,
  planes,
  edges,
  interaction,
  onPick,
  onStroke,
  onDraw,
}: {
  pieces: ViewPiece[]
  palette: string[]
  center: Vec3
  size: number
  fitKey: string
  selection: { pieceId: string; leaves: Hidden<Uint32Array> } | null
  explode: number
  hidden: Set<string>
  planes: PlanePreview[]
  edges: { pieceId: string; segments: Hidden<Float32Array> } | null
  interaction: Interaction
  onPick?: (ray: PickRay, button: number) => void
  onStroke?: (phase: "start" | "move" | "end", ray: PickRay | null) => void
  onDraw?: (rays: PickRay[]) => void
}) {
  const group = useRef<THREE.Group>(null)
  const [trail, setTrail] = useState<[number, number][]>([])
  const offsets = useMemo(() => {
    const out: Record<string, Vec3> = {}
    for (const p of pieces) {
      if (hidden.has(p.id)) continue
      const a = p.axis ?? [0, 0, 0]
      out[p.id] = [a[0] * explode, a[1] * explode, a[2] * explode]
    }
    return out
  }, [pieces, hidden, explode])
  const handlers = useMemo(() => ({ onPick, onStroke, onDraw }), [onPick, onStroke, onDraw])
  const live = useRef<Live>({ offsets, interaction, handlers, onTrail: setTrail })
  // No commit da árvore principal (síncrono num clique), antes do próximo evento.
  useLayoutEffect(() => {
    live.current = { offsets, interaction, handlers, onTrail: setTrail }
  }, [offsets, interaction, handlers])
  const toolMode = interaction === "brush" || interaction === "draw"

  return (
    <div style={{ position: "relative", width: "100%", height: "100%", cursor: toolMode ? "crosshair" : undefined }}>
      {/* flat: sem tone mapping, para as cores dos filamentos saírem fiéis. */}
      <Canvas camera={{ fov: 40 }} dpr={[1, 2]} flat>
        <color attach="background" args={["#1d2027"]} />
        <hemisphereLight args={["#ffffff", "#3a3f4b", 1.1]} />
        <directionalLight position={[1, 2, 1.5]} intensity={1.8} />
        <directionalLight position={[-1.5, 0.5, -1]} intensity={0.6} />
        {/* .3mf é Z para cima; a cena é Y para cima. */}
        <group rotation={[-Math.PI / 2, 0, 0]}>
          <group ref={group} position={[-center[0], -center[1], -center[2]]}>
            {pieces.map((p) =>
              hidden.has(p.id) ? null : (
                <PieceMesh
                  key={p.id}
                  piece={p}
                  palette={palette}
                  selected={selection?.pieceId === p.id ? selection.leaves : null}
                  offset={offsets[p.id]}
                />
              )
            )}
            {edges && offsets[edges.pieceId] && edges.segments.value.length ? (
              <EdgeLines segments={edges.segments} offset={offsets[edges.pieceId]} />
            ) : null}
            {planes.map((plane, i) => (
              <CutPlaneMesh key={i} plane={plane} />
            ))}
          </group>
        </group>
        <OrbitControls makeDefault enableDamping mouseButtons={toolMode ? TOOL_BUTTONS : ORBIT_BUTTONS} />
        <CameraFit size={size} fitKey={fitKey} />
        <Pointer group={group} live={live} />
      </Canvas>
      {trail.length > 1 ? (
        <svg style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
          <polyline
            points={trail.map(([x, y]) => `${x},${y}`).join(" ")}
            fill="none"
            stroke="#ff8a00"
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
      ) : null}
    </div>
  )
}
