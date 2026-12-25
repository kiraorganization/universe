import { describe, expect, it } from 'vitest';
import { detectMissingNumbers, extractPageNumber, naturalCompare, parseWorksCsv, parseWorksJson } from '../../src/services/import/importService';

describe('import ordering', () => {
  it('sorts page files naturally, not lexicographically', () => {
    const files = ['10.jpg', '2.jpg', '1.jpg', '21.jpg', '3.jpg'];
    expect(files.slice().sort(naturalCompare)).toEqual(['1.jpg', '2.jpg', '3.jpg', '10.jpg', '21.jpg']);
  });

  it('reads the page number from the last number in the name', () => {
    expect(extractPageNumber('ch01_page_007.png')).toBe(7);
    expect(extractPageNumber('007.jpg')).toBe(7);
    expect(extractPageNumber('cover.jpg')).toBeNull();
  });

  it('reports gaps in the page sequence', () => {
    expect(detectMissingNumbers([1, 2, 4, 5])).toEqual([3]);
    expect(detectMissingNumbers([1, 2, 3])).toEqual([]);
    expect(detectMissingNumbers([5])).toEqual([]);
  });
});

describe('data import parsing', () => {
  it('parses a JSON work list', () => {
    const rows = parseWorksJson(JSON.stringify([{ title: 'A', author: 'B', categories: ['x'] }]));
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('A');
    expect(rows[0].categories).toEqual(['x']);
  });

  it('parses CSV with quoted fields', () => {
    const csv = 'title,author,type,status\n"Name, with comma",Author,manga,completed';
    const rows = parseWorksCsv(csv);
    expect(rows[0].title).toBe('Name, with comma');
    expect(rows[0].status).toBe('completed');
  });

  it('skips rows without a title', () => {
    expect(parseWorksCsv('title,author\n,Someone')).toHaveLength(0);
  });
});
