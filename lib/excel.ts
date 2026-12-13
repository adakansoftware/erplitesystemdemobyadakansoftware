import { columns, productImport } from './product-import'

export type Sheet = { title: string; headers: string[]; rows: (string | number)[][] }
export async function makeWorkbook(sheets: Sheet[]) {
  const { Workbook } = (await import('exceljs')).default
  const book = new Workbook()
  for (const { title, headers, rows } of sheets) {
    const sheet = book.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.addRow(headers)
    sheet.addRows(rows)
    sheet.autoFilter = { from: {row:1,column:1}, to:{row:1,column:headers.length} }
    headers.forEach((text,i) => {
      const col = sheet.getColumn(i+1)
      col.width = Math.min(48, Math.max(15, text.length + 6, ...rows.slice(0,200).map(row => String(row[i]).length + 3)))
      if (['SKU','Barkod'].includes(text)) col.numFmt = '@'
      if (/Maliyet|fiyat|Tutar|Toplam|tutar|KDV \(₺\)/.test(text)) col.numFmt = '#,##0.00'
    })
    sheet.getRow(1).height = 24
    sheet.getRow(1).eachCell(cell => {
      cell.font = { bold:true, color:{argb:'FFFFFFFF'} }
      cell.fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FF08685F'} }
      cell.alignment = {vertical:'middle'}
    })
  }
  return book.xlsx.writeBuffer()
}

export async function downloadExcel(name: string, sheets: Sheet[]) {
  const blob = new Blob([new Uint8Array(await makeWorkbook(sheets))], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name + '.xlsx'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

export async function readCatalog(buffer: ArrayBuffer) {
  if (buffer.byteLength > 3_000_000) throw new Error('Dosya en fazla 3 MB olabilir.')
  const { Workbook } = (await import('exceljs')).default
  const book = new Workbook()
  try { await book.xlsx.load(buffer) } catch { throw new Error('Excel dosyası açılamadı.') }
  const sheet = book.worksheets[0]
  if (!sheet || columns.some((title,i) => sheet.getCell(1,i+1).text.trim() !== title)) throw new Error('Başlıklar şablonla eşleşmiyor.')
  if (sheet.rowCount > 501) throw new Error('Tek dosyada en fazla 500 ürün ekleyin.')
  const rows: unknown[] = []
  sheet.eachRow((row,n) => {
    if (n === 1) return
    const values = columns.map((_,i) => {
      const value = row.getCell(i+1).value ?? ''
      if (typeof value !== 'string' && typeof value !== 'number') throw new Error('Satır ' + n + ' için formülsüz değer girin.')
      return value
    })
    const [sku,name,barcode,unit,costPrice,salePrice,taxRate,reorderPoint,brand] = values
    if (typeof barcode === 'number') throw new Error('Satır ' + n + ' barkodunu metin biçiminde girin.')
    rows.push({sku:String(sku),name,barcode,unit,costPrice,salePrice,taxRate,reorderPoint,brand})
  })
  const result = productImport.safeParse(rows)
  if (!result.success) {
    const [i,k] = result.error.issues[0].path
    throw new Error(typeof i === 'number' ? 'Satır ' + (i+2) + ' geçersiz veya tekrarlı (' + String(k) + ').' : 'Ürün satırı bulunamadı.')
  }
  return result.data
}
