import { invoiceTotals, type Invoice } from './invoices'

export function invoiceSeries(invoices: Invoice[], months: number) {
  const sales = invoices.filter(({ status }) => ['sent', 'paid', 'overdue'].includes(status))
  const latest = sales.reduce((last, row) => row.issueDate > last ? row.issueDate : last, '')
  if (!latest) return null

  const [year, month] = latest.split('-').map(Number)
  const series = Array.from({ length: months }, (_, i) => {
    const date = new Date(Date.UTC(year, month - months + i, 1))
    return {
      key: date.toISOString().slice(0, 7),
      label: date.toLocaleDateString('tr-TR', { month: 'short', timeZone: 'UTC' }),
      year: date.getUTCFullYear(),
      total: 0,
      paid: 0,
    }
  })
  const amounts = { paid: 0, sent: 0, overdue: 0 }
  for (const invoice of sales) {
    const point = series.find((row) => row.key === invoice.issueDate.slice(0, 7))
    if (!point || invoice.status === 'draft' || invoice.status === 'cancelled') continue
    const amount = Math.round(invoiceTotals(invoice.lines).total * 100) / 100
    point.total += amount
    if (invoice.status === 'paid') point.paid += amount
    amounts[invoice.status] += amount
  }
  return { series, amounts, total: amounts.paid + amounts.sent + amounts.overdue }
}
