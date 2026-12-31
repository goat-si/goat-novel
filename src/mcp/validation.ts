import { entries, type Schema } from "./schemas.ts";

export class ToolError extends Error {
  readonly code: string;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(code: string, message: string, details?: Readonly<Record<string, unknown>>) {
    super(message);
    this.name = "ToolError";
    this.code = code;
    this.details = structuredClone(details);
  }
}

export function invalid(message: string): never {
  throw new ToolError("invalid_args", message);
}

type Args = Record<string, unknown>;

function check(schema: Schema, value: unknown, path: string): void {
  if (schema.type === "integer") {
    if (typeof value !== "number" || !Number.isSafeInteger(value)
      || value < (schema.minimum ?? 0) || value > (schema.maximum ?? Number.MAX_SAFE_INTEGER)) {
      invalid(path + " must be an integer in range");
    }
  } else if (schema.type === "array") {
    if (!Array.isArray(value)) invalid(path + " must be an array");
    if (schema.items) for (const [i, item] of value.entries()) check(schema.items, item, path + "[" + i + "]");
  } else if (schema.type === "object") {
    if (value === null || typeof value !== "object" || Array.isArray(value)
      || Object.getPrototypeOf(value) !== Object.prototype) invalid(path + " must be an object");
    const input = value as Args;
    for (const required of schema.required ?? []) {
      if (!Object.hasOwn(input, required)) invalid(path + "." + required + " is required");
    }
    for (const [name, item] of Object.entries(input)) {
      const property = schema.properties && Object.hasOwn(schema.properties, name)
        ? schema.properties[name] : schema.additionalProperties;
      if (property === false) invalid(path + "." + name + " is not known");
      // The entry union is discriminated by section. Check its exact variant after the section enum.
      if (property && !property.oneOf) check(property, item, path + "." + name);
    }
  } else if (typeof value !== schema.type || (schema.enum && !schema.enum.some(item => item === value))) {
    invalid(path + " has an invalid value");
  }
}

export function validate(schema: Schema, input: unknown): Args {
  let args: Args;
  try {
    args = structuredClone(input) as Args;
  } catch {
    invalid("Arguments must be JSON data");
  }
  check(schema, args, "arguments");
  if (schema.properties?.entry?.oneOf) check(entries[args.section as keyof typeof entries], args.entry, "entry");
  if (typeof args.bookId === "string" && !args.bookId.trim()) invalid("bookId is empty");
  return args;
}
