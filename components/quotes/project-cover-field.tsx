"use client"

import { useEffect, useRef, useState } from "react"
import { Badge, Button, Center, HStack, Image, Spinner, Stack, Text } from "@chakra-ui/react"
import { ImagePlus, Trash2 } from "lucide-react"

import { requestProjectCoverUpload } from "@/actions/project-images"
import { toast } from "@/components/chakra/toaster"
import { createClient } from "@/lib/supabase/client"
import {
  PROJECTS_BUCKET,
  PROJECT_COVER_MAX_SIDE,
  PROJECT_COVER_MIME,
  projectCoverUrl,
} from "@/lib/project-images"

/**
 * Redimensiona para no máximo PROJECT_COVER_MAX_SIDE e converte para JPEG
 * (fundo branco no lugar da transparência). JPEG porque o react-pdf não lê
 * WebP/GIF, e o arquivo menor deixa upload e PDFs leves.
 */
async function toJpeg(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, PROJECT_COVER_MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = "#ffffff"
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Não foi possível ler a imagem."))),
      PROJECT_COVER_MIME,
      0.85
    )
  )
}

async function uploadCover(file: Blob) {
  const jpeg = await toJpeg(file)
  const ticket = await requestProjectCoverUpload(jpeg.size)
  if ("error" in ticket) throw new Error(ticket.error)
  const { error } = await createClient()
    .storage.from(PROJECTS_BUCKET)
    .uploadToSignedUrl(ticket.path, ticket.token, jpeg, { contentType: PROJECT_COVER_MIME })
  if (error) throw new Error(`Falha no envio da imagem: ${error.message}`)
  return ticket.path
}

function firstImageFile(files: FileList | null | undefined): File | null {
  return Array.from(files ?? []).find((f) => f.type.startsWith("image/")) ?? null
}

function firstImageItem(items: DataTransferItemList | null | undefined): File | null {
  for (const item of Array.from(items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) return item.getAsFile()
  }
  return null
}

/**
 * Capa do projeto: clique para escolher, arraste um arquivo ou cole (Ctrl+V)
 * em qualquer lugar da tela. Sem capa, mostra a miniatura do fatiador.
 */
export function ProjectCoverField({
  coverPath,
  slicerThumbnail,
  onChange,
}: {
  coverPath: string | null | undefined
  slicerThumbnail: string | null | undefined
  onChange: (path: string | null) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [dragging, setDragging] = useState(false)

  async function handleFile(file: File | null) {
    if (!file) return
    if (!file.type.startsWith("image/")) {
      toast.error("Envie um arquivo de imagem.")
      return
    }
    setUploading(true)
    try {
      onChange(await uploadCover(file))
      toast.success("Capa carregada — salve o projeto para manter.")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao enviar a imagem.")
    } finally {
      setUploading(false)
    }
  }

  // Colar: só intercepta quando a área de transferência tem imagem, para não
  // atrapalhar colar texto nos campos.
  const handleFileRef = useRef(handleFile)
  useEffect(() => {
    handleFileRef.current = handleFile
  })
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const file = firstImageItem(e.clipboardData?.items)
      if (!file) return
      e.preventDefault()
      void handleFileRef.current(file)
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  }, [])

  const src = coverPath ? projectCoverUrl(coverPath) : slicerThumbnail
  const fromSlicer = !coverPath && !!slicerThumbnail

  return (
    <HStack gap="4" align="start">
      <Center
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            inputRef.current?.click()
          }
        }}
        boxSize="40"
        flexShrink="0"
        rounded="l2"
        borderWidth="2px"
        borderStyle={src && !dragging ? "solid" : "dashed"}
        borderColor={dragging ? "brand.solid" : "border"}
        bg={dragging ? "brand.subtle" : "bg.muted"}
        overflow="hidden"
        position="relative"
        cursor="pointer"
        aria-label="Escolher imagem de capa"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          void handleFile(firstImageFile(e.dataTransfer.files))
        }}
      >
        {src ? (
          <Image src={src} alt="Capa do projeto" w="full" h="full" objectFit="cover" />
        ) : (
          <Stack align="center" gap="1" color="fg.muted" px="3">
            <ImagePlus size={28} />
            <Text textStyle="xs" textAlign="center">
              Arraste ou clique
            </Text>
          </Stack>
        )}
        {uploading ? (
          <Center position="absolute" inset="0" bg="bg/70">
            <Spinner />
          </Center>
        ) : null}
      </Center>

      <Stack gap="2" pt="1">
        <HStack gap="2">
          <Text fontWeight="medium" textStyle="sm">
            Capa do projeto
          </Text>
          {fromSlicer ? (
            <Badge variant="subtle" colorPalette="gray">
              Do arquivo fatiado
            </Badge>
          ) : null}
        </HStack>
        <Text textStyle="xs" color="fg.muted" maxW="sm">
          Clique, arraste uma imagem ou cole com Ctrl+V. Sem capa, vale a imagem do arquivo de
          fatiamento.
        </Text>
        <HStack gap="2">
          <Button
            type="button"
            size="xs"
            variant="outline"
            loading={uploading}
            onClick={() => inputRef.current?.click()}
          >
            <ImagePlus />
            {coverPath ? "Trocar imagem" : "Escolher imagem"}
          </Button>
          {coverPath ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              colorPalette="red"
              disabled={uploading}
              onClick={() => onChange(null)}
            >
              <Trash2 />
              Remover capa
            </Button>
          ) : null}
        </HStack>
      </Stack>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void handleFile(e.target.files?.[0] ?? null)
          e.target.value = ""
        }}
      />
    </HStack>
  )
}
