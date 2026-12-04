// Golem reports columns in Unicode characters and Canvas uses UTF-16 offsets.
export function graphemeLength(line: string, column: number): number {
  let offset = 0;
  for (const character of line) {
    if (column-- <= 0) break;
    offset += character.length;
  }
  return offset;
}
