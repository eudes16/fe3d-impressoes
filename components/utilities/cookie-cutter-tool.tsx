"use client"

import { useMemo, useState } from "react"
import dynamic from "next/dynamic"
import { Box, Button, Card, HStack, NativeSelect, SimpleGrid, Spinner, Stack, Text } from "@chakra-ui/react"
import { Download } from "lucide-react"

import { FormField } from "@/components/chakra/entity-form-dialog"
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
import { DEFAULT_CUTTER_PARAMS, type CutterParams, type CutterResult } from "@/lib/cookie-cutter/build"
import { sampleDrawing } from "@/lib/cookie-cutter/drawing"
import { meshToStl } from "@/lib/cookie-cutter/stl"

const CookieCutterViewer = dynamic(
  () => import("@/components/utilities/cookie-cutter-viewer").then((m) => m.CookieCutterViewer),
  { ssr: false, loading: () => <Box h="full" bg="#1d2027" /> }
)

export function CookieCutterTool() {
  const [source, setSource] = useState<SvgSource | null>(null)
  const [params, setParams] = useState<CutterParams>(DEFAULT_CUTTER_PARAMS)

  const draft = useToolDraft<{ source: SvgDraft; params: CutterParams }>({
    key: "cortador-biscoito",
    draft: { source: svgToDraft(source), params },
    onRestore: (d) => {
      setSource(svgFromDraft(d.source))
      setParams(mergeParams(DEFAULT_CUTTER_PARAMS, d.params))
    },
    compact: (d) => ({ ...d, source: null }),
  })

  const sample = useMemo(() => sampleDrawing(), [])
  const drawing = source?.drawing ?? sample

  const { result, error, busy } = useModelWorker<CutterParams, CutterResult>(
    () => new Worker(new URL("./cookie-cutter.worker.ts", import.meta.url)),
    drawing,
    params,
    ({ cutter, marker, cutterSize, markerSize, warnings }) => ({
      cutter,
      marker,
      cutterSize,
      markerSize,
      warnings,
    })
  )

  const set = <K extends keyof CutterParams>(key: K, value: CutterParams[K]) =>
    setParams((prev) => ({ ...prev, [key]: value }))

  const baseName = source?.name ?? "coracao"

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
            O contorno do SVG vira o cortador; os detalhes internos viram o relevo do marcador.
          </Card.Description>
        </Card.Header>
        <Card.Body pt="4">
          <Stack gap="6">
            <SvgPicker
              source={source}
              onChange={setSource}
              emptyHint="Sem arquivo, a prévia usa um coração de exemplo."
            />

            <ParamSection title="Forma">
              <ParamSlider label="Tamanho" value={params.size} min={20} max={250} step={1} onChange={(v) => set("size", v)} />
              <FormField label="O tamanho se refere a">
                <NativeSelect.Root size="sm">
                  <NativeSelect.Field
                    value={params.measure}
                    onChange={(e) => set("measure", e.target.value as CutterParams["measure"])}
                  >
                    <option value="max">Maior dimensão</option>
                    <option value="width">Largura</option>
                    <option value="height">Altura</option>
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
              </FormField>
              <FormField label="Contorno">
                <NativeSelect.Root size="sm">
                  <NativeSelect.Field
                    value={params.contour}
                    onChange={(e) => set("contour", e.target.value as CutterParams["contour"])}
                  >
                    <option value="outline">Contorno do desenho</option>
                    <option value="hull">Envoltória convexa (simplificado)</option>
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
              </FormField>
              <ParamSlider
                label="Fechar recortes estreitos"
                value={params.smooth}
                min={0}
                max={10}
                step={0.1}
                hint="Preenche reentrâncias do contorno mais estreitas que o dobro do valor."
                onChange={(v) => set("smooth", v)}
              />
              <ParamCheck
                label="Biscoito igual ao desenho (espelha as peças)"
                checked={params.readable}
                onChange={(v) => set("readable", v)}
              />
            </ParamSection>

            <ParamSection title="Lâmina do cortador">
              <ParamSlider label="Altura total" value={params.totalHeight} min={5} max={40} step={0.5} onChange={(v) => set("totalHeight", v)} />
              <ParamSlider label="Espessura da parede" value={params.wall} min={0.4} max={4} step={0.1} onChange={(v) => set("wall", v)} />
              <ParamSlider
                label="Altura do fio de corte"
                value={params.bladeHeight}
                min={0}
                max={15}
                step={0.5}
                hint="0 = sem fio afinado."
                onChange={(v) => set("bladeHeight", v)}
              />
              <ParamSlider label="Espessura do fio" value={params.bladeThickness} min={0.4} max={2} step={0.05} onChange={(v) => set("bladeThickness", v)} />
            </ParamSection>

            <ParamSection title="Aba (apoio para os dedos)">
              <ParamSlider
                label="Largura da aba"
                value={params.flangeWidth}
                min={0}
                max={15}
                step={0.5}
                hint="0 = sem aba."
                onChange={(v) => set("flangeWidth", v)}
              />
              <ParamSlider label="Altura da aba" value={params.flangeHeight} min={0.4} max={6} step={0.2} onChange={(v) => set("flangeHeight", v)} />
            </ParamSection>

            <ParamSection title="Marcador">
              <ParamCheck label="Gerar marcador" checked={params.marker} onChange={(v) => set("marker", v)} />
              {params.marker ? (
                <>
                  <ParamSlider
                    label="Folga no cortador"
                    value={params.clearance}
                    min={0.2}
                    max={2}
                    step={0.05}
                    hint="Quanto a placa é menor que o contorno interno, para entrar no cortador."
                    onChange={(v) => set("clearance", v)}
                  />
                  <ParamSlider label="Espessura da placa" value={params.plateThickness} min={1} max={6} step={0.2} onChange={(v) => set("plateThickness", v)} />
                  <ParamSlider label="Altura do relevo" value={params.reliefHeight} min={0.5} max={8} step={0.1} onChange={(v) => set("reliefHeight", v)} />
                  <ParamSlider
                    label="Margem da borda"
                    value={params.margin}
                    min={0}
                    max={8}
                    step={0.1}
                    hint="Faixa sem relevo junto à borda — remove o traço do contorno."
                    onChange={(v) => set("margin", v)}
                  />
                  <ParamSlider label="Engrossar traços" value={params.thicken} min={0} max={3} step={0.1} onChange={(v) => set("thicken", v)} />
                  <ParamSlider
                    label="Largura mínima do relevo"
                    value={params.minFeature}
                    min={0}
                    max={2}
                    step={0.1}
                    hint="Detalhes mais finos que isto são descartados (o bico não imprime)."
                    onChange={(v) => set("minFeature", v)}
                  />
                  <ParamCheck
                    label="Inverter relevo (desenho rebaixado)"
                    checked={params.invert}
                    onChange={(v) => set("invert", v)}
                  />
                </>
              ) : null}
            </ParamSection>

            <Button size="sm" variant="outline" alignSelf="start" onClick={() => setParams(DEFAULT_CUTTER_PARAMS)}>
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
              Na posição de impressão: cortador com o fio para cima, marcador com o relevo para cima.
              Arraste para girar, role para aproximar.
            </Card.Description>
          </Card.Header>
          <Card.Body pt="4">
            <Box h={{ base: "320px", md: "460px" }} rounded="l2" overflow="hidden" opacity={busy ? 0.75 : 1}>
              <CookieCutterViewer cutter={result?.cutter ?? null} marker={result?.marker ?? null} />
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
              {result ? (
                <SimpleGrid columns={{ base: 1, sm: 2 }} gap="4">
                  <Stack gap="1">
                    <HStack gap="2">
                      <Box boxSize="3" rounded="full" bg="#f29a40" />
                      <Text fontWeight="medium" textStyle="sm">
                        Cortador
                      </Text>
                    </HStack>
                    <Text textStyle="sm" color="fg.muted">
                      {formatSize(result.cutterSize)}
                    </Text>
                  </Stack>
                  {result.markerSize ? (
                    <Stack gap="1">
                      <HStack gap="2">
                        <Box boxSize="3" rounded="full" bg="#3fb8a8" />
                        <Text fontWeight="medium" textStyle="sm">
                          Marcador
                        </Text>
                      </HStack>
                      <Text textStyle="sm" color="fg.muted">
                        {formatSize(result.markerSize)}
                      </Text>
                    </Stack>
                  ) : null}
                </SimpleGrid>
              ) : null}
              <HStack gap="2" justify="end" wrap="wrap">
                <Button
                  variant="outline"
                  disabled={!result || busy}
                  onClick={() => result && downloadBlob(meshToStl(result.cutter, "cortador"), `${baseName}-cortador.stl`)}
                >
                  <Download />
                  Cortador .stl
                </Button>
                <Button
                  disabled={!result?.marker || busy}
                  onClick={() =>
                    result?.marker &&
                    downloadBlob(meshToStl(result.marker, "marcador"), `${baseName}-marcador.stl`)
                  }
                >
                  <Download />
                  Marcador .stl
                </Button>
              </HStack>
            </Stack>
          </Card.Body>
        </Card.Root>
      </Stack>
    </SimpleGrid>
  )
}
