"use client"

import { useState, useTransition } from "react"
import {
  Box,
  Button,
  CloseButton,
  Dialog,
  GridItem,
  HStack,
  Input,
  Portal,
  SimpleGrid,
  Text,
} from "@chakra-ui/react"

import { createFilamentInline } from "@/actions/filaments"
import { toast } from "@/components/chakra/toaster"
import { FormField } from "@/components/chakra/entity-form-dialog"
import { ColorDots } from "@/components/chakra/color-dots"
import type { filaments } from "@/db/schema"

type Filament = typeof filaments.$inferSelect

export type FilamentPrefill = {
  name?: string
  vendor?: string | null
  materialType?: string | null
  colors?: string[]
}

// Valores técnicos típicos por material — só ponto de partida; dá para
// ajustar depois no cadastro de Filamentos.
const MATERIAL_DEFAULTS: Record<string, { density: number; nozzleTemp: number; bedTemp: number }> = {
  PLA: { density: 1.24, nozzleTemp: 210, bedTemp: 60 },
  PETG: { density: 1.27, nozzleTemp: 240, bedTemp: 80 },
  ABS: { density: 1.04, nozzleTemp: 250, bedTemp: 100 },
  ASA: { density: 1.07, nozzleTemp: 255, bedTemp: 100 },
  TPU: { density: 1.21, nozzleTemp: 225, bedTemp: 50 },
}

function technicalDefaults(materialType: string) {
  const key = Object.keys(MATERIAL_DEFAULTS).find((k) => materialType.toUpperCase().includes(k))
  return MATERIAL_DEFAULTS[key ?? "PLA"]
}

type FormState = {
  name: string
  vendor: string
  materialType: string
  category: string
  colors: string
  price: string
  weightKg: string
  remainingWeightG: string
}

function initialState(prefill: FilamentPrefill | null): FormState {
  return {
    name: prefill?.name ?? "",
    vendor: prefill?.vendor ?? "",
    materialType: prefill?.materialType ?? "",
    category: "Padrão",
    colors: prefill?.colors?.join(", ") ?? "",
    price: "",
    weightKg: "1",
    remainingWeightG: "1000",
  }
}

function parseColors(raw: string) {
  return raw
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean)
}

/**
 * Cadastro rápido de bobina, aberto por cima de outro diálogo. Pede só o
 * essencial para o custo (preço e peso); diâmetro, densidade, temperaturas e
 * comprimento usam valores típicos do material.
 */
export function FilamentQuickDialog({
  prefill,
  onCreated,
  onClose,
}: {
  /** null = fechado. */
  prefill: FilamentPrefill | null
  onCreated: (filament: Filament) => void
  onClose: () => void
}) {
  const open = prefill !== null
  const [pending, startTransition] = useTransition()
  const [form, setForm] = useState<FormState>(() => initialState(prefill))
  const [lastPrefill, setLastPrefill] = useState(prefill)
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})

  // Reabre com os dados do novo filamento detectado.
  if (prefill !== lastPrefill) {
    setLastPrefill(prefill)
    setForm(initialState(prefill))
    setErrors({})
  }

  function set<K extends keyof FormState>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }))
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }))
  }

  function submit() {
    const next: typeof errors = {}
    const price = Number(form.price)
    const weightKg = Number(form.weightKg)
    const remainingWeightG = Number(form.remainingWeightG)
    if (!form.name.trim()) next.name = "Informe o nome."
    if (form.price === "" || !Number.isFinite(price) || price < 0) next.price = "Informe o preço."
    if (!Number.isFinite(weightKg) || weightKg <= 0) next.weightKg = "Peso inválido."
    if (!Number.isFinite(remainingWeightG) || remainingWeightG < 0) {
      next.remainingWeightG = "Estoque inválido."
    }
    const colors = parseColors(form.colors)
    if (colors.some((c) => !/^#[0-9a-f]{6}$/i.test(c))) next.colors = "Use #RRGGBB."
    if (Object.keys(next).length > 0) {
      setErrors(next)
      return
    }

    startTransition(async () => {
      const result = await createFilamentInline({
        name: form.name,
        vendor: form.vendor || null,
        materialType: form.materialType || null,
        category: form.category || null,
        colors,
        diameterMm: 1.75,
        price,
        weightKg,
        remainingWeightG,
        density: tech.density,
        nozzleTemp: tech.nozzleTemp,
        bedTemp: tech.bedTemp,
        lengthM: 330 * weightKg,
      })
      if (result.error || !result.filament) {
        toast.error(result.error ?? "Erro ao salvar.")
        return
      }
      toast.success("Filamento criado e vinculado.")
      onCreated(result.filament)
    })
  }

  const tech = technicalDefaults(form.materialType)
  const colorPreview = parseColors(form.colors).filter((c) => /^#[0-9a-f]{6}$/i.test(c))

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(e) => {
        if (!e.open && !pending) onClose()
      }}
      placement="center"
      size="md"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header flexDirection="column" alignItems="start">
              <Dialog.Title>Novo filamento (bobina)</Dialog.Title>
              <Dialog.Description>
                Preenchido com o que o fatiador detectou. Diâmetro, densidade e temperaturas
                usam valores típicos do material — ajuste depois em Filamentos se precisar.
              </Dialog.Description>
            </Dialog.Header>
            <Dialog.Body>
              <SimpleGrid columns={2} gap="4">
                <GridItem colSpan={2}>
                  <FormField label="Nome" required errorText={errors.name}>
                    <Input
                      value={form.name}
                      onChange={(e) => set("name", e.target.value)}
                      placeholder="Ex.: Branco Velvet"
                      autoFocus
                    />
                  </FormField>
                </GridItem>
                <FormField label="Fabricante">
                  <Input value={form.vendor} onChange={(e) => set("vendor", e.target.value)} />
                </FormField>
                <FormField label="Tipo (PLA, PETG...)">
                  <Input
                    value={form.materialType}
                    onChange={(e) => set("materialType", e.target.value)}
                  />
                </FormField>
                <FormField label="Categoria">
                  <Input
                    value={form.category}
                    onChange={(e) => set("category", e.target.value)}
                    placeholder="Padrão, Silk, Dual Color..."
                  />
                </FormField>
                <FormField label="Cores" errorText={errors.colors}>
                  <HStack gap="2" w="full">
                    <Input
                      value={form.colors}
                      onChange={(e) => set("colors", e.target.value)}
                      placeholder="#RRGGBB, #RRGGBB"
                    />
                    {colorPreview.length > 0 ? (
                      <Box flexShrink="0">
                        <ColorDots colors={colorPreview} />
                      </Box>
                    ) : null}
                  </HStack>
                </FormField>
                <FormField label="Preço da bobina (R$)" required errorText={errors.price}>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.price}
                    onChange={(e) => set("price", e.target.value)}
                  />
                </FormField>
                <FormField label="Peso da bobina (kg)" required errorText={errors.weightKg}>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.weightKg}
                    onChange={(e) => {
                      const v = e.target.value
                      setForm((f) => ({
                        ...f,
                        weightKg: v,
                        // Bobina nova: estoque acompanha o peso enquanto não for editado à mão.
                        remainingWeightG:
                          f.remainingWeightG === String(Number(f.weightKg) * 1000)
                            ? String(Number(v) * 1000)
                            : f.remainingWeightG,
                      }))
                    }}
                  />
                </FormField>
                <GridItem colSpan={2}>
                  <FormField
                    label="Estoque atual (g)"
                    required
                    errorText={errors.remainingWeightG}
                    helperText="Bobina nova = peso total."
                  >
                    <Input
                      type="number"
                      step="1"
                      min="0"
                      value={form.remainingWeightG}
                      onChange={(e) => set("remainingWeightG", e.target.value)}
                    />
                  </FormField>
                </GridItem>
              </SimpleGrid>
              <Text textStyle="xs" color="fg.muted" mt="3">
                Valores técnicos: 1,75 mm, densidade {tech.density} g/cm³, bico {tech.nozzleTemp} °C,
                mesa {tech.bedTemp} °C.
              </Text>
            </Dialog.Body>
            <Dialog.Footer>
              <Button variant="outline" onClick={onClose} disabled={pending}>
                Cancelar
              </Button>
              <Button loading={pending} onClick={submit}>
                Criar e vincular
              </Button>
            </Dialog.Footer>
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" disabled={pending} />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}
