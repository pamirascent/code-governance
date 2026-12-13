import assert from "node:assert/strict";

export function assertNoPrototypeRead<T>(
  key: string,
  raw: string,
  parse: (input: string) => T,
  expected: T,
): void {
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, key);
  let reads = 0;
  let result: T;
  try {
    Object.defineProperty(Object.prototype, key, {
      configurable: true,
      get() {
        reads++;
        throw new Error("Inherited field must not be read");
      },
    });
    result = parse(raw);
  } finally {
    if (previous) Object.defineProperty(Object.prototype, key, previous);
    else Reflect.deleteProperty(Object.prototype, key);
  }
  assert.equal(reads, 0);
  assert.deepEqual(result, expected);
}

export function assertRejectedBeforeJsonParse<T>(
  inputs: readonly string[],
  parse: (input: string) => T,
  invalid: T,
): void {
  const original = JSON.parse;
  let calls = 0;
  JSON.parse = ((...args: Parameters<typeof JSON.parse>): unknown => {
    calls++;
    return original(...args);
  }) as typeof JSON.parse;
  try {
    for (const input of inputs) assert.deepEqual(parse(input), invalid);
    assert.equal(calls, 0);
  } finally {
    JSON.parse = original;
  }
}
