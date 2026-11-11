"use client"

import { useState } from "react"
import { format } from "date-fns"
import { Box, Center, HStack, Image, Input, SimpleGrid, Switch, Text, Textarea } from "@chakra-ui/react"
import { ImagePlus } from "lucide-react"

import { createPoster, requestPosterUpload, updatePoster } from "@/actions/posters"
import { useEntityFormAction } from "@/lib/hooks/use-entity-form-action"
import { EntityFormDialog, FormField } from "@/components/chakra/entity-form-dialog"
import { createClient } from "@/lib/supabase/client"
import { POSTERS_BUCKET, POSTER_MIME_TYPES, posterImageUrl } from "@/lib/posters"
import type { posters } from "@/db/schema"

type Poster = typeof posters.$inferSelect

/** Envia a imagem nova (se houver) direto ao Storage e troca o imagePath. */
async function uploadImage(file: File) {
  const ticket = await requestPosterUpload(file.type, file.size)
  if ("error" in ticket) throw new Error(ticket.error)
  const { error } = await createClient()
    .storage.from(POSTERS_BUCKET)
    .uploadToSignedUrl(ticket.path, ticket.token, file, { contentType: file.type })
  if (error) throw new Error(`Falha no envio da imagem: ${error.message}`)
  return ticket.path
}

/** Datas do input (dia local) → ISO do início/fim do dia no fuso do browser. */
function toIsoRange(formData: FormData) {
  const starts = formData.get("startsDate") as string
  const ends = formData.get("endsDate") as string
  formData.set("startsAt", starts ? new Date(`${starts}T00:00:00`).toISOString() : "")
  formData.set("endsAt", ends ? new Date(`${ends}T23:59:59.999`).toISOString() : "")
}

const dateInput = (d: Date | null) => (d ? format(d, "yyyy-MM-dd") : "")

export function PosterFormDialog({ poster }: { poster?: Poster }) {
  // Imagem nova escolhida (ainda não enviada) + object URL da pré-visualização.
  const [picked, setPicked] = useState<{ file: File; url: string } | null>(null)

  function pick(file: File | null) {
    if (picked) URL.revokeObjectURL(picked.url)
    setPicked(file ? { file, url: URL.createObjectURL(file) } : null)
  }

  const save = poster ? updatePoster.bind(null, poster.id) : createPoster
  const { open, setOpen, pending, handleSubmit } = useEntityFormAction(
    async (prev, formData) => {
      try {
        if (picked) formData.set("imagePath", await uploadImage(picked.file))
      } catch (err) {
        return { error: err instanceof Error ? err.message : "Erro ao enviar a imagem." }
      }
      toIsoRange(formData)
      const result = await save(prev, formData)
      if (!result?.error) pick(null)
      return result
    },
    poster ? "Poster atualizado." : "Poster criado."
  )

  const shown = picked?.url ?? (poster ? posterImageUrl(poster.imagePath) : null)

  return (
    <EntityFormDialog
      editing={!!poster}
      createLabel="Novo poster"
      title={poster ? "Editar poster" : "Novo poster"}
      size="lg"
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) pick(null)
      }}
      pending={pending}
      onSubmit={handleSubmit}
    >
      <input type="hidden" name="imagePath" value={poster?.imagePath ?? ""} />
      <FormField
        label="Imagem"
        required
        helperText="JPEG, PNG, WebP ou GIF até 10 MB. Formato paisagem (16:9) aproveita melhor o carrossel."
      >
        <Box
          as="label"
          w="full"
          cursor="pointer"
          borderWidth="1px"
          borderStyle="dashed"
          rounded="l2"
          overflow="hidden"
          _hover={{ borderColor: "brand.solid" }}
        >
          <input
            type="file"
            accept={POSTER_MIME_TYPES.join(",")}
            hidden
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
          />
          {shown ? (
            <Image src={shown} alt="Pré-visualização" w="full" aspectRatio={16 / 9} objectFit="cover" />
          ) : (
            <Center aspectRatio={16 / 9} flexDirection="column" gap="2" color="fg.muted">
              <ImagePlus size={28} />
              <Text textStyle="sm">Clique para escolher a imagem</Text>
            </Center>
          )}
        </Box>
      </FormField>
      <FormField label="Título" required>
        <Input name="title" placeholder="Ex.: Luminária lua 3D" defaultValue={poster?.title} />
      </FormField>
      <FormField label="Descrição">
        <Textarea name="description" rows={2} defaultValue={poster?.description ?? ""} />
      </FormField>
      <FormField label="Link ao clicar" helperText="Opcional — WhatsApp, Instagram, página do produto...">
        <Input
          name="linkUrl"
          type="url"
          placeholder="https://wa.me/55..."
          defaultValue={poster?.linkUrl ?? ""}
        />
      </FormField>
      <SimpleGrid columns={2} gap="4">
        <FormField label="Exibir a partir de">
          <Input name="startsDate" type="date" defaultValue={dateInput(poster?.startsAt ?? null)} />
        </FormField>
        <FormField label="Exibir até">
          <Input name="endsDate" type="date" defaultValue={dateInput(poster?.endsAt ?? null)} />
        </FormField>
      </SimpleGrid>
      <HStack gap="6">
        <Switch.Root name="active" defaultChecked={poster?.active ?? true}>
          <Switch.HiddenInput />
          <Switch.Control />
          <Switch.Label>Ativo</Switch.Label>
        </Switch.Root>
        <Switch.Root name="featured" defaultChecked={poster?.featured ?? false}>
          <Switch.HiddenInput />
          <Switch.Control />
          <Switch.Label>Destaque</Switch.Label>
        </Switch.Root>
      </HStack>
    </EntityFormDialog>
  )
}
