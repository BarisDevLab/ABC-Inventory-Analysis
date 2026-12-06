import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { readInventoryFile } from '../src/io/read-file';

const require = createRequire(import.meta.url);
const { checkWorksheetMerges, guardWorksheetNode, guardWorkbookNode, checkDefinedNames } = require('../scripts/excel-import-guards.cjs') as {
  guardWorksheetNode(node: {name: string; attributes: Record<string, string>}, budget: Record<string, number>): void;
  guardWorkbookNode(node: {name: string; attributes: Record<string, string>}, budget: Record<string, number>): void;
  checkDefinedNames(names: { ranges: string[] }[]): void;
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

  it('checks numeric XML metadata without constructing rows or columns', () => {
    const budget = {};
    expect(() => guardWorksheetNode({ name: 'col', attributes: {min: '1', max: '16384'} }, budget)).not.toThrow();
    expect(() => guardWorksheetNode({ name: 'row', attributes: {r: '1048577'} }, budget)).toThrow();
    expect(() => guardWorkbookNode({ name: 'sheet', attributes: {sheetId: '65536'} }, budget)).toThrow();
    expect(() => guardWorksheetNode({ name: 'c', attributes: {r: 'XFE1'} }, budget)).toThrow();
  });

  it('bounds workbook-wide metadata expansion using coordinates only', () => {
    const budget = {};
    const rule = {name: 'dataValidation', attributes: {sqref: 'B2:B50001'}};
    guardWorksheetNode(rule, budget);
    guardWorksheetNode(rule, budget);
    expect(() => guardWorksheetNode({name: 'dataValidation', attributes: {sqref: 'B2'}}, budget)).toThrow();
    expect(() => checkDefinedNames([{ ranges: ["'Sheet A'!$A$1:$B$2"] }])).not.toThrow();
    expect(() => checkDefinedNames([{ ranges: ['Sheet1!A1:B50000','Sheet2!A1'] }])).toThrow();
  });

  it('imports and round-trips normal merges and extended conditional formatting', async () => {
    const excel = new ExcelJS.Workbook();
    const sheet = excel.addWorksheet('Sentetik');
    sheet.addRows([['Ürün', 'Yıllık Tüketim', 'Birim Fiyat (TL)'], ['Sentetik parça', 2, 3]]);
    sheet.mergeCells('E1:F1');
    sheet.getColumn(2).width = 20;
    sheet.getCell('B2').dataValidation = {type: 'whole', operator: 'greaterThan', formulae: [0]};
    excel.definedNames.add('Sentetik!B2', 'Quantity');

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
    expect(parsed.getWorksheet('Sentetik')?.getColumn(2).width).toBe(20);
    expect(parsed.getWorksheet('Sentetik')?.getCell('B2').dataValidation.formulae).toEqual([0]);
    expect(parsed.definedNames.getRanges('Quantity').ranges).toContain('Sentetik!$B$2');
    expect(parsed.getWorksheet('Sentetik')).toMatchObject({
      conditionalFormattings: [{ rules: [{ type: 'dataBar', gradient: false }] }],
    });
    expect((await readInventoryFile(bytes, 'sentetik.xlsx')).rows).toEqual([['Sentetik parça', 2, 3]]);
    assert.deepEqual(prototypes.map(prototype => Object.getOwnPropertyDescriptors(prototype)), before);
  });
});
