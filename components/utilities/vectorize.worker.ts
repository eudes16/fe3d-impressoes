// Vetorização fora da thread principal — imagens grandes levam alguns segundos.
import { vectorize, type VectorizeOptions } from "@/lib/vectorize"

export type VectorizeRequest = { image: ImageData; options: VectorizeOptions }

self.onmessage = (event: MessageEvent<VectorizeRequest>) => {
  try {
    const result = vectorize(event.data.image, event.data.options)
    self.postMessage({ ok: true, ...result })
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
