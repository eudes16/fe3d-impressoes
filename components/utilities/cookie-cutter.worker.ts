// Geometria do cortador fora da thread principal (booleanas do manifold).
import Module, { type ManifoldToplevel } from "manifold-3d"

import { buildCookieCutter, type CutterParams, type CutterResult } from "@/lib/cookie-cutter/build"
import type { Drawing } from "@/lib/cookie-cutter/drawing"

export type CookieCutterRequest = { id: number; drawing: Drawing; params: CutterParams }
export type CookieCutterResponse =
  | ({ id: number; ok: true } & CutterResult)
  | { id: number; ok: false; error: string }

let wasm: Promise<ManifoldToplevel> | null = null

function manifold() {
  wasm ??= Module().then((m) => {
    m.setup()
    return m
  })
  return wasm
}

self.onmessage = async (event: MessageEvent<CookieCutterRequest>) => {
  const { id, drawing, params } = event.data
  try {
    const result = buildCookieCutter(await manifold(), drawing, params)
    const transfer = [result.cutter.positions.buffer, result.cutter.indices.buffer]
    if (result.marker) transfer.push(result.marker.positions.buffer, result.marker.indices.buffer)
    ;(self as unknown as Worker).postMessage({ id, ok: true, ...result } satisfies CookieCutterResponse, transfer)
  } catch (err) {
    ;(self as unknown as Worker).postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies CookieCutterResponse)
  }
}
