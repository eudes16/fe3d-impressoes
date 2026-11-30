"use client"

import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import dynamic from "next/dynamic"
import {
  Box,
  Button,
  Card,
  HStack,
  Input,
  NativeSelect,
  SimpleGrid,
  Spinner,
  Stack,
  Text,
  Wrap,
} from "@chakra-ui/react"
import { Download, ListRestart } from "lucide-react"

import { FormField } from "@/components/chakra/entity-form-dialog"
import { toast } from "@/components/chakra/toaster"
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
import type { MeshData } from "@/lib/cookie-cutter/build"
import {
  DEFAULT_KEYCHAIN_PARAMS,
  KEYCHAIN_PARTS,
  type KeychainInput,
  type KeychainParams,
  type KeychainResult,
  type KeychainShape,
} from "@/lib/keychain/build"
import {
  COMMON_FONTS,
  EMOJI_FONT,
  canListSystemFonts,
  cssFont,
  isFontAvailable,
  listSystemFonts,
  rasterizeEmoji,
  rasterizeText,
} from "@/lib/keychain/raster"
import { encodeState } from "@/lib/split3mf/paint"
import { write3mf } from "@/lib/split3mf/write3mf"

const PartsViewer = dynamic(
  () => import("@/components/utilities/cookie-cutter-viewer").then((m) => m.PartsViewer),
  { ssr: false, loading: () => <Box h="full" bg="#1d2027" /> }
)

const WEIGHTS = [
  { value: 400, label: "Normal" },
  { value: 600, label: "Seminegrito" },
  { value: 700, label: "Negrito" },
  { value: 900, label: "Black" },
]

const EMOJI_PICKS = ["❤️", "⭐", "🦋", "🌸", "👑", "🎀", "🦄", "🌈", "⚽", "🐾", "🐶", "🐱", "🎮", "🎵", "✝️", "🍀"]

const COLOR_PRESETS = ["#ff69b4", "#ffffff", "#111111", "#e53935", "#fb8c00", "#fdd835", "#43a047", "#1e88e5", "#8e24aa", "#6d4c41", "#9e9e9e", "#00bcd4"]

const PART_LABELS: Record<(typeof KEYCHAIN_PARTS)[number], string> = {
  base: "Base",
  text: "Texto",
  icons: "Ícones",
}

const noSubscribe = () => () => {}

type IconMode = "none" | "emoji" | "svg"
type IconSlot = { mode: IconMode; emoji: string; svg: SvgSource | null }
const EMPTY_SLOT: IconSlot = { mode: "none", emoji: "❤️", svg: null }

type SlotDraft = { mode: IconMode; emoji: string; svg: SvgDraft }
type KeychainDraft = {
  name: string
  family: string
  weight: number
  italic: boolean
  spacing: number
  startIcon: SlotDraft
  endIcon: SlotDraft
  colors: [string, string, string]
  params: KeychainParams
}

const slotToDraft = (slot: IconSlot): SlotDraft => ({ ...slot, svg: svgToDraft(slot.svg) })

function slotFromDraft(saved: SlotDraft | undefined): IconSlot {
  if (!saved) return EMPTY_SLOT
  const svg = svgFromDraft(saved.svg)
  const mode: IconMode = ["none", "emoji", "svg"].includes(saved.mode) ? saved.mode : "none"
  return {
    mode: mode === "svg" && !svg ? "none" : mode,
    emoji: typeof saved.emoji === "string" ? saved.emoji : EMPTY_SLOT.emoji,
    svg,
  }
}

const isColor = (c: unknown): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)

function slotShape(slot: IconSlot): KeychainShape | null {
  if (slot.mode === "svg" && slot.svg) return { kind: "drawing", drawing: slot.svg.drawing }
  if (slot.mode === "emoji") {
    const mask = rasterizeEmoji(slot.emoji)
    return mask ? { kind: "mask", mask } : null
  }
  return null
}

function IconSlotEditor({
  title,
  slot,
  onChange,
  scale,
  onScale,
  gap,
  onGap,
}: {
  title: string
  slot: IconSlot
  onChange: (slot: IconSlot) => void
  scale: number
  onScale: (scale: number) => void
  gap: number
  onGap: (gap: number) => void
}) {
  return (
    <Stack gap="3">
      <HStack justify="space-between" wrap="wrap" gap="2">
        <Text textStyle="sm" fontWeight="medium">
          {title}
        </Text>
        <HStack gap="1">
          {(
            [
              ["none", "Nenhum"],
              ["emoji", "Emoji"],
              ["svg", "SVG"],
            ] as const
          ).map(([mode, label]) => (
            <Button
              key={mode}
              size="xs"
              variant={slot.mode === mode ? "solid" : "outline"}
              onClick={() => onChange({ ...slot, mode })}
            >
              {label}
            </Button>
          ))}
        </HStack>
      </HStack>
      {slot.mode === "emoji" ? (
        <Stack gap="2">
          <Input
            size="sm"
            value={slot.emoji}
            maxW="32"
            fontFamily={EMOJI_FONT}
            textStyle="lg"
            onChange={(e) => onChange({ ...slot, emoji: e.target.value })}
            aria-label={`${title}: emoji`}
          />
          <Wrap gap="1">
            {EMOJI_PICKS.map((e) => (
              <Button
                key={e}
                size="xs"
                variant={slot.emoji === e ? "subtle" : "ghost"}
                fontFamily={EMOJI_FONT}
                textStyle="md"
                onClick={() => onChange({ ...slot, emoji: e })}
              >
                {e}
              </Button>
            ))}
          </Wrap>
          <Text textStyle="xs" color="fg.muted">
            O emoji vira uma silhueta de uma cor só. Use Win + . para abrir o seletor de emojis.
          </Text>
        </Stack>
      ) : null}
      {slot.mode === "svg" ? (
        <SvgPicker
          source={slot.svg}
          onChange={(svg) => onChange({ ...slot, svg })}
          emptyHint="Ícone, logo ou silhueta em SVG."
        />
      ) : null}
      {slot.mode !== "none" ? (
        <ParamSlider
          label="Tamanho"
          value={scale}
          min={20}
          max={250}
          step={5}
          unit="%"
          hint="Altura do ícone em relação à altura das letras."
          onChange={onScale}
        />
      ) : null}
      {slot.mode !== "none" ? (
        <ParamSlider
          label="Espaço até o texto"
          value={gap}
          min={-5}
          max={10}
          step={0.1}
          hint="Negativo sobrepõe o ícone às letras."
          onChange={onGap}
        />
      ) : null}
    </Stack>
  )
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Stack gap="2">
      <HStack gap="2">
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`Cor: ${label}`}
          style={{ width: 32, height: 32, border: "none", background: "none", cursor: "pointer", padding: 0 }}
        />
        <Text textStyle="sm" fontWeight="medium">
          {label}
        </Text>
      </HStack>
      <Wrap gap="1">
        {COLOR_PRESETS.map((c) => (
          <Box
            key={c}
            as="button"
            boxSize="5"
            rounded="full"
            bg={c}
            borderWidth="2px"
            borderColor={c === value ? "fg" : "border"}
            onClick={() => onChange(c)}
            aria-label={`Usar ${c}`}
          />
        ))}
      </Wrap>
    </Stack>
  )
}

export function KeychainTool() {
  const [name, setName] = useState("Sofia")
  const [family, setFamily] = useState("Arial Rounded MT Bold")
  const [weight, setWeight] = useState(700)
  const [italic, setItalic] = useState(false)
  const [spacing, setSpacing] = useState(0)
  const [fonts, setFonts] = useState<string[]>(COMMON_FONTS)
  const [systemFonts, setSystemFonts] = useState(false)
  const [startIcon, setStartIcon] = useState<IconSlot>(EMPTY_SLOT)
  const [endIcon, setEndIcon] = useState<IconSlot>(EMPTY_SLOT)
  const [colors, setColors] = useState<[string, string, string]>(["#ff69b4", "#ffffff", "#ffffff"])
  const [params, setParams] = useState<KeychainParams>(DEFAULT_KEYCHAIN_PARAMS)
  const [fontMissing, setFontMissing] = useState(false)
  const [exporting, setExporting] = useState(false)

  const set = <K extends keyof KeychainParams>(key: K, value: KeychainParams[K]) =>
    setParams((prev) => ({ ...prev, [key]: value }))

  const draft = useToolDraft<KeychainDraft>({
    key: "chaveiro-nome",
    draft: {
      name,
      family,
      weight,
      italic,
      spacing,
      startIcon: slotToDraft(startIcon),
      endIcon: slotToDraft(endIcon),
      colors,
      params,
    },
    onRestore: (d) => {
      if (typeof d.name === "string") setName(d.name.slice(0, 40))
      if (typeof d.family === "string") setFamily(d.family)
      if (WEIGHTS.some((w) => w.value === d.weight)) setWeight(d.weight)
      setItalic(!!d.italic)
      if (typeof d.spacing === "number") setSpacing(d.spacing)
      setStartIcon(slotFromDraft(d.startIcon))
      setEndIcon(slotFromDraft(d.endIcon))
      if (Array.isArray(d.colors) && d.colors.length === 3 && d.colors.every(isColor)) setColors(d.colors)
      // Rascunhos antigos tinham um só tamanho e um só espaço para os dois ícones.
      const old = (d.params ?? {}) as { iconScale?: unknown; iconGap?: unknown }
      const fallback = {
        ...(typeof old.iconScale === "number" ? { startIconScale: old.iconScale, endIconScale: old.iconScale } : {}),
        ...(typeof old.iconGap === "number" ? { startIconGap: old.iconGap, endIconGap: old.iconGap } : {}),
      }
      setParams(mergeParams(DEFAULT_KEYCHAIN_PARAMS, { ...fallback, ...d.params }))
    },
    compact: (d) => ({
      ...d,
      startIcon: { ...d.startIcon, svg: null, mode: d.startIcon.mode === "svg" ? "none" : d.startIcon.mode },
      endIcon: { ...d.endIcon, svg: null, mode: d.endIcon.mode === "svg" ? "none" : d.endIcon.mode },
    }),
  })

  useEffect(() => {
    // Checagem no navegador (mede o texto com a fonte); evita sinal falso no SSR.
    const id = setTimeout(() => setFontMissing(!!family.trim() && !isFontAvailable(family.trim())), 150)
    return () => clearTimeout(id)
  }, [family])

  // false no servidor, valor real no navegador — sem divergência na hidratação.
  const canList = useSyncExternalStore(noSubscribe, canListSystemFonts, () => false)

  const input = useMemo<KeychainInput>(() => {
    // Canvas só existe no navegador (o componente também renderiza no servidor).
    if (typeof document === "undefined") return { text: null, startIcon: null, endIcon: null }
    const mask = rasterizeText(
      name,
      cssFont({ family: family.trim() || "sans-serif", weight, italic }),
      spacing
    )
    return {
      text: mask ? { kind: "mask", mask } : null,
      startIcon: slotShape(startIcon),
      endIcon: slotShape(endIcon),
    }
  }, [name, family, weight, italic, spacing, startIcon, endIcon])

  const { result, error, busy } = useModelWorker<KeychainParams, KeychainResult, KeychainInput>(
    () => new Worker(new URL("./keychain.worker.ts", import.meta.url)),
    input,
    params,
    ({ positions, indices, triPart, size, warnings }) => ({ positions, indices, triPart, size, warnings })
  )

  // Uma malha por parte para a prévia colorida (mesmos vértices, triângulos filtrados).
  const parts = useMemo(() => {
    if (!result) return []
    return KEYCHAIN_PARTS.map((_, part) => {
      const tris: number[] = []
      for (let t = 0; t < result.triPart.length; t++) {
        if (result.triPart[t] === part) tris.push(result.indices[t * 3], result.indices[t * 3 + 1], result.indices[t * 3 + 2])
      }
      const mesh: MeshData | null = tris.length ? { positions: result.positions, indices: new Uint32Array(tris) } : null
      return { mesh, color: colors[part] }
    })
  }, [result, colors])

  // Filamento de cada parte: cores iguais dividem o mesmo filamento.
  const filaments = useMemo(() => {
    const unique: string[] = []
    const ofPart = colors.map((c) => {
      const key = c.toLowerCase()
      let i = unique.indexOf(key)
      if (i < 0) i = unique.push(key) - 1
      return i + 1
    })
    return { unique, ofPart }
  }, [colors])

  const usedParts = useMemo(() => {
    const used = new Set<number>()
    result?.triPart.forEach((p) => used.add(p))
    return used
  }, [result])

  async function loadSystemFonts() {
    try {
      const list = await listSystemFonts()
      if (list.length === 0) {
        toast.error("Nenhuma fonte liberada pelo navegador.")
        return
      }
      setFonts(list)
      setSystemFonts(true)
      toast.success(`${list.length} fontes do sistema carregadas.`)
    } catch {
      toast.error("O navegador não liberou a lista de fontes.")
    }
  }

  async function export3mf() {
    if (!result) return
    setExporting(true)
    try {
      const paint = Array.from(result.triPart, (p) => encodeState(filaments.ofPart[p]))
      const data = await write3mf([
        {
          id: "chaveiro",
          name: name.trim() || "chaveiro",
          positions: result.positions,
          indices: result.indices,
          paint,
          baseExtruder: filaments.ofPart[0],
        },
      ])
      const fileName = (name.trim() || "chaveiro").replace(/[\\/:*?"<>|]+/g, "")
      downloadBlob(new Blob([data as BlobPart], { type: "model/3mf" }), `chaveiro-${fileName}.3mf`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao gerar o .3mf.")
    } finally {
      setExporting(false)
    }
  }

  const fontStack = cssFont({ family: family.trim() || "sans-serif", weight, italic }, 16).replace(/^.*?16px /, "")

  return (
    <SimpleGrid columns={{ base: 1, lg: 5 }} gap="6" alignItems="start">
      {draft.pending ? (
        <Box gridColumn={{ lg: "span 5" }}>
          <DraftBanner draft={draft} />
        </Box>
      ) : null}
      <Card.Root gridColumn={{ lg: "span 2" }}>
        <Card.Header>
          <Card.Title>Nome e ajustes</Card.Title>
          <Card.Description mt="1">
            Texto com as fontes instaladas no computador, ícones no início ou no fim e argola.
          </Card.Description>
        </Card.Header>
        <Card.Body pt="4">
          <Stack gap="6">
            <ParamSection title="Texto">
              <FormField label="Nome">
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={40}
                  style={{ fontFamily: fontStack, fontWeight: weight, fontStyle: italic ? "italic" : "normal" }}
                  textStyle="xl"
                />
              </FormField>
              <FormField
                label="Fonte"
                helperText={
                  systemFonts
                    ? "Lista das fontes instaladas no computador."
                    : "Digite o nome de qualquer fonte instalada ou escolha uma sugestão."
                }
                errorText={fontMissing ? "Fonte não encontrada neste computador — será usada a padrão." : undefined}
              >
                <HStack gap="2" w="full">
                  <Input
                    size="sm"
                    list="keychain-fonts"
                    value={family}
                    onChange={(e) => setFamily(e.target.value)}
                    placeholder="Ex.: Comic Sans MS"
                  />
                  {canList && !systemFonts ? (
                    <Button size="sm" variant="outline" onClick={loadSystemFonts} flexShrink="0">
                      <ListRestart />
                      Fontes do sistema
                    </Button>
                  ) : null}
                </HStack>
                <datalist id="keychain-fonts">
                  {fonts.map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
              </FormField>
              <HStack gap="4" align="end" wrap="wrap">
                <FormField label="Peso" w="40">
                  <NativeSelect.Root size="sm">
                    <NativeSelect.Field value={weight} onChange={(e) => setWeight(Number(e.target.value))}>
                      {WEIGHTS.map((w) => (
                        <option key={w.value} value={w.value}>
                          {w.label}
                        </option>
                      ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                </FormField>
                <Box pb="2">
                  <ParamCheck label="Itálico" checked={italic} onChange={setItalic} />
                </Box>
              </HStack>
              <ParamSlider
                label="Espaço entre letras"
                value={spacing * 100}
                min={-10}
                max={40}
                step={1}
                unit="%"
                hint="Junte as letras (valores negativos) para a base ficar contínua."
                onChange={(v) => setSpacing(v / 100)}
              />
              <ParamSlider label="Altura das letras" value={params.textHeight} min={6} max={40} step={0.5} onChange={(v) => set("textHeight", v)} />
            </ParamSection>

            <ParamSection title="Ícones">
              <IconSlotEditor
                title="No início"
                slot={startIcon}
                onChange={setStartIcon}
                scale={params.startIconScale}
                onScale={(v) => set("startIconScale", v)}
                gap={params.startIconGap}
                onGap={(v) => set("startIconGap", v)}
              />
              <IconSlotEditor
                title="No fim"
                slot={endIcon}
                onChange={setEndIcon}
                scale={params.endIconScale}
                onScale={(v) => set("endIconScale", v)}
                gap={params.endIconGap}
                onGap={(v) => set("endIconGap", v)}
              />
            </ParamSection>

            <ParamSection title="Base">
              <ParamSlider label="Borda em volta" value={params.border} min={1} max={8} step={0.1} onChange={(v) => set("border", v)} />
              <ParamSlider
                label="Arredondar contorno"
                value={params.smooth}
                min={0}
                max={6}
                step={0.1}
                hint="Preenche os vãos entre as letras e suaviza a silhueta."
                onChange={(v) => set("smooth", v)}
              />
              <ParamSlider label="Espessura da base" value={params.baseThickness} min={1.5} max={8} step={0.1} onChange={(v) => set("baseThickness", v)} />
              <FormField label="Estilo">
                <NativeSelect.Root size="sm">
                  <NativeSelect.Field
                    value={params.style}
                    onChange={(e) => set("style", e.target.value as KeychainParams["style"])}
                  >
                    <option value="relief">Letras em relevo</option>
                    <option value="flat">Plano (cores só nas últimas camadas)</option>
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
              </FormField>
              {params.style === "relief" ? (
                <ParamSlider label="Altura do relevo" value={params.reliefHeight} min={0.4} max={5} step={0.1} onChange={(v) => set("reliefHeight", v)} />
              ) : (
                <ParamSlider label="Profundidade da cor" value={params.inlayDepth} min={0.2} max={2} step={0.1} onChange={(v) => set("inlayDepth", v)} />
              )}
            </ParamSection>

            <ParamSection title="Argola">
              <ParamCheck label="Furo para a argola" checked={params.hole} onChange={(v) => set("hole", v)} />
              {params.hole ? (
                <>
                  <HStack gap="4" wrap="wrap">
                    <FormField label="Lado" w="40">
                      <NativeSelect.Root size="sm">
                        <NativeSelect.Field
                          value={params.holeSide}
                          onChange={(e) => set("holeSide", e.target.value as KeychainParams["holeSide"])}
                        >
                          <option value="left">Esquerda</option>
                          <option value="right">Direita</option>
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                      </NativeSelect.Root>
                    </FormField>
                    <FormField label="Altura" w="40">
                      <NativeSelect.Root size="sm">
                        <NativeSelect.Field
                          value={params.holeAlign}
                          onChange={(e) => set("holeAlign", e.target.value as KeychainParams["holeAlign"])}
                        >
                          <option value="top">No alto</option>
                          <option value="center">No meio</option>
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                      </NativeSelect.Root>
                    </FormField>
                  </HStack>
                  <ParamSlider label="Diâmetro do furo" value={params.holeDiameter} min={2} max={10} step={0.1} onChange={(v) => set("holeDiameter", v)} />
                  <ParamSlider label="Largura do anel" value={params.ringWidth} min={1.2} max={6} step={0.1} onChange={(v) => set("ringWidth", v)} />
                  <ParamSlider
                    label="Afastar argola"
                    value={params.holeOffset}
                    min={-4}
                    max={8}
                    step={0.1}
                    hint="Negativo aproxima das letras."
                    onChange={(v) => set("holeOffset", v)}
                  />
                </>
              ) : null}
            </ParamSection>

            <ParamSection title="Cores">
              <SimpleGrid columns={{ base: 1, sm: 3 }} gap="4">
                {KEYCHAIN_PARTS.map((part, i) => (
                  <ColorField
                    key={part}
                    label={PART_LABELS[part]}
                    value={colors[i]}
                    onChange={(c) => setColors((prev) => prev.map((old, j) => (j === i ? c : old)) as [string, string, string])}
                  />
                ))}
              </SimpleGrid>
            </ParamSection>

            <Button
              size="sm"
              variant="outline"
              alignSelf="start"
              onClick={() => setParams(DEFAULT_KEYCHAIN_PARAMS)}
            >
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
            <Card.Description mt="1">Arraste para girar, role para aproximar.</Card.Description>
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
              <Stack gap="1">
                <Text textStyle="sm" fontWeight="medium">
                  Filamentos no .3mf
                </Text>
                {filaments.unique.map((color, i) => {
                  const labels = KEYCHAIN_PARTS.filter(
                    (_, p) => filaments.ofPart[p] === i + 1 && usedParts.has(p)
                  ).map((part) => PART_LABELS[part])
                  if (labels.length === 0) return null
                  return (
                    <HStack key={color} gap="2" textStyle="sm" color="fg.muted">
                      <Box boxSize="3" rounded="full" bg={color} borderWidth="1px" />
                      <Text>
                        Filamento {i + 1}: {labels.join(", ")}
                      </Text>
                    </HStack>
                  )
                })}
                <Text textStyle="xs" color="fg.muted">
                  No fatiador, coloque nesses slots os filamentos das cores escolhidas.
                </Text>
              </Stack>
              <HStack justify="space-between" wrap="wrap" gap="3">
                <Text textStyle="sm" color="fg.muted">
                  {result ? formatSize(result.size) : "—"}
                </Text>
                <Button disabled={!result || busy} loading={exporting} onClick={export3mf}>
                  <Download />
                  Baixar .3mf
                </Button>
              </HStack>
            </Stack>
          </Card.Body>
        </Card.Root>
      </Stack>
    </SimpleGrid>
  )
}
