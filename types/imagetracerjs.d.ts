// Tipagem mínima do imagetracerjs (a lib não publica tipos).
declare module "imagetracerjs" {
  export type TraceColor = { r: number; g: number; b: number; a: number }

  export type TraceOptions = {
    ltres?: number
    qtres?: number
    pathomit?: number
    rightangleenhance?: boolean
    colorsampling?: 0 | 1 | 2
    numberofcolors?: number
    mincolorratio?: number
    colorquantcycles?: number
    layering?: 0 | 1
    strokewidth?: number
    linefilter?: boolean
    scale?: number
    roundcoords?: number
    viewbox?: boolean
    desc?: boolean
    blurradius?: number
    blurdelta?: number
    pal?: TraceColor[]
  }

  export type TraceData = {
    layers: unknown[][]
    palette: TraceColor[]
    width: number
    height: number
  }

  type ImageDataLike = { width: number; height: number; data: Uint8ClampedArray }

  const ImageTracer: {
    imagedataToTracedata(imgd: ImageDataLike, options?: TraceOptions): TraceData
    getsvgstring(tracedata: TraceData, options?: TraceOptions): string
  }
  export default ImageTracer
}
