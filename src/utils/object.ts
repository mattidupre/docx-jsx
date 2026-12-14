import type { If, IsAny, PartialDeep, Primitive } from 'type-fest';
import { merge, omitBy } from 'lodash';

export type KeyedObject = Record<PropertyKey, unknown> & { length?: never };

/** Whether `value` is a plain keyed object: not null and not an array. */
export const isObject = (value: unknown): value is KeyedObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export type MergedObjectKeys<T> = T extends KeyedObject ? keyof T : never;

export type MergedObjectValues<T extends KeyedObject> = {
  [K in MergedObjectKeys<T>]: T extends unknown
    ? K extends keyof T
      ? T[K]
      : never
    : never;
};

export type AssertObjectHasKeys<
  TObject extends Record<TKeys, unknown>,
  TKeys extends PropertyKey,
> = TObject;

export const isKeyedObject = (value: any): value is KeyedObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const objectValuesDefined = <T extends KeyedObject>(value: T) =>
  omitBy(value, (v) => v === undefined) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };

export const assignDefined = <T extends KeyedObject>(
  value0: T,
  ...values: ReadonlyArray<undefined | Partial<T>>
): T =>
  values.reduce((target: NonNullable<T>, value) => {
    if (value !== undefined) {
      Object.keys(value).forEach((key: keyof T) => {
        if (value[key] !== undefined) {
          target[key] = value[key] as T[keyof T];
        } else if (!(key in target)) {
          target[key] = undefined as T[keyof T];
        }
      });
    }
    return target;
  }, value0);

export const extendDefined = <T extends KeyedObject>(
  value0: T,
  ...values: ReadonlyArray<undefined | Partial<T>>
): T => assignDefined({} as T, value0, ...values);

/**
 * Deep merges every value onto a fresh object, later values winning, with
 * `defaultValue` filling any key none of them define.
 *
 * The result never aliases an argument. Contexts are accumulated by handing the
 * parent's sub-objects back in as the first value, so returning the parent's
 * object would let a child's merge rewrite its parent.
 */
export const mergeWithDefault = <T>(
  defaultValue: T,
  ...values: ReadonlyArray<undefined | PartialDeep<T>>
): T => merge({}, defaultValue, ...values);

/**
 * Gets Fixes TypeScripts stubborn index errors.
 */
export const isKeyOf = <TValue extends KeyedObject>(
  key: any,
  value: TValue,
): key is keyof TValue => Object.hasOwn(value, key);

/**
 * Fixes TypeScripts stubborn index errors.
 */
export const getValueOf = <
  TValue extends KeyedObject,
  TKey extends undefined | PropertyKey,
>(
  value: TValue,
  key: TKey,
) =>
  (key !== undefined && Object.hasOwn(value, key)
    ? value[key as keyof TValue]
    : undefined) as If<
    IsAny<TKey>,
    undefined | TValue[keyof TValue],
    TKey extends keyof TValue ? TValue[TKey] : undefined | TValue[keyof TValue]
  >;

/**
 * If value is a keyed object return value[key], otherwise return value.
 */
export const getSubOrSelf = <
  TKey extends string,
  TValue extends Primitive | Partial<Record<TKey, unknown>>,
>(
  key: TKey,
  value: TValue,
) =>
  (isKeyedObject(value) ? value[key] : value) as TValue extends KeyedObject
    ? TValue[TKey]
    : TValue;
