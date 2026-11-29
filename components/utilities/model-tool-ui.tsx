"use client"

import { useEffect, useRef, useState } from "react"
import { Box, Button, Checkbox, HStack, Image, Slider, Stack, Text } from "@chakra-ui/react"
import { FileUp, X } from "lucide-react"

import { toast } from "@/components/chakra/toaster"
import { isDrawingEmpty, type Drawing } from "@/lib/cookie-cutter/drawing"
import { parseSvgDrawing } from "@/lib/cookie-cutter/svg"

// Controles comuns dos utilitários que geram peças 3D a partir de um SVG
// (cortador de biscoito, carimbo de docinho).

const MAX_SVG_BYTES = 5 * 1024 * 1024

export type SvgSource = { name: string; svg: string; drawing: Drawing }

export function ParamSlider({
  label,
  value,
  min,
  max,
  step,
  unit = "mm",
  hint,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  unit?: string
  hint?: string
  onChange: (value: number) => void
}) {
  const decimals = step < 0.1 ? 2 : step < 1 ? 1 : 0
  return (
    <Stack gap="1">
      <Slider.Root min={min} max={max} step={step} value={[value]} onValueChange={(e) => onChange(e.value[0])}>
        <HStack justify="space-between">
          <Slider.Label>{label}</Slider.Label>
          <Text textStyle="sm">
            {value.toFixed(decimals)} {unit}
          </Text>
        </HStack>
        <Slider.Control>
          <Slider.Track>
            <Slider.Range />
          </Slider.Track>
          <Slider.Thumbs />
        </Slider.Control>
      </Slider.Root>
      {hint ? (
        <Text textStyle="xs" color="fg.muted">
          {hint}
        </Text>
      ) : null}
    </Stack>
  )
}

export function ParamCheck({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <Checkbox.Root checked={checked} onCheckedChange={(e) => onChange(!!e.checked)}>
      <Checkbox.HiddenInput />
      <Checkbox.Control />
      <Checkbox.Label>{label}</Checkbox.Label>
    </Checkbox.Root>
  )
}

export function ParamSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Stack gap="4">
      <Text fontWeight="semibold" textStyle="sm" color="fg.muted" textTransform="uppercase" letterSpacing="wide">
        {title}
      </Text>
      {children}
    </Stack>
  )
}

const mm = (n: number) => n.toFixed(1).replace(".", ",")
export const formatSize = (s: [number, number, number]) => `${mm(s[0])} × ${mm(s[1])} × ${mm(s[2])} mm`

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** Escolha do SVG: clique ou arraste; mostra a miniatura do arquivo. */
export function SvgPicker({
  source,
  onChange,
  emptyHint,
}: {
  source: SvgSource | null
  onChange: (source: SvgSource | null) => void
  emptyHint: string
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  async function handleFile(file: File | null | undefined) {
    if (!file) return
    if (!/\.svg$/i.test(file.name) && file.type !== "image/svg+xml") {
      toast.error("Envie um arquivo .svg.")
      return
    }
    if (file.size > MAX_SVG_BYTES) {
      toast.error("SVG maior que 5 MB.")
      return
    }
    try {
      const svg = await file.text()
      const drawing = parseSvgDrawing(svg)
      if (isDrawingEmpty(drawing)) {
        toast.error("Nenhuma forma encontrada no SVG. Converta textos e objetos em caminhos.")
        return
      }
      onChange({ name: file.name.replace(/\.svg$/i, ""), svg, drawing })
    } catch {
      toast.error("Não foi possível ler o SVG.")
    }
  }

  return (
    <Stack gap="2">
      <input
        ref={fileInput}
        type="file"
        accept=".svg,image/svg+xml"
        hidden
        onChange={(e) => {
          void handleFile(e.target.files?.[0])
          e.target.value = ""
        }}
      />
      <Box
        role="button"
        tabIndex={0}
        borderWidth="2px"
        borderStyle="dashed"
        borderColor={dragging ? "brand.solid" : "border"}
        bg={dragging ? "brand.subtle" : undefined}
        rounded="l2"
        p="4"
        cursor="pointer"
        onClick={() => fileInput.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            fileInput.current?.click()
          }
        }}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          void handleFile(e.dataTransfer.files?.[0])
        }}
      >
        <HStack gap="4">
          <Box
            boxSize="20"
            flexShrink="0"
            rounded="l1"
            borderWidth="1px"
            bg="white"
            p="1.5"
            display="flex"
            alignItems="center"
            justifyContent="center"
          >
            {source ? (
              <Image
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(source.svg)}`}
                alt="SVG enviado"
                maxW="full"
                maxH="full"
              />
            ) : (
              <FileUp color="var(--chakra-colors-fg-muted)" />
            )}
          </Box>
          <Stack gap="1">
            <Text textStyle="sm" fontWeight="medium">
              {source ? `${source.name}.svg` : "Clique ou arraste um arquivo .svg"}
            </Text>
            <Text textStyle="xs" color="fg.muted">
              {source ? "Clique para trocar." : emptyHint}
            </Text>
          </Stack>
        </HStack>
      </Box>
      {source ? (
        <Button size="xs" variant="ghost" alignSelf="start" onClick={() => onChange(null)}>
          <X />
          Remover SVG
        </Button>
      ) : null}
      <Text textStyle="xs" color="fg.muted">
        Converta textos em caminhos e apague retângulos de fundo: tudo no SVG entra no desenho. O
        utilitário Imagem para SVG gera arquivos compatíveis.
      </Text>
    </Stack>
  )
}

type WorkerReply<R> = ({ id: number; ok: true } & R) | { id: number; ok: false; error: string }

/**
 * Gera a peça no worker a cada mudança de desenho/parâmetros (com debounce),
 * ignorando respostas de ajustes já superados.
 */
export function useModelWorker<P, R extends object, D = Drawing>(
  createWorker: () => Worker,
  drawing: D,
  params: P,
  pick: (reply: { id: number; ok: true } & R) => R,
  debounceMs = 250
) {
  const [result, setResult] = useState<R | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const worker = useRef<Worker | null>(null)
  const lastId = useRef(0)
  const factory = useRef(createWorker)
  const picker = useRef(pick)
  useEffect(() => {
    picker.current = pick
  })

  useEffect(() => {
    const w = factory.current()
    worker.current = w
    w.onmessage = (e: MessageEvent<WorkerReply<R>>) => {
      if (e.data.id !== lastId.current) return
      setBusy(false)
      if (e.data.ok) {
        setResult(picker.current(e.data))
        setError(null)
      } else {
        setError(e.data.error)
      }
    }
    w.onerror = () => {
      setBusy(false)
      setError("Falha ao gerar a geometria.")
    }
    return () => w.terminate()
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      const id = ++lastId.current
      setBusy(true)
      worker.current?.postMessage({ id, drawing, params })
    }, debounceMs)
    return () => clearTimeout(timer)
  }, [drawing, params, debounceMs])

  return { result, error, busy }
}
