"use client"

import { useMemo, useRef, useState } from "react"
import {
  Box,
  Button,
  Card,
  Checkbox,
  Code,
  HStack,
  Image,
  Input,
  NativeSelect,
  SimpleGrid,
  Slider,
  Stack,
  Text,
  Textarea,
  Wrap,
} from "@chakra-ui/react"
import { AtSign, Download, ImagePlus, Link2, MessageCircle, QrCode, Wifi, X } from "lucide-react"

import { FormField } from "@/components/chakra/entity-form-dialog"
import { toast } from "@/components/chakra/toaster"
import {
  PIX_KEY_TYPES,
  PIX_KEY_TYPE_LABELS,
  WIFI_SECURITY,
  instagramPayload,
  linkPayload,
  pixPayload,
  whatsappPayload,
  wifiPayload,
  type PayloadResult,
  type PixKeyType,
  type WifiSecurity,
} from "@/lib/qr/payloads"
import { renderQrSvg } from "@/lib/qr/svg"

const QR_TYPES = [
  { value: "whatsapp", label: "WhatsApp", icon: MessageCircle },
  { value: "pix", label: "PIX", icon: QrCode },
  { value: "wifi", label: "Wi-Fi", icon: Wifi },
  { value: "instagram", label: "Instagram", icon: AtSign },
  { value: "link", label: "Link / texto", icon: Link2 },
] as const
type QrType = (typeof QR_TYPES)[number]["value"]

const WIFI_SECURITY_LABELS: Record<WifiSecurity, string> = {
  WPA: "WPA / WPA2 / WPA3",
  WEP: "WEP",
  nopass: "Sem senha",
}

const MAX_LOGO_BYTES = 2 * 1024 * 1024

const initialFields = {
  link: { text: "" },
  whatsapp: { phone: "", message: "" },
  instagram: { username: "" },
  wifi: { ssid: "", password: "", security: "WPA" as WifiSecurity, hidden: false },
  pix: {
    keyType: "cpf_cnpj" as PixKeyType,
    key: "",
    name: "",
    city: "",
    amount: "",
    txid: "",
    description: "",
  },
}
type Fields = typeof initialFields

function buildPayload(type: QrType, fields: Fields): PayloadResult {
  switch (type) {
    case "link":
      return linkPayload(fields.link)
    case "whatsapp":
      return whatsappPayload(fields.whatsapp)
    case "instagram":
      return instagramPayload(fields.instagram)
    case "wifi":
      return wifiPayload(fields.wifi)
    case "pix":
      return pixPayload(fields.pix)
  }
}

function readAsDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export function QrCodeGenerator() {
  const [type, setType] = useState<QrType>("whatsapp")
  const [fields, setFields] = useState(initialFields)
  const [foreground, setForeground] = useState("#000000")
  const [background, setBackground] = useState("#ffffff")
  const [transparent, setTransparent] = useState(false)
  const [logo, setLogo] = useState<{ dataUrl: string; name: string } | null>(null)
  const [logoSize, setLogoSize] = useState(22)
  const [logoBackdrop, setLogoBackdrop] = useState(true)
  const fileInput = useRef<HTMLInputElement>(null)

  function update<T extends keyof Fields>(key: T, patch: Partial<Fields[T]>) {
    setFields((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }))
  }

  const payload = useMemo(() => buildPayload(type, fields), [type, fields])

  const result = useMemo(() => {
    if (payload.error !== undefined) return { error: payload.error }
    try {
      const svg = renderQrSvg(payload.text, {
        foreground,
        background: transparent ? null : background,
        margin: 4,
        logo: logo
          ? { dataUrl: logo.dataUrl, size: logoSize / 100, backdrop: logoBackdrop }
          : undefined,
      })
      return { svg }
    } catch {
      return { error: "Conteúdo grande demais para um QR code." }
    }
  }, [payload, foreground, background, transparent, logo, logoSize, logoBackdrop])

  async function handleLogoFile(file: File | undefined) {
    if (!file) return
    if (!file.type.startsWith("image/")) return toast.error("Escolha um arquivo de imagem.")
    if (file.size > MAX_LOGO_BYTES) return toast.error("A logo deve ter no máximo 2 MB.")
    setLogo({ dataUrl: await readAsDataUrl(file), name: file.name })
  }

  function download() {
    if (!result.svg) return
    const url = URL.createObjectURL(new Blob([result.svg], { type: "image/svg+xml" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `qrcode-${type}.svg`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <SimpleGrid columns={{ base: 1, lg: 5 }} gap="6" alignItems="start">
      <Card.Root gridColumn={{ lg: "span 3" }}>
        <Card.Header>
          <Card.Title>Conteúdo</Card.Title>
          <Card.Description mt="1">Escolha o tipo e preencha os dados.</Card.Description>
        </Card.Header>
        <Card.Body pt="4">
          <Stack gap="5">
            <Wrap gap="2">
              {QR_TYPES.map(({ value, label, icon: Icon }) => (
                <Button
                  key={value}
                  size="sm"
                  variant={type === value ? "solid" : "outline"}
                  onClick={() => setType(value)}
                >
                  <Icon />
                  {label}
                </Button>
              ))}
            </Wrap>

            {type === "link" ? (
              <FormField label="Link ou texto" required>
                <Textarea
                  rows={3}
                  placeholder="https://..."
                  value={fields.link.text}
                  onChange={(e) => update("link", { text: e.target.value })}
                />
              </FormField>
            ) : null}

            {type === "whatsapp" ? (
              <>
                <FormField label="Número" required helperText="Com DDD. Sem código do país, assume +55.">
                  <Input
                    type="tel"
                    placeholder="(11) 91234-5678"
                    value={fields.whatsapp.phone}
                    onChange={(e) => update("whatsapp", { phone: e.target.value })}
                  />
                </FormField>
                <FormField label="Mensagem inicial">
                  <Textarea
                    rows={3}
                    placeholder="Olá! Gostaria de um orçamento."
                    value={fields.whatsapp.message}
                    onChange={(e) => update("whatsapp", { message: e.target.value })}
                  />
                </FormField>
              </>
            ) : null}

            {type === "instagram" ? (
              <FormField label="Usuário" required helperText="Com ou sem @, ou o link do perfil.">
                <Input
                  placeholder="@fe3d"
                  value={fields.instagram.username}
                  onChange={(e) => update("instagram", { username: e.target.value })}
                />
              </FormField>
            ) : null}

            {type === "wifi" ? (
              <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
                <FormField label="Nome da rede (SSID)" required>
                  <Input
                    value={fields.wifi.ssid}
                    onChange={(e) => update("wifi", { ssid: e.target.value })}
                  />
                </FormField>
                <FormField label="Segurança">
                  <NativeSelect.Root>
                    <NativeSelect.Field
                      value={fields.wifi.security}
                      onChange={(e) =>
                        update("wifi", { security: e.target.value as WifiSecurity })
                      }
                    >
                      {WIFI_SECURITY.map((s) => (
                        <option key={s} value={s}>
                          {WIFI_SECURITY_LABELS[s]}
                        </option>
                      ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                </FormField>
                {fields.wifi.security !== "nopass" ? (
                  <FormField label="Senha" required>
                    <Input
                      value={fields.wifi.password}
                      onChange={(e) => update("wifi", { password: e.target.value })}
                    />
                  </FormField>
                ) : null}
                <Checkbox.Root
                  alignSelf="end"
                  pb="2"
                  checked={fields.wifi.hidden}
                  onCheckedChange={(e) => update("wifi", { hidden: !!e.checked })}
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                  <Checkbox.Label>Rede oculta</Checkbox.Label>
                </Checkbox.Root>
              </SimpleGrid>
            ) : null}

            {type === "pix" ? (
              <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
                <FormField label="Tipo de chave">
                  <NativeSelect.Root>
                    <NativeSelect.Field
                      value={fields.pix.keyType}
                      onChange={(e) => update("pix", { keyType: e.target.value as PixKeyType })}
                    >
                      {PIX_KEY_TYPES.map((k) => (
                        <option key={k} value={k}>
                          {PIX_KEY_TYPE_LABELS[k]}
                        </option>
                      ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                </FormField>
                <FormField label="Chave PIX" required>
                  <Input
                    value={fields.pix.key}
                    onChange={(e) => update("pix", { key: e.target.value })}
                  />
                </FormField>
                <FormField label="Nome do recebedor" required helperText="Até 25 caracteres, sem acentos.">
                  <Input
                    maxLength={25}
                    value={fields.pix.name}
                    onChange={(e) => update("pix", { name: e.target.value })}
                  />
                </FormField>
                <FormField label="Cidade" required helperText="Até 15 caracteres.">
                  <Input
                    maxLength={15}
                    value={fields.pix.city}
                    onChange={(e) => update("pix", { city: e.target.value })}
                  />
                </FormField>
                <FormField label="Valor (R$)" helperText="Vazio = quem paga digita o valor.">
                  <Input
                    inputMode="decimal"
                    placeholder="0,00"
                    value={fields.pix.amount}
                    onChange={(e) => update("pix", { amount: e.target.value })}
                  />
                </FormField>
                <FormField label="Identificador (txid)" helperText="Opcional. Letras e números.">
                  <Input
                    maxLength={25}
                    value={fields.pix.txid}
                    onChange={(e) => update("pix", { txid: e.target.value })}
                  />
                </FormField>
                <FormField label="Descrição" gridColumn={{ md: "span 2" }}>
                  <Input
                    value={fields.pix.description}
                    onChange={(e) => update("pix", { description: e.target.value })}
                  />
                </FormField>
              </SimpleGrid>
            ) : null}

            {payload.text ? (
              <Box>
                <Text textStyle="xs" color="fg.muted" mb="1">
                  Conteúdo codificado
                </Text>
                <Code display="block" whiteSpace="pre-wrap" wordBreak="break-all" p="2">
                  {payload.text}
                </Code>
              </Box>
            ) : null}
          </Stack>
        </Card.Body>
      </Card.Root>

      <Card.Root gridColumn={{ lg: "span 2" }}>
        <Card.Header>
          <Card.Title>QR code</Card.Title>
        </Card.Header>
        <Card.Body pt="4">
          <Stack gap="5">
            <Box
              aspectRatio="1"
              w="full"
              maxW="sm"
              mx="auto"
              borderWidth="1px"
              rounded="l2"
              display="flex"
              alignItems="center"
              justifyContent="center"
              // Xadrez para deixar visível quando o fundo é transparente.
              bgImage="repeating-conic-gradient(#e5e5e5 0% 25%, #ffffff 0% 50%)"
              bgSize="20px 20px"
              overflow="hidden"
            >
              {result.svg ? (
                <Image
                  src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`}
                  alt="Pré-visualização do QR code"
                  w="full"
                  h="full"
                />
              ) : (
                <Text color="fg.muted" bg="bg" px="3" py="1" rounded="l1" textAlign="center">
                  {result.error}
                </Text>
              )}
            </Box>

            <SimpleGrid columns={2} gap="4">
              <FormField label="Cor do código">
                <Input
                  type="color"
                  p="1"
                  value={foreground}
                  onChange={(e) => setForeground(e.target.value)}
                />
              </FormField>
              <FormField label="Cor do fundo">
                <Input
                  type="color"
                  p="1"
                  value={background}
                  disabled={transparent}
                  onChange={(e) => setBackground(e.target.value)}
                />
              </FormField>
            </SimpleGrid>
            <Checkbox.Root
              checked={transparent}
              onCheckedChange={(e) => setTransparent(!!e.checked)}
            >
              <Checkbox.HiddenInput />
              <Checkbox.Control />
              <Checkbox.Label>Fundo transparente</Checkbox.Label>
            </Checkbox.Root>

            <Stack gap="3">
              <Text fontWeight="semibold">Logo no centro</Text>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  void handleLogoFile(e.target.files?.[0])
                  e.target.value = ""
                }}
              />
              <Wrap gap="2">
                <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
                  <ImagePlus />
                  {logo ? "Trocar logo" : "Carregar logo"}
                </Button>
                {logo ? (
                  <Button size="sm" variant="ghost" onClick={() => setLogo(null)}>
                    <X />
                    Remover
                  </Button>
                ) : null}
              </Wrap>
              {logo ? (
                <>
                  <Text textStyle="sm" color="fg.muted" truncate>
                    {logo.name}
                  </Text>
                  <Slider.Root
                    min={10}
                    max={30}
                    step={1}
                    value={[logoSize]}
                    onValueChange={(e) => setLogoSize(e.value[0])}
                  >
                    <HStack justify="space-between">
                      <Slider.Label>Tamanho da logo</Slider.Label>
                      <Text textStyle="sm">{logoSize}%</Text>
                    </HStack>
                    <Slider.Control>
                      <Slider.Track>
                        <Slider.Range />
                      </Slider.Track>
                      <Slider.Thumbs />
                    </Slider.Control>
                  </Slider.Root>
                  <Checkbox.Root
                    checked={logoBackdrop}
                    onCheckedChange={(e) => setLogoBackdrop(!!e.checked)}
                  >
                    <Checkbox.HiddenInput />
                    <Checkbox.Control />
                    <Checkbox.Label>Quadro de fundo atrás da logo</Checkbox.Label>
                  </Checkbox.Root>
                  <Text textStyle="xs" color="fg.muted">
                    Com logo, o código usa correção de erro máxima. Teste a leitura com o
                    celular antes de imprimir, principalmente acima de 25%.
                  </Text>
                </>
              ) : null}
            </Stack>

            <Button onClick={download} disabled={!result.svg}>
              <Download />
              Baixar .svg
            </Button>
          </Stack>
        </Card.Body>
      </Card.Root>
    </SimpleGrid>
  )
}
