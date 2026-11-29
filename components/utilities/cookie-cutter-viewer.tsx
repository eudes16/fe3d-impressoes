"use client"

import { useEffect, useMemo } from "react"
import { Canvas } from "@react-three/fiber"
import { Bounds, OrbitControls } from "@react-three/drei"
import * as THREE from "three"

import type { MeshData } from "@/lib/cookie-cutter/build"

export type ViewerPart = { mesh: MeshData | null; color: string }

function useGeometry(mesh: MeshData | null) {
  const geometry = useMemo(() => {
    if (!mesh) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3))
    g.setIndex(new THREE.BufferAttribute(mesh.indices, 1))
    // Normais por face: as bordas ficam nítidas.
    const flat = g.toNonIndexed()
    flat.computeVertexNormals()
    g.dispose()
    return flat
  }, [mesh])
  useEffect(() => () => geometry?.dispose(), [geometry])
  return geometry
}

function Part({ mesh, color }: ViewerPart) {
  const geometry = useGeometry(mesh)
  if (!geometry) return null
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial color={color} roughness={0.55} metalness={0.05} />
    </mesh>
  )
}

/** Prévia 3D de peças na mesa de impressão (Z para cima). */
export function PartsViewer({ parts }: { parts: ViewerPart[] }) {
  // Reenquadra só quando o conjunto muda de tamanho de forma relevante.
  const fitKey = useMemo(() => {
    const box = new THREE.Box3()
    const v = new THREE.Vector3()
    for (const { mesh } of parts) {
      if (!mesh) continue
      const p = mesh.positions
      for (let i = 0; i < p.length; i += 3) box.expandByPoint(v.set(p[i], p[i + 1], p[i + 2]))
    }
    if (box.isEmpty()) return "empty"
    const s = box.getSize(v)
    const step = Math.max(2, Math.max(s.x, s.y, s.z) / 8)
    return [s.x, s.y, s.z].map((n) => Math.round(n / step)).join("-")
  }, [parts])

  return (
    <Canvas camera={{ fov: 35, position: [0, -160, 140], up: [0, 0, 1] }} dpr={[1, 2]}>
      <color attach="background" args={["#1d2027"]} />
      <hemisphereLight args={["#ffffff", "#3a3f4b", 1.2]} />
      <directionalLight position={[60, -80, 140]} intensity={1.8} />
      <directionalLight position={[-80, 60, 40]} intensity={0.5} />
      <gridHelper args={[400, 80, "#4a4f5c", "#30343d"]} rotation={[Math.PI / 2, 0, 0]} />
      <Bounds key={fitKey} fit clip margin={1.15}>
        <group>
          {parts.map((p, i) => (
            <Part key={i} mesh={p.mesh} color={p.color} />
          ))}
        </group>
      </Bounds>
      <OrbitControls makeDefault />
    </Canvas>
  )
}

/** Cortador (laranja) e marcador (verde-água) lado a lado. */
export function CookieCutterViewer({
  cutter,
  marker,
}: {
  cutter: MeshData | null
  marker: MeshData | null
}) {
  const parts = useMemo(
    () => [
      { mesh: cutter, color: "#f29a40" },
      { mesh: marker, color: "#3fb8a8" },
    ],
    [cutter, marker]
  )
  return <PartsViewer parts={parts} />
}
