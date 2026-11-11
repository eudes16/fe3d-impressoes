"use client"

import { useEffect, useMemo, useState } from "react"
import { Alert, Box, Button, HStack, IconButton, Input, NativeSelect, SimpleGrid, Stack, Table, Text } from "@chakra-ui/react"
import { Check, Plus, RotateCcw, Scissors, Settings2, X } from "lucide-react"

import { CapIcon, ConnectorIcon } from "@/components/utilities/split3mf-icons"
import { Choice, Group, Hint, OptionCard, ParamField, Section, Swatch, Toggle } from "@/components/utilities/split3mf-ui"
import type { DisplayPiece, WorkerRequest, WorkerResponse } from "@/components/utilities/split3mf.worker"
import { LID_SHAPES, type CapMethod, type LidShape } from "@/lib/split3mf/caps"
import type { FaceConnectorParams } from "@/lib/split3mf/connect"
import { PRINTER_PRESETS, type FitPlane } from "@/lib/split3mf/fit"
import { CUT_AXES, type Bounds, type CutSettings } from "@/lib/split3mf/plane"
import type { MeshReport } from "@/lib/split3mf/repair"
import { CONNECTOR_SHAPES, type ConnectorShape, type SplitParams } from "@/lib/split3mf/split"

export type Ctx = {
  busy: boolean
  /** Envia e mostra "processando" até a resposta. */
  run: (msg: WorkerRequest, stage?: string) => void
  send: (msg: WorkerRequest) => void
  list: DisplayPiece[]
  palette: string[]
  color: (extruder: number) => string
}

type Selection = Omit<Extract<WorkerResponse, { type: "selection" }>, "leaves">

const CAP_OPTIONS: { value: CapMethod; label: string; hint: string }[] = [
  { value: "patch", label: "Patch", hint: "Corta na linha da cor e fecha com uma tampa." },
  { value: "interlock", label: "Encaixe", hint: "Tampão afunilado que entra no corpo." },
  { value: "shell", label: "Casca", hint: "Espessura uniforme; serve para anéis e regiões grandes." },
]

const LID_LABELS: Record<LidShape, { label: string; hint: string }> = {
  soap: { label: "Filme de sabão", hint: "Superfície mínima que fecha a borda: curva, acompanha o modelo." },
  projected: { label: "Contorno CDT", hint: "Triangula a borda projetada no plano médio. Precisa de borda que não se cruze." },
  winding: { label: "Enrolamento", hint: "Como o CDT, mas desembaraça bordas serrilhadas que se cruzam ao projetar." },
  fan: { label: "Leque do centro", hint: "Triângulos do centro até a borda. Sempre fecha, mesmo em bordas difíceis." },
}

const CONNECTOR_LABELS: Record<ConnectorShape, string> = {
  none: "Nenhum",
  triangle: "Prisma triangular",
  cylinder: "Cilindro",
  box: "Prisma retangular",
}

/* ------------------------------------------------------------ separar */

export function SplitPanel({
  ctx,
  params,
  setParams,
  mode,
  setMode,
  selection,
  inPlace,
  setInPlace,
  separateColors,
  canUndo,
}: {
  ctx: Ctx
  params: SplitParams
  setParams: (p: SplitParams) => void
  mode: "region" | "color"
  setMode: (m: "region" | "color") => void
  selection: Selection | null
  inPlace: boolean
  setInPlace: (v: boolean) => void
  separateColors: boolean
  canUndo: boolean
}) {
  const [showLid, setShowLid] = useState(false)
  const set = <K extends keyof SplitParams>(key: K, value: SplitParams[K]) => setParams({ ...params, [key]: value })
  return (
    <Stack gap="5">
      {separateColors ? (
        <Alert.Root status="info" size="sm">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>As cores já são peças separadas.</Alert.Title>
            <Alert.Description>
              <Stack gap="2" mt="1">
                <Text>Para dividir com tampas e encaixes, junte-as num modelo colorido primeiro.</Text>
                <Button size="xs" alignSelf="start" onClick={() => ctx.run({ type: "weld" }, "Juntando as peças")} disabled={ctx.busy}>
                  Criar um modelo colorido
                </Button>
              </Stack>
            </Alert.Description>
          </Alert.Content>
        </Alert.Root>
      ) : null}
      <Stack gap="3">
        <NativeSelect.Root size="sm">
          <NativeSelect.Field value={mode} onChange={(e) => setMode(e.target.value as "region" | "color")}>
            <option value="region">Clique seleciona só a região</option>
            <option value="color">Clique seleciona toda a cor</option>
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
        {selection ? (
          <HStack justify="space-between" borderWidth="1px" rounded="l2" px="3" py="2">
            <HStack gap="2" minW="0">
              <Swatch color={ctx.color(selection.extruder)} />
              <Text textStyle="sm" truncate>
                Filamento {selection.extruder} · {selection.regions} {selection.regions === 1 ? "região" : "regiões"} ·{" "}
                {(selection.areaMm2 / 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} cm²
              </Text>
            </HStack>
            <IconButton aria-label="Limpar seleção" size="xs" variant="ghost" onClick={() => ctx.send({ type: "clear" })}>
              <X />
            </IconButton>
          </HStack>
        ) : (
          <Hint>Clique numa cor no modelo e aperte Dividir (ou espaço).</Hint>
        )}
      </Stack>

      <Section
        title="Suavizar borda"
        action={
          <Button size="xs" variant="ghost" disabled={!canUndo || ctx.busy} onClick={() => ctx.run({ type: "reset" })}>
            <RotateCcw />
            Redefinir modelo
          </Button>
        }
      >
        <ParamField label="Suavidade" unit="%" value={params.smooth} min={0} max={100} step={5} onChange={(v) => set("smooth", v)} />
        <Hint>Alisa a linha do corte. Para corrigir a pintura em si, use a ferramenta Ajustar borda.</Hint>
      </Section>

      <Section title="Configurações de divisão">
        <Text textStyle="xs" color="fg.muted" mt="-1">
          Método de tampa
        </Text>
        <SimpleGrid columns={3} gap="2">
          {CAP_OPTIONS.map((o) => (
            <OptionCard
              key={o.value}
              label={o.label}
              selected={params.cap === o.value}
              onClick={() => set("cap", o.value)}
              corner={
                o.value === "patch" ? (
                  <Box
                    as="span"
                    role="button"
                    aria-label="Formato da tampa"
                    color="fg.muted"
                    onClick={(e) => {
                      e.stopPropagation()
                      set("cap", "patch")
                      setShowLid((v) => !v)
                    }}
                  >
                    <Settings2 size={14} />
                  </Box>
                ) : undefined
              }
            >
              <CapIcon method={o.value} />
            </OptionCard>
          ))}
        </SimpleGrid>
        <Hint>{CAP_OPTIONS.find((o) => o.value === params.cap)?.hint}</Hint>

        {params.cap === "patch" && showLid ? (
          <Group gap="1.5">
            <Text textStyle="sm">Formato da tampa</Text>
            <Choice
              value={params.lid}
              columns={2}
              options={LID_SHAPES.map((l) => ({ value: l, label: LID_LABELS[l].label }))}
              onChange={(l) => set("lid", l)}
            />
            <Hint>{LID_LABELS[params.lid].hint}</Hint>
          </Group>
        ) : null}

        {params.cap === "interlock" ? (
          <Group>
            <ParamField label="Área do plano projetado" unit="%" value={params.planeArea} min={10} max={100} step={5} onChange={(v) => set("planeArea", v)} />
            <ParamField label="Profundidade do plano projetado" unit="mm" value={params.depth} min={0.2} max={10} step={0.1} onChange={(v) => set("depth", v)} />
          </Group>
        ) : null}
        {params.cap === "shell" ? (
          <Group>
            <ParamField label="Espessura da casca" unit="mm" value={params.depth} min={0.2} max={10} step={0.1} onChange={(v) => set("depth", v)} />
          </Group>
        ) : null}

        <Text textStyle="xs" color="fg.muted" mt="1">
          Conector automático em cada face cortada
        </Text>
        <SimpleGrid columns={2} gap="2">
          {CONNECTOR_SHAPES.map((s) => (
            <OptionCard key={s} label={CONNECTOR_LABELS[s]} selected={params.connector === s} onClick={() => set("connector", s)}>
              <ConnectorIcon shape={s} />
            </OptionCard>
          ))}
        </SimpleGrid>
        {params.connector !== "none" ? (
          <Group>
            <Choice
              value={params.plug}
              options={[
                { value: "part", label: "Pino na peça" },
                { value: "body", label: "Pino no corpo" },
              ]}
              onChange={(v) => set("plug", v)}
            />
            <ParamField label="Área do conector" unit="%" value={params.connectorArea} min={2} max={60} step={1} onChange={(v) => set("connectorArea", v)} />
            <ParamField label="Comprimento do pino" unit="mm" value={params.length} min={1} max={20} step={0.5} onChange={(v) => set("length", v)} />
            <ToleranceField value={params.tolerance} onChange={(v) => set("tolerance", v)} />
          </Group>
        ) : null}

        <Toggle label="Dividir no lugar" checked={inPlace} onChange={setInPlace} />
        <Hint>
          {inPlace
            ? "As peças ficam na posição original (também no arquivo)."
            : "As peças se afastam na tela e vão espalhadas na mesa no arquivo."}
        </Hint>
      </Section>
    </Stack>
  )
}

/** Folga com atalhos (justa / padrão / folgada). */
function ToleranceField({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <Stack gap="2">
      <ParamField label="Folga do encaixe" unit="mm" value={value} min={0} max={0.6} step={0.05} onChange={onChange} />
      <SimpleGrid columns={3} gap="1.5">
        {[
          { v: 0.1, label: "Justa 0,10" },
          { v: 0.2, label: "Padrão 0,20" },
          { v: 0.3, label: "Folgada 0,30" },
        ].map((o) => (
          <Button key={o.v} size="2xs" variant={Math.abs(value - o.v) < 1e-6 ? "solid" : "outline"} onClick={() => onChange(o.v)}>
            {o.label}
          </Button>
        ))}
      </SimpleGrid>
      <Hint>Depende da impressora e do filamento: teste um par antes da impressão final.</Hint>
    </Stack>
  )
}

/* -------------------------------------------------------------- pintar */

export type PaintMode = "brush" | "fill" | "smart" | "height"
export type PaintSettings = { mode: PaintMode; extruder: number; radius: number; angle: number; patchPct: number; band: number }

const PAINT_MODES: { value: PaintMode; label: string; hint: string }[] = [
  { value: "brush", label: "Pincel", hint: "Pinta onde você arrasta. Gire o modelo com o botão direito." },
  { value: "fill", label: "Preencher cor", hint: "Pinta a região da cor clicada (que precisa ser de uma cor só)." },
  { value: "smart", label: "Preenchimento inteligente", hint: "Pinta até as arestas vivas mais próximas, ignorando as cores atuais. Se pintar o modelo todo, use 5–15°." },
  { value: "height", label: "Faixa de altura", hint: "Pinta uma faixa horizontal na altura clicada." },
]

export function PaintPanel({ ctx, paint, setPaint }: { ctx: Ctx; paint: PaintSettings; setPaint: (p: PaintSettings) => void }) {
  const set = <K extends keyof PaintSettings>(key: K, value: PaintSettings[K]) => setPaint({ ...paint, [key]: value })
  const [newColor, setNewColor] = useState("#3B82F6")
  const current = ctx.palette[paint.extruder - 1] ?? "#E0E0E0"
  return (
    <Stack gap="5">
      <Section title="Cor">
        <HStack gap="2" wrap="wrap">
          {ctx.palette.map((c, i) => (
            <Box
              key={i}
              as="button"
              aria-label={`Filamento ${i + 1}`}
              title={`Filamento ${i + 1}`}
              onClick={() => set("extruder", i + 1)}
              w="8"
              h="8"
              rounded="l2"
              bg={c}
              borderWidth="2px"
              borderColor={paint.extruder === i + 1 ? "fg" : "border"}
              outline={paint.extruder === i + 1 ? "2px solid" : undefined}
              outlineColor="colorPalette.solid"
              colorPalette="brand"
              display="flex"
              alignItems="center"
              justifyContent="center"
              color={contrast(c)}
              fontSize="xs"
              fontWeight="semibold"
            >
              {i + 1}
            </Box>
          ))}
        </HStack>
        <HStack gap="2">
          <Text textStyle="sm" flex="1">
            Mudar a cor do filamento {paint.extruder}
          </Text>
          <Input
            type="color"
            size="sm"
            w="12"
            p="0.5"
            value={current.slice(0, 7)}
            onChange={(e) => ctx.send({ type: "palette", index: paint.extruder - 1, color: e.target.value.toUpperCase() })}
          />
        </HStack>
        <HStack gap="2">
          <Input type="color" size="sm" w="12" p="0.5" value={newColor} onChange={(e) => setNewColor(e.target.value.toUpperCase())} />
          <Button
            size="sm"
            variant="outline"
            flex="1"
            disabled={ctx.palette.length >= 16}
            onClick={() => {
              ctx.send({ type: "palette", index: ctx.palette.length, color: newColor })
              set("extruder", ctx.palette.length + 1)
            }}
          >
            <Plus />
            Adicionar cor
          </Button>
        </HStack>
        <Hint>Mudar a cor recolore de uma vez tudo o que está pintado com ela. No fatiador, ajuste os filamentos para as mesmas cores.</Hint>
      </Section>

      <Section title="Modo">
        <SimpleGrid columns={2} gap="2">
          {PAINT_MODES.map((m) => (
            <OptionCard key={m.value} label={m.label} selected={paint.mode === m.value} onClick={() => set("mode", m.value)} />
          ))}
        </SimpleGrid>
        <Hint>{PAINT_MODES.find((m) => m.value === paint.mode)?.hint}</Hint>
        {paint.mode === "brush" ? (
          <Group>
            <ParamField label="Tamanho do pincel" unit="mm" value={paint.radius} min={0.2} max={50} step={0.1} onChange={(v) => set("radius", v)} />
          </Group>
        ) : null}
        {paint.mode === "smart" ? (
          <Group>
            <ParamField label="Ângulo da aresta" unit="°" value={paint.angle} min={1} max={90} step={1} onChange={(v) => set("angle", v)} />
            <ParamField label="Preencher remendos até" unit="%" value={paint.patchPct} min={0} max={50} step={1} onChange={(v) => set("patchPct", v)} />
          </Group>
        ) : null}
        {paint.mode === "height" ? (
          <Group>
            <ParamField label="Altura da faixa" unit="mm" value={paint.band} min={0.1} max={100} step={0.1} onChange={(v) => set("band", v)} />
          </Group>
        ) : null}
        <Hint>O .3mf baixado guarda a pintura: abre no fatiador do jeito que você pintou.</Hint>
      </Section>
    </Stack>
  )
}

function contrast(hex: string) {
  const n = parseInt(hex.slice(1, 7), 16)
  const lum = (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000
  return lum > 150 ? "black" : "white"
}

/* ---------------------------------------------------------- ajustar borda */

export type BoundarySettings = { mode: "click" | "draw"; radius: number; width: number }

export function BoundaryPanel({ settings, setSettings }: { settings: BoundarySettings; setSettings: (s: BoundarySettings) => void }) {
  return (
    <Stack gap="4">
      <Hint>Tira o serrilhado da borda pintada antes de separar: a peça sai com o contorno limpo.</Hint>
      <Choice
        value={settings.mode}
        options={[
          { value: "click", label: "Ajustar com clique" },
          { value: "draw", label: "Redesenhar com linha" },
        ]}
        onChange={(mode) => setSettings({ ...settings, mode })}
      />
      {settings.mode === "click" ? (
        <Group>
          <ParamField label="Raio do ajuste" unit="mm" value={settings.radius} min={0.5} max={30} step={0.5} onChange={(radius) => setSettings({ ...settings, radius })} />
          <Hint>Clique perto da borda: botão esquerdo alisa e faz a cor clicada avançar; o direito alisa e faz ela recuar. Repita até ficar liso.</Hint>
        </Group>
      ) : (
        <Group>
          <ParamField label="Largura da faixa" unit="mm" value={settings.width} min={0.5} max={20} step={0.5} onChange={(width) => setSettings({ ...settings, width })} />
          <Hint>Desenhe sobre o modelo onde a borda deve passar. As duas cores de cada lado da linha são redistribuídas na faixa. Gire com o botão direito.</Hint>
        </Group>
      )}
    </Stack>
  )
}

/* ---------------------------------------------------------- corte manual */

export function CutPanel({
  ctx,
  cutMode,
  setCutMode,
  cut,
  setCut,
  target,
  setTarget,
  onCut,
}: {
  ctx: Ctx
  cutMode: "plane" | "sketch"
  setCutMode: (m: "plane" | "sketch") => void
  cut: CutSettings
  setCut: (c: CutSettings) => void
  target: DisplayPiece | null
  setTarget: (id: string) => void
  onCut: () => void
}) {
  return (
    <Stack gap="4">
      <Choice
        value={cutMode}
        options={[
          { value: "plane", label: "Plano" },
          { value: "sketch", label: "Desenho" },
        ]}
        onChange={setCutMode}
      />
      {cutMode === "plane" && target ? (
        <Group>
          <PieceSelect list={ctx.list} value={target.id} onChange={setTarget} />
          <Choice
            value={cut.axis}
            options={CUT_AXES.map((a) => ({ value: a, label: `Eixo ${a.toUpperCase()}` }))}
            onChange={(axis) => setCut({ ...cut, axis })}
          />
          <ParamField label="Posição" unit="%" value={cut.position} min={1} max={99} step={1} onChange={(position) => setCut({ ...cut, position })} />
          <ParamField label="Inclinação" unit="°" value={cut.tilt} min={-60} max={60} step={1} onChange={(tilt) => setCut({ ...cut, tilt })} />
          <Button size="sm" disabled={ctx.busy} onClick={onCut}>
            <Scissors />
            Cortar
          </Button>
          <Hint>Usa o conector automático de Separar por cor: o pino vai no centro de cada seção do corte.</Hint>
        </Group>
      ) : null}
      {cutMode === "sketch" ? (
        <Group>
          <Hint>
            Arraste sobre o modelo para desenhar a linha de corte. Ela atravessa as peças visíveis na direção em que você está olhando.
            Gire com o botão direito; oculte peças que não devem ser cortadas.
          </Hint>
        </Group>
      ) : null}
      <Hint>Para pôr conectores depois do corte, use a ferramenta Conectores.</Hint>
    </Stack>
  )
}

export function PieceSelect({ list, value, onChange }: { list: DisplayPiece[]; value: string; onChange: (id: string) => void }) {
  return (
    <NativeSelect.Root size="sm">
      <NativeSelect.Field value={value} onChange={(e) => onChange(e.target.value)}>
        {list.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  )
}

/* ------------------------------------------------------------ conectores */

export function ConnectPanel({ params, setParams }: { params: FaceConnectorParams; setParams: (p: FaceConnectorParams) => void }) {
  const set = <K extends keyof FaceConnectorParams>(key: K, value: FaceConnectorParams[K]) => setParams({ ...params, [key]: value })
  return (
    <Stack gap="4">
      <Hint>Clique numa face de corte (cinza) de uma peça dividida ou cortada: o pino aparece de um lado e o encaixe, com folga, na peça encostada.</Hint>
      <SimpleGrid columns={3} gap="2">
        {(["triangle", "cylinder", "box"] as const).map((s) => (
          <OptionCard key={s} label={CONNECTOR_LABELS[s]} selected={params.connector === s} onClick={() => set("connector", s)}>
            <ConnectorIcon shape={s} />
          </OptionCard>
        ))}
      </SimpleGrid>
      <Stack gap="1.5">
        <Text textStyle="sm">Onde o conector vai</Text>
        <Choice
          value={params.placement}
          options={[
            { value: "best", label: "Melhor ponto da face" },
            { value: "click", label: "Onde eu clicar" },
          ]}
          onChange={(v) => set("placement", v)}
        />
      </Stack>
      <Stack gap="1.5">
        <Text textStyle="sm">Lado do pino</Text>
        <Choice
          value={params.side}
          options={[
            { value: "clicked", label: "Peça clicada" },
            { value: "other", label: "Peça do outro lado" },
          ]}
          onChange={(v) => set("side", v)}
        />
      </Stack>
      <Group>
        <ParamField label="Área do conector" unit="%" value={params.connectorArea} min={2} max={60} step={1} onChange={(v) => set("connectorArea", v)} />
        <ParamField label="Comprimento do pino" unit="mm" value={params.length} min={1} max={20} step={0.5} onChange={(v) => set("length", v)} />
        <ToleranceField value={params.tolerance} onChange={(v) => set("tolerance", v)} />
      </Group>
      <Hint>Só vai em faces planas deixadas por divisão ou corte. Sem espaço? Clique mais longe da borda ou diminua a área.</Hint>
    </Stack>
  )
}

/* ------------------------------------------------- caber na impressora */

export type FitSettings = {
  preset: number
  custom: [number, number, number]
  margin: number
  connectors: boolean
  cm2PerConnector: number
  size: number
  height: number
  tolerance: number
}

export function bedSize(fit: FitSettings): [number, number, number] {
  return fit.preset >= 0 ? PRINTER_PRESETS[fit.preset].size : fit.custom
}

export function FitPanel({
  ctx,
  fit,
  setFit,
  planes,
  setPlanes,
  bounds,
  onSuggest,
}: {
  ctx: Ctx
  fit: FitSettings
  setFit: (f: FitSettings) => void
  planes: FitPlane[]
  setPlanes: (p: FitPlane[]) => void
  bounds: Bounds | null
  onSuggest: () => void
}) {
  const set = <K extends keyof FitSettings>(key: K, value: FitSettings[K]) => setFit({ ...fit, [key]: value })
  const bed = bedSize(fit)
  const size = bounds ? [0, 1, 2].map((k) => bounds.max[k] - bounds.min[k]) : null
  const fits = size ? size.every((s, k) => s <= bed[k] - (k === 2 ? 0 : 2 * fit.margin)) : true
  return (
    <Stack gap="4">
      <Stack gap="1.5">
        <Text textStyle="sm">Impressora</Text>
        <NativeSelect.Root size="sm">
          <NativeSelect.Field value={fit.preset} onChange={(e) => set("preset", Number(e.target.value))}>
            {PRINTER_PRESETS.map((p, i) => (
              <option key={p.name} value={i}>
                {p.name} ({p.size.join(" × ")} mm)
              </option>
            ))}
            <option value={-1}>Tamanho personalizado</option>
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
        {fit.preset < 0 ? (
          <SimpleGrid columns={3} gap="1.5">
            {(["X", "Y", "Z"] as const).map((label, k) => (
              <Input
                key={label}
                size="sm"
                type="number"
                aria-label={`Volume ${label} (mm)`}
                placeholder={label}
                value={fit.custom[k]}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  if (!Number.isFinite(v) || v <= 0) return
                  const custom = [...fit.custom] as [number, number, number]
                  custom[k] = v
                  set("custom", custom)
                }}
              />
            ))}
          </SimpleGrid>
        ) : null}
      </Stack>
      {size ? (
        <Text textStyle="sm" color={fits ? "fg.muted" : "fg"}>
          Modelo: {size.map((s) => s.toLocaleString("pt-BR", { maximumFractionDigits: 1 })).join(" × ")} mm
          {fits ? " · já cabe" : ""}
        </Text>
      ) : null}
      <ParamField label="Margem da borda da mesa" unit="mm" value={fit.margin} min={0} max={30} step={1} onChange={(v) => set("margin", v)} />
      <Toggle label="Conectores nas juntas" checked={fit.connectors} onChange={(v) => set("connectors", v)} />
      {fit.connectors ? (
        <Group>
          <ParamField label="Face de corte por conector" unit="cm²" value={fit.cm2PerConnector} min={2} max={200} step={1} onChange={(v) => set("cm2PerConnector", v)} />
          <ParamField label="Lado da base" unit="mm" value={fit.size} min={4} max={40} step={0.5} onChange={(v) => set("size", v)} />
          <ParamField label="Altura de cada pirâmide" unit="mm" value={fit.height} min={4} max={40} step={0.5} onChange={(v) => set("height", v)} />
          <ParamField label="Folga do rebaixo" unit="mm" value={fit.tolerance} min={0} max={0.6} step={0.05} onChange={(v) => set("tolerance", v)} />
          <Hint>
            Conector = duas pirâmides de base quadrada unidas pela base, impresso à parte e encaixado nos rebaixos dos dois lados.
            Um a cada {fit.cm2PerConnector} cm² de face, até 9 por face; encolhe em juntas pequenas.
          </Hint>
        </Group>
      ) : null}
      <Button size="sm" variant="outline" onClick={onSuggest} disabled={!bounds}>
        Calcular cortes
      </Button>
      {planes.length ? (
        <Group gap="3">
          <Text textStyle="sm">{planes.length} corte(s). Ajuste a posição de cada um:</Text>
          {planes.map((p, i) => {
            const lo = bounds ? bounds.min[p.axis] + 1 : 0
            const hi = bounds ? bounds.max[p.axis] - 1 : 100
            return (
              <ParamField
                key={i}
                label={`Corte ${i + 1} · ${"XYZ"[p.axis]}`}
                unit="mm"
                value={Math.round(p.value * 10) / 10}
                min={Math.round(lo)}
                max={Math.round(hi)}
                step={0.5}
                onChange={(value) => setPlanes(planes.map((q, j) => (j === i ? { ...q, value } : q)))}
              />
            )
          })}
          <Button
            size="sm"
            disabled={ctx.busy}
            onClick={() => {
              ctx.run(
                {
                  type: "fit",
                  planes,
                  params: {
                    connectors: fit.connectors,
                    cm2PerConnector: fit.cm2PerConnector,
                    size: fit.size,
                    height: fit.height,
                    tolerance: fit.tolerance,
                  },
                },
                "Dividindo para caber"
              )
              setPlanes([])
            }}
          >
            <Scissors />
            Dividir para caber
          </Button>
        </Group>
      ) : bounds && fits ? (
        <Hint>O modelo já cabe nessa impressora.</Hint>
      ) : null}
      <Hint>Antes, ajuste o tamanho no fatiador se precisar: os cortes usam as medidas atuais do modelo.</Hint>
    </Stack>
  )
}

/* ---------------------------------------------------- reparar e simplificar */

export function RepairPanel({
  ctx,
  report,
  showEdges,
  setShowEdges,
  pieceId,
  setPieceId,
}: {
  ctx: Ctx
  report: { pieceId: string; report: MeshReport } | null
  showEdges: boolean
  setShowEdges: (v: boolean) => void
  pieceId: string | null
  setPieceId: (id: string) => void
}) {
  const [removeLoose, setRemoveLoose] = useState(false)
  const [keep, setKeep] = useState(50)
  const target = ctx.list.find((p) => p.id === pieceId) ?? ctx.list[0] ?? null
  const { send } = ctx
  const targetId = target?.id
  useEffect(() => {
    if (targetId && report?.pieceId !== targetId) send({ type: "analyze", pieceId: targetId })
  }, [targetId, report?.pieceId, send])
  const r = report && report.pieceId === target?.id ? report.report : null
  const rows = useMemo(
    () =>
      r
        ? [
            ["Triângulos", r.triangles, false],
            ["Furos", r.holes, r.holes > 0],
            ["Faces invertidas", r.flipped, r.flipped > 0],
            ["Arestas não-manifold", r.nonManifoldEdges, r.nonManifoldEdges > 0],
            ["Faces de área zero", r.zeroArea, r.zeroArea > 0],
            ["Pedaços soltos (além do principal)", r.loosePieces, false],
          ]
        : [],
    [r]
  )
  if (!target) return null
  return (
    <Stack gap="4">
      <PieceSelect list={ctx.list} value={target.id} onChange={setPieceId} />
      {r ? (
        <>
          <Table.Root size="sm" variant="outline">
            <Table.Body>
              {rows.map(([label, value, bad]) => (
                <Table.Row key={label as string}>
                  <Table.Cell>{label as string}</Table.Cell>
                  <Table.Cell textAlign="end" color={bad ? "fg.error" : undefined} fontWeight={bad ? "semibold" : undefined}>
                    {(value as number).toLocaleString("pt-BR")}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
          <HStack gap="2">
            {r.closed ? <Check size={16} /> : <X size={16} />}
            <Text textStyle="sm">{r.closed ? "Malha fechada: pronta para dividir e cortar." : "Malha com problemas: repare antes de dividir."}</Text>
          </HStack>
          <Toggle label="Mostrar arestas abertas no modelo" checked={showEdges} onChange={setShowEdges} />
        </>
      ) : (
        <Hint>Verificando…</Hint>
      )}
      <Section title="Reparar">
        <Toggle label="Remover pedacinhos soltos" checked={removeLoose} onChange={setRemoveLoose} />
        <Hint>Para migalhas separadas do corpo que atrapalham (menos de 2% da área da maior parte).</Hint>
        <Button size="sm" disabled={ctx.busy} onClick={() => ctx.run({ type: "repair", pieceId: target.id, removeLoose }, "Reparando")}>
          Reparar automaticamente
        </Button>
        <Hint>Remove faces degeneradas e duplicadas, desvira faces invertidas e fecha furos. As cores ficam.</Hint>
      </Section>
      <Section title="Simplificar">
        <ParamField label="Triângulos a manter" unit="%" value={keep} min={5} max={95} step={5} onChange={setKeep} />
        <Button size="sm" variant="outline" disabled={ctx.busy} onClick={() => ctx.run({ type: "simplify", pieceId: target.id, keepPct: keep }, "Simplificando")}>
          Simplificar
        </Button>
        <Hint>Tira triângulos primeiro das áreas planas; bordas de cor e faces de corte mantêm a forma. Áreas com pintura fina limitam quanto dá para reduzir.</Hint>
      </Section>
      {ctx.list.length > 1 ? (
        <Section title="Juntar peças">
          <Button size="sm" variant="outline" disabled={ctx.busy} onClick={() => ctx.run({ type: "weld" }, "Juntando as peças")}>
            Criar um modelo colorido
          </Button>
          <Hint>Une todas as peças num objeto só, cada uma pintada com o seu filamento. Útil quando as cores vêm separadas.</Hint>
        </Section>
      ) : null}
    </Stack>
  )
}
