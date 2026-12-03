import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import Papa from 'papaparse';

export interface RawSheetRow {
  rowNumber: number; // 1-based row number as the user sees it in the sheet
  name: string;
  email: string;
  mobile: string;
}

// Header aliases (compared after lower-casing and removing non-letters).
const HEADER_ALIASES: Record<'name' | 'email' | 'mobile', string[]> = {
  name: ['name', 'fullname', 'studentname', 'participantname', 'candidatename'],
  email: ['email', 'emailid', 'mail', 'mailid', 'emailaddress', 'gmail'],
  mobile: ['mobile', 'mobileno', 'mobilenumber', 'phone', 'phoneno', 'phonenumber', 'contact', 'contactno', 'contactnumber', 'whatsapp', 'whatsappnumber', 'cell'],
};

function headerKey(h: unknown): string {
  return String(h ?? '').toLowerCase().replace(/[^a-z]/g, '');
}

function mapHeaders(headers: unknown[]): { name: number; email: number; mobile: number } {
  const keys = headers.map(headerKey);
  const find = (field: keyof typeof HEADER_ALIASES) => keys.findIndex((k) => HEADER_ALIASES[field].includes(k));
  const idx = { name: find('name'), email: find('email'), mobile: find('mobile') };
  const missing = (['name', 'email'] as const).filter((f) => idx[f] === -1);
  if (missing.length) {
    throw new BadRequestException(
      `Could not find column(s): ${missing.join(', ')}. The first row must contain headers such as "Name", "Email", "Mobile".`,
    );
  }
  return idx;
}

/** Converts an ExcelJS cell value (which may be a rich object) into plain text. */
function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === 'string' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if ('text' in v && v.text !== undefined) return typeof v.text === 'string' ? v.text : cellText(v.text as any);
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('hyperlink' in v) return String((v as any).hyperlink).replace(/^mailto:/i, '');
  }
  return String(v);
}

async function parseXlsx(buffer: Buffer): Promise<RawSheetRow[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as any);
  } catch {
    throw new BadRequestException('Could not read the Excel file. Save it as .xlsx or .csv and try again.');
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new BadRequestException('The workbook has no sheets.');

  // First non-empty row is the header row.
  let headerRowNumber = 0;
  let headers: unknown[] = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (headerRowNumber) return;
    headerRowNumber = n;
    headers = (row.values as ExcelJS.CellValue[]).slice(1).map(cellText);
  });
  if (!headerRowNumber) return [];
  const idx = mapHeaders(headers);

  const rows: RawSheetRow[] = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n <= headerRowNumber) return;
    const get = (i: number) => (i < 0 ? '' : cellText(row.getCell(i + 1).value));
    rows.push({ rowNumber: n, name: get(idx.name), email: get(idx.email), mobile: get(idx.mobile) });
  });
  return rows;
}

function parseCsv(buffer: Buffer): RawSheetRow[] {
  const text = buffer.toString('utf8').replace(/^﻿/, '');
  const result = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  const data = result.data;
  if (!data.length) return [];
  const idx = mapHeaders(data[0]);
  return data.slice(1).map((cells, i) => ({
    rowNumber: i + 2,
    name: idx.name >= 0 ? (cells[idx.name] ?? '') : '',
    email: idx.email >= 0 ? (cells[idx.email] ?? '') : '',
    mobile: idx.mobile >= 0 ? (cells[idx.mobile] ?? '') : '',
  }));
}

export async function parseParticipantSheet(file: { originalname: string; buffer: Buffer }): Promise<RawSheetRow[]> {
  const name = file.originalname.toLowerCase();
  if (name.endsWith('.xlsx')) return parseXlsx(file.buffer);
  if (name.endsWith('.csv')) return parseCsv(file.buffer);
  if (name.endsWith('.xls')) {
    throw new BadRequestException('Old .xls files are not supported. In Excel use "Save As" → .xlsx, then upload again.');
  }
  throw new BadRequestException('Upload a .xlsx or .csv file.');
}
