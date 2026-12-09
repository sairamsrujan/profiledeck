/*
 * Helpers that replace built-in functions while keeping them looking native:
 * same name and length, `toString()` shows "[native code]", getters stay
 * non-constructible, wrapped constructors keep `instanceof` and subclassing.
 *
 * This layer works on arbitrary host objects, so it uses `any` on purpose.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type AnyFn = (this: any, ...args: any[]) => any;

const nativeOf = new WeakMap<object, AnyFn>();
const fnToString = Function.prototype.toString;
let toStringMasked = false;

/** Make `fake.toString()` return the native source of the function it replaced. */
export function maskToString(): void {
  if (toStringMasked) return;
  toStringMasked = true;
  const fake = {
    toString(this: AnyFn) {
      const real = nativeOf.get(this);
      return fnToString.call(real !== undefined ? real : this);
    },
  }.toString;
  nativeOf.set(fake, fnToString);
  // oxlint-disable-next-line no-extend-native -- the whole point: keep patched functions looking native
  Object.defineProperty(Function.prototype, 'toString', {
    value: fake,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

export function disguise<T extends AnyFn>(fake: T, real: AnyFn): T {
  try {
    Object.defineProperty(fake, 'name', { value: real.name, configurable: true });
  } catch {
    /* ignore */
  }
  try {
    Object.defineProperty(fake, 'length', { value: real.length, configurable: true });
  } catch {
    /* ignore */
  }
  nativeOf.set(fake, real);
  return fake;
}

export function findDescriptor(obj: object, key: PropertyKey): PropertyDescriptor | undefined {
  for (let o: object | null = obj; o; o = Object.getPrototypeOf(o)) {
    const d = Object.getOwnPropertyDescriptor(o, key);
    if (d) return d;
  }
  return undefined;
}

/** Replace `proto[key]`; `make` gets the original and returns the replacement. */
export function patchMethod(proto: any, key: string, make: (orig: AnyFn) => AnyFn): AnyFn {
  const d = Object.getOwnPropertyDescriptor(proto, key);
  if (!d || typeof d.value !== 'function') throw new Error(`cannot patch method ${key}`);
  const orig = d.value as AnyFn;
  Object.defineProperty(proto, key, {
    value: disguise(make(orig), orig),
    writable: d.writable,
    enumerable: d.enumerable,
    configurable: d.configurable,
  });
  return orig;
}

/** Replace the getter of `proto[key]`, keeping its setter. */
export function patchGetter(proto: any, key: string, make: (orig: AnyFn) => AnyFn): AnyFn {
  const d = Object.getOwnPropertyDescriptor(proto, key);
  if (!d || typeof d.get !== 'function') throw new Error(`cannot patch getter ${key}`);
  const orig = d.get as AnyFn;
  Object.defineProperty(proto, key, {
    get: disguise(make(orig), orig),
    set: d.set,
    enumerable: d.enumerable,
    configurable: d.configurable,
  });
  return orig;
}

/** A getter built from an object literal: not constructible, like native getters. */
export function getterOf(obj: object, key: string): AnyFn {
  const d = Object.getOwnPropertyDescriptor(obj, key);
  if (!d?.get) throw new Error(`no getter ${key}`);
  return d.get as AnyFn;
}

/** A method built from an object literal: not constructible, like native methods. */
export function method<T extends AnyFn>(name: string, fn: T): T {
  return { [name](this: unknown, ...a: unknown[]) { return fn.apply(this, a); } }[name] as T;
}

/** A name-mapping getter: shows `toOuter(value)` when it has one. */
export function outerGetter(key: string, orig: AnyFn, toOuter: (n: string) => string | null): AnyFn {
  return getterOf(
    {
      get [key]() {
        const v = orig.call(this);
        if (typeof v !== 'string') return v;
        const o = toOuter(v);
        return o === null ? v : o;
      },
    },
    key,
  );
}

/**
 * Replace a global constructor while keeping `instanceof`, subclassing and the
 * native "must use new" error.
 */
export function wrapConstructor(
  scope: any,
  key: string,
  mapArgs: (args: any[]) => any[],
  onCreate?: (obj: any, args: any[], mapped: any[]) => void,
): AnyFn {
  const Orig = scope[key] as AnyFn;
  const d = Object.getOwnPropertyDescriptor(scope, key);
  if (typeof Orig !== 'function' || !d) throw new Error(`cannot wrap constructor ${key}`);
  const Fake = function (this: unknown, ...args: any[]) {
    if (new.target === undefined) return (Orig as any)(...args); // throws the native TypeError
    const mapped = mapArgs(args);
    const obj = Reflect.construct(Orig, mapped, new.target === Fake ? Orig : new.target);
    onCreate?.(obj, args, mapped);
    return obj;
  } as unknown as AnyFn;
  disguise(Fake, Orig);
  Fake.prototype = Orig.prototype;
  Object.setPrototypeOf(Fake, Object.getPrototypeOf(Orig));
  // Static members (e.g. Notification.permission, Notification.requestPermission).
  for (const k of Reflect.ownKeys(Orig)) {
    if (k === 'length' || k === 'name' || k === 'prototype') continue;
    const sd = Object.getOwnPropertyDescriptor(Orig, k);
    if (!sd) continue;
    if (sd.get) {
      const realGet = sd.get as AnyFn;
      const name = String(k);
      sd.get = disguise(getterOf({ get [name]() { return realGet.call(Orig); } }, name), realGet);
    }
    if (sd.set) {
      const realSet = sd.set as AnyFn;
      sd.set = disguise(
        Object.getOwnPropertyDescriptor({ set [String(k)](v: unknown) { realSet.call(Orig, v); } }, String(k))!.set as AnyFn,
        realSet,
      );
    }
    Object.defineProperty(Fake, k, sd);
  }
  Object.defineProperty(Orig.prototype, 'constructor', {
    value: Fake,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(scope, key, {
    value: Fake,
    writable: d.writable,
    enumerable: d.enumerable,
    configurable: d.configurable,
  });
  return Orig;
}

export function safeString(v: unknown): string {
  try {
    return String(v);
  } catch {
    return '';
  }
}
