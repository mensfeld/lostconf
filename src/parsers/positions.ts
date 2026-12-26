/**
 * Offset-to-position helpers shared by parsers that map source offsets to lines
 */

/** Offset of every line's first character: index i is line i + 1 */
export function findLineStarts(content: string): number[] {
  const starts = [0];

  for (let i = content.indexOf('\n'); i !== -1; i = content.indexOf('\n', i + 1)) {
    starts.push(i + 1);
  }

  return starts;
}

/** 1-based line and column of an offset; lineStarts is findLineStarts(content) */
export function toPosition(lineStarts: number[], offset: number): { line: number; column: number } {
  let low = 0;
  let high = lineStarts.length - 1;

  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (lineStarts[mid] <= offset) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return { line: low + 1, column: offset - lineStarts[low] + 1 };
}
