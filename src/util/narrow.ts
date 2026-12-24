/**
 * Lies to the TypeScript compiler to set the type of a variable.
 *
 * This can be used as a workaround for the TypeScript compiler failing to infer the correct type
 * of a variable.
 */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function narrow<T>(_value: unknown): asserts _value is T {}
