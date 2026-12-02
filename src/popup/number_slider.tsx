import React, { useEffect, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import Slider from '@mui/material/Slider'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'

type NumberSliderProps = {
  label: string
  value: number
  min: number
  max: number
  step?: number
  disabled?: boolean
  suffix?: string
  decimals?: number
  onChange: (value: number) => void
}

export function parseSliderValue(draft: string, min: number, max: number, step: number): number | null {
  const parsed = draft.trim() === '' ? NaN : Number(draft)
  if (!Number.isFinite(parsed)) {
    return null
  }
  const clamped = Math.max(min, Math.min(max, parsed))
  const precision = (String(step).split('.')[1] || '').length
  const rounded = Number((min + Math.round((clamped - min) / step + 1e-9) * step).toFixed(precision))
  return Math.max(min, Math.min(max, rounded))
}

export default function NumberSlider({ label, value, min, max, step = 1, disabled = false, suffix = '', decimals = 1, onChange }: NumberSliderProps): JSX.Element {
  const [draft, setDraft] = useState(String(value))
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) {
      setDraft(String(value))
    }
  }, [value])

  const commit = (): void => {
    editing.current = false
    const next = parseSliderValue(draft, min, max, step)
    if (next === null) {
      setDraft(String(value))
      return
    }
    setDraft(String(next))
    onChange(next)
  }

  return <>
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
      <Typography variant="body2">{label}: {value.toFixed(decimals)}{suffix}</Typography>
      <TextField
        type="number"
        size="small"
        disabled={disabled}
        value={draft}
        onFocus={() => { editing.current = true }}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.querySelector('input')?.blur()
          }
        }}
        inputProps={{ min, max, step, 'aria-label': `${label} value` }}
        sx={{ width: 88 }}
      />
    </Box>
    <Slider
      value={value}
      disabled={disabled}
      min={min}
      max={max}
      step={step}
      aria-label={label}
      valueLabelDisplay="auto"
      onChange={(_, newValue) => onChange(newValue as number)}
    />
  </>
}
