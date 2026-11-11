"use server"

import { z } from "zod"
import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { db } from "@/db"
import { printers } from "@/db/schema"
import { requireProfile } from "@/lib/current-user"
import { CONNECTION_TYPES, DEFAULT_PORTS } from "@/lib/printer-connection"

// Campo vazio no form vira null; senão porta TCP válida.
const optionalPort = z.preprocess(
  (v) => (v === "" || v == null ? null : v),
  z.coerce.number().int().min(1).max(65535, "Porta inválida.").nullable()
)

const printerSchema = z.object({
  name: z.string().trim().min(1, "Informe o nome."),
  diameterMm: z.coerce.number().positive(),
  price: z.coerce.number().min(0),
  depreciationHours: z.coerce.number().positive(),
  serviceCost: z.coerce.number().min(0),
  energyKwh: z.coerce.number().min(0),
  connectionType: z.enum(CONNECTION_TYPES).default("none"),
  host: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || null : null),
    z
      .string()
      .regex(/^[a-zA-Z0-9.-]+$/, "Informe só o IP ou hostname, sem http:// nem porta.")
      .nullable()
  ),
  moonrakerPort: optionalPort,
  webUiPort: optionalPort,
  sshPort: optionalPort,
}).superRefine((data, ctx) => {
  if (data.connectionType !== "none" && !data.host) {
    ctx.addIssue({
      code: "custom",
      path: ["host"],
      message: "Informe o IP da impressora para a integração.",
    })
  }
}).transform((data) =>
  data.connectionType === "moonraker"
    ? { ...data, moonrakerPort: data.moonrakerPort ?? DEFAULT_PORTS.moonraker }
    : data
)

export type PrinterActionState = { error?: string } | null

function parsePrinterForm(formData: FormData) {
  const parsed = printerSchema.safeParse({
    name: formData.get("name"),
    diameterMm: formData.get("diameterMm"),
    price: formData.get("price"),
    depreciationHours: formData.get("depreciationHours"),
    serviceCost: formData.get("serviceCost"),
    energyKwh: formData.get("energyKwh"),
    connectionType: formData.get("connectionType") ?? undefined,
    host: formData.get("host"),
    moonrakerPort: formData.get("moonrakerPort"),
    webUiPort: formData.get("webUiPort"),
    sshPort: formData.get("sshPort"),
  })
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Dados inválidos.")
  }
  return parsed.data
}

export async function createPrinter(
  _prevState: PrinterActionState,
  formData: FormData
): Promise<PrinterActionState> {
  await requireProfile()
  try {
    const data = parsePrinterForm(formData)
    await db.insert(printers).values(data)
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao salvar." }
  }
  revalidatePath("/printers")
  return null
}

export async function updatePrinter(
  id: string,
  _prevState: PrinterActionState,
  formData: FormData
): Promise<PrinterActionState> {
  await requireProfile()
  try {
    const data = parsePrinterForm(formData)
    await db
      .update(printers)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(printers.id, id))
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erro ao salvar." }
  }
  revalidatePath("/printers")
  return null
}

export async function deletePrinter(id: string) {
  await requireProfile()
  await db.delete(printers).where(eq(printers.id, id))
  revalidatePath("/printers")
}
