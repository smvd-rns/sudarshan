/* eslint-disable @typescript-eslint/no-explicit-any */

export type AllowedSchema = 'sudarshan';

export type PostgrestResponse<T = any> = {
  data: T[] | null;
  error: any;
  count: number | null;
};

export type PostgrestSingleResponse<T = any> = {
  data: T | null;
  error: any;
  count: number | null;
};

interface QueryFilter {
  op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'ilike' | 'is' | 'in' | 'contains' | 'not' | 'or';
  column?: string;
  value?: unknown;
  notOp?: string;
}

interface ServerBridge {
  executeLocalQuery: (payload: any) => Promise<{ data: any; error: any; count?: number | null }>;
  executeLocalRpc: (schema: AllowedSchema, fn: string, args?: Record<string, unknown>) => Promise<{ data: any; error: any }>;
  verifyPasswordLogin: (email: string, password: string) => Promise<any>;
  createLocalUser: (params: any) => Promise<any>;
  createSessionForUser: (user: any) => any;
  getSessionFromToken: (token?: string | null) => Promise<any>;
  listLocalUsers: () => Promise<any[]>;
  deleteLocalUser: (id: string) => Promise<void>;
}

function getServerBridge(): ServerBridge | null {
  if (typeof window !== 'undefined') return null;
  return ((globalThis as Record<string, unknown>).__sudarshanServer as ServerBridge) ?? null;
}

function getBaseUrl(): string {
  if (typeof window !== 'undefined') return '';
  return process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXTAUTH_URL || 'http://127.0.0.1:3100';
}

async function runQuery(payload: any): Promise<{ data: any; error: any; count?: number | null }> {
  const bridge = getServerBridge();
  if (bridge) {
    return bridge.executeLocalQuery(payload);
  }
  const res = await fetch(`${getBaseUrl()}/api/db/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
  });
  return res.json();
}

async function runRpc(schema: AllowedSchema, fn: string, args?: Record<string, unknown>) {
  const bridge = getServerBridge();
  if (bridge) {
    return bridge.executeLocalRpc(schema, fn, args);
  }
  const res = await fetch(`${getBaseUrl()}/api/db/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'rpc', schema, fn, args }),
    cache: 'no-store',
  });
  return res.json();
}

class LocalQueryBuilder<T = any[]> implements PromiseLike<{ data: T; error: any; count: number | null }> {
  private schema: AllowedSchema;
  private table: string;
  private action: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private columns = '*';
  private bodyData: any = undefined;
  private filters: QueryFilter[] = [];
  private orders: Array<{ column: string; ascending: boolean; nullsFirst?: boolean }> = [];
  private limitVal?: number;
  private rangeVal?: { from: number; to: number };
  private isSingle = false;
  private isMaybeSingle = false;
  private countOpt?: 'exact' | 'planned' | 'estimated';
  private headOpt?: boolean;
  private onConflictVal?: string;

  constructor(schema: AllowedSchema, table: string) {
    this.schema = schema;
    this.table = table;
  }

  select(columns = '*', options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }) {
    if (this.action === 'select' || !this.bodyData) {
      this.action = 'select';
    }
    this.columns = columns;
    if (options?.count) this.countOpt = options.count;
    if (options?.head) this.headOpt = options.head;
    return this;
  }

  insert(values: any, _options?: any) {
    this.action = 'insert';
    this.bodyData = values;
    return this;
  }

  update(values: any, _options?: any) {
    this.action = 'update';
    this.bodyData = values;
    return this;
  }

  upsert(values: any, options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.action = 'upsert';
    this.bodyData = values;
    if (options?.onConflict) this.onConflictVal = options.onConflict;
    return this;
  }

  delete(_options?: any) {
    this.action = 'delete';
    return this;
  }

  eq(column: string, value: any) {
    this.filters.push({ op: 'eq', column, value });
    return this;
  }

  neq(column: string, value: any) {
    this.filters.push({ op: 'neq', column, value });
    return this;
  }

  gt(column: string, value: any) {
    this.filters.push({ op: 'gt', column, value });
    return this;
  }

  gte(column: string, value: any) {
    this.filters.push({ op: 'gte', column, value });
    return this;
  }

  lt(column: string, value: any) {
    this.filters.push({ op: 'lt', column, value });
    return this;
  }

  lte(column: string, value: any) {
    this.filters.push({ op: 'lte', column, value });
    return this;
  }

  like(column: string, value: string) {
    this.filters.push({ op: 'like', column, value });
    return this;
  }

  ilike(column: string, value: string) {
    this.filters.push({ op: 'ilike', column, value });
    return this;
  }

  is(column: string, value: null | boolean) {
    this.filters.push({ op: 'is', column, value });
    return this;
  }

  in(column: string, values: any[]) {
    this.filters.push({ op: 'in', column, value: values });
    return this;
  }

  contains(column: string, value: any) {
    this.filters.push({ op: 'contains', column, value });
    return this;
  }

  not(column: string, operator: string, value: any) {
    this.filters.push({ op: 'not', column, notOp: operator, value });
    return this;
  }

  or(expr: string) {
    this.filters.push({ op: 'or', value: expr });
    return this;
  }

  match(obj: Record<string, any>) {
    for (const [k, v] of Object.entries(obj)) {
      this.filters.push({ op: 'eq', column: k, value: v });
    }
    return this;
  }

  filter(column: string, operator: string, value: any) {
    if (operator === 'eq' || operator === 'neq' || operator === 'gt' || operator === 'gte' || operator === 'lt' || operator === 'lte' || operator === 'like' || operator === 'ilike' || operator === 'is' || operator === 'in') {
      this.filters.push({ op: operator, column, value });
    }
    return this;
  }

  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) {
    this.orders.push({
      column,
      ascending: options?.ascending !== false,
      nullsFirst: options?.nullsFirst,
    });
    return this;
  }

  limit(n: number) {
    this.limitVal = n;
    return this;
  }

  range(from: number, to: number) {
    this.rangeVal = { from, to };
    return this;
  }

  single(): LocalQueryBuilder<any> {
    this.isSingle = true;
    return this as unknown as LocalQueryBuilder<any>;
  }

  maybeSingle(): LocalQueryBuilder<any> {
    this.isMaybeSingle = true;
    return this as unknown as LocalQueryBuilder<any>;
  }

  abortSignal(_signal: AbortSignal) {
    return this;
  }

  private execute(): Promise<{ data: T; error: any; count: number | null }> {
    return runQuery({
      schema: this.schema,
      table: this.table,
      action: this.action,
      columns: this.columns,
      data: this.bodyData,
      filters: this.filters,
      orders: this.orders,
      limit: this.limitVal,
      range: this.rangeVal,
      single: this.isSingle,
      maybeSingle: this.isMaybeSingle,
      count: this.countOpt,
      head: this.headOpt,
      onConflict: this.onConflictVal,
    }).then((res) => ({ data: res.data as T, error: res.error, count: res.count ?? null }));
  }

  then<TResult1 = { data: T; error: any; count: number | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: T; error: any; count: number | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

type AuthListener = (event: string, session: any) => void;
const authListeners = new Set<AuthListener>();

function notifyAuthListeners(event: string, session: any) {
  for (const cb of authListeners) {
    try {
      cb(event, session);
    } catch {
      // ignore listener errors
    }
  }
}

async function callAuthApi(payload: Record<string, any>) {
  const res = await fetch(`${getBaseUrl()}/api/auth/local`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
  });
  return res.json();
}

export class LocalDbClient {
  private schema: AllowedSchema;

  constructor(schema: AllowedSchema = 'sudarshan') {
    this.schema = schema;
  }

  from(table: string) {
    return new LocalQueryBuilder(this.schema, table);
  }

  schemaClient(_schema: string) {
    return new LocalDbClient('sudarshan');
  }

  rpc(fn: string, args?: Record<string, unknown>): Promise<{ data: any; error: any }> {
    return runRpc(this.schema, fn, args);
  }

  channel(_name: string) {
    const ch: {
      on: (event: string, filter: any, cb?: (payload: any) => void) => typeof ch;
      subscribe: (cb?: (status: string) => void) => typeof ch;
      send: (payload: any) => Promise<string>;
      unsubscribe: () => Promise<string>;
    } = {
      on: () => ch,
      subscribe: () => ch,
      send: async () => 'ok',
      unsubscribe: async () => 'ok',
    };
    return ch;
  }

  removeChannel(_ch: any) {
    return Promise.resolve('ok');
  }

  auth = {
    getSession: async () => {
      if (typeof window === 'undefined') {
        return { data: { session: null }, error: null };
      }
      const res = await callAuthApi({ action: 'session' });
      return { data: { session: res.data?.session ?? null }, error: res.error ?? null };
    },

    getUser: async (token?: string) => {
      const bridge = getServerBridge();
      if (bridge && token) {
        const session = await bridge.getSessionFromToken(token);
        return { data: { user: session?.user ?? null }, error: null };
      }
      const res = await fetch(`${getBaseUrl()}/api/auth/local`, {
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        cache: 'no-store',
      });
      const json = await res.json();
      return { data: { user: json.user ?? null }, error: null };
    },

    signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
      const res = await callAuthApi({ action: 'login', email, password });
      if (!res.error && res.data?.session) {
        notifyAuthListeners('SIGNED_IN', res.data.session);
      }
      return res;
    },

    signInWithOAuth: async (_params: any) => {
      return {
        data: { provider: 'local', url: null },
        error: { message: 'OAuth is disabled in self-hosted mode. Please sign in with email and password.' },
      };
    },

    signUp: async (params: any) => {
      const res = await callAuthApi({ action: 'signup', ...params });
      if (!res.error && res.data?.session) {
        notifyAuthListeners('SIGNED_IN', res.data.session);
      }
      return res;
    },

    signOut: async () => {
      await callAuthApi({ action: 'logout' });
      notifyAuthListeners('SIGNED_OUT', null);
      return { error: null };
    },

    onAuthStateChange: (callback: AuthListener) => {
      authListeners.add(callback);
      if (typeof window !== 'undefined') {
        callAuthApi({ action: 'session' })
          .then((res) => callback('INITIAL_SESSION', res.data?.session ?? null))
          .catch(() => callback('INITIAL_SESSION', null));
      }
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              authListeners.delete(callback);
            },
          },
        },
      };
    },

    admin: {
      listUsers: async (_params?: any): Promise<{ data: { users: any[] }; error: any }> => {
        const bridge = getServerBridge();
        if (bridge) {
          const users = await bridge.listLocalUsers();
          return { data: { users }, error: null };
        }
        return callAuthApi({ action: 'admin.listUsers' });
      },

      createUser: async (params: any) => {
        const bridge = getServerBridge();
        if (bridge) {
          const user = await bridge.createLocalUser(params);
          return { data: { user }, error: null };
        }
        return callAuthApi({ action: 'admin.createUser', ...params });
      },

      deleteUser: async (id: string) => {
        const bridge = getServerBridge();
        if (bridge) {
          await bridge.deleteLocalUser(id);
          return { data: {}, error: null };
        }
        return callAuthApi({ action: 'admin.deleteUser', id });
      },
    },
  };

  storage = {
    listBuckets: async (): Promise<{ data: any[]; error: any }> => {
      const res = await fetch(`${getBaseUrl()}/api/storage/local`, { cache: 'no-store' });
      return res.json();
    },

    createBucket: async (_name: string, _options?: any) => {
      return { data: { name: _name }, error: null };
    },

    from: (bucket: string) => ({
      upload: async (filePath: string, file: Blob | File | ArrayBuffer | Uint8Array, _options?: any) => {
        const formData = new FormData();
        formData.append('bucket', bucket);
        formData.append('path', filePath);
        if (file instanceof Blob) {
          formData.append('file', file);
        } else {
          const copy = file instanceof ArrayBuffer ? file.slice(0) : file.slice().buffer;
          formData.append('file', new Blob([copy]));
        }
        const res = await fetch(`${getBaseUrl()}/api/storage/local`, {
          method: 'POST',
          body: formData,
        });
        return res.json();
      },

      getPublicUrl: (filePath: string) => ({
        data: { publicUrl: `/uploads/${bucket}/${filePath.replace(/^\/+/, '')}` },
      }),
    }),
  };
}

export function createClient(_urlOrSchema?: string, _key?: string, _options?: any): LocalDbClient {
  return new LocalDbClient('sudarshan');
}
