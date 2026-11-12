import type { RequestSchema, SchemaIssue } from '@asenajs/asena/adapter';

export interface Probe {
  calls: number;
  order: string[];
}

export function probe(): Probe {
  return { calls: 0, order: [] };
}

export function schema<T>(
  label: string,
  check: (value: unknown) => { value?: T; issues?: SchemaIssue[] },
  seen: Probe,
): RequestSchema<unknown, T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'unit',
      validate: async (value) => {
        seen.calls++;
        seen.order.push(label);

        const result = check(value);

        return result.issues ? { issues: result.issues } : { value: result.value as T };
      },
    },
  };
}

export function object(label: string, keys: string[], seen: Probe): RequestSchema {
  return schema(
    label,
    (value) => {
      if (value === null || typeof value !== 'object') return { issues: [{ message: 'Expected an object', path: [] }] };

      const record = value as Record<string, unknown>;
      const missing = keys.filter((key) => typeof record[key] !== 'string');

      if (missing.length > 0) return { issues: missing.map((key) => ({ message: `${key} required`, path: [key] })) };

      return { value: Object.fromEntries(keys.map((key) => [key, record[key]])) };
    },
    seen,
  );
}

export function failing(label: string, issues: SchemaIssue[], seen: Probe): RequestSchema {
  return schema(label, () => ({ issues }), seen);
}
