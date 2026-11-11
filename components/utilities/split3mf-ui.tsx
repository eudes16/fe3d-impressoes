"use client"

import { Box, Button, HStack, Input, SimpleGrid, Slider, Stack, Switch, Text } from "@chakra-ui/react"

/** Rótulo + campo numérico com unidade + slider (como no split3mf). */
export function ParamField({
  label,
  unit,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string
  unit: string
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
}) {
  const clamp = (v: number) => Math.min(max, Math.max(min, v))
  return (
    <Stack gap="1.5">
      <HStack justify="space-between" gap="3">
        <Text textStyle="sm">{label}</Text>
        <HStack gap="1.5" flexShrink="0">
          <Text textStyle="xs" color="fg.muted">
            [{unit}]
          </Text>
          <Input
            size="xs"
            w="16"
            type="number"
            step={step}
            value={value}
            onChange={(e) => {
              const v = Number(e.target.value)
              if (Number.isFinite(v)) onChange(clamp(v))
            }}
          />
        </HStack>
      </HStack>
      <Slider.Root size="sm" min={min} max={max} step={step} value={[value]} onValueChange={(e) => onChange(e.value[0])}>
        <Slider.Control>
          <Slider.Track>
            <Slider.Range />
          </Slider.Track>
          <Slider.Thumbs />
        </Slider.Control>
      </Slider.Root>
    </Stack>
  )
}

/** Card de opção com desenho, como os do split3mf. */
export function OptionCard({
  selected,
  label,
  onClick,
  children,
  corner,
}: {
  selected: boolean
  label: string
  onClick: () => void
  children?: React.ReactNode
  corner?: React.ReactNode
}) {
  return (
    <Box
      as="button"
      position="relative"
      onClick={onClick}
      aria-pressed={selected}
      borderWidth="2px"
      borderColor={selected ? "colorPalette.solid" : "border"}
      colorPalette="brand"
      bg={selected ? "colorPalette.subtle" : "bg.subtle"}
      rounded="l2"
      px="2"
      pt="1.5"
      pb="2"
      display="flex"
      flexDirection="column"
      alignItems="center"
      gap="1"
      cursor="pointer"
      _hover={{ borderColor: selected ? "colorPalette.solid" : "border.emphasized" }}
    >
      <Text textStyle="xs" fontWeight="semibold" textAlign="center">
        {label}
      </Text>
      {children ? <Box color="fg">{children}</Box> : null}
      {corner ? (
        <Box position="absolute" right="1" bottom="1">
          {corner}
        </Box>
      ) : null}
    </Box>
  )
}

export function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Stack gap="3">
      <HStack justify="space-between">
        <Text fontWeight="semibold" textStyle="sm">
          {title}
        </Text>
        {action}
      </HStack>
      {children}
    </Stack>
  )
}

export function Swatch({ color, size = "3.5" }: { color: string; size?: string }) {
  return <Box w={size} h={size} rounded="full" bg={color} borderWidth="1px" borderColor="border.emphasized" flexShrink="0" />
}

/** Grupo de botões em que só um fica ativo. */
export function Choice<T extends string>({
  value,
  options,
  onChange,
  columns,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  columns?: number
}) {
  return (
    <SimpleGrid columns={columns ?? options.length} gap="1.5">
      {options.map((o) => (
        <Button key={o.value} size="xs" variant={value === o.value ? "solid" : "outline"} onClick={() => onChange(o.value)}>
          {o.label}
        </Button>
      ))}
    </SimpleGrid>
  )
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <Switch.Root checked={checked} onCheckedChange={(e) => onChange(e.checked)} display="flex" justifyContent="space-between">
      <Switch.Label textStyle="sm">{label}</Switch.Label>
      <Switch.HiddenInput />
      <Switch.Control>
        <Switch.Thumb />
      </Switch.Control>
    </Switch.Root>
  )
}

export function Hint({ children }: { children: React.ReactNode }) {
  return (
    <Text textStyle="xs" color="fg.muted">
      {children}
    </Text>
  )
}

/** Caixa com borda para agrupar os parâmetros de uma opção. */
export function Group({ children, gap = "4" }: { children: React.ReactNode; gap?: string }) {
  return (
    <Stack gap={gap} borderWidth="1px" rounded="l2" p="3">
      {children}
    </Stack>
  )
}
