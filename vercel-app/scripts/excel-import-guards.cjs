/* ExcelJS document import limits, applied before worksheet reconciliation. */
const MAX_MERGE_RANGES = 2048;
const MAX_MERGED_CELLS = 100_000;
const MAX_EXCEL_ROW = 1_048_576;
const MAX_EXCEL_COLUMN = 16_384;
const CELL_ADDRESS = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/;

function address(value) {
  const match = CELL_ADDRESS.exec(value);
  if (!match || match[0] !== value) return null;
  const row = Number(match[2]);
  let column = 0;
  for (const letter of match[1]) column = column * 26 + letter.charCodeAt(0) - 64;
  return row <= MAX_EXCEL_ROW && column <= MAX_EXCEL_COLUMN ? { row, column } : null;
}

function checkWorksheetMerges(worksheets) {
  let count = 0;
  let area = 0;
  for (const worksheet of worksheets) {
    const ranges = worksheet.mergeCells ?? [];
    count += ranges.length;
    // ExcelJS also compares each merge with existing ranges for overlap.
    if (count > MAX_MERGE_RANGES) throw new Error('XLSX merge range limit exceeded');
    for (const ref of ranges) {
      if (typeof ref !== 'string' || ref.length > 21) throw new Error('Invalid XLSX merge range');
      const [start, end = start, extra] = ref.split(':');
      const first = address(start);
      const last = address(end);
      if (!first || !last || extra !== undefined || last.row < first.row || last.column < first.column) {
        throw new Error('Invalid XLSX merge range');
      }
      area += (last.row - first.row + 1) * (last.column - first.column + 1);
      if (area > MAX_MERGED_CELLS) throw new Error('XLSX merged cell limit exceeded');
    }
  }
}

module.exports = { checkWorksheetMerges };
