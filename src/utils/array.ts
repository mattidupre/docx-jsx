import type { Simplify } from 'type-fest';
import type {
  MergedObjectKeys,
  KeyedObject,
  MergedObjectValues,
} from './object';

// TODO: ToDefinedArray<undefined | Array<string>> produces Array<undefined>
export type ToDefinedArray<T> = Simplify<
  undefined extends T
    ? Array<unknown>
    : T extends ReadonlyArray<infer I>
      ? Array<Exclude<I, undefined>>
      : Array<Exclude<T, undefined>>
>;

export const toDefinedArray = <T>(value: T): ToDefinedArray<T> => {
  if (value === undefined) {
    return [] as unknown as ToDefinedArray<T>;
  }
  if (Array.isArray(value)) {
    return value.filter((v) => v !== undefined) as unknown as ToDefinedArray<T>;
  }
  return [value] as unknown as ToDefinedArray<T>;
};

export type ArrayObjectValues<T extends ReadonlyArray<any>> =
  T extends ReadonlyArray<infer I>
    ? I extends KeyedObject
      ? I
      : never
    : never;

export type ArrayObjectKeys<TArray extends ReadonlyArray<any>> =
  MergedObjectKeys<ArrayObjectValues<TArray>>;

export type ArrayObjectMerged<T extends ReadonlyArray<any>> =
  MergedObjectValues<ArrayObjectValues<T>>;

export type PluckFromArray<
  TArray extends ReadonlyArray<any>,
  TKey extends ArrayObjectKeys<TArray>,
> = Simplify<Array<ArrayObjectMerged<TArray>[TKey]>>;

export const pluckFromArray = <
  TArray extends ReadonlyArray<any>,
  TKey extends ArrayObjectKeys<TArray>,
>(
  arr: TArray,
  key: TKey,
) => {
  return toDefinedArray(arr.map((value) => value?.[key])) as PluckFromArray<
    TArray,
    TKey
  >;
};

/**
 * Fixes TypeScripts stubborn index errors.
 */
export const isValueInArray = <TValue>(
  value: any,
  array: ReadonlyArray<TValue>,
): value is TValue => {
  return array.includes(value);
};

export const indexesOf = (array: ReadonlyArray<any>, value: any) => {
  const indexes = [];
  for (let i = 0; i < array.length; i += 1) {
    if (array[i] === value) {
      indexes.push(i);
    }
  }
  return indexes;
};
