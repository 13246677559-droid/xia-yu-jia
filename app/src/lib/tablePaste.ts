import type { TableMerge } from "../types";
import { clampHeaderMerges, normalizeMerges } from "./tableModel";

function walk(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const element = node as HTMLElement;
  const tag = element.tagName.toLowerCase();
  if (["style", "script", "head", "meta", "link"].includes(tag)) return "";
  const inner = Array.from(element.childNodes).map(walk).join("");
  if (tag === "br") return " ";
  if (tag === "p" || tag === "div" || tag === "li") return `${inner} `;
  if (tag === "td" || tag === "th") return `${inner}\t`;
  if (tag === "tr") return `${inner}\n`;
  const bold =
    tag === "strong" ||
    tag === "b" ||
    element.style.fontWeight === "bold" ||
    Number(element.style.fontWeight) >= 600;
  const italic =
    tag === "em" ||
    tag === "i" ||
    element.style.fontStyle === "italic";
  const underline =
    tag === "u" ||
    element.style.textDecoration.includes("underline");
  if (underline) return inner ? `__${inner}__` : "";
  if (italic) return inner ? `//${inner}//` : "";
  if (bold) return inner ? `**${inner}**` : "";
  return inner;
}

function cellText(cell: HTMLTableCellElement): string {
  return Array.from(cell.childNodes)
    .map(walk)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

function positiveSpan(value: string | null): number {
  const parsed = Number.parseInt(value ?? "1", 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 1000) : 1;
}

export interface PastedTable {
  header: string[];
  rows: string[][];
  merges: TableMerge[];
}

interface PastedCell {
  text: string;
  rowSpan: number;
  colSpan: number;
}

export function buildPastedTable(sourceRows: PastedCell[][]): PastedTable | null {
  if (!sourceRows.length) return null;
  const grid: string[][] = [];
  const covered: boolean[][] = [];
  const merges: TableMerge[] = [];
  const ensure = (row: number, column: number) => {
    while (grid.length <= row) {
      grid.push([]);
      covered.push([]);
    }
    while (grid[row].length <= column) {
      grid[row].push("");
      covered[row].push(false);
    }
  };
  for (let rowIndex = 0; rowIndex < sourceRows.length; rowIndex += 1) {
    ensure(rowIndex, 0);
    let column = 0;
    for (const cell of sourceRows[rowIndex]) {
      while (covered[rowIndex]?.[column]) column += 1;
      const rowSpan = Math.max(1, Math.trunc(cell.rowSpan));
      const colSpan = Math.max(1, Math.trunc(cell.colSpan));
      ensure(rowIndex + rowSpan - 1, column + colSpan - 1);
      grid[rowIndex][column] = cell.text;
      for (let r = rowIndex; r < rowIndex + rowSpan; r += 1) {
        for (let c = column; c < column + colSpan; c += 1) {
          ensure(r, c);
          covered[r][c] = true;
        }
      }
      if (rowSpan > 1 || colSpan > 1) {
        merges.push({ row: rowIndex, column, rowSpan, colSpan });
      }
      column += colSpan;
    }
  }
  const width = Math.max(0, ...grid.map((row) => row.length));
  if (!width) return null;
  const padded = grid.map((row) => [
    ...row,
    ...Array(width - row.length).fill(""),
  ]);
  const header = padded[0] ?? [];
  const body = padded.slice(1);
  if (body.length === 0) body.push(Array(header.length).fill(""));
  const combined = [header, ...body];
  return {
    header,
    rows: body,
    merges: clampHeaderMerges(
      combined,
      normalizeMerges(combined, merges),
    ),
  };
}

export function extractHtmlTable(html: string): PastedTable | null {
  if (!html.toLowerCase().includes("<table")) return null;
  const document = new DOMParser().parseFromString(html, "text/html");
  const table = document.querySelector("table");
  if (!table) return null;
  const sourceRows = Array.from(table.rows).map((row) =>
    Array.from(row.cells).map((cell) => ({
      text: cellText(cell),
      rowSpan: positiveSpan(cell.getAttribute("rowspan")),
      colSpan: positiveSpan(cell.getAttribute("colspan")),
    })),
  );
  return buildPastedTable(sourceRows);
}

export function parseTsvTable(text: string): PastedTable | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/\r\n?/g, "\n");
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += character;
      }
      continue;
    }
    if (character === '"' && cell.length === 0) {
      quoted = true;
    } else if (character === "\t") {
      row.push(cell);
      cell = "";
    } else if (character === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  row.push(cell);
  rows.push(row);
  while (rows.length && rows[rows.length - 1].every((item) => !item.trim())) {
    rows.pop();
  }
  if (!rows.length) return null;
  let width = Math.max(...rows.map((item) => item.length));
  while (width > 0 && rows.every((item) => !(item[width - 1] ?? "").trim())) {
    width -= 1;
  }
  if (width < 2 && rows.length < 2) return null;
  const normalized = rows.map((item) => [
    ...item.slice(0, width),
    ...Array(Math.max(0, width - item.length)).fill(""),
  ]);
  const header = normalized[0] ?? [];
  const body = normalized.slice(1);
  if (body.length === 0) body.push(Array(header.length).fill(""));
  return { header, rows: body, merges: [] };
}

export function parsePastedTable(
  html: string,
  text: string,
): PastedTable | null {
  return extractHtmlTable(html) ?? parseTsvTable(text);
}
