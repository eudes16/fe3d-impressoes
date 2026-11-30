"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Alert, Button, HStack } from "@chakra-ui/react"
import { History } from "lucide-react"

import { toast } from "@/components/chakra/toaster"
import { isDrawingEmpty } from "@/lib/cookie-cutter/drawing"
import { parseSvgDrawing } from "@/lib/cookie-cutter/svg"
import type { SvgSource } from "@/components/utilities/model-tool-ui"

// Rascunho dos utilitários de modelagem: o estado da criação fica no
// localStorage do navegador (sobrevive a fechar a aba) e, ao voltar, a
// pessoa escolhe retomar ou descartar. Um rascunho por utilitário.

const PREFIX = "fe3d:draft:"
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const SAVE_DELAY_MS = 600

type Stored<D> = { v: number; savedAt: number; data: D }

const noSubscribe = () => () => {}

function readDraft<D>(key: string, version: number): Stored<D> | null {
  try {
    const raw = window.localStorage.getItem(PREFIX + key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Stored<D>
    if (parsed?.v !== version || typeof parsed.savedAt !== "number" || !parsed.data) return null
    if (Date.now() - parsed.savedAt > MAX_AGE_MS) return null
    return parsed
  } catch {
    return null
  }
}

function removeDraft(key: string) {
  try {
    window.localStorage.removeItem(PREFIX + key)
  } catch {
    // Armazenamento bloqueado: não há o que limpar.
  }
}

/**
 * Salva `draft` automaticamente (com debounce) e oferece o rascunho anterior
 * para retomar. Enquanto a pessoa não decide, nada é sobrescrito. Estado igual
 * ao inicial não vira rascunho. `compact` gera uma versão menor (sem SVGs) caso
 * o navegador recuse o tamanho.
 */
export function useToolDraft<D>({
  key,
  version = 1,
  draft,
  onRestore,
  compact,
}: {
  key: string
  version?: number
  draft: D
  onRestore: (data: D) => void
  compact?: (data: D) => D
}) {
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false)
  // Lido uma vez ao montar; no servidor não existe rascunho.
  const [initial] = useState(() => (typeof window === "undefined" ? null : readDraft<D>(key, version)))
  const [decided, setDecided] = useState(false)
  const json = JSON.stringify(draft)
  const [baseline] = useState(json)
  const warned = useRef(false)
  const compactRef = useRef(compact)
  useEffect(() => {
    compactRef.current = compact
  })

  const pending = hydrated && !!initial && !decided

  useEffect(() => {
    if (!hydrated || (initial && !decided)) return
    const timer = setTimeout(() => {
      if (json === baseline) {
        removeDraft(key)
        return
      }
      const write = (payload: string) =>
        window.localStorage.setItem(PREFIX + key, `{"v":${version},"savedAt":${Date.now()},"data":${payload}}`)
      try {
        write(json)
      } catch {
        try {
          const small = compactRef.current?.(JSON.parse(json) as D)
          if (!small) throw new Error()
          write(JSON.stringify(small))
          if (!warned.current) toast.warning("Rascunho salvo sem os SVGs: os arquivos são grandes demais para o navegador.")
        } catch {
          if (!warned.current) toast.warning("Não foi possível salvar o rascunho neste navegador.")
        }
        warned.current = true
      }
    }, SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [hydrated, initial, decided, json, baseline, key, version])

  return {
    pending: pending ? { savedAt: initial!.savedAt } : null,
    restore() {
      if (!initial) return
      try {
        onRestore(initial.data)
        toast.success("Rascunho retomado.")
      } catch {
        toast.error("Não foi possível retomar o rascunho.")
      }
      setDecided(true)
    },
    discard() {
      removeDraft(key)
      setDecided(true)
    },
  }
}

/** Aviso com as ações de retomar/descartar o rascunho encontrado. */
export function DraftBanner({
  draft,
}: {
  draft: { pending: { savedAt: number } | null; restore: () => void; discard: () => void }
}) {
  if (!draft.pending) return null
  const when = new Date(draft.pending.savedAt).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
  return (
    <Alert.Root status="info" size="sm" alignItems="center">
      <Alert.Indicator>
        <History />
      </Alert.Indicator>
      <Alert.Content>
        <Alert.Title>Você tem uma criação não terminada</Alert.Title>
        <Alert.Description>Rascunho salvo em {when}.</Alert.Description>
      </Alert.Content>
      <HStack gap="2" flexShrink="0">
        <Button size="xs" variant="ghost" onClick={draft.discard}>
          Descartar
        </Button>
        <Button size="xs" onClick={draft.restore}>
          Retomar
        </Button>
      </HStack>
    </Alert.Root>
  )
}

/** SVG no rascunho: guarda o texto e refaz o desenho ao retomar. */
export type SvgDraft = { name: string; svg: string } | null

export const svgToDraft = (source: SvgSource | null): SvgDraft =>
  source ? { name: source.name, svg: source.svg } : null

export function svgFromDraft(saved: SvgDraft | undefined): SvgSource | null {
  if (!saved?.svg) return null
  try {
    const drawing = parseSvgDrawing(saved.svg)
    return isDrawingEmpty(drawing) ? null : { name: saved.name, svg: saved.svg, drawing }
  } catch {
    return null
  }
}

/** Mescla parâmetros salvos com os padrões atuais (campos novos/removidos). */
export function mergeParams<P extends object>(defaults: P, saved: unknown): P {
  if (!saved || typeof saved !== "object") return defaults
  const out = { ...defaults }
  for (const k of Object.keys(defaults) as (keyof P)[]) {
    const v = (saved as P)[k]
    if (v !== undefined && typeof v === typeof defaults[k]) out[k] = v
  }
  return out
}
