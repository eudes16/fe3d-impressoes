"use client"

import { useId } from "react"

import type { CapMethod } from "@/lib/split3mf/caps"
import type { ConnectorShape } from "@/lib/split3mf/split"

/** Hachura do lado "corpo" nos ícones. */
function Hatch({ id }: { id: string }) {
  return (
    <defs>
      <pattern id={id} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="5" stroke="currentColor" strokeWidth="1.6" />
      </pattern>
    </defs>
  )
}

/** Desenho de cada método de tampa (perfil do corte). */
export function CapIcon({ method }: { method: CapMethod }) {
  const id = useId()
  const shape =
    method === "patch"
      ? "M10 42 L10 32 L44 8 L50 8 L50 42 Z"
      : method === "interlock"
        ? "M10 42 L10 32 L40 8 L46 8 L46 18 L54 24 L46 30 L46 42 Z"
        : "M8 42 L8 18 L56 18 L56 42 Z"
  return (
    <svg viewBox="0 0 64 48" width="64" height="48" aria-hidden>
      <Hatch id={id} />
      <path d={shape} fill={`url(#${id})`} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      {method === "shell" ? (
        <path d="M8 12 L56 12 L56 18 L8 18 Z" fill="none" stroke="currentColor" strokeWidth="2" />
      ) : (
        <line x1="4" y1="42" x2="60" y2="42" stroke="currentColor" strokeWidth="2" />
      )}
    </svg>
  )
}

/** Desenho de cada conector: corpo hachurado à esquerda, peça à direita. */
export function ConnectorIcon({ shape }: { shape: ConnectorShape }) {
  const id = useId()
  const plug =
    shape === "triangle"
      ? "M30 11 L45 20 L30 29"
      : shape === "cylinder"
        ? "M30 13 L38 13 A7 7 0 0 1 38 27 L30 27"
        : shape === "box"
          ? "M30 12 L42 12 L42 28 L30 28"
          : null
  return (
    <svg viewBox="0 0 64 40" width="64" height="40" aria-hidden>
      <Hatch id={id} />
      <rect x="8" y="4" width="22" height="32" fill={`url(#${id})`} stroke="currentColor" strokeWidth="2" />
      <rect x="30" y="4" width="26" height="32" fill="none" stroke="currentColor" strokeWidth="2" />
      {plug ? <path d={plug} fill={`url(#${id})`} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /> : null}
    </svg>
  )
}
