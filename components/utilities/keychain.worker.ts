// Geometria do chaveiro fora da thread principal (traçado + booleanas do manifold).
import Module, { type ManifoldToplevel } from "manifold-3d"

import {
  buildKeychain,
  type KeychainInput,
  type KeychainParams,
  type KeychainResult,
} from "@/lib/keychain/build"

export type KeychainRequest = { id: number; drawing: KeychainInput; params: KeychainParams }
export type KeychainResponse =
  | ({ id: number; ok: true } & KeychainResult)
  | { id: number; ok: false; error: string }

let wasm: Promise<ManifoldToplevel> | null = null

function manifold() {
  wasm ??= Module().then((m) => {
    m.setup()
    return m
  })
  return wasm
}

self.onmessage = async (event: MessageEvent<KeychainRequest>) => {
  const { id, drawing, params } = event.data
  const post = (msg: KeychainResponse, transfer: Transferable[] = []) =>
    (self as unknown as Worker).postMessage(msg, transfer)
  try {
    const r = buildKeychain(await manifold(), drawing, params)
    post({ id, ok: true, ...r }, [r.positions.buffer, r.indices.buffer, r.triPart.buffer])
  } catch (err) {
    post({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
