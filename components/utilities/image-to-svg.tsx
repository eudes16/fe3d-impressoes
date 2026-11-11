"use client"

import { useEffect, useRef, useState } from "react"
import {
  Box,
  Button,
  Card,
  Checkbox,
  HStack,
  Image,
  NativeSelect,
  SimpleGrid,
  Slider,
  Spinner,
  Stack,
  Text,
  Wrap,
} from "@chakra-ui/react"
import { Download, ImagePlus } from "lucide-react"

import { FormField } from "@/components/chakra/entity-form-dialog"
import { toast } from "@/components/chakra/toaster"
import {
  VECTORIZE_MODES,
  VECTORIZE_MODE_LABELS,
  type VectorizeMode,
  type VectorizeOptions,
  type VectorizeResult,
} from "@/lib/vectorize"
import type { VectorizeRequest } from "@/components/utilities/vectorize.worker"

const MAX_FILE_BYTES = 15 * 1024 * 1024
const RESOLUTIONS = [600, 1000, 1600] as const

const MODE_HINTS: Record<VectorizeMode, string> = {
  color: "Poucas cores chapadas. Ideal para logos, ícones e desenhos.",
  mono: "Silhueta em uma cor. Ideal para corte a laser, vinil ou relevo no fatiador.",
  detailed: "Mais cores e curvas mais fiéis. Arquivo maior; fotos continuam ficando estilizadas.",
}

const CHECKER = {
  bgImage: "repeating-conic-gradient(#e5e5e5 0% 25%, #ffffff 0% 50%)",
  bgSize: "20px 20px",
}

type Source = { name: string; url: string; image: HTMLImageElement }

/** Desenha a imagem num canvas limitado a `maxSide` px e devolve os pixels. */
function rasterize(image: HTMLImageElement, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight))
  const width = Math.max(1, Math.round(image.naturalWidth * scale))
  const height = Math.max(1, Math.round(image.naturalHeight * scale))
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")!
  ctx.drawImage(image, 0, 0, width, height)
  return ctx.getImageData(0, 0, width, height)
}

function formatBytes(bytes: number) {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function LabeledSlider({
  label,
  value,
  display,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string
  value: number
  display?: string
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
}) {
  return (
    <Slider.Root min={min} max={max} step={step} value={[value]} onValueChange={(e) => onChange(e.value[0])}>
      <HStack justify="space-between">
        <Slider.Label>{label}</Slider.Label>
        <Text textStyle="sm">{display ?? value}</Text>
      </HStack>
      <Slider.Control>
        <Slider.Track>
          <Slider.Range />
        </Slider.Track>
        <Slider.Thumbs />
      </Slider.Control>
    </Slider.Root>
  )
}

export function ImageToSvg() {
  const [source, setSource] = useState<Source | null>(null)
  const [resolution, setResolution] = useState<number>(1000)
  const [options, setOptions] = useState<VectorizeOptions>({
    mode: "color",
    colors: 8,
    threshold: 128,
    despeckle: 8,
    smooth: 0,
    removeBackground: false,
  })
  const [result, setResult] = useState<VectorizeResult | null>(null)
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const worker = useRef<Worker | null>(null)

  function set<K extends keyof VectorizeOptions>(key: K, value: VectorizeOptions[K]) {
    setOptions((prev) => ({ ...prev, [key]: value }))
  }

  // Reconverte (com debounce) a cada mudança; um trabalho novo cancela o anterior.
  useEffect(() => {
    if (!source) return
    const timer = setTimeout(() => {
      worker.current?.terminate()
      const w = new Worker(new URL("./vectorize.worker.ts", import.meta.url))
      worker.current = w
      setBusy(true)
      w.onmessage = (e: MessageEvent<({ ok: true } & VectorizeResult) | { ok: false; error: string }>) => {
        if (e.data.ok) setResult({ svg: e.data.svg, paths: e.data.paths, colors: e.data.colors })
        else toast.error(`Falha na conversão: ${e.data.error}`)
        setBusy(false)
        w.terminate()
      }
      const request: VectorizeRequest = { image: rasterize(source.image, resolution), options }
      w.postMessage(request)
    }, 400)
    return () => clearTimeout(timer)
  }, [source, resolution, options])

  useEffect(() => () => worker.current?.terminate(), [])

  function handleFile(file: File | undefined) {
    if (!file) return
    if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) {
      return toast.error("Envie uma imagem PNG, JPEG ou WebP.")
    }
    if (file.size > MAX_FILE_BYTES) return toast.error("A imagem deve ter no máximo 15 MB.")
    const url = URL.createObjectURL(file)
    const image = new window.Image()
    image.onload = () => {
      if (source) URL.revokeObjectURL(source.url)
      setResult(null)
      setSource({ name: file.name.replace(/\.[^.]+$/, ""), url, image })
    }
    image.onerror = () => toast.error("Não foi possível ler a imagem.")
    image.src = url
  }

  function download() {
    if (!result || !source) return
    const url = URL.createObjectURL(new Blob([result.svg], { type: "image/svg+xml" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `${source.name}.svg`
    a.click()
    URL.revokeObjectURL(url)
  }

  const svgBytes = result ? new Blob([result.svg]).size : 0

  return (
    <SimpleGrid columns={{ base: 1, lg: 5 }} gap="6" alignItems="start">
      <Card.Root gridColumn={{ lg: "span 2" }}>
        <Card.Header>
          <Card.Title>Imagem e ajustes</Card.Title>
          <Card.Description mt="1">
            Vetoriza PNG/JPEG redesenhando a imagem como formas de cor.
          </Card.Description>
        </Card.Header>
        <Card.Body pt="4">
          <Stack gap="5">
            <input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(e) => {
                handleFile(e.target.files?.[0])
                e.target.value = ""
              }}
            />
            <Box
              borderWidth="2px"
              borderStyle="dashed"
              rounded="l2"
              p="5"
              textAlign="center"
              cursor="pointer"
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                handleFile(e.dataTransfer.files?.[0])
              }}
            >
              <Stack align="center" gap="2">
                <ImagePlus />
                <Text textStyle="sm">
                  {source ? `${source.name} — clique para trocar` : "Clique ou arraste uma imagem aqui"}
                </Text>
                <Text textStyle="xs" color="fg.muted">
                  PNG, JPEG ou WebP, até 15 MB
                </Text>
              </Stack>
            </Box>

            <Stack gap="2">
              <Wrap gap="2">
                {VECTORIZE_MODES.map((mode) => (
                  <Button
                    key={mode}
                    size="sm"
                    variant={options.mode === mode ? "solid" : "outline"}
                    onClick={() =>
                      setOptions((prev) => ({
                        ...prev,
                        mode,
                        colors: mode === "detailed" ? 24 : mode === "color" ? 8 : prev.colors,
                        despeckle: mode === "detailed" ? 2 : 8,
                      }))
                    }
                  >
                    {VECTORIZE_MODE_LABELS[mode]}
                  </Button>
                ))}
              </Wrap>
              <Text textStyle="xs" color="fg.muted">
                {MODE_HINTS[options.mode]}
              </Text>
            </Stack>

            {options.mode === "mono" ? (
              <LabeledSlider
                label="Limiar (claro → escuro)"
                value={options.threshold}
                min={10}
                max={245}
                onChange={(v) => set("threshold", v)}
              />
            ) : (
              <LabeledSlider
                label="Cores"
                value={options.colors}
                min={2}
                max={options.mode === "detailed" ? 64 : 24}
                onChange={(v) => set("colors", v)}
              />
            )}
            <LabeledSlider
              label="Ignorar manchas menores que"
              value={options.despeckle}
              display={`${options.despeckle} px`}
              min={0}
              max={64}
              onChange={(v) => set("despeckle", v)}
            />
            <LabeledSlider
              label="Suavizar ruído"
              value={options.smooth}
              display={options.smooth === 0 ? "não" : String(options.smooth)}
              min={0}
              max={5}
              onChange={(v) => set("smooth", v)}
            />
            <FormField label="Resolução de trabalho" helperText="Maior = mais detalhe, mais lento.">
              <NativeSelect.Root>
                <NativeSelect.Field
                  value={resolution}
                  onChange={(e) => setResolution(Number(e.target.value))}
                >
                  {RESOLUTIONS.map((r) => (
                    <option key={r} value={r}>
                      até {r} px
                    </option>
                  ))}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
              </NativeSelect.Root>
            </FormField>
            <Checkbox.Root
              checked={options.removeBackground}
              onCheckedChange={(e) => set("removeBackground", !!e.checked)}
            >
              <Checkbox.HiddenInput />
              <Checkbox.Control />
              <Checkbox.Label>Remover fundo (cor dos cantos)</Checkbox.Label>
            </Checkbox.Root>
          </Stack>
        </Card.Body>
      </Card.Root>

      <Card.Root gridColumn={{ lg: "span 3" }}>
        <Card.Header>
          <HStack justify="space-between">
            <Card.Title>Resultado</Card.Title>
            {busy ? (
              <HStack gap="2" color="fg.muted" textStyle="sm">
                <Spinner size="sm" />
                Convertendo...
              </HStack>
            ) : result ? (
              <Text textStyle="sm" color="fg.muted">
                {result.colors} cores · {result.paths} formas · {formatBytes(svgBytes)}
              </Text>
            ) : null}
          </HStack>
        </Card.Header>
        <Card.Body pt="4">
          <Stack gap="5">
            {source ? (
              <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
                <Stack gap="1">
                  <Text textStyle="xs" color="fg.muted">
                    Original
                  </Text>
                  <Box borderWidth="1px" rounded="l2" overflow="hidden" {...CHECKER}>
                    <Image src={source.url} alt="Imagem original" w="full" />
                  </Box>
                </Stack>
                <Stack gap="1">
                  <Text textStyle="xs" color="fg.muted">
                    SVG
                  </Text>
                  <Box
                    borderWidth="1px"
                    rounded="l2"
                    overflow="hidden"
                    opacity={busy ? 0.5 : 1}
                    {...CHECKER}
                  >
                    {result ? (
                      <Image
                        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`}
                        alt="SVG convertido"
                        w="full"
                      />
                    ) : (
                      <Box aspectRatio={source.image.naturalWidth / source.image.naturalHeight} />
                    )}
                  </Box>
                </Stack>
              </SimpleGrid>
            ) : (
              <Text color="fg.muted" textAlign="center" py="16">
                Envie uma imagem para ver a conversão.
              </Text>
            )}

            {result && svgBytes > 2 * 1024 * 1024 ? (
              <Text textStyle="sm" color="fg.warning">
                SVG pesado. Reduza as cores, aumente o filtro de manchas ou use uma resolução menor.
              </Text>
            ) : null}

            <Button onClick={download} disabled={!result || busy} alignSelf="end">
              <Download />
              Baixar .svg
            </Button>
          </Stack>
        </Card.Body>
      </Card.Root>
    </SimpleGrid>
  )
}
