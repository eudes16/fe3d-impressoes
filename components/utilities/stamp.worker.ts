// Geometria do carimbo fora da thread principal (booleanas do manifold).
import Module, { type ManifoldToplevel } from "manifold-3d"

import type { Drawing } from "@/lib/cookie-cutter/drawing"
import { buildStamp, type StampParams, type StampResult } from "@/lib/stamp/build"

export type StampRequest = { id: number; drawing: Drawing; params: StampParams }
export type StampResponse =
  | ({ id: number; ok: true } & StampResult)
  | { id: number; ok: false; error: string }

let wasm: Promise<ManifoldToplevel> | null = null

function manifold() {
  wasm ??= Module().then((m) => {
    m.setup()
    return m
  })
  return wasm
}

self.onmessage = async (event: MessageEvent<StampRequest>) => {
  const { id, drawing, params } = event.data
  const post = (msg: StampResponse, transfer: Transferable[] = []) =>
    (self as unknown as Worker).postMessage(msg, transfer)
  try {
    const result = buildStamp(await manifold(), drawing, params)
    post({ id, ok: true, ...result }, [result.stamp.positions.buffer, result.stamp.indices.buffer])
  } catch (err) {
    post({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
