import type { TableMerge } from "../types";

export interface TableCellLayout {
  row: number;
  column: number;
  rowSpan: number;
  colSpan: number;
  text: string;
}

export interface TableRect {
  row: number;
  column: number;
  rowSpan: number;
  colSpan: number;
}

export interface TableState {
  rows: string[][];
  merges: TableMerge[];
}

export function tableGrid(header: string[], rows: string[][]): string[][] {
  return [header, ...rows];
}

export function splitTableGrid(grid: string[][]): {
  header: string[];
  rows: string[][];
} {
  return {
    header: grid[0] ?? [],
    rows: grid.slice(1),
  };
}

export function tableColumnCount(rows: string[][]): number {
  return rows.reduce((max, row) => Math.max(max, row.length), 0);
}

function displayWidth(text: string): number {
  let width = 0;
  for (const character of text.replace(/\s+/g, " ").trim()) {
    width += (character.codePointAt(0) ?? 0) >= 0x2e80 ? 2 : 1;
  }
  return width;
}

export function autoColumnWeights(
  rows: string[][],
  merges: TableMerge[] | undefined,
): number[] {
  const layout = layoutTable(rows, merges);
  const columns = layout[0]?.length ?? 0;
  if (!columns) return [];
  const weights = Array.from({ length: columns }, () => 10);
  for (const row of layout) {
    for (const cell of row) {
      if (!cell || cell.colSpan > 1) continue;
      weights[cell.column] = Math.max(
        weights[cell.column],
        Math.min(60, displayWidth(cell.text) + 6),
      );
    }
  }
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / Math.max(1, total));
}

export function normalizeColumnWeights(
  rows: string[][],
  merges: TableMerge[] | undefined,
  colWidths: number[] | undefined,
): number[] {
  const columns = tableColumnCount(padTableRows(rows));
  if (!columns) return [];
  if (
    Array.isArray(colWidths) &&
    colWidths.length === columns &&
    colWidths.every((value) => Number.isFinite(value) && value > 0)
  ) {
    const total = colWidths.reduce((sum, value) => sum + value, 0);
    if (total > 0) return colWidths.map((value) => value / total);
  }
  return autoColumnWeights(rows, merges);
}

export function normalizeRowHeights(
  rowHeights: number[] | undefined,
  rowCount: number,
): number[] {
  return Array.from({ length: rowCount }, (_, index) => {
    const value = rowHeights?.[index];
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? Math.round(value)
      : 0;
  });
}

export function padTableRows(rows: string[][]): string[][] {
  const width = tableColumnCount(rows);
  return rows.map((row) =>
    row.length === width ? [...row] : [...row, ...Array(width - row.length).fill("")],
  );
}

function wholeNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.max(1, Math.trunc(parsed)) : fallback;
}

export function normalizeMerges(
  rows: string[][],
  merges: TableMerge[] | undefined,
): TableMerge[] {
  const height = rows.length;
  const width = tableColumnCount(rows);
  if (!height || !width) return [];
  const occupied = Array.from({ length: height }, () => Array<boolean>(width).fill(false));
  const result: TableMerge[] = [];
  for (const raw of merges ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const row = Number(raw.row);
    const column = Number(raw.column);
    if (!Number.isFinite(row) || !Number.isFinite(column)) continue;
    const startRow = Math.trunc(row);
    const startColumn = Math.trunc(column);
    if (startRow < 0 || startColumn < 0 || startRow >= height || startColumn >= width) {
      continue;
    }
    const rowSpan = Math.min(height - startRow, wholeNumber(raw.rowSpan, 1));
    const colSpan = Math.min(width - startColumn, wholeNumber(raw.colSpan, 1));
    if (rowSpan < 2 && colSpan < 2) continue;
    let overlaps = false;
    for (let r = startRow; r < startRow + rowSpan && !overlaps; r += 1) {
      for (let c = startColumn; c < startColumn + colSpan; c += 1) {
        if (occupied[r][c]) {
          overlaps = true;
          break;
        }
      }
    }
    if (overlaps) continue;
    for (let r = startRow; r < startRow + rowSpan; r += 1) {
      for (let c = startColumn; c < startColumn + colSpan; c += 1) {
        occupied[r][c] = true;
      }
    }
    result.push({ row: startRow, column: startColumn, rowSpan, colSpan });
  }
  return result.sort((a, b) => a.row - b.row || a.column - b.column);
}

export function clampHeaderMerges(
  rows: string[][],
  merges: TableMerge[] | undefined,
): TableMerge[] {
  return normalizeMerges(
    rows,
    (merges ?? []).map((merge) =>
      merge.row === 0 && merge.rowSpan > 1
        ? { ...merge, rowSpan: 1 }
        : merge,
    ),
  );
}

export function layoutTable(
  rows: string[][],
  merges: TableMerge[] | undefined,
): (TableCellLayout | null)[][] {
  const data = padTableRows(rows);
  const width = tableColumnCount(data);
  if (!data.length || !width) return data.map(() => []);
  const grid: (TableCellLayout | null)[][] = Array.from({ length: data.length }, () =>
    Array<TableCellLayout | null>(width).fill(null),
  );
  const covered = Array.from({ length: data.length }, () => Array<boolean>(width).fill(false));
  for (const merge of normalizeMerges(data, merges)) {
    grid[merge.row][merge.column] = {
      row: merge.row,
      column: merge.column,
      rowSpan: merge.rowSpan,
      colSpan: merge.colSpan,
      text: data[merge.row][merge.column] ?? "",
    };
    for (let r = merge.row; r < merge.row + merge.rowSpan; r += 1) {
      for (let c = merge.column; c < merge.column + merge.colSpan; c += 1) {
        covered[r][c] = true;
      }
    }
  }
  for (let r = 0; r < data.length; r += 1) {
    for (let c = 0; c < width; c += 1) {
      if (covered[r][c]) continue;
      grid[r][c] = {
        row: r,
        column: c,
        rowSpan: 1,
        colSpan: 1,
        text: data[r][c] ?? "",
      };
    }
  }
  return grid;
}

function mergeAt(
  merges: TableMerge[],
  row: number,
  column: number,
): TableMerge | undefined {
  return merges.find(
    (merge) =>
      row >= merge.row &&
      row < merge.row + merge.rowSpan &&
      column >= merge.column &&
      column < merge.column + merge.colSpan,
  );
}

export function rectAt(
  rows: string[][],
  merges: TableMerge[] | undefined,
  row: number,
  column: number,
): TableRect | null {
  const data = padTableRows(rows);
  if (row < 0 || row >= data.length || column < 0 || column >= tableColumnCount(data)) {
    return null;
  }
  const merge = mergeAt(normalizeMerges(data, merges), row, column);
  if (!merge) return { row, column, rowSpan: 1, colSpan: 1 };
  return {
    row: merge.row,
    column: merge.column,
    rowSpan: merge.rowSpan,
    colSpan: merge.colSpan,
  };
}

function intersects(a: TableRect, b: TableRect): boolean {
  return (
    a.row < b.row + b.rowSpan &&
    b.row < a.row + a.rowSpan &&
    a.column < b.column + b.colSpan &&
    b.column < a.column + a.colSpan
  );
}

export function mergeRange(
  rows: string[][],
  merges: TableMerge[] | undefined,
  startRow: number,
  startColumn: number,
  endRow: number,
  endColumn: number,
): TableState {
  const data = padTableRows(rows);
  const width = tableColumnCount(data);
  if (!data.length || !width) return { rows: data, merges: [] };
  const current = normalizeMerges(data, merges);
  let rect: TableRect = {
    row: Math.max(0, Math.min(data.length - 1, Math.min(startRow, endRow))),
    column: Math.max(0, Math.min(width - 1, Math.min(startColumn, endColumn))),
    rowSpan: 1,
    colSpan: 1,
  };
  const lastRow = Math.max(0, Math.min(data.length - 1, Math.max(startRow, endRow)));
  const lastColumn = Math.max(0, Math.min(width - 1, Math.max(startColumn, endColumn)));
  rect = {
    ...rect,
    rowSpan: lastRow - rect.row + 1,
    colSpan: lastColumn - rect.column + 1,
  };
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const merge of current) {
      if (!intersects(rect, merge)) continue;
      const rowStart = Math.min(rect.row, merge.row);
      const columnStart = Math.min(rect.column, merge.column);
      const rowEnd = Math.max(rect.row + rect.rowSpan, merge.row + merge.rowSpan);
      const columnEnd = Math.max(rect.column + rect.colSpan, merge.column + merge.colSpan);
      if (
        rowStart !== rect.row ||
        columnStart !== rect.column ||
        rowEnd !== rect.row + rect.rowSpan ||
        columnEnd !== rect.column + rect.colSpan
      ) {
        rect = {
          row: rowStart,
          column: columnStart,
          rowSpan: rowEnd - rowStart,
          colSpan: columnEnd - columnStart,
        };
        expanded = true;
      }
    }
  }
  const texts: string[] = [];
  for (let r = rect.row; r < rect.row + rect.rowSpan; r += 1) {
    for (let c = rect.column; c < rect.column + rect.colSpan; c += 1) {
      const value = (data[r][c] ?? "").trim();
      if (value && !texts.includes(value)) texts.push(value);
    }
  }
  for (let r = rect.row; r < rect.row + rect.rowSpan; r += 1) {
    for (let c = rect.column; c < rect.column + rect.colSpan; c += 1) {
      data[r][c] = "";
    }
  }
  data[rect.row][rect.column] = texts.join(" ");
  const remaining = current.filter((merge) => !intersects(rect, merge));
  if (rect.rowSpan > 1 || rect.colSpan > 1) {
    remaining.push({
      row: rect.row,
      column: rect.column,
      rowSpan: rect.rowSpan,
      colSpan: rect.colSpan,
    });
  }
  return { rows: data, merges: normalizeMerges(data, remaining) };
}

export function mergeRight(
  rows: string[][],
  merges: TableMerge[] | undefined,
  row: number,
  column: number,
): TableState {
  const data = padTableRows(rows);
  const current = normalizeMerges(data, merges);
  const rect = rectAt(data, current, row, column);
  if (!rect) return { rows: data, merges: current };
  const target = rect.column + rect.colSpan;
  if (target >= tableColumnCount(data)) return { rows: data, merges: current };
  return mergeRange(
    data,
    current,
    rect.row,
    rect.column,
    rect.row + rect.rowSpan - 1,
    target,
  );
}

export function mergeDown(
  rows: string[][],
  merges: TableMerge[] | undefined,
  row: number,
  column: number,
): TableState {
  const data = padTableRows(rows);
  const current = normalizeMerges(data, merges);
  const rect = rectAt(data, current, row, column);
  if (!rect) return { rows: data, merges: current };
  const target = rect.row + rect.rowSpan;
  if (target >= data.length) return { rows: data, merges: current };
  return mergeRange(
    data,
    current,
    rect.row,
    rect.column,
    target,
    rect.column + rect.colSpan - 1,
  );
}

export function unmergeAt(
  rows: string[][],
  merges: TableMerge[] | undefined,
  row: number,
  column: number,
): TableState {
  const data = padTableRows(rows);
  const current = normalizeMerges(data, merges);
  const merge = mergeAt(current, row, column);
  if (!merge) return { rows: data, merges: current };
  return { rows: data, merges: current.filter((item) => item !== merge) };
}

export function insertRow(
  rows: string[][],
  merges: TableMerge[] | undefined,
  at: number,
): TableState {
  let data = padTableRows(rows);
  const width = Math.max(1, tableColumnCount(data));
  if (!data.length) data = [Array<string>(width).fill("")];
  data = data.map((row) => [...row, ...Array<string>(width - row.length).fill("")]);
  const index = Math.max(0, Math.min(data.length, Math.trunc(at)));
  data.splice(index, 0, Array<string>(width).fill(""));
  const next = normalizeMerges(data, merges).map((merge) => {
    if (index <= merge.row) return { ...merge, row: merge.row + 1 };
    if (index < merge.row + merge.rowSpan) return { ...merge, rowSpan: merge.rowSpan + 1 };
    return merge;
  });
  return { rows: data, merges: normalizeMerges(data, next) };
}

export function insertColumn(
  rows: string[][],
  merges: TableMerge[] | undefined,
  at: number,
): TableState {
  const data = padTableRows(rows);
  const width = Math.max(1, tableColumnCount(data));
  if (!data.length) data.push(Array<string>(width).fill(""));
  for (const row of data) {
    while (row.length < width) row.push("");
  }
  const index = Math.max(0, Math.min(width, Math.trunc(at)));
  for (const row of data) row.splice(index, 0, "");
  const next = normalizeMerges(data, merges).map((merge) => {
    if (index <= merge.column) return { ...merge, column: merge.column + 1 };
    if (index < merge.column + merge.colSpan) {
      return { ...merge, colSpan: merge.colSpan + 1 };
    }
    return merge;
  });
  return { rows: data, merges: normalizeMerges(data, next) };
}

function joinText(first: string, second: string): string {
  const left = first.trim();
  const right = second.trim();
  if (!left) return right;
  if (!right) return left;
  return `${left} ${right}`;
}

export function deleteRow(
  rows: string[][],
  merges: TableMerge[] | undefined,
  at: number,
): TableState {
  const data = padTableRows(rows);
  if (data.length <= 1) return { rows: data, merges: normalizeMerges(data, merges) };
  const index = Math.max(0, Math.min(data.length - 1, Math.trunc(at)));
  const current = normalizeMerges(data, merges);
  const next: TableMerge[] = [];
  for (const merge of current) {
    if (index < merge.row) {
      next.push({ ...merge, row: merge.row - 1 });
    } else if (index >= merge.row + merge.rowSpan) {
      next.push(merge);
    } else if (index === merge.row) {
      if (merge.rowSpan > 1) {
        const text = data[merge.row][merge.column] ?? "";
        if (text.trim()) {
          data[merge.row + 1][merge.column] = joinText(
            text,
            data[merge.row + 1][merge.column] ?? "",
          );
        }
        next.push({ ...merge, rowSpan: merge.rowSpan - 1 });
      }
    } else {
      next.push({ ...merge, rowSpan: merge.rowSpan - 1 });
    }
  }
  data.splice(index, 1);
  return { rows: data, merges: normalizeMerges(data, next) };
}

export function deleteColumn(
  rows: string[][],
  merges: TableMerge[] | undefined,
  at: number,
): TableState {
  const data = padTableRows(rows);
  const width = tableColumnCount(data);
  if (width <= 1) return { rows: data, merges: normalizeMerges(data, merges) };
  const index = Math.max(0, Math.min(width - 1, Math.trunc(at)));
  const current = normalizeMerges(data, merges);
  const next: TableMerge[] = [];
  for (const merge of current) {
    if (index < merge.column) {
      next.push({ ...merge, column: merge.column - 1 });
    } else if (index >= merge.column + merge.colSpan) {
      next.push(merge);
    } else if (index === merge.column) {
      if (merge.colSpan > 1) {
        const text = data[merge.row][merge.column] ?? "";
        if (text.trim()) {
          data[merge.row][merge.column + 1] = joinText(
            text,
            data[merge.row][merge.column + 1] ?? "",
          );
        }
        next.push({ ...merge, colSpan: merge.colSpan - 1 });
      }
    } else {
      next.push({ ...merge, colSpan: merge.colSpan - 1 });
    }
  }
  for (const row of data) row.splice(index, 1);
  return { rows: data, merges: normalizeMerges(data, next) };
}

export function adjustColumnWidths(
  widths: number[] | undefined,
  columns: number,
  previousColumns: number,
  insertedAt: number | null,
  deletedAt: number | null,
): number[] | undefined {
  if (!widths || widths.length !== previousColumns) return undefined;
  const next = [...widths];
  if (insertedAt !== null) {
    const average = next.reduce((sum, value) => sum + value, 0) / Math.max(1, next.length);
    next.splice(insertedAt, 0, average);
  }
  if (deletedAt !== null) next.splice(deletedAt, 1);
  if (next.length !== columns) return undefined;
  const total = next.reduce((sum, value) => sum + value, 0);
  return total > 0 ? next.map((value) => value / total) : undefined;
}

export function adjustRowHeights(
  heights: number[] | undefined,
  rows: number,
  previousRows: number,
  insertedAt: number | null,
  deletedAt: number | null,
): number[] | undefined {
  if (!heights || heights.length !== previousRows) return undefined;
  const next = [...heights];
  if (insertedAt !== null) next.splice(insertedAt, 0, 0);
  if (deletedAt !== null) next.splice(deletedAt, 1);
  if (next.length !== rows) return undefined;
  return next;
}
