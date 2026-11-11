/**
 * Monta o conteúdo (texto) codificado em cada tipo de QR code. Funções puras:
 * recebem os campos do formulário e devolvem o texto ou uma mensagem de erro.
 */

export type PayloadResult = { text: string; error?: undefined } | { text?: undefined; error: string }

const ok = (text: string): PayloadResult => ({ text })
const fail = (error: string): PayloadResult => ({ error })

/** Remove acentos e caracteres fora do ASCII imprimível (exigência do BR Code). */
function toAscii(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .trim()
}

// ---------------------------------------------------------------- Link/texto

export function linkPayload({ text }: { text: string }): PayloadResult {
  const value = text.trim()
  return value ? ok(value) : fail("Informe o link ou texto.")
}

// ---------------------------------------------------------------- WhatsApp

export function whatsappPayload({ phone, message }: { phone: string; message: string }): PayloadResult {
  let digits = phone.replace(/\D/g, "")
  if (!digits) return fail("Informe o número do WhatsApp.")
  // DDD + número (10 ou 11 dígitos) sem código do país → assume Brasil.
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`
  if (digits.length < 12 || digits.length > 15) {
    return fail("Número inválido. Use DDD + número, ex.: (11) 91234-5678.")
  }
  const text = message.trim()
  return ok(`https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`)
}

// ---------------------------------------------------------------- Instagram

export function instagramPayload({ username }: { username: string }): PayloadResult {
  const user = username
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/^@/, "")
    .replace(/[/?#].*$/, "")
  if (!user) return fail("Informe o usuário do Instagram.")
  if (!/^[A-Za-z0-9._]{1,30}$/.test(user)) return fail("Usuário do Instagram inválido.")
  return ok(`https://instagram.com/${user}`)
}

// ---------------------------------------------------------------- Wi-Fi

export const WIFI_SECURITY = ["WPA", "WEP", "nopass"] as const
export type WifiSecurity = (typeof WIFI_SECURITY)[number]

/** Caracteres especiais do formato WIFI: precisam de barra invertida. */
function escapeWifi(value: string) {
  return value.replace(/([\\;,:"])/g, "\\$1")
}

export function wifiPayload({
  ssid,
  password,
  security,
  hidden,
}: {
  ssid: string
  password: string
  security: WifiSecurity
  hidden: boolean
}): PayloadResult {
  if (!ssid) return fail("Informe o nome da rede (SSID).")
  if (security !== "nopass" && !password) return fail("Informe a senha da rede.")
  const parts = [`T:${security}`, `S:${escapeWifi(ssid)}`]
  if (security !== "nopass") parts.push(`P:${escapeWifi(password)}`)
  if (hidden) parts.push("H:true")
  return ok(`WIFI:${parts.join(";")};;`)
}

// ---------------------------------------------------------------- PIX (BR Code)

export const PIX_KEY_TYPES = ["cpf_cnpj", "phone", "email", "random"] as const
export type PixKeyType = (typeof PIX_KEY_TYPES)[number]

export const PIX_KEY_TYPE_LABELS: Record<PixKeyType, string> = {
  cpf_cnpj: "CPF / CNPJ",
  phone: "Telefone",
  email: "E-mail",
  random: "Chave aleatória",
}

/** Campo EMV: ID (2) + tamanho (2) + valor. */
function emv(id: string, value: string) {
  return `${id}${String(value.length).padStart(2, "0")}${value}`
}

/** CRC16-CCITT (poly 0x1021, init 0xFFFF), como exige o BR Code. */
function crc16(payload: string) {
  let crc = 0xffff
  for (const byte of new TextEncoder().encode(payload)) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1
      crc &= 0xffff
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0")
}

function normalizePixKey(type: PixKeyType, key: string): PayloadResult {
  const value = key.trim()
  if (!value) return fail("Informe a chave PIX.")
  switch (type) {
    case "cpf_cnpj": {
      const digits = value.replace(/\D/g, "")
      return digits.length === 11 || digits.length === 14
        ? ok(digits)
        : fail("CPF deve ter 11 dígitos e CNPJ 14.")
    }
    case "phone": {
      let digits = value.replace(/\D/g, "")
      if (digits.length === 10 || digits.length === 11) digits = `55${digits}`
      return digits.length >= 12 && digits.length <= 13
        ? ok(`+${digits}`)
        : fail("Telefone inválido. Use DDD + número.")
    }
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 77
        ? ok(value.toLowerCase())
        : fail("E-mail inválido.")
    case "random":
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
        ? ok(value.toLowerCase())
        : fail("Chave aleatória deve ser um UUID (ex.: 123e4567-e89b-12d3-a456-426614174000).")
  }
}

/** Valor em reais, aceitando "10,50" ou "1.234,56". Vazio = valor livre. */
function parseAmount(amount: string): number | null | "invalid" {
  const raw = amount.trim()
  if (!raw) return null
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw
  const value = Number(normalized)
  if (!Number.isFinite(value) || value <= 0) return "invalid"
  return value
}

export function pixPayload({
  keyType,
  key,
  name,
  city,
  amount,
  txid,
  description,
}: {
  keyType: PixKeyType
  key: string
  name: string
  city: string
  amount: string
  txid: string
  description: string
}): PayloadResult {
  const normalizedKey = normalizePixKey(keyType, key)
  if (normalizedKey.text === undefined) return normalizedKey

  const merchantName = toAscii(name).slice(0, 25)
  if (!merchantName) return fail("Informe o nome do recebedor.")
  const merchantCity = toAscii(city).slice(0, 15)
  if (!merchantCity) return fail("Informe a cidade do recebedor.")

  const value = parseAmount(amount)
  if (value === "invalid") return fail("Valor inválido.")

  const reference = txid.trim() || "***"
  if (reference !== "***" && !/^[A-Za-z0-9]{1,25}$/.test(reference)) {
    return fail("Identificador: só letras e números, até 25 caracteres.")
  }

  const info = toAscii(description)
  let account = emv("00", "br.gov.bcb.pix") + emv("01", normalizedKey.text)
  if (info) {
    // O campo 26 inteiro tem no máximo 99 caracteres.
    const room = 99 - account.length - 4
    if (room > 0) account += emv("02", info.slice(0, room))
  }

  const payload =
    emv("00", "01") +
    emv("26", account) +
    emv("52", "0000") +
    emv("53", "986") +
    (value !== null ? emv("54", value.toFixed(2)) : "") +
    emv("58", "BR") +
    emv("59", merchantName) +
    emv("60", merchantCity) +
    emv("62", emv("05", reference)) +
    "6304"

  return ok(payload + crc16(payload))
}
