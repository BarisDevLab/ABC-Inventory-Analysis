import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { readInventoryFile } from '../src/io/read-file';

const require = createRequire(import.meta.url);
const { checkWorksheetMerges } = require('../scripts/excel-import-guards.cjs') as {
  checkWorksheetMerges(worksheets: { mergeCells?: string[] }[]): void;
};

describe('ExcelJS import defenses', () => {
  it('validates geometry without allocating worksheet cells', () => {
    expect(() => checkWorksheetMerges([{}, { mergeCells: ['A1:B2', 'XFC1048576:XFD1048576'] }])).not.toThrow();
    for (const ref of ['A1:', 'A1:B2:C3', 'B2:A1', 'XFE1:XFE2', 'A1048577:B1048577']) {
      expect(() => checkWorksheetMerges([{ mergeCells: [ref] }])).toThrow('Invalid XLSX merge range');
    }
  });

  it('bounds total work across sheets, including when individual ranges fit', () => {
    expect(() => checkWorksheetMerges([{ mergeCells: ['A1:B50000'] }])).not.toThrow();
    expect(() => checkWorksheetMerges([{ mergeCells: ['A1:B50000'] }, { mergeCells: ['A1:B1'] }]))
      .toThrow('XLSX merged cell limit exceeded');
    expect(() => checkWorksheetMerges([
      { mergeCells: Array(1024).fill('A1:B1') },
      { mergeCells: Array(1025).fill('A1:B1') },
    ])).toThrow('XLSX merge range limit exceeded');
  });

  it('imports and round-trips normal merges and extended conditional formatting', async () => {
    const excel = new ExcelJS.Workbook();
    const sheet = excel.addWorksheet('Sentetik');
    sheet.addRows([['Ürün', 'Yıllık Tüketim', 'Birim Fiyat (TL)'], ['Sentetik parça', 2, 3]]);
    sheet.mergeCells('E1:F1');
    sheet.addConditionalFormatting({
      ref: 'B2',
      rules: [{ type: 'dataBar', priority: 1, gradient: false, cfvo: [{ type: 'min' }, { type: 'max' }] }],
    });
    const bytes = new Uint8Array(await excel.xlsx.writeBuffer());
    const prototypes = [Object.prototype, Array.prototype, Function.prototype];
    const before = prototypes.map(prototype => Object.getOwnPropertyDescriptors(prototype));
    const parsed = new ExcelJS.Workbook();
    await parsed.xlsx.load(bytes.buffer);
    expect(parsed.getWorksheet('Sentetik')?.hasMerges).toBe(true);
    expect(parsed.getWorksheet('Sentetik')).toMatchObject({
      conditionalFormattings: [{ rules: [{ type: 'dataBar', gradient: false }] }],
    });
    expect((await readInventoryFile(bytes, 'sentetik.xlsx')).rows).toEqual([['Sentetik parça', 2, 3]]);
    assert.deepEqual(prototypes.map(prototype => Object.getOwnPropertyDescriptors(prototype)), before);
  });
});
