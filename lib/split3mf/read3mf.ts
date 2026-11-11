import JSZip from "jszip"

/**
 * Uma malha do projeto (um objeto ou uma parte de objeto), já com as
 * transformações aplicadas (coordenadas de mundo, em mm) e vértices soldados.
 */
export type Piece = {
  id: string
  name: string
  positions: Float32Array
  indices: Uint32Array
  /**
   * Pintura de cada triângulo (hex do slicer), null = sem pintura, ou
   * CUT_FACE = face criada por um corte (tampa, encaixe): na tela fica neutra
   * e não é selecionável; no .3mf sai na cor base.
   */
  paint: (string | null)[]
  /** Filamento (1..n) usado nos triângulos sem pintura. */
  baseExtruder: number
}

export type Project = { pieces: Piece[]; palette: string[] }

/** Marca de face de corte em `Piece.paint`. */
export const CUT_FACE = ""

/** Filamento usado na tela para faces de corte (não existe no projeto). */
export const CUT_FACE_EXTRUDER = 0

/** Transformação afim no formato do 3MF: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32. */
type Transform = number[]

const IDENTITY: Transform = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]

// Cores usadas quando o arquivo não informa as dos filamentos.
export const FALLBACK_PALETTE = [
  "#E0E0E0", "#222222", "#E53935", "#1E88E5", "#43A047", "#FDD835",
  "#FB8C00", "#8E24AA", "#00ACC1", "#6D4C41", "#EC407A", "#7CB342",
]

const UNIT_SCALE: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
}

function parseTransform(value: string | undefined): Transform {
  if (!value) return IDENTITY
  const t = value.trim().split(/\s+/).map(Number)
  return t.length === 12 && t.every(Number.isFinite) ? t : IDENTITY
}

/** Aplica `inner` e depois `outer`. */
function compose(inner: Transform, outer: Transform): Transform {
  // Linha-vetor do 3MF: p' = p · M  →  (p · I) · O = p · (I · O)
  const r: Transform = new Array(12).fill(0)
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      let sum = row === 3 ? outer[9 + col] : 0
      for (let k = 0; k < 3; k++) sum += inner[row * 3 + k] * outer[k * 3 + col]
      r[row * 3 + col] = sum
    }
  }
  return r
}

function determinant(t: Transform) {
  return (
    t[0] * (t[4] * t[8] - t[5] * t[7]) -
    t[1] * (t[3] * t[8] - t[5] * t[6]) +
    t[2] * (t[3] * t[7] - t[4] * t[6])
  )
}

function attr(tag: string, name: string) {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)
  return m ? m[1] : undefined
}

function decodeXml(value: string) {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
}

type RawMesh = { vertices: Float64Array; triangles: Uint32Array; paint: (string | null)[] }
type Component = { path?: string; objectId: string; transform: Transform }
type RawObject = { id: string; name?: string; mesh?: RawMesh; components: Component[] }
type ModelFile = { objects: Map<string, RawObject>; build: Component[]; scale: number }

function parseMesh(block: string, scale: number): RawMesh {
  const coords: number[] = []
  const vertexRe = /<vertex\b([^>]*)>/g
  for (let m; (m = vertexRe.exec(block)); ) {
    coords.push(
      Number(attr(m[1], "x")) * scale,
      Number(attr(m[1], "y")) * scale,
      Number(attr(m[1], "z")) * scale
    )
  }
  const tris: number[] = []
  const paint: (string | null)[] = []
  const triRe = /<triangle\b([^>]*)>/g
  for (let m; (m = triRe.exec(block)); ) {
    const t = m[1]
    tris.push(Number(attr(t, "v1")), Number(attr(t, "v2")), Number(attr(t, "v3")))
    paint.push(attr(t, "paint_color") || attr(t, "slic3rpe:mmu_segmentation") || null)
  }
  return { vertices: Float64Array.from(coords), triangles: Uint32Array.from(tris), paint }
}

function parseModel(xml: string): ModelFile {
  const unit = /<model\b[^>]*\sunit="([^"]*)"/.exec(xml)?.[1] ?? "millimeter"
  const scale = UNIT_SCALE[unit] ?? 1
  const objects = new Map<string, RawObject>()

  let cursor = 0
  while (true) {
    const start = xml.indexOf("<object", cursor)
    if (start < 0) break
    const tagEnd = xml.indexOf(">", start)
    const tag = xml.slice(start, tagEnd)
    const selfClosing = xml[tagEnd - 1] === "/"
    const end = selfClosing ? tagEnd : xml.indexOf("</object>", tagEnd)
    const body = selfClosing ? "" : xml.slice(tagEnd + 1, end)
    cursor = end + 1

    const id = attr(tag, "id")
    if (!id) continue
    const name = attr(tag, "name")
    const object: RawObject = {
      id,
      name: name ? decodeXml(name) : undefined,
      components: [],
    }
    if (body.includes("<mesh")) object.mesh = parseMesh(body, scale)
    const compRe = /<component\b([^>]*)>/g
    for (let m; (m = compRe.exec(body)); ) {
      object.components.push({
        path: attr(m[1], "p:path"),
        objectId: attr(m[1], "objectid") ?? "",
        transform: parseTransform(attr(m[1], "transform")),
      })
    }
    objects.set(id, object)
  }

  const build: Component[] = []
  const buildBlock = /<build\b[^>]*>([\s\S]*?)<\/build>/.exec(xml)?.[1] ?? ""
  const itemRe = /<item\b([^>]*)>/g
  for (let m; (m = itemRe.exec(buildBlock)); ) {
    if (attr(m[1], "printable") === "0") continue
    build.push({
      path: attr(m[1], "p:path"),
      objectId: attr(m[1], "objectid") ?? "",
      transform: parseTransform(attr(m[1], "transform")),
    })
  }
  return { objects, build, scale }
}

/** Filamento por objeto/parte (Bambu/Orca: model_settings; Prusa: Slic3r_PE_model). */
function parseExtruders(config: string | null) {
  const map = new Map<string, number>()
  const names = new Map<string, string>()
  if (!config) return { map, names }
  const blockRe = /<(object|part|volume)\b([^>]*)>([\s\S]*?)(?=<(?:object|part|volume)\b|<\/object>|<\/config>)/g
  for (let m; (m = blockRe.exec(config)); ) {
    const id = attr(m[2], "id")
    if (!id) continue
    const key = `${m[1] === "object" ? "object" : "part"}:${id}`
    const extruder = /key="extruder"\s+value="(\d+)"/.exec(m[3])?.[1]
    const name = /key="name"\s+value="([^"]*)"/.exec(m[3])?.[1]
    if (extruder) map.set(key, Number(extruder))
    if (name) names.set(key, decodeXml(name))
  }
  return { map, names }
}

function parsePalette(projectSettings: string | null, prusaConfig: string | null): string[] {
  if (projectSettings) {
    try {
      const json = JSON.parse(projectSettings) as { filament_colour?: string[] }
      if (json.filament_colour?.length) return json.filament_colour.map((c) => c.slice(0, 7))
    } catch {
      // segue para os outros formatos
    }
  }
  const prusa = prusaConfig && /;\s*extruder_colour\s*=\s*(.*)/.exec(prusaConfig)?.[1]
  if (prusa) {
    const colors = prusa.split(";").map((c) => c.trim()).filter((c) => /^#[0-9a-f]{6}/i.test(c))
    if (colors.length) return colors
  }
  return FALLBACK_PALETTE
}

/** Solda vértices de mesma posição e aplica a transformação. */
function bakeMesh(mesh: RawMesh, transform: Transform) {
  const remap = new Uint32Array(mesh.vertices.length / 3)
  const seen = new Map<string, number>()
  const positions: number[] = []
  const t = transform
  for (let i = 0; i < remap.length; i++) {
    const x = mesh.vertices[i * 3]
    const y = mesh.vertices[i * 3 + 1]
    const z = mesh.vertices[i * 3 + 2]
    const key = `${x},${y},${z}`
    let idx = seen.get(key)
    if (idx === undefined) {
      idx = positions.length / 3
      seen.set(key, idx)
      positions.push(
        x * t[0] + y * t[3] + z * t[6] + t[9],
        x * t[1] + y * t[4] + z * t[7] + t[10],
        x * t[2] + y * t[5] + z * t[8] + t[11]
      )
    }
    remap[i] = idx
  }
  // Espelhamento inverte a orientação: troca dois vértices para manter as normais para fora.
  const flip = determinant(t) < 0
  const indices = new Uint32Array(mesh.triangles.length)
  for (let i = 0; i < mesh.triangles.length; i += 3) {
    indices[i] = remap[mesh.triangles[i]]
    indices[i + 1] = remap[mesh.triangles[flip ? i + 2 : i + 1]]
    indices[i + 2] = remap[mesh.triangles[flip ? i + 1 : i + 2]]
  }
  return { positions: Float32Array.from(positions), indices }
}

export async function read3mf(data: ArrayBuffer): Promise<Project> {
  const zip = await JSZip.loadAsync(data)
  const readText = async (path: string) => {
    const file = zip.file(path.replace(/^\//, ""))
    return file ? file.async("string") : null
  }

  const rels = (await readText("_rels/.rels")) ?? ""
  const mainPath =
    /Target="([^"]+)"[^>]*Type="[^"]*3dmodel"/.exec(rels)?.[1] ??
    /Type="[^"]*3dmodel"[^>]*Target="([^"]+)"/.exec(rels)?.[1] ??
    "3D/3dmodel.model"

  const models = new Map<string, ModelFile>()
  const loadModel = async (path: string) => {
    const key = path.replace(/^\//, "")
    let model = models.get(key)
    if (!model) {
      const xml = await readText(key)
      if (!xml) throw new Error(`Arquivo interno não encontrado: ${key}`)
      model = parseModel(xml)
      models.set(key, model)
    }
    return model
  }

  const main = await loadModel(mainPath)
  const settings = parseExtruders(
    (await readText("Metadata/model_settings.config")) ??
      (await readText("Metadata/Slic3r_PE_model.config"))
  )
  const palette = parsePalette(
    await readText("Metadata/project_settings.config"),
    await readText("Metadata/Slic3r_PE.config")
  )

  const pieces: Piece[] = []
  const visit = async (
    modelPath: string,
    objectId: string,
    transform: Transform,
    objectKey: string,
    inherited: number
  ) => {
    const model = await loadModel(modelPath)
    const object = model.objects.get(objectId)
    if (!object) return
    if (object.mesh && object.mesh.triangles.length) {
      const partExtruder = settings.map.get(`part:${objectId}`)
      const { positions, indices } = bakeMesh(object.mesh, transform)
      pieces.push({
        id: `p${pieces.length + 1}`,
        name:
          settings.names.get(`part:${objectId}`) ??
          object.name ??
          settings.names.get(objectKey) ??
          `Objeto ${pieces.length + 1}`,
        positions,
        indices,
        paint: object.mesh.paint,
        baseExtruder: partExtruder ?? inherited,
      })
    }
    for (const c of object.components) {
      await visit(c.path ?? modelPath, c.objectId, compose(c.transform, transform), objectKey, inherited)
    }
  }

  for (const item of main.build) {
    const objectKey = `object:${item.objectId}`
    const extruder = settings.map.get(objectKey) ?? 1
    await visit(item.path ?? mainPath, item.objectId, item.transform, objectKey, extruder)
  }

  if (!pieces.length) throw new Error("Nenhuma malha encontrada no arquivo.")
  return { pieces, palette }
}
