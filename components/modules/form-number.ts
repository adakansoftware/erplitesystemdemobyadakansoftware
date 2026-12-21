const limits = { 0: 2_147_483_647, 2: 9_999_999_999_999.99, 3: 999_999_999_999.999 }

// Accept Turkish decimal commas and decimal points, without rounding the user's input.
export function parseDecimal(value: string, scale: 0 | 2 | 3) {
  const normalized = value.trim().replace(',', '.')
  const match = /^-?\d+(?:\.(\d+))?$/.exec(normalized)
  if (!match || (match[1]?.length ?? 0) > scale) return NaN
  const number = Number(normalized)
  return Math.abs(number) <= limits[scale] ? number : NaN
}
