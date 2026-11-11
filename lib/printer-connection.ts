export const CONNECTION_TYPES = ["none", "moonraker"] as const
export type ConnectionType = (typeof CONNECTION_TYPES)[number]

export const CONNECTION_TYPE_LABELS: Record<ConnectionType, string> = {
  none: "Sem integração",
  moonraker: "Klipper / Moonraker",
}

// Portas padrão do Moonraker e do Fluidd nas instalações com root/Rinkhals.
export const DEFAULT_PORTS = {
  moonraker: 7125,
  webUi: 4408,
  ssh: 22,
} as const

type PrinterEndpoint = {
  host: string | null
  webUiPort: number | null
  moonrakerPort: number | null
}

/** URL da interface web (Fluidd/Mainsail) da impressora, se houver host. */
export function printerWebUiUrl(p: PrinterEndpoint) {
  if (!p.host) return null
  return p.webUiPort ? `http://${p.host}:${p.webUiPort}` : `http://${p.host}`
}

/** URL base da API do Moonraker, se houver host. */
export function printerMoonrakerUrl(p: PrinterEndpoint) {
  if (!p.host) return null
  return `http://${p.host}:${p.moonrakerPort ?? DEFAULT_PORTS.moonraker}`
}
