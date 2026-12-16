/**
 * CA2.5: artículos de una compra, para compararlos con el ticket impreso.
 * Una línea en unidades suma su cantidad vigente; una pesable (o con cantidad no entera) suma 1.
 */
export function countArticles(lines: readonly { quantity: number; isWeighed: boolean }[]): number {
  return lines.reduce(
    (total, line) => total + (line.isWeighed || !Number.isInteger(line.quantity) ? 1 : line.quantity),
    0,
  );
}
