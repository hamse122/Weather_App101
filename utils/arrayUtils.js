/**
 * =============================================
 * ADVANCED ARRAY UTILITY FUNCTIONS (v2)
 * High-performance, immutable, type-safe
 * =============================================
 */

const isArray = Array.isArray;

function getType(value) {
    if (value === null) return "null";
    if (value === undefined) return "undefined";

    if (isArray(value)) return "array";

    const type = typeof value;

    if (type === "object") {
        if (value instanceof Date) return "date";
        if (value instanceof RegExp) return "regexp";
        if (value instanceof Map) return "map";
        if (value instanceof Set) return "set";
        if (value instanceof Promise) return "promise";
        if (ArrayBuffer.isView(value)) {
            return value.constructor.name.toLowerCase();
        }

        return "object";
    }

    return type;
}

function ensureArray(arr, name = "value") {
    if (!isArray(arr)) {
        throw new TypeError(
            `${name} must be an array. Received: ${getType(arr)}`
        );
    }

    return arr;
}

function ensureFunction(fn, name = "callback") {
    if (typeof fn !== "function") {
        throw new TypeError(
            `${name} must be a function. Received: ${getType(fn)}`
        );
    }

    return fn;
}

function ensureNonEmptyArray(arr, name = "array") {
    ensureArray(arr, name);

    if (arr.length === 0) {
        throw new RangeError(`${name} must not be empty`);
    }

    return arr;
}

function ensureIndex(index, length, name = "index") {
    if (!Number.isSafeInteger(index)) {
        throw new TypeError(`${name} must be a safe integer`);
    }

    if (!Number.isSafeInteger(length) || length < 0) {
        throw new RangeError("Array length must be a non-negative safe integer");
    }

    if (index < 0 || index >= length) {
        throw new RangeError(
            `${name} must be between 0 and ${Math.max(0, length - 1)}. Received: ${index}`
        );
    }

    return index;
}

/* ---------------------------------- */
/* Core Utilities (v3)                */
/* ---------------------------------- */

export function removeDuplicates(arr, options = {}) {
    ensureArray(arr);

    const {
        keyFn = null,
        preserve = "first"
    } = options;

    if (!["first", "last"].includes(preserve)) {
        throw new Error('preserve must be "first" or "last"');
    }

    if (keyFn !== null) {
        ensureFunction(keyFn, "keyFn");
        return uniqueBy(arr, keyFn, { preserve });
    }

    if (preserve === "first") {
        return [...new Set(arr)];
    }

    const seen = new Set();
    const result = [];

    for (let i = arr.length - 1; i >= 0; i--) {
        if (!(i in arr)) continue;

        const value = arr[i];

        if (!seen.has(value)) {
            seen.add(value);
            result.push(value);
        }
    }

    return result.reverse();
}

export function uniqueBy(arr, keyFn, options = {}) {
    ensureArray(arr);
    ensureFunction(keyFn, "keyFn");

    const { preserve = "first" } = options;

    if (!["first", "last"].includes(preserve)) {
        throw new Error('preserve must be "first" or "last"');
    }

    const seen = new Set();
    const result = [];

    if (preserve === "first") {
        for (let i = 0; i < arr.length; i++) {
            if (!(i in arr)) continue;

            const item = arr[i];
            const key = keyFn(item, i, arr);

            if (!seen.has(key)) {
                seen.add(key);
                result.push(item);
            }
        }

        return result;
    }

    for (let i = arr.length - 1; i >= 0; i--) {
        if (!(i in arr)) continue;

        const item = arr[i];
        const key = keyFn(item, i, arr);

        if (!seen.has(key)) {
            seen.add(key);
            result.push(item);
        }
    }

    return result.reverse();
}

export function chunkArray(arr, size, options = {}) {
    ensureArray(arr);

    if (!Number.isSafeInteger(size) || size <= 0) {
        throw new RangeError(
            "Chunk size must be a positive safe integer."
        );
    }

    const { copy = true } = options;
    const chunks = [];

    for (let i = 0; i < arr.length; i += size) {
        const end = Math.min(i + size, arr.length);

        if (copy) {
            chunks.push(arr.slice(i, end));
        } else if (ArrayBuffer.isView(arr) && !(arr instanceof DataView)) {
            chunks.push(arr.subarray(i, end));
        } else {
            chunks.push(arr.slice(i, end));
        }
    }

    return chunks;
}

export function flattenArray(arr, depth = Infinity) {
    ensureArray(arr);

    if (
        depth !== Infinity &&
        (!Number.isSafeInteger(depth) || depth < 0)
    ) {
        throw new RangeError(
            "Depth must be a non-negative safe integer or Infinity."
        );
    }

    if (depth === 0 || arr.length === 0) {
        return arr.slice();
    }

    const result = [];
    const stack = [];

    for (let i = arr.length - 1; i >= 0; i--) {
        if (i in arr) {
            stack.push({
                value: arr[i],
                depth
            });
        }
    }

    while (stack.length > 0) {
        const current = stack.pop();

        if (
            Array.isArray(current.value) &&
            current.depth > 0
        ) {
            const nextDepth = current.depth === Infinity
                ? Infinity
                : current.depth - 1;

            for (let i = current.value.length - 1; i >= 0; i--) {
                if (i in current.value) {
                    stack.push({
                        value: current.value[i],
                        depth: nextDepth
                    });
                }
            }
        } else {
            result.push(current.value);
        }
    }

    return result;
}
/* ---------------------------------- */
/* Random & Sampling */
/* ---------------------------------- */

export function getRandomItem(arr) {
  ensureArray(arr);
  return arr.length
    ? arr[Math.floor(Math.random() * arr.length)]
    : undefined;
}

export function sampleArray(arr, count = 1) {
  ensureArray(arr);

  if (!Number.isInteger(count)) {
    throw new TypeError("Sample count must be an integer.");
  }

  if (count <= 0 || arr.length === 0) return [];
  if (count >= arr.length) return shuffleArray(arr);

  const result = arr.slice();
  const selected = [];

  for (let i = 0; i < count; i++) {
    const index = i + Math.floor(Math.random() * (result.length - i));
    [result[i], result[index]] = [result[index], result[i]];
    selected.push(result[i]);
  }

  return selected;
}

export function shuffleArray(arr) {
  ensureArray(arr);

  const result = [...arr];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

/* ---------------------------------- */
/* Filtering & Cleaning */
/* ---------------------------------- */

export function compactArray(arr) {
  ensureArray(arr);
  return arr.filter(Boolean);
}

export function removeNullish(arr) {
  ensureArray(arr);
  return arr.filter(value => value != null);
}

/* ---------------------------------- */
/* Set Operations */
/* ---------------------------------- */

export function arrayDifference(arr1, arr2) {
  ensureArray(arr1);
  ensureArray(arr2);

  const set2 = new Set(arr2);
  return arr1.filter(item => !set2.has(item));
}

export function arrayIntersection(arr1, arr2) {
  ensureArray(arr1);
  ensureArray(arr2);

  const set2 = new Set(arr2);
  return arr1.filter(item => set2.has(item));
}

export function arrayUnion(...arrays) {
  arrays.forEach(ensureArray);

  const result = [];
  const seen = new Set();

  for (const arr of arrays) {
    for (const item of arr) {
      if (!seen.has(item)) {
        seen.add(item);
        result.push(item);
      }
    }
  }

  return result;
}

/* ---------------------------------- */
/* Advanced Analytics */
/* ---------------------------------- */

export function countOccurrences(arr) {
  ensureArray(arr);

  const map = new Map();

  for (const item of arr) {
    map.set(item, (map.get(item) || 0) + 1);
  }

  return map;
}

export function groupBy(arr, keyFn) {
  ensureArray(arr);
  ensureFunction(keyFn, "keyFn");

  const result = Object.create(null);

  for (const item of arr) {
    const key = String(keyFn(item));
    (result[key] ||= []).push(item);
  }

  return result;
}

export function sortBy(arr, keyFn, order = "asc") {
  ensureArray(arr);
  ensureFunction(keyFn, "keyFn");

  if (order !== "asc" && order !== "desc") {
    throw new Error('Order must be "asc" or "desc".');
  }

  const multiplier = order === "desc" ? -1 : 1;

  return arr
    .map((value, index) => ({
      value,
      key: keyFn(value),
      index
    }))
    .sort((a, b) => {
      if (a.key > b.key) return multiplier;
      if (a.key < b.key) return -multiplier;
      return a.index - b.index;
    })
    .map(item => item.value);
}

/* ---------------------------------- */
/* Utility Helpers */
/* ---------------------------------- */

export function first(arr) {
  ensureArray(arr);
  return arr[0];
}

export function last(arr) {
  ensureArray(arr);
  return arr[arr.length - 1];
}

export function take(arr, n = 1) {
  ensureArray(arr);

  if (!Number.isInteger(n)) {
    throw new TypeError("Count must be an integer.");
  }

  return n <= 0 ? [] : arr.slice(0, n);
}

export function drop(arr, n = 1) {
  ensureArray(arr);

  if (!Number.isInteger(n)) {
    throw new TypeError("Count must be an integer.");
  }

  return n <= 0 ? [...arr] : arr.slice(n);
}

export function partition(arr, predicate) {
  ensureArray(arr);
  ensureFunction(predicate, "predicate");

  const truthy = [];
  const falsy = [];

  for (const item of arr) {
    if (predicate(item)) {
      truthy.push(item);
    } else {
      falsy.push(item);
    }
  }

  return [truthy, falsy];
}
