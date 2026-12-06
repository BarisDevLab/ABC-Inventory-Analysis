/* Resource budgets for the ExcelJS browser document reader. */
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
      area += rangeArea(ref);
      if (area > MAX_MERGED_CELLS) throw new Error('XLSX merged cell limit exceeded');
    }
  }
}

function rangeArea(ref) {
  if (typeof ref !== 'string' || ref.length > 21) throw new Error('Invalid XLSX merge range');
  const [start, end = start, extra] = ref.split(':');
  const first = address(start);
  const last = address(end);
  if (!first || !last || extra !== undefined || last.row < first.row || last.column < first.column) {
    throw new Error('Invalid XLSX merge range');
  }
  return (last.row - first.row + 1) * (last.column - first.column + 1);
}

function boundedInteger(value, limit) {
  if (typeof value !== 'string' || value.length > 7 || !/^[1-9][0-9]*$/.test(value) ||
      Number(value) > limit) throw new Error('Invalid XLSX numeric coordinate');
  return Number(value);
}

function spend(budget, key, amount, limit) {
  const total = (budget[key] ?? 0) + amount;
  if (total > limit) throw new Error('XLSX document structure limit exceeded');
  budget[key] = total;
}

function guardWorksheetNode(node, budget) {
  const attributes = node.attributes;
  switch (node.name) {
    case 'row':
      if (attributes.r !== undefined) boundedInteger(attributes.r, MAX_EXCEL_ROW);
      spend(budget, 'rows', 1, 200_000);
      break;
    case 'c':
      if (attributes.r !== undefined && !address(attributes.r)) throw new Error('Invalid XLSX cell address');
      spend(budget, 'cells', 1, 1_000_000);
      break;
    case 'col': {
      const first = boundedInteger(attributes.min, MAX_EXCEL_COLUMN);
      const last = boundedInteger(attributes.max, MAX_EXCEL_COLUMN);
      if (last < first) throw new Error('Invalid XLSX column range');
      spend(budget, 'columns', last - first + 1, 100_000);
      break;
    }
    case 'dataValidation': {
      const refs = attributes.sqref;
      if (typeof refs !== 'string' || refs.length > 32_768) throw new Error('Invalid XLSX validation range');
      for (const ref of refs.trim().split(/\s+/u)) {
        spend(budget, 'validationCells', rangeArea(ref), 100_000);
      }
      break;
    }
  }
}

function guardWorkbookNode(node, budget) {
  if (node.name !== 'sheet') return;
  boundedInteger(node.attributes.sheetId, 65_535);
  spend(budget, 'sheets', 1, 256);
}

function checkDefinedNames(names) {
  let area = 0;
  for (const name of names ?? []) {
    for (const ref of name.ranges) {
      const cellRange = ref.slice(ref.lastIndexOf('!') + 1).replaceAll('$', '');
      area += rangeArea(cellRange);
      if (area > 100_000) throw new Error('XLSX defined name limit exceeded');
    }
  }
}

module.exports = { checkWorksheetMerges, guardWorksheetNode, guardWorkbookNode, checkDefinedNames };
