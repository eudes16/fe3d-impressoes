"use client"

import { useMemo, useState, useTransition } from "react"
import {
  Box,
  Button,
  CloseButton,
  Dialog,
  HStack,
  IconButton,
  Input,
  Portal,
  SimpleGrid,
} from "@chakra-ui/react"
import { UserPlus } from "lucide-react"

import { createClientInline } from "@/actions/clients"
import { toast } from "@/components/chakra/toaster"
import { FormField } from "@/components/chakra/entity-form-dialog"
import { SimpleSelect } from "@/components/chakra/simple-select"

const NONE = "__none__"

export type ClientOption = { id: string; name: string }

/**
 * Select de cliente + botão para cadastrar um novo sem sair da tela. O
 * cliente criado entra na lista local e já fica selecionado.
 */
export function ClientPicker({
  clients,
  value,
  onChange,
}: {
  clients: ClientOption[]
  value: string | null | undefined
  onChange: (id: string | null) => void
}) {
  const [created, setCreated] = useState<ClientOption[]>([])
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [nameError, setNameError] = useState<string | null>(null)

  const items = useMemo(() => {
    const known = new Set(clients.map((c) => c.id))
    const all = [...clients, ...created.filter((c) => !known.has(c.id))].sort((a, b) =>
      a.name.localeCompare(b.name, "pt-BR")
    )
    return [{ value: NONE, label: "Nenhum" }, ...all.map((c) => ({ value: c.id, label: c.name }))]
  }, [clients, created])

  function reset() {
    setName("")
    setEmail("")
    setPhone("")
    setNameError(null)
  }

  function submit() {
    if (!name.trim()) {
      setNameError("Informe o nome.")
      return
    }
    startTransition(async () => {
      const result = await createClientInline({ name, email, phone })
      if (result.error || !result.client) {
        toast.error(result.error ?? "Erro ao salvar.")
        return
      }
      setCreated((prev) => [...prev, result.client!])
      onChange(result.client.id)
      toast.success("Cliente criado.")
      reset()
      setOpen(false)
    })
  }

  return (
    <HStack gap="2" align="stretch" w="full">
      {/* Sem o Box flexível, o select encolhe até o tamanho do conteúdo dentro do HStack. */}
      <Box flex="1" minW="0">
        <SimpleSelect
          items={items}
          value={value ?? NONE}
          onValueChange={(v) => onChange(v === NONE ? null : v)}
        />
      </Box>
      <Dialog.Root
        open={open}
        onOpenChange={(e) => {
          if (pending) return
          setOpen(e.open)
          if (!e.open) reset()
        }}
        placement="center"
      >
        <Dialog.Trigger asChild>
          <IconButton variant="outline" size="sm" aria-label="Novo cliente" title="Novo cliente">
            <UserPlus />
          </IconButton>
        </Dialog.Trigger>
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header>
                <Dialog.Title>Novo cliente</Dialog.Title>
              </Dialog.Header>
              <Dialog.Body display="flex" flexDirection="column" gap="4">
                <FormField label="Nome" required errorText={nameError}>
                  <Input
                    value={name}
                    autoFocus
                    onChange={(e) => {
                      setName(e.target.value)
                      if (nameError) setNameError(null)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        submit()
                      }
                    }}
                  />
                </FormField>
                <SimpleGrid columns={2} gap="4">
                  <FormField label="E-mail">
                    <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </FormField>
                  <FormField label="Telefone">
                    <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
                  </FormField>
                </SimpleGrid>
              </Dialog.Body>
              <Dialog.Footer>
                <Dialog.ActionTrigger asChild>
                  <Button variant="outline" disabled={pending}>
                    Cancelar
                  </Button>
                </Dialog.ActionTrigger>
                <Button loading={pending} onClick={submit}>
                  Criar cliente
                </Button>
              </Dialog.Footer>
              <Dialog.CloseTrigger asChild>
                <CloseButton size="sm" disabled={pending} />
              </Dialog.CloseTrigger>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </HStack>
  )
}
