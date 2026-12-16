import { describe, expect, it } from 'vitest';
import { countArticles } from '../src/articles';

// CA2.5 — número de artículos de una compra (no de líneas).
describe('countArticles', () => {
  it('suma las unidades de cada línea', () => {
    expect(
      countArticles([
        { quantity: 18, isWeighed: false },
        { quantity: 1, isWeighed: false },
        { quantity: 6, isWeighed: false },
      ]),
    ).toBe(25);
  });

  it('cuenta cada pesable como un artículo, tenga o no el peso', () => {
    expect(
      countArticles([
        { quantity: 0.7, isWeighed: true },
        { quantity: 1, isWeighed: true },
        { quantity: 2, isWeighed: true },
      ]),
    ).toBe(3);
  });

  it('cuenta como un artículo una cantidad no entera de un ítem no marcado como pesable', () => {
    expect(countArticles([{ quantity: 1.937008, isWeighed: false }, { quantity: 2, isWeighed: false }])).toBe(3);
  });

  it('una compra sin líneas tiene 0 artículos', () => {
    expect(countArticles([])).toBe(0);
  });
});
