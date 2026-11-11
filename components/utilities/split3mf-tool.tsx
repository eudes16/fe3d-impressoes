"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import { Alert, Box, Button, Card, HStack, IconButton, NativeSelect, Separator, SimpleGrid, Spinner, Stack, Text } from "@chakra-ui/react"
import { Download, Eye, EyeOff, FileUp, Paintbrush, Plug, Printer, Scissors, Slice, Spline, Undo2, Wrench, type LucideIcon } from "lucide-react"

import { toast } from "@/components/chakra/toaster"
import {
  BoundaryPanel,
  ConnectPanel,
  CutPanel,
  FitPanel,
  PaintPanel,
  RepairPanel,
  SplitPanel,
  bedSize,
  type BoundarySettings,
  type Ctx,
  type FitSettings,
  type PaintSettings,
} from "@/components/utilities/split3mf-panels"
import { ParamField, Section, Swatch } from "@/components/utilities/split3mf-ui"
import { Hidden, ViewPiece } from "@/components/utilities/split3mf-view-data"
import type { Interaction, PickRay, PlanePreview } from "@/components/utilities/split3mf-viewer"
import type { Vec3, WorkerRequest, WorkerResponse } from "@/components/utilities/split3mf.worker"
import type { FaceConnectorParams } from "@/lib/split3mf/connect"
import { suggestPlanes, type FitPlane } from "@/lib/split3mf/fit"
import { cutPlane, type Bounds, type CutSettings } from "@/lib/split3mf/plane"
import type { MeshReport } from "@/lib/split3mf/repair"
import type { SketchRay } from "@/lib/split3mf/sketch"
import type { SplitParams } from "@/lib/split3mf/split"

// WebGL só existe no navegador.
const Split3mfViewer = dynamic(() => import("@/components/utilities/split3mf-viewer").then((m) => m.Split3mfViewer), {
  ssr: false,
})

const MAX_FILE_BYTES = 300 * 1024 * 1024

type Selection = Omit<Extract<WorkerResponse, { type: "selection" }>, "leaves"> & { leaves: Hidden<Uint32Array> }
type Tool = "split" | "paint" | "boundary" | "cut" | "connect" | "fit" | "repair"

const TOOLS: { value: Tool; label: string; icon: LucideIcon }[] = [
  { value: "split", label: "Separar por cor", icon: Scissors },
  { value: "paint", label: "Pintar", icon: Paintbrush },
  { value: "boundary", label: "Ajustar borda", icon: Spline },
  { value: "cut", label: "Corte manual", icon: Slice },
  { value: "connect", label: "Conectores", icon: Plug },
  { value: "fit", label: "Caber na impressora", icon: Printer },
  { value: "repair", label: "Reparar e simplificar", icon: Wrench },
]

const HELP: Record<Tool, string> = {
  split: "Clique numa cor para selecionar · arraste para girar",
  paint: "Pinte o modelo · gire com o botão direito no pincel",
  boundary: "Clique perto da borda de cor (esquerdo avança, direito recua)",
  cut: "Ajuste o plano ou desenhe a linha de corte",
  connect: "Clique numa face de corte (cinza)",
  fit: "Escolha a impressora e calcule os cortes",
  repair: "Verifique e conserte a malha",
}

function formatOf(name: string): "3mf" | "stl" | "obj" | null {
  const lower = name.toLowerCase()
  if (lower.endsWith(".gcode.3mf")) return null
  if (lower.endsWith(".3mf")) return "3mf"
  if (lower.endsWith(".stl")) return "stl"
  if (lower.endsWith(".obj")) return "obj"
  return null
}

const toRay = (r: PickRay): SketchRay => ({ origin: r.origin, direction: r.direction })

export function Split3mfTool() {
  const worker = useRef<Worker | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  // O handler do worker é criado uma vez; lê o nome atual por ref.
  const fileNameRef = useRef<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState("")
  const [pieces, setPieces] = useState<Map<string, ViewPiece>>(new Map())
  const [order, setOrder] = useState<string[]>([])
  const [palette, setPalette] = useState<string[]>([])
  const [view, setView] = useState<{ center: Vec3; size: number; fitKey: string }>({ center: [0, 0, 0], size: 100, fitKey: "" })
  const [canUndo, setCanUndo] = useState(false)
  const [warnings, setWarnings] = useState<string[]>([])
  const [separateColors, setSeparateColors] = useState(false)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [tool, setTool] = useState<Tool>("split")
  const [mode, setMode] = useState<"region" | "color">("region")
  const [explode, setExplode] = useState(0)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [inPlace, setInPlace] = useState(true)
  const [format, setFormat] = useState<"3mf" | "stl">("3mf")
  const [params, setParams] = useState<SplitParams>({
    cap: "interlock",
    lid: "soap",
    planeArea: 70,
    depth: 1.5,
    smooth: 20,
    connector: "none",
    plug: "part",
    connectorArea: 20,
    length: 4,
    tolerance: 0.15,
  })
  const [paint, setPaint] = useState<PaintSettings>({ mode: "brush", extruder: 2, radius: 2, angle: 10, patchPct: 5, band: 2 })
  const [boundary, setBoundary] = useState<BoundarySettings>({ mode: "click", radius: 3, width: 2 })
  const [cutMode, setCutMode] = useState<"plane" | "sketch">("plane")
  const [cutPieceId, setCutPieceId] = useState<string | null>(null)
  const [cut, setCut] = useState<CutSettings>({ axis: "z", position: 50, tilt: 0 })
  const [faceParams, setFaceParams] = useState<FaceConnectorParams>({
    connector: "cylinder",
    side: "clicked",
    placement: "best",
    connectorArea: 15,
    length: 5,
    tolerance: 0.2,
  })
  const [fit, setFit] = useState<FitSettings>({
    preset: 0,
    custom: [220, 220, 250],
    margin: 5,
    connectors: true,
    cm2PerConnector: 20,
    size: 15,
    height: 20,
    tolerance: 0.2,
  })
  const [fitPlanes, setFitPlanes] = useState<FitPlane[]>([])
  const [report, setReport] = useState<{ pieceId: string; report: MeshReport } | null>(null)
  const [showEdges, setShowEdges] = useState(false)
  const [repairPieceId, setRepairPieceId] = useState<string | null>(null)

  // Pincel: os pontos do traço vão em lotes, um de cada vez (o worker responde
  // a cada lote com a cena; enquanto isso os pontos novos se acumulam).
  const stroke = useRef<{ rays: SketchRay[]; begin: boolean; offsets: Record<string, Vec3> } | null>(null)
  const strokeInFlight = useRef<number | null>(null)
  // Operações longas em andamento (por número): a tela só sai de "ocupado"
  // quando o worker confirma todas — respostas de outras mensagens na fila
  // (pintura, ajuste de borda) não contam.
  const seq = useRef(0)
  const pending = useRef(new Set<number>())
  const paintRef = useRef(paint)
  useEffect(() => {
    paintRef.current = paint
  }, [paint])

  const send = useCallback((msg: WorkerRequest, transfer: Transferable[] = []) => {
    worker.current?.postMessage(msg, transfer)
  }, [])

  const flushStroke = useCallback(() => {
    const s = stroke.current
    if (strokeInFlight.current !== null || !s || !s.rays.length) return
    strokeInFlight.current = ++seq.current
    send({
      seq: strokeInFlight.current,
      type: "paintStroke",
      rays: s.rays,
      offsets: s.offsets,
      begin: s.begin,
      radius: paintRef.current.radius,
      extruder: paintRef.current.extruder,
    })
    stroke.current = { rays: [], begin: false, offsets: s.offsets }
  }, [send])

  useEffect(() => {
    const w = new Worker(new URL("./split3mf.worker.ts", import.meta.url))
    worker.current = w
    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data
      switch (msg.type) {
        case "progress":
          setStage(msg.stage)
          break
        case "done":
          if (pending.current.delete(msg.seq) && !pending.current.size) {
            setBusy(false)
            setStage("")
          }
          if (strokeInFlight.current === msg.seq) {
            strokeInFlight.current = null
            flushStroke()
          }
          break
        case "error":
          console.error("[separar-3mf]", msg.message, msg.stack ?? "")
          toast.error(msg.message)
          break
        case "scene":
          setPieces((prev) => {
            const next = new Map<string, ViewPiece>()
            for (const id of msg.order) {
              const known = prev.get(id)
              const added = known ? null : msg.added.find((p) => p.id === id)
              if (known) next.set(id, known)
              else if (added) next.set(id, new ViewPiece(added))
            }
            return next
          })
          setOrder(msg.order)
          setPalette(msg.palette)
          setCanUndo(msg.canUndo)
          setSeparateColors(msg.separateColors)
          if (msg.warnings.length || msg.added.length) setWarnings(msg.warnings)
          for (const info of msg.info) toast.success(info)
          setView((prev) =>
            msg.fresh ? { center: msg.center, size: msg.size, fitKey: String(Date.now()) } : { ...prev, center: msg.center }
          )
          break
        case "selection":
          setSelection(msg.pieceId ? { ...msg, leaves: new Hidden(msg.leaves) } : null)
          break
        case "report":
          setReport({ pieceId: msg.pieceId, report: msg.report })
          break
        case "exported": {
          const type = msg.ext === "3mf" ? "model/3mf" : msg.ext === "zip" ? "application/zip" : "model/stl"
          const url = URL.createObjectURL(new Blob([msg.data as BlobPart], { type }))
          const a = document.createElement("a")
          a.href = url
          a.download = `${fileNameRef.current ?? "modelo"}-separado.${msg.ext}`
          a.click()
          URL.revokeObjectURL(url)
          break
        }
      }
    }
    return () => w.terminate()
  }, [flushStroke])

  async function handleFile(file: File | undefined) {
    if (!file) return
    const fmt = formatOf(file.name)
    if (file.name.toLowerCase().endsWith(".gcode.3mf")) {
      return toast.error("Esse é um arquivo fatiado. Envie o projeto .3mf (com o modelo).")
    }
    if (!fmt) return toast.error("Envie um arquivo .3mf, .stl ou .obj.")
    if (file.size > MAX_FILE_BYTES) return toast.error("Arquivo grande demais (máx. 300 MB).")
    if (file.size > 60 * 1024 * 1024) toast.info("Arquivo grande: pode demorar e pesar no navegador.")
    const buffer = await file.arrayBuffer()
    const base = file.name.replace(/\.(3mf|stl|obj)$/i, "")
    fileNameRef.current = base
    setFileName(base)
    setSelection(null)
    setHidden(new Set())
    setExplode(0)
    setWarnings([])
    setReport(null)
    setFitPlanes([])
    if (fmt !== "3mf") {
      setTool("paint")
      toast.info(fmt === "stl" ? "STL não tem cor: pinte o modelo antes de separar." : "Cada material do OBJ virou um filamento.")
    }
    const n = ++seq.current
    pending.current.add(n)
    setBusy(true)
    send({ type: "load", buffer, name: base, format: fmt, seq: n }, [buffer])
  }

  const list = useMemo(() => order.map((id) => pieces.get(id)).filter((p): p is ViewPiece => !!p), [order, pieces])
  const color = useCallback((extruder: number) => palette[extruder - 1] ?? "#ff00ff", [palette])
  const run = useCallback(
    (msg: WorkerRequest, label?: string) => {
      const n = ++seq.current
      pending.current.add(n)
      setBusy(true)
      setStage(label ?? "")
      send({ ...msg, seq: n })
    },
    [send]
  )
  const ctx: Ctx = { busy, run, send, list, palette, color }

  const spread = useCallback(() => {
    if (!inPlace) setExplode((e) => (e > 0 ? e : Math.round(Math.max(view.size * 0.08, 3))))
  }, [inPlace, view.size])

  const runSplit = useCallback(() => {
    if (!selection || busy) return
    run({ type: "split", params }, "Dividindo")
    spread()
  }, [selection, busy, params, run, spread])

  // Espaço divide (como no split3mf) e Ctrl+Z desfaz, fora de campos de texto.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault()
        if (canUndo && !busy) run({ type: "undo" })
        return
      }
      if (e.code !== "Space" || tag === "BUTTON" || tool !== "split") return
      e.preventDefault()
      runSplit()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [runSplit, canUndo, busy, run, tool])

  // Peça do corte manual: a escolhida, se ainda existir; senão a primeira.
  const cutTarget = list.find((p) => p.id === cutPieceId) ?? list[0] ?? null
  const cutBounds = cutTarget?.bounds ?? null

  // Caixa das peças visíveis (para o Caber na impressora).
  const sceneBounds = useMemo<Bounds | null>(() => {
    const visible = list.filter((p) => !hidden.has(p.id))
    if (!visible.length) return null
    const min: Vec3 = [Infinity, Infinity, Infinity]
    const max: Vec3 = [-Infinity, -Infinity, -Infinity]
    for (const p of visible) {
      const b = p.bounds
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], b.min[k])
        max[k] = Math.max(max[k], b.max[k])
      }
    }
    return { min, max }
  }, [list, hidden])

  const planes = useMemo<PlanePreview[]>(() => {
    if (tool === "cut" && cutMode === "plane" && cutBounds) return [cutPlane(cutBounds, cut)]
    if (tool === "fit" && sceneBounds) {
      const { min, max } = sceneBounds
      return fitPlanes.map((p) => {
        // Do tamanho da seção do modelo (os outros dois eixos), não da diagonal.
        const size = Math.max(...[0, 1, 2].filter((k) => k !== p.axis).map((k) => max[k] - min[k])) * 1.15
        const origin: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
        origin[p.axis] = p.value
        const normal: Vec3 = [0, 0, 0]
        normal[p.axis] = 1
        return { origin, normal, size }
      })
    }
    return []
  }, [tool, cutMode, cutBounds, cut, sceneBounds, fitPlanes])

  const connectorParams = {
    connector: params.connector,
    plug: params.plug,
    connectorArea: params.connectorArea,
    length: params.length,
    tolerance: params.tolerance,
  }

  const interaction: Interaction =
    busy && tool !== "paint"
      ? "none"
      : tool === "split" || tool === "connect"
        ? "click"
        : tool === "paint"
          ? paint.mode === "brush"
            ? "brush"
            : "click"
          : tool === "boundary"
            ? boundary.mode === "draw"
              ? "draw"
              : "click"
            : tool === "cut" && cutMode === "sketch"
              ? "draw"
              : "none"

  const onPick = useCallback(
    (ray: PickRay, button: number) => {
      if (busy) return
      if (tool === "split") {
        if (button === 0) send({ type: "pick", ...ray, mode })
      } else if (tool === "connect") {
        if (button === 0) run({ type: "connect", ...ray, params: faceParams }, "Adicionando o conector")
      } else if (tool === "paint") {
        if (button === 0 && paint.mode !== "brush") {
          send({
            type: "paintClick",
            ...ray,
            tool: paint.mode,
            extruder: paint.extruder,
            angle: paint.angle,
            patchPct: paint.patchPct,
            band: paint.band,
          })
        }
      } else if (tool === "boundary") {
        send({ type: "adjustBoundary", ...ray, radius: boundary.radius, bias: button === 2 ? "shrink" : "grow" })
      }
    },
    [busy, tool, mode, faceParams, paint, boundary, send, run]
  )

  const onStroke = useCallback(
    (phase: "start" | "move" | "end", ray: PickRay | null) => {
      if (phase === "end" || !ray) {
        flushStroke()
        return
      }
      if (phase === "start") stroke.current = { rays: [toRay(ray)], begin: true, offsets: ray.offsets }
      else if (stroke.current) {
        stroke.current.rays.push(toRay(ray))
        stroke.current.offsets = ray.offsets
      }
      flushStroke()
    },
    [flushStroke]
  )

  const onDraw = useCallback(
    (rays: PickRay[]) => {
      if (busy || !rays.length) return
      if (tool === "cut") {
        run({ type: "sketchCut", rays: rays.map(toRay), offsets: rays[0].offsets }, "Cortando pelo desenho")
        spread()
      } else if (tool === "boundary") {
        send({ type: "redrawBoundary", rays: rays.map(toRay), offsets: rays[0].offsets, width: boundary.width })
      }
    },
    [busy, tool, run, send, spread, boundary.width]
  )

  const edges = useMemo(
    () => (tool === "repair" && showEdges && report ? { pieceId: report.pieceId, segments: new Hidden(report.report.openEdges) } : null),
    [tool, showEdges, report]
  )

  return (
    <SimpleGrid columns={{ base: 1, xl: 3 }} gap="6" alignItems="start">
      <Card.Root gridColumn={{ xl: "span 2" }} overflow="hidden" position={{ xl: "sticky" }} top={{ xl: "4" }}>
        <Box position="relative" h={{ base: "60vh", xl: "calc(100vh - 11rem)" }} minH="420px">
          {list.length ? (
            <Split3mfViewer
              pieces={list}
              palette={palette}
              center={view.center}
              size={view.size}
              fitKey={view.fitKey}
              selection={tool === "split" && selection?.pieceId ? { pieceId: selection.pieceId, leaves: selection.leaves } : null}
              explode={explode}
              hidden={hidden}
              planes={planes}
              edges={edges}
              interaction={interaction}
              onPick={onPick}
              onStroke={onStroke}
              onDraw={onDraw}
            />
          ) : (
            <Stack
              h="full"
              align="center"
              justify="center"
              gap="3"
              cursor="pointer"
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                void handleFile(e.dataTransfer.files?.[0])
              }}
            >
              <FileUp />
              <Text>Clique ou arraste um .3mf, .stl ou .obj</Text>
              <Text textStyle="sm" color="fg.muted" textAlign="center" px="4">
                .3mf pintado no Bambu Studio, OrcaSlicer, Anycubic Slicer Next, Creality Print ou PrusaSlicer · STL e OBJ podem ser
                pintados aqui
              </Text>
            </Stack>
          )}
          {busy ? (
            <HStack position="absolute" top="3" left="3" bg="bg/90" px="3" py="2" rounded="l2" gap="2" shadow="sm">
              <Spinner size="sm" />
              <Text textStyle="sm">{stage || "Processando..."}</Text>
            </HStack>
          ) : list.length && !(tool === "split" && selection) ? (
            <Text position="absolute" top="3" left="3" bg="bg/80" px="3" py="1.5" rounded="l2" textStyle="sm" pointerEvents="none">
              {HELP[tool]}
            </Text>
          ) : null}
          {list.length ? (
            <HStack position="absolute" left="4" bottom="4" gap="2">
              {tool === "split" ? (
                <Button size="lg" shadow="md" onClick={runSplit} disabled={!selection || busy}>
                  <Scissors />
                  Dividir
                  <Text as="span" textStyle="xs" opacity={0.7} ms="1">
                    espaço
                  </Text>
                </Button>
              ) : null}
              <IconButton
                aria-label="Desfazer (Ctrl+Z)"
                title="Desfazer (Ctrl+Z)"
                size="lg"
                variant="surface"
                shadow="md"
                disabled={!canUndo || busy}
                onClick={() => run({ type: "undo" })}
              >
                <Undo2 />
              </IconButton>
            </HStack>
          ) : null}
        </Box>
      </Card.Root>

      <Card.Root>
        <Card.Body>
          <Stack gap="5" separator={<Separator />}>
            <Stack gap="3">
              <input
                ref={fileInput}
                type="file"
                accept=".3mf,.stl,.obj"
                hidden
                onChange={(e) => {
                  void handleFile(e.target.files?.[0])
                  e.target.value = ""
                }}
              />
              <HStack justify="space-between" gap="2">
                <Text fontWeight="semibold" truncate>
                  {fileName ?? "Nenhum arquivo"}
                </Text>
                <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()} disabled={busy}>
                  <FileUp />
                  {fileName ? "Trocar" : "Abrir arquivo"}
                </Button>
              </HStack>
              {list.length ? (
                <SimpleGrid columns={4} gap="1.5">
                  {TOOLS.map((t) => (
                    <Button
                      key={t.value}
                      size="xs"
                      h="auto"
                      py="2"
                      flexDirection="column"
                      gap="1"
                      whiteSpace="normal"
                      lineHeight="1.15"
                      variant={tool === t.value ? "solid" : "outline"}
                      onClick={() => setTool(t.value)}
                    >
                      <t.icon />
                      {t.label}
                    </Button>
                  ))}
                </SimpleGrid>
              ) : null}
            </Stack>

            {list.length ? (
              <Section title={TOOLS.find((t) => t.value === tool)!.label}>
                {tool === "split" ? (
                  <SplitPanel
                    ctx={ctx}
                    params={params}
                    setParams={setParams}
                    mode={mode}
                    setMode={setMode}
                    selection={selection}
                    inPlace={inPlace}
                    setInPlace={(v) => {
                      setInPlace(v)
                      if (v) setExplode(0)
                    }}
                    separateColors={separateColors}
                    canUndo={canUndo}
                  />
                ) : tool === "paint" ? (
                  <PaintPanel ctx={ctx} paint={paint} setPaint={setPaint} />
                ) : tool === "boundary" ? (
                  <BoundaryPanel settings={boundary} setSettings={setBoundary} />
                ) : tool === "cut" ? (
                  <CutPanel
                    ctx={ctx}
                    cutMode={cutMode}
                    setCutMode={setCutMode}
                    cut={cut}
                    setCut={setCut}
                    target={cutTarget}
                    setTarget={setCutPieceId}
                    onCut={() => {
                      if (!cutTarget) return
                      run({ type: "cut", pieceId: cutTarget.id, settings: cut, params: connectorParams }, "Cortando")
                      spread()
                    }}
                  />
                ) : tool === "connect" ? (
                  <ConnectPanel params={faceParams} setParams={setFaceParams} />
                ) : tool === "fit" ? (
                  <FitPanel
                    ctx={ctx}
                    fit={fit}
                    setFit={(f) => {
                      if (f.preset !== fit.preset || f.margin !== fit.margin || f.custom.join() !== fit.custom.join()) setFitPlanes([])
                      setFit(f)
                    }}
                    planes={fitPlanes}
                    setPlanes={setFitPlanes}
                    bounds={sceneBounds}
                    onSuggest={() => {
                      if (!sceneBounds) return
                      const next = suggestPlanes(sceneBounds, bedSize(fit), fit.margin)
                      setFitPlanes(next)
                      if (!next.length) toast.info("O modelo já cabe nessa impressora.")
                    }}
                  />
                ) : (
                  <RepairPanel
                    ctx={ctx}
                    report={report}
                    showEdges={showEdges}
                    setShowEdges={setShowEdges}
                    pieceId={repairPieceId}
                    setPieceId={setRepairPieceId}
                  />
                )}
                {warnings.map((w) => (
                  <Alert.Root key={w} status="warning" size="sm">
                    <Alert.Indicator />
                    <Alert.Title>{w}</Alert.Title>
                  </Alert.Root>
                ))}
              </Section>
            ) : null}

            {list.length ? (
              <Section title={`Peças (${list.length})`}>
                <Stack gap="1" maxH="56" overflowY="auto">
                  {list.map((p) => {
                    const isHidden = hidden.has(p.id)
                    return (
                      <HStack key={p.id} justify="space-between" gap="2" opacity={isHidden ? 0.5 : 1}>
                        <HStack gap="2" minW="0">
                          <Swatch color={color(p.baseExtruder)} />
                          <Text textStyle="sm" truncate>
                            {p.name}
                          </Text>
                        </HStack>
                        <IconButton
                          aria-label={isHidden ? "Mostrar" : "Ocultar"}
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            setHidden((prev) => {
                              const next = new Set(prev)
                              if (isHidden) next.delete(p.id)
                              else next.add(p.id)
                              return next
                            })
                          }
                        >
                          {isHidden ? <EyeOff /> : <Eye />}
                        </IconButton>
                      </HStack>
                    )
                  })}
                </Stack>
                <ParamField
                  label="Afastar peças (tela)"
                  unit="mm"
                  value={explode}
                  min={0}
                  max={Math.max(10, Math.round(view.size * 0.5))}
                  step={0.5}
                  onChange={setExplode}
                />
                <HStack gap="2">
                  <NativeSelect.Root size="md" w="28" flexShrink="0">
                    <NativeSelect.Field value={format} onChange={(e) => setFormat(e.target.value as "3mf" | "stl")}>
                      <option value="3mf">3MF</option>
                      <option value="stl">STL</option>
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                  <Button flex="1" onClick={() => run({ type: "export", inPlace, format })} disabled={busy}>
                    <Download />
                    Baixar
                  </Button>
                </HStack>
                <Text textStyle="xs" color="fg.muted">
                  {format === "3mf"
                    ? "Cada peça vira um objeto no .3mf, com a cor pintada. No fatiador, deite as peças na mesa antes de imprimir."
                    : "STL não guarda cor: com várias peças, sai um .zip com um .stl por peça."}
                </Text>
              </Section>
            ) : null}
          </Stack>
        </Card.Body>
      </Card.Root>
    </SimpleGrid>
  )
}
