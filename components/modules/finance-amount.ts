import { parseDecimal } from './form-number'

export function parseFinanceAmount(value: string) {
  const input = value.trim()
  const grouped = /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d{1,2})?$/.test(input)
  const amount = parseDecimal(grouped ? input.replaceAll('.', '') : input, 2)
  return amount > 0 ? amount : NaN
}
