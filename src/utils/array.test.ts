import { describe, expect, test } from 'vitest';
import {
  indexesOf,
  isValueInArray,
  pluckFromArray,
  toDefinedArray,
} from './array';

const argsToString = (args: ReadonlyArray<unknown>) =>
  args.map((arg) => JSON.stringify(arg)).join(',');

const runSubjects = <TArgs extends ReadonlyArray<any>, TResult>(
  subjects: ReadonlyArray<readonly [TArgs, TResult]>,
  run: (...args: TArgs) => TResult,
) => {
  for (const [args, result] of subjects) {
    test(`(${argsToString(args)}) == ${JSON.stringify(result)}`, () => {
      expect(run(...args)).toEqual(result);
    });
  }
};

describe('toDefinedArray', () => {
  runSubjects(
    [
      [[undefined], []],
      [[[]], []],
      [[[1, undefined, 2]], [1, 2]],
      [[[undefined, undefined]], []],
      // A lone value is wrapped, and null is a value, not a hole.
      [['a'], ['a']],
      [[null], [null]],
      [[0], [0]],
      [[false], [false]],
      [[{ a: 1 }], [{ a: 1 }]],
      // Only the top level is flattened away; nested arrays survive.
      [[[[1], [2]]], [[1], [2]]],
    ] as const,
    toDefinedArray,
  );
});

describe('pluckFromArray', () => {
  test('collects the key from every entry', () => {
    expect(pluckFromArray([{ a: 1 }, { a: 2 }], 'a')).toEqual([1, 2]);
  });

  test('drops entries whose value is undefined', () => {
    expect(pluckFromArray([{ a: 1 }, { b: 2 }, undefined], 'a')).toEqual([1]);
  });

  test('keeps falsy values that are not undefined', () => {
    expect(pluckFromArray([{ a: 0 }, { a: '' }, { a: null }], 'a')).toEqual([
      0,
      '',
      null,
    ]);
  });

  test('returns an empty array for an empty array', () => {
    expect(pluckFromArray([] as ReadonlyArray<{ a?: number }>, 'a')).toEqual(
      [],
    );
  });
});

describe('isValueInArray', () => {
  runSubjects(
    [
      [[1, [1, 2, 3]], true],
      [[4, [1, 2, 3]], false],
      [['1', [1, 2, 3]], false],
      [[undefined, []], false],
      [[undefined, [undefined]], true],
    ] as const,
    isValueInArray,
  );
});

describe('indexesOf', () => {
  runSubjects(
    [
      [
        [[1, 2, 1, 1], 1],
        [0, 2, 3],
      ],
      [[[1, 2, 3], 4], []],
      [[[], 1], []],
      [
        [[undefined, 1, undefined], undefined],
        [0, 2],
      ],
      // Strict equality, so NaN never matches itself.
      [[[Number.NaN], Number.NaN], []],
    ] as const,
    indexesOf,
  );
});
