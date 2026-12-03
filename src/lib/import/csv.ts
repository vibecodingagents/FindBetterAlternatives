/**
 * RFC 4180 CSV parsing and writing. Records may contain quoted commas, quotes ("") and line breaks; each parsed
 * record carries the physical line it started on so error reports can point at the original file.
 */
export interface CsvRecord {
  line: number;
  cells: string[];
}

export class CsvError extends Error {}

export const MAX_BYTES = 1024 * 1024;

/** Strict UTF-8 decode (invalid byte sequences are rejected, not replaced) with BOM removal. */
export function decodeUtf8(bytes: Uint8Array): string {
  if (bytes.byteLength > MAX_BYTES) throw new CsvError("The file is larger than 1 MB. Split it into smaller files.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new CsvError("The file is not valid UTF-8. Export it from your spreadsheet as “CSV UTF-8”.");
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function parseCsv(text: string): CsvRecord[] {
  const out: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let line = 1;
  let startLine = 1;
  let inQuotes = false;
  let quotedCell = false;
  let i = 0;
  const endCell = () => {
    cells.push(cell);
    cell = "";
    quotedCell = false;
  };
  const endRecord = () => {
    endCell();
    // Skip completely blank lines.
    if (!(cells.length === 1 && cells[0] === "")) out.push({ line: startLine, cells });
    cells = [];
  };
  while (i < text.length) {
    const ch = text[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      if (ch === "\n") line++;
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      if (cell !== "" || quotedCell) throw new CsvError(`Line ${line}: unexpected quote inside an unquoted value.`);
      inQuotes = true;
      quotedCell = true;
      i++;
    } else if (ch === ",") {
      endCell();
      i++;
    } else if (ch === "\r" || ch === "\n") {
      endRecord();
      if (ch === "\r" && text[i + 1] === "\n") i++;
      i++;
      line++;
      startLine = line;
    } else {
      if (quotedCell) throw new CsvError(`Line ${line}: unexpected text after a closing quote.`);
      cell += ch;
      i++;
    }
  }
  if (inQuotes) throw new CsvError(`Line ${startLine}: a quoted value is never closed.`);
  if (cell !== "" || cells.length > 0 || quotedCell) endRecord();
  return out;
}

/** Spreadsheet formula injection guard for exported cells (OWASP CSV injection). */
function neutralize(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return (
    rows
      .map((r) =>
        r
          .map((v) => {
            const s = neutralize(v === null || v === undefined ? "" : String(v));
            return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          })
          .join(","),
      )
      .join("\r\n") + "\r\n"
  );
}
