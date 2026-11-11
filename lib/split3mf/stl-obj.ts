import JSZip from "jszip"

import { encodeState } from "@/lib/split3mf/paint"
import { FALLBACK_PALETTE, type Piece, type Project } from "@/lib/split3mf/read3mf"

/** Solda vértices de mesma posição (STL repete o vértice em cada triângulo). */
function weld(coords: ArrayLike<number>, tris: ArrayLike<number>) {
  const seen = new Map<string, number>()
  const positions: number[] = []
  const remap = new Uint32Array(coords.length / 3)
  for (let i = 0; i < remap.length; i++) {
    const x = coords[i * 3], y = coords[i * 3 + 1], z = coords[i * 3 + 2]
    const key = `${x},${y},${z}`
    let idx = seen.get(key)
    if (idx === undefined) {
      idx = positions.length / 3
      seen.set(key, idx)
      positions.push(x, y, z)
    }
    remap[i] = idx
  }
  const indices = new Uint32Array(tris.length)
  for (let i = 0; i < tris.length; i++) indices[i] = remap[tris[i]]
  return { positions: Float32Array.from(positions), indices }
}

function isBinaryStl(data: ArrayBuffer) {
  if (data.byteLength < 84) return false
  const count = new DataView(data).getUint32(80, true)
  // ASCII que por acaso começa com "solid" mas tem o tamanho exato do binário é binário.
  return 84 + count * 50 === data.byteLength
}

export function readStl(data: ArrayBuffer, name: string): Project {
  let coords: Float32Array
  if (isBinaryStl(data)) {
    const view = new DataView(data)
    const count = view.getUint32(80, true)
    coords = new Float32Array(count * 9)
    for (let t = 0; t < count; t++) {
      const o = 84 + t * 50 + 12
      for (let k = 0; k < 9; k++) coords[t * 9 + k] = view.getFloat32(o + k * 4, true)
    }
  } else {
    const text = new TextDecoder().decode(data)
    const values: number[] = []
    const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g
    for (let m; (m = re.exec(text)); ) values.push(Number(m[1]), Number(m[2]), Number(m[3]))
    coords = Float32Array.from(values.slice(0, values.length - (values.length % 9)))
  }
  if (!coords.length) throw new Error("O STL não tem triângulos.")
  const tris = Uint32Array.from({ length: coords.length / 3 }, (_, i) => i)
  const { positions, indices } = weld(coords, tris)
  return {
    pieces: [{ id: "p1", name, positions, indices, paint: new Array(indices.length / 3).fill(null), baseExtruder: 1 }],
    palette: FALLBACK_PALETTE.slice(0, 4),
  }
}

/**
 * OBJ: cada material (`usemtl`) vira um filamento, e cores por vértice
 * (`v x y z r g b`) também — a cor do triângulo é a média dos três vértices,
 * agrupada nas cores mais frequentes.
 */
export function readObj(data: ArrayBuffer, name: string): Project {
  const text = new TextDecoder().decode(data)
  const coords: number[] = []
  const colors: number[] = []
  const tris: number[] = []
  const triGroup: number[] = []
  const triColor: number[] = []
  const groups = new Map<string, number>()
  let group = 0
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith("v ")) {
      const p = line.slice(2).trim().split(/\s+/).map(Number)
      coords.push(p[0], p[1], p[2])
      colors.push(p.length >= 6 ? p[3] : NaN, p.length >= 6 ? p[4] : NaN, p.length >= 6 ? p[5] : NaN)
    } else if (line.startsWith("usemtl")) {
      const key = line.slice(6).trim()
      if (!groups.has(key)) groups.set(key, groups.size)
      group = groups.get(key)!
    } else if (line.startsWith("f ")) {
      const vs = line
        .slice(2)
        .trim()
        .split(/\s+/)
        .map((tok) => {
          const i = parseInt(tok.split("/")[0], 10)
          return i < 0 ? coords.length / 3 + i : i - 1
        })
      for (let k = 1; k + 1 < vs.length; k++) {
        tris.push(vs[0], vs[k], vs[k + 1])
        triGroup.push(group)
        const c = [0, 1, 2].map((ch) => (colors[vs[0] * 3 + ch] + colors[vs[k] * 3 + ch] + colors[vs[k + 1] * 3 + ch]) / 3)
        triColor.push(Number.isFinite(c[0]) ? (Math.round(c[0] * 7) << 6) | (Math.round(c[1] * 7) << 3) | Math.round(c[2] * 7) : -1)
      }
    }
  }
  if (!tris.length) throw new Error("O OBJ não tem faces.")
  const { positions, indices } = weld(coords, tris)
  const triCount = indices.length / 3

  let state: number[] = triGroup.map((g) => g + 1)
  let palette = FALLBACK_PALETTE.slice(0, Math.max(4, groups.size))
  if (triColor.some((c) => c >= 0)) {
    // Até 16 cores mais frequentes; as outras vão para a mais próxima.
    const freq = new Map<number, number>()
    for (const c of triColor) if (c >= 0) freq.set(c, (freq.get(c) ?? 0) + 1)
    const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([c]) => c)
    const rgb = (c: number) => [(c >> 6) & 7, (c >> 3) & 7, c & 7]
    const nearest = new Map<number, number>()
    const closest = (c: number) => {
      let idx = nearest.get(c)
      if (idx === undefined) {
        const [r, g, b] = rgb(c)
        let best = Infinity
        idx = 0
        top.forEach((t, i) => {
          const [tr, tg, tb] = rgb(t)
          const d = (r - tr) ** 2 + (g - tg) ** 2 + (b - tb) ** 2
          if (d < best) [best, idx] = [d, i]
        })
        nearest.set(c, idx)
      }
      return idx
    }
    state = triColor.map((c) => (c >= 0 ? closest(c) + 1 : 1))
    palette = top.map((c) => {
      const [r, g, b] = rgb(c).map((v) => Math.round((v / 7) * 255))
      return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`
    })
  }
  const paint = Array.from({ length: triCount }, (_, t) => (state[t] === 1 ? null : encodeState(state[t])))
  const piece: Piece = { id: "p1", name, positions, indices, paint, baseExtruder: 1 }
  return { pieces: [piece], palette }
}

function stlBytes(pieces: Piece[], offsets: number[][]) {
  const total = pieces.reduce((n, p) => n + p.indices.length / 3, 0)
  const buffer = new ArrayBuffer(84 + total * 50)
  const view = new DataView(buffer)
  new TextEncoder().encodeInto("FE3D-Split STL".padEnd(80, " "), new Uint8Array(buffer, 0, 80))
  view.setUint32(80, total, true)
  let o = 84
  pieces.forEach((piece, i) => {
    const { positions: P, indices: I } = piece
    const [ox, oy, oz] = offsets[i]
    for (let t = 0; t < I.length / 3; t++) {
      const v = [0, 1, 2].map((c) => [P[I[t * 3 + c] * 3] + ox, P[I[t * 3 + c] * 3 + 1] + oy, P[I[t * 3 + c] * 3 + 2] + oz])
      const u = [v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]]
      const w = [v[2][0] - v[0][0], v[2][1] - v[0][1], v[2][2] - v[0][2]]
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
      const len = Math.hypot(n[0], n[1], n[2]) || 1
      for (let k = 0; k < 3; k++) view.setFloat32(o + k * 4, n[k] / len, true)
      for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) view.setFloat32(o + 12 + c * 12 + k * 4, v[c][k], true)
      o += 50
    }
  })
  return new Uint8Array(buffer)
}

/**
 * STL não guarda cor: uma peça vira um .stl; várias viram um .zip com um .stl
 * por peça (cada uma é impressa no seu filamento).
 */
export async function writeStl(pieces: Piece[], offsets: number[][]): Promise<{ data: Uint8Array; zip: boolean }> {
  if (pieces.length === 1) return { data: stlBytes(pieces, offsets), zip: false }
  const zip = new JSZip()
  const used = new Map<string, number>()
  pieces.forEach((p, i) => {
    const base = (p.name || `peca-${i + 1}`).replace(/[\\/:*?"<>|]+/g, "-").trim() || `peca-${i + 1}`
    const n = (used.get(base) ?? 0) + 1
    used.set(base, n)
    zip.file(`${n > 1 ? `${base} (${n})` : base}.stl`, stlBytes([p], [offsets[i]]))
  })
  const data = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } })
  return { data, zip: true }
}
