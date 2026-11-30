"use client"

import { useMemo, useState } from "react"
import dynamic from "next/dynamic"
import { Box, Button, Card, HStack, SimpleGrid, Spinner, Stack, Text, Wrap } from "@chakra-ui/react"
import { Download } from "lucide-react"

import {
  ParamCheck,
  ParamSection,
  ParamSlider,
  SvgPicker,
  downloadBlob,
  formatSize,
  useModelWorker,
  type SvgSource,
} from "@/components/utilities/model-tool-ui"
import { DraftBanner, mergeParams, svgFromDraft, svgToDraft, useToolDraft, type SvgDraft } from "@/components/utilities/tool-draft"
import { sampleStampDrawing } from "@/lib/cookie-cutter/drawing"
import { meshToStl } from "@/lib/cookie-cutter/stl"
import {
  DEFAULT_STAMP_PARAMS,
  STAMP_SHAPES,
  STAMP_SHAPE_LABELS,
  type StampParams,
  type StampResult,
} from "@/lib/stamp/build"

const PartsViewer = dynamic(
  () => import("@/components/utilities/cookie-cutter-viewer").then((m) => m.PartsViewer),
  { ssr: false, loading: () => <Box h="full" bg="#1d2027" /> }
)

const STAMP_COLOR = "#e88fb3"

export function StampTool() {
  const [source, setSource] = useState<SvgSource | null>(null)
  const [params, setParams] = useState<StampParams>(DEFAULT_STAMP_PARAMS)

  const draft = useToolDraft<{ source: SvgDraft; params: StampParams }>({
    key: "carimbo-docinho",
    draft: { source: svgToDraft(source), params },
    onRestore: (d) => {
      setSource(svgFromDraft(d.source))
      const restored = mergeParams(DEFAULT_STAMP_PARAMS, d.params)
      if (!STAMP_SHAPES.includes(restored.shape)) restored.shape = DEFAULT_STAMP_PARAMS.shape
      setParams(restored)
    },
    compact: (d) => ({ ...d, source: null }),
  })

  const sample = useMemo(() => sampleStampDrawing(), [])
  const drawing = source?.drawing ?? sample

  const { result, error, busy } = useModelWorker<StampParams, StampResult>(
    () => new Worker(new URL("./stamp.worker.ts", import.meta.url)),
    drawing,
    params,
    ({ stamp, size, warnings }) => ({ stamp, size, warnings })
  )

  const parts = useMemo(() => [{ mesh: result?.stamp ?? null, color: STAMP_COLOR }], [result])

  const set = <K extends keyof StampParams>(key: K, value: StampParams[K]) =>
    setParams((prev) => ({ ...prev, [key]: value }))

  const baseName = source?.name ?? "coracao"
  const outline = params.shape === "outline"

  return (
    <SimpleGrid columns={{ base: 1, lg: 5 }} gap="6" alignItems="start">
      {draft.pending ? (
        <Box gridColumn={{ lg: "span 5" }}>
          <DraftBanner draft={draft} />
        </Box>
      ) : null}
      <Card.Root gridColumn={{ lg: "span 2" }}>
        <Card.Header>
          <Card.Title>Desenho e ajustes</Card.Title>
          <Card.Description mt="1">
            Carimbo para marcar docinhos, fondant e pasta americana com um logo, inicial ou desenho.
          </Card.Description>
        </Card.Header>
        <Card.Body pt="4">
          <Stack gap="6">
            <SvgPicker
              source={source}
              onChange={setSource}
              emptyHint="Sem arquivo, a prévia usa um coração de exemplo."
            />

            <ParamSection title="Formato">
              <Wrap gap="2">
                {STAMP_SHAPES.map((shape) => (
                  <Button
                    key={shape}
                    size="sm"
                    variant={params.shape === shape ? "solid" : "outline"}
                    onClick={() => set("shape", shape)}
                  >
                    {STAMP_SHAPE_LABELS[shape]}
                  </Button>
                ))}
              </Wrap>
              <ParamSlider
                label={params.shape === "circle" ? "Diâmetro" : params.shape === "square" ? "Lado" : "Tamanho"}
                value={params.size}
                min={15}
                max={80}
                step={0.5}
                hint={outline ? "Maior dimensão do carimbo, já com a borda." : "Meça o topo do docinho: o carimbo deve ser um pouco menor."}
                onChange={(v) => set("size", v)}
              />
              {params.shape === "square" ? (
                <ParamSlider label="Arredondar cantos" value={params.corner} min={0} max={15} step={0.5} onChange={(v) => set("corner", v)} />
              ) : null}
              {outline ? (
                <ParamSlider
                  label="Borda em volta do desenho"
                  value={params.margin}
                  min={0.5}
                  max={8}
                  step={0.1}
                  onChange={(v) => set("margin", v)}
                />
              ) : (
                <ParamSlider
                  label="Tamanho do desenho"
                  value={params.artScale}
                  min={20}
                  max={100}
                  step={1}
                  unit="%"
                  hint="Maior dimensão do desenho em relação à placa."
                  onChange={(v) => set("artScale", v)}
                />
              )}
            </ParamSection>

            <ParamSection title="Relevo">
              <ParamSlider
                label="Altura do relevo"
                value={params.reliefHeight}
                min={0.4}
                max={4}
                step={0.1}
                hint="1 a 2 mm marca bem sem rasgar a massa."
                onChange={(v) => set("reliefHeight", v)}
              />
              <ParamSlider
                label="Aro na borda"
                value={params.rimWidth}
                min={0}
                max={3}
                step={0.1}
                hint="Moldura em relevo que contorna a marca. 0 = sem aro."
                onChange={(v) => set("rimWidth", v)}
              />
              <ParamSlider label="Engrossar traços" value={params.thicken} min={0} max={2} step={0.05} onChange={(v) => set("thicken", v)} />
              <ParamSlider
                label="Largura mínima do relevo"
                value={params.minFeature}
                min={0}
                max={1.5}
                step={0.05}
                hint="Detalhes mais finos que isto são descartados (o bico não imprime)."
                onChange={(v) => set("minFeature", v)}
              />
              <ParamCheck
                label="Inverter (desenho rebaixado, sai em alto-relevo no doce)"
                checked={params.invert}
                onChange={(v) => set("invert", v)}
              />
            </ParamSection>

            <ParamSection title="Placa e cabo">
              <ParamSlider label="Espessura da placa" value={params.plateThickness} min={1.5} max={6} step={0.1} onChange={(v) => set("plateThickness", v)} />
              <ParamCheck label="Cabo (peça única)" checked={params.handle} onChange={(v) => set("handle", v)} />
              {params.handle ? (
                <>
                  <ParamSlider label="Altura do cabo" value={params.handleHeight} min={10} max={50} step={1} onChange={(v) => set("handleHeight", v)} />
                  <ParamSlider label="Diâmetro do cabo" value={params.handleDiameter} min={8} max={30} step={0.5} onChange={(v) => set("handleDiameter", v)} />
                </>
              ) : null}
              <Text textStyle="xs" color="fg.muted">
                {params.handle
                  ? "Imprime com o relevo na mesa e o cabo para cima, sem suporte. A face que marca sai lisa, e o desenho não é espelhado porque o carimbo é usado na mesma posição."
                  : "Imprime com a placa na mesa e o relevo para cima. O desenho sai espelhado porque a peça é virada para usar."}
              </Text>
            </ParamSection>

            <Button size="sm" variant="outline" alignSelf="start" onClick={() => setParams(DEFAULT_STAMP_PARAMS)}>
              Restaurar padrões
            </Button>
          </Stack>
        </Card.Body>
      </Card.Root>

      <Stack gap="6" gridColumn={{ lg: "span 3" }} position={{ lg: "sticky" }} top={{ lg: "20" }}>
        <Card.Root overflow="hidden">
          <Card.Header>
            <HStack justify="space-between">
              <Card.Title>Pré-visualização</Card.Title>
              {busy ? (
                <HStack gap="2" color="fg.muted" textStyle="sm">
                  <Spinner size="sm" />
                  Gerando...
                </HStack>
              ) : null}
            </HStack>
            <Card.Description mt="1">
              Na posição de impressão. Arraste para girar (veja por baixo para conferir o relevo), role
              para aproximar.
            </Card.Description>
          </Card.Header>
          <Card.Body pt="4">
            <Box h={{ base: "320px", md: "460px" }} rounded="l2" overflow="hidden" opacity={busy ? 0.75 : 1}>
              <PartsViewer parts={parts} />
            </Box>
          </Card.Body>
        </Card.Root>

        <Card.Root>
          <Card.Body>
            <Stack gap="4">
              {error ? (
                <Text textStyle="sm" color="fg.error">
                  {error}
                </Text>
              ) : null}
              {result?.warnings.map((w) => (
                <Text key={w} textStyle="sm" color="fg.warning">
                  {w}
                </Text>
              ))}
              <HStack justify="space-between" wrap="wrap" gap="3">
                <Text textStyle="sm" color="fg.muted">
                  {result ? formatSize(result.size) : "—"}
                </Text>
                <Button
                  disabled={!result || busy}
                  onClick={() => result && downloadBlob(meshToStl(result.stamp, "carimbo"), `${baseName}-carimbo.stl`)}
                >
                  <Download />
                  Carimbo .stl
                </Button>
              </HStack>
            </Stack>
          </Card.Body>
        </Card.Root>
      </Stack>
    </SimpleGrid>
  )
}
