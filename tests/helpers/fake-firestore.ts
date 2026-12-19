import crypto from 'node:crypto';

export interface IncrementMarker {
  __fakeOp: 'increment';
  by: number;
}

export function makeIncrement(by: number): IncrementMarker {
  return { __fakeOp: 'increment', by };
}

function isIncrement(value: unknown): value is IncrementMarker {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as IncrementMarker).__fakeOp === 'increment'
  );
}

function comparableValue(value: unknown): unknown {
  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof (value as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (value instanceof Date) return value.getTime();
  return value;
}

function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (
    'toDate' in (value as object) &&
    typeof (value as unknown as { toDate?: unknown }).toDate === 'function'
  ) {
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = cloneValue(v);
  }
  return out as T;
}

interface WhereFilter {
  field: string;
  op: '==' | '>=' | '<' | '>' | '<=';
  value: unknown;
}

interface OrderClause {
  field: string;
  direction: 'asc' | 'desc';
}

export class FakeFirestore {
  private collections = new Map<string, Map<string, Record<string, unknown>>>();

  private getMap(name: string): Map<string, Record<string, unknown>> {
    let col = this.collections.get(name);
    if (!col) {
      col = new Map();
      this.collections.set(name, col);
    }
    return col;
  }

  reset(): void {
    this.collections.clear();
  }

  collection(name: string) {
    return new FakeQuery(this, name, [], [], null);
  }

  async runTransaction<T>(
    fn: (tx: {
      get: (ref: FakeDocRef) => Promise<FakeDocSnap>;
      set: (ref: FakeDocRef, data: Record<string, unknown>) => void;
      update: (ref: FakeDocRef, patch: Record<string, unknown>) => void;
    }) => Promise<T>
  ): Promise<T> {
    const writes: Array<() => void> = [];
    const tx = {
      get: async (ref: FakeDocRef) => ref.get(),
      set: (ref: FakeDocRef, data: Record<string, unknown>) => {
        writes.push(() => ref.setSync(data));
      },
      update: (ref: FakeDocRef, patch: Record<string, unknown>) => {
        writes.push(() => ref.updateSync(patch));
      },
    };
    const result = await fn(tx);
    for (const apply of writes) apply();
    return result;
  }

  _read(colName: string, id: string): Record<string, unknown> | undefined {
    const row = this.getMap(colName).get(id);
    return row ? cloneValue(row) : undefined;
  }

  _set(colName: string, id: string, data: Record<string, unknown>): void {
    this.getMap(colName).set(id, cloneValue(data));
  }

  _update(colName: string, id: string, patch: Record<string, unknown>): void {
    const col = this.getMap(colName);
    const existing = col.get(id);
    if (!existing) throw new Error(`Document ${colName}/${id} does not exist.`);
    const next = cloneValue(existing);
    for (const [key, val] of Object.entries(patch)) {
      if (isIncrement(val)) {
        next[key] = Number(next[key] ?? 0) + val.by;
      } else {
        next[key] = cloneValue(val);
      }
    }
    col.set(id, next);
  }

  _entries(colName: string): Array<[string, Record<string, unknown>]> {
    return Array.from(this.getMap(colName).entries()).map(([id, data]) => [id, cloneValue(data)]);
  }
}

class FakeDocSnap {
  constructor(
    public readonly id: string,
    public readonly ref: FakeDocRef,
    private readonly raw?: Record<string, unknown>
  ) {}

  get exists(): boolean {
    return this.raw !== undefined;
  }

  data(): Record<string, unknown> | undefined {
    return this.raw ? cloneValue(this.raw) : undefined;
  }
}

class FakeDocRef {
  constructor(
    private readonly store: FakeFirestore,
    private readonly colName: string,
    public readonly id: string
  ) {}

  async get(): Promise<FakeDocSnap> {
    return new FakeDocSnap(this.id, this, this.store._read(this.colName, this.id));
  }

  setSync(data: Record<string, unknown>): void {
    this.store._set(this.colName, this.id, data);
  }

  async set(data: Record<string, unknown>): Promise<void> {
    this.setSync(data);
  }

  updateSync(patch: Record<string, unknown>): void {
    this.store._update(this.colName, this.id, patch);
  }

  async update(patch: Record<string, unknown>): Promise<void> {
    this.updateSync(patch);
  }
}

class FakeQuery {
  constructor(
    private readonly store: FakeFirestore,
    private readonly colName: string,
    private readonly filters: WhereFilter[],
    private readonly orders: OrderClause[],
    private readonly limitCount: number | null
  ) {}

  doc(id?: string): FakeDocRef {
    return new FakeDocRef(this.store, this.colName, id ?? crypto.randomBytes(10).toString('hex'));
  }

  async add(data: Record<string, unknown>): Promise<FakeDocRef> {
    const ref = this.doc();
    await ref.set(data);
    return ref;
  }

  where(field: string, op: WhereFilter['op'], value: unknown): FakeQuery {
    return new FakeQuery(
      this.store,
      this.colName,
      [...this.filters, { field, op, value }],
      this.orders,
      this.limitCount
    );
  }

  orderBy(field: string, direction: 'asc' | 'desc' = 'asc'): FakeQuery {
    return new FakeQuery(
      this.store,
      this.colName,
      this.filters,
      [...this.orders, { field, direction }],
      this.limitCount
    );
  }

  limit(count: number): FakeQuery {
    return new FakeQuery(this.store, this.colName, this.filters, this.orders, count);
  }

  private evaluate(): Array<[string, Record<string, unknown>]> {
    let rows = this.store._entries(this.colName);

    for (const f of this.filters) {
      const target = comparableValue(f.value);
      rows = rows.filter(([, doc]) => {
        const current = comparableValue(doc[f.field]);
        if (current === undefined || current === null) return false;
        switch (f.op) {
          case '==':
            return current === target;
          case '>=':
            return (current as number) >= (target as number);
          case '<':
            return (current as number) < (target as number);
          case '>':
            return (current as number) > (target as number);
          case '<=':
            return (current as number) <= (target as number);
        }
      });
    }

    if (this.orders.length > 0) {
      rows.sort(([, a], [, b]) => {
        for (const o of this.orders) {
          const av = comparableValue(a[o.field]) as number | string;
          const bv = comparableValue(b[o.field]) as number | string;
          if (av < bv) return o.direction === 'asc' ? -1 : 1;
          if (av > bv) return o.direction === 'asc' ? 1 : -1;
        }
        return 0;
      });
    }

    if (this.limitCount !== null) {
      rows = rows.slice(0, this.limitCount);
    }

    return rows;
  }

  async get() {
    const rows = this.evaluate();
    const docs = rows.map(
      ([id, data]) => new FakeDocSnap(id, new FakeDocRef(this.store, this.colName, id), data)
    );
    return { docs, empty: docs.length === 0, size: docs.length };
  }

  count() {
    return {
      get: async () => ({
        data: () => ({ count: this.evaluate().length }),
      }),
    };
  }
}
