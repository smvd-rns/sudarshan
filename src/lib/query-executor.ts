import { query } from './db';

export type AllowedSchema = 'sudarshan';

const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const ALLOWED_TABLES: Record<AllowedSchema, Set<string>> = {
  sudarshan: new Set([
    'attendance_exceptions',
    'attendance_machines',
    'attendance_settings',
    'attendance_user_mapping',
    'bcdb',
    'bcdb_submissions',
    'guest_visits',
    'harinam_attendance',
    'idkt_items',
    'lectures',
    'notifications_history',
    'page_analytics',
    'physical_attendance',
    'policies',
    'portal_access_settings',
    'prasadam_daily_counts',
    'profiles',
    'push_subscriptions',
    'store_activity_logs',
    'store_items',
    'store_reimbursements',
    'store_requests',
    'store_users',
    'travel_submissions',
    'user_audio_favorites',
    'user_favorite_channels',
    'user_favorites',
    'user_visits',
    'virtual_machine_attendance',
    'virtual_machine_incharge_mapping',
    'youtube_channel_assignments',
    'youtube_channels',
    'yt_playlists',
    'yt_videos',
  ]),
};

export interface QueryFilter {
  op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'ilike' | 'is' | 'in' | 'contains' | 'not' | 'or';
  column?: string;
  value?: unknown;
  notOp?: string;
}

export interface QueryPayload {
  schema?: AllowedSchema;
  table: string;
  action: 'select' | 'insert' | 'update' | 'upsert' | 'delete';
  columns?: string;
  data?: Record<string, unknown> | Record<string, unknown>[];
  filters?: QueryFilter[];
  orders?: Array<{ column: string; ascending: boolean; nullsFirst?: boolean }>;
  limit?: number;
  range?: { from: number; to: number };
  single?: boolean;
  maybeSingle?: boolean;
  count?: 'exact' | 'planned' | 'estimated';
  head?: boolean;
  onConflict?: string;
  returning?: boolean;
}

function assertIdent(name: string, label: string): string {
  if (!IDENT_RE.test(name)) {
    throw new Error(`Invalid ${label}: ${name}`);
  }
  return `"${name}"`;
}

let columnTypesCache: Map<string, string> | null = null;
async function getColumnTypes(): Promise<Map<string, string>> {
  if (columnTypesCache) return columnTypesCache;
  const res = await query<{ table_name: string; column_name: string; data_type: string }>(
    `SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'sudarshan'`
  );
  const map = new Map<string, string>();
  for (const r of res.rows) {
    map.set(`${r.table_name}.${r.column_name}`, r.data_type);
  }
  columnTypesCache = map;
  return map;
}

function serializeParam(table: string, col: string, v: unknown, colTypes: Map<string, string>): unknown {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v;
  const dt = colTypes.get(`${table}.${col}`);
  if (dt === 'json' || dt === 'jsonb') {
    return typeof v === 'string' ? v : JSON.stringify(v);
  }
  if (dt === 'ARRAY') {
    return v;
  }
  if (typeof v === 'object') {
    if (!Array.isArray(v) || v.some((item) => item !== null && typeof item === 'object')) {
      return JSON.stringify(v);
    }
  }
  return v;
}

interface NestedRelation {
  alias: string;
  table: string;
  columns: string[];
}

function extractNestedRelations(cols?: string): { baseCols: string; relations: NestedRelation[] } {
  if (!cols || cols.trim() === '' || cols.trim() === '*') {
    return { baseCols: '*', relations: [] };
  }
  const relations: NestedRelation[] = [];
  const relRegex = /(?:([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*)?([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^()]*)\)/g;
  const stripped = cols.replace(relRegex, (_match, alias, table, inner) => {
    const innerCols = String(inner)
      .split(',')
      .map((c) => c.trim())
      .filter((c) => c === '*' || IDENT_RE.test(c));
    if (IDENT_RE.test(table) && innerCols.length > 0) {
      relations.push({ alias: alias || table, table, columns: innerCols });
    }
    return '';
  });

  const baseParts = stripped
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const safeCols: string[] = [];
  for (const part of baseParts) {
    if (part === '*') return { baseCols: '*', relations };
    const clean = part.includes(':') ? part.split(':').pop()!.trim() : part;
    if (IDENT_RE.test(clean)) {
      safeCols.push(`"${clean}"`);
    }
  }
  return { baseCols: safeCols.length > 0 ? safeCols.join(', ') : '*', relations };
}

function parseColumns(cols?: string): string {
  return extractNestedRelations(cols).baseCols;
}

const KNOWN_FK_MAP: Record<string, string> = {
  store_items: 'item_id',
  store_users: 'user_id',
  profiles: 'user_id',
  youtube_channels: 'channel_id',
};

async function attachNestedRelations(
  schema: AllowedSchema,
  rows: Record<string, unknown>[],
  relations: NestedRelation[]
): Promise<Record<string, unknown>[]> {
  if (rows.length === 0 || relations.length === 0) return rows;

  for (const rel of relations) {
    const fkCol =
      KNOWN_FK_MAP[rel.table] ||
      (rel.table.endsWith('s') ? `${rel.table.slice(0, -1)}_id` : `${rel.table}_id`);
    if (!(fkCol in rows[0])) continue;

    const relFqTable = ALLOWED_TABLES[schema].has(rel.table)
      ? `"${schema}"."${rel.table}"`
      : null;
    if (!relFqTable) continue;

    const pkCol = rel.table === 'youtube_channels' ? 'channel_id' : 'id';
    const ids = Array.from(new Set(rows.map((r) => r[fkCol]).filter((v) => v !== null && v !== undefined)));
    if (ids.length === 0) {
      for (const row of rows) row[rel.alias] = null;
      continue;
    }

    const selectCols = rel.columns.includes('*')
      ? '*'
      : Array.from(new Set([pkCol, ...rel.columns])).map((c) => `"${c}"`).join(', ');
    const relRes = await query(`SELECT ${selectCols} FROM ${relFqTable} WHERE "${pkCol}" = ANY($1)`, [ids]);
    const lookup = new Map<string, Record<string, unknown>>();
    for (const relRow of relRes.rows) {
      lookup.set(String(relRow[pkCol]), relRow);
    }

    for (const row of rows) {
      const fkVal = row[fkCol];
      row[rel.alias] = fkVal !== null && fkVal !== undefined ? lookup.get(String(fkVal)) ?? null : null;
    }
  }

  return rows;
}

function parseOrExpression(raw: string, params: unknown[]): string {
  // Supports simple PostgREST OR clauses like "col1.ilike.%foo%,col2.eq.bar"
  const clauses = raw.split(',').map((c) => c.trim()).filter(Boolean);
  const sqlParts: string[] = [];
  for (const clause of clauses) {
    const firstDot = clause.indexOf('.');
    if (firstDot === -1) continue;
    const col = clause.slice(0, firstDot);
    const rest = clause.slice(firstDot + 1);
    const secondDot = rest.indexOf('.');
    if (secondDot === -1) continue;
    const op = rest.slice(0, secondDot).toLowerCase();
    const val = rest.slice(secondDot + 1);
    if (!IDENT_RE.test(col)) continue;
    const colSql = `"${col}"`;

    if (op === 'eq') {
      params.push(val);
      sqlParts.push(`${colSql} = $${params.length}`);
    } else if (op === 'neq') {
      params.push(val);
      sqlParts.push(`${colSql} <> $${params.length}`);
    } else if (op === 'ilike') {
      params.push(val.replace(/\*/g, '%'));
      sqlParts.push(`${colSql} ILIKE $${params.length}`);
    } else if (op === 'like') {
      params.push(val.replace(/\*/g, '%'));
      sqlParts.push(`${colSql} LIKE $${params.length}`);
    } else if (op === 'gt') {
      params.push(val);
      sqlParts.push(`${colSql} > $${params.length}`);
    } else if (op === 'gte') {
      params.push(val);
      sqlParts.push(`${colSql} >= $${params.length}`);
    } else if (op === 'lt') {
      params.push(val);
      sqlParts.push(`${colSql} < $${params.length}`);
    } else if (op === 'lte') {
      params.push(val);
      sqlParts.push(`${colSql} <= $${params.length}`);
    } else if (op === 'is') {
      if (val === 'null') sqlParts.push(`${colSql} IS NULL`);
      else if (val === 'true') sqlParts.push(`${colSql} IS TRUE`);
      else if (val === 'false') sqlParts.push(`${colSql} IS FALSE`);
    }
  }
  return sqlParts.length > 0 ? `(${sqlParts.join(' OR ')})` : '';
}

function buildWhere(filters: QueryFilter[] | undefined, params: unknown[]): string {
  if (!filters || filters.length === 0) return '';
  const clauses: string[] = [];

  for (const f of filters) {
    if (f.op === 'or' && typeof f.value === 'string') {
      const orSql = parseOrExpression(f.value, params);
      if (orSql) clauses.push(orSql);
      continue;
    }
    if (!f.column) continue;
    const col = assertIdent(f.column, 'column');

    switch (f.op) {
      case 'eq':
        params.push(f.value);
        clauses.push(`${col} = $${params.length}`);
        break;
      case 'neq':
        params.push(f.value);
        clauses.push(`${col} <> $${params.length}`);
        break;
      case 'gt':
        params.push(f.value);
        clauses.push(`${col} > $${params.length}`);
        break;
      case 'gte':
        params.push(f.value);
        clauses.push(`${col} >= $${params.length}`);
        break;
      case 'lt':
        params.push(f.value);
        clauses.push(`${col} < $${params.length}`);
        break;
      case 'lte':
        params.push(f.value);
        clauses.push(`${col} <= $${params.length}`);
        break;
      case 'like':
        params.push(f.value);
        clauses.push(`${col} LIKE $${params.length}`);
        break;
      case 'ilike':
        params.push(f.value);
        clauses.push(`${col} ILIKE $${params.length}`);
        break;
      case 'is':
        if (f.value === null || f.value === 'null') clauses.push(`${col} IS NULL`);
        else if (f.value === true) clauses.push(`${col} IS TRUE`);
        else if (f.value === false) clauses.push(`${col} IS FALSE`);
        break;
      case 'in': {
        const arr = Array.isArray(f.value) ? f.value : [];
        if (arr.length === 0) {
          clauses.push('FALSE');
        } else {
          params.push(arr);
          clauses.push(`${col} = ANY($${params.length})`);
        }
        break;
      }
      case 'contains':
        params.push(Array.isArray(f.value) ? f.value : JSON.stringify(f.value));
        clauses.push(`${col} @> $${params.length}`);
        break;
      case 'not':
        if (f.notOp === 'is' && (f.value === null || f.value === 'null')) {
          clauses.push(`${col} IS NOT NULL`);
        } else if (f.notOp === 'eq') {
          params.push(f.value);
          clauses.push(`${col} <> $${params.length}`);
        } else if (f.notOp === 'in' && Array.isArray(f.value)) {
          if (f.value.length > 0) {
            params.push(f.value);
            clauses.push(`NOT (${col} = ANY($${params.length}))`);
          }
        }
        break;
    }
  }

  return clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : '';
}

function resolveSchemaAndTable(schemaInput: string | undefined, table: string): { schema: AllowedSchema; fqTable: string } {
  const s: AllowedSchema =
    !schemaInput || schemaInput === 'public' || schemaInput === 'yt' || schemaInput === 'idkt' || schemaInput === 'sudarshan'
      ? 'sudarshan'
      : (schemaInput as AllowedSchema);
  if (!(s in ALLOWED_TABLES)) {
    throw new Error(`Disallowed schema: ${s}`);
  }
  if (!ALLOWED_TABLES[s].has(table)) {
    throw new Error(`Disallowed table: ${s}.${table}`);
  }
  return { schema: s, fqTable: `"${s}"."${table}"` };
}

export interface QueryResponse {
  data: unknown;
  error: { message: string; code?: string } | null;
  count?: number | null;
}

export async function executeLocalQuery(payload: QueryPayload): Promise<QueryResponse> {
  try {
    const { schema: resolvedSchema, fqTable } = resolveSchemaAndTable(payload.schema, payload.table);
    const params: unknown[] = [];

    if (payload.action === 'select') {
      const { baseCols: cols, relations } = extractNestedRelations(payload.columns);
      const where = buildWhere(payload.filters, params);

      let totalCount: number | null = null;
      if (payload.count) {
        const countRes = await query<{ cnt: string }>(`SELECT count(*) AS cnt FROM ${fqTable}${where}`, params);
        totalCount = Number(countRes.rows[0]?.cnt ?? 0);
        if (payload.head) {
          return { data: null, error: null, count: totalCount };
        }
      }

      let orderSql = '';
      if (payload.orders && payload.orders.length > 0) {
        const orderParts = payload.orders.map((o) => {
          const c = assertIdent(o.column, 'order column');
          const dir = o.ascending ? 'ASC' : 'DESC';
          const nulls = o.nullsFirst === true ? ' NULLS FIRST' : o.nullsFirst === false ? ' NULLS LAST' : '';
          return `${c} ${dir}${nulls}`;
        });
        orderSql = ` ORDER BY ${orderParts.join(', ')}`;
      }

      let limitSql = '';
      if (payload.range) {
        const offset = Math.max(0, Math.floor(payload.range.from));
        const limit = Math.max(0, Math.floor(payload.range.to - payload.range.from + 1));
        params.push(limit, offset);
        limitSql = ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
      } else if (typeof payload.limit === 'number' && payload.limit >= 0) {
        params.push(Math.floor(payload.limit));
        limitSql = ` LIMIT $${params.length}`;
      }

      const res = await query(`SELECT ${cols} FROM ${fqTable}${where}${orderSql}${limitSql}`, params);
      const hydratedRows = await attachNestedRelations(resolvedSchema, res.rows, relations);

      if (payload.single) {
        if (hydratedRows.length === 0) {
          return { data: null, error: { message: 'Row not found', code: 'PGRST116' }, count: totalCount };
        }
        return { data: hydratedRows[0], error: null, count: totalCount };
      }
      if (payload.maybeSingle) {
        return { data: hydratedRows[0] ?? null, error: null, count: totalCount };
      }
      return { data: hydratedRows, error: null, count: totalCount };
    }

    if (payload.action === 'insert' || payload.action === 'upsert') {
      const rows = Array.isArray(payload.data) ? payload.data : payload.data ? [payload.data] : [];
      if (rows.length === 0) return { data: [], error: null };

      const colTypes = await getColumnTypes();
      const colNames = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
      const colsSql = colNames.map((c) => assertIdent(c, 'column')).join(', ');

      const valueTuples = rows.map((row) => {
        const placeholders = colNames.map((c) => {
          params.push(serializeParam(payload.table, c, row[c], colTypes));
          return `$${params.length}`;
        });
        return `(${placeholders.join(', ')})`;
      });

      let conflictSql = '';
      const effectiveConflict =
        payload.onConflict ||
        (colNames.includes('id') ? 'id' : colNames.includes('day') ? 'day' : undefined);
      if (payload.action === 'upsert' && effectiveConflict) {
        const conflictColList = effectiveConflict.split(',').map((c) => c.trim());
        const conflictCols = conflictColList
          .map((c) => assertIdent(c, 'conflict column'))
          .join(', ');
        const updates = colNames
          .filter((c) => !conflictColList.includes(c))
          .map((c) => `${assertIdent(c, 'column')} = EXCLUDED.${assertIdent(c, 'column')}`);
        conflictSql = updates.length > 0
          ? ` ON CONFLICT (${conflictCols}) DO UPDATE SET ${updates.join(', ')}`
          : ` ON CONFLICT (${conflictCols}) DO NOTHING`;
      }

      const retCols = payload.returning !== false ? ` RETURNING ${parseColumns(payload.columns)}` : '';
      const res = await query(
        `INSERT INTO ${fqTable} (${colsSql}) VALUES ${valueTuples.join(', ')}${conflictSql}${retCols}`,
        params
      );

      if (payload.single) return { data: res.rows[0] ?? null, error: null };
      if (payload.maybeSingle) return { data: res.rows[0] ?? null, error: null };
      return { data: res.rows, error: null };
    }

    if (payload.action === 'update') {
      const row = (Array.isArray(payload.data) ? payload.data[0] : payload.data) || {};
      const entries = Object.entries(row);
      if (entries.length === 0) return { data: [], error: null };

      const colTypes = await getColumnTypes();
      const setSql = entries
        .map(([k, v]) => {
          params.push(serializeParam(payload.table, k, v, colTypes));
          return `${assertIdent(k, 'column')} = $${params.length}`;
        })
        .join(', ');

      const where = buildWhere(payload.filters, params);
      const retCols = payload.returning !== false ? ` RETURNING ${parseColumns(payload.columns)}` : '';
      const res = await query(`UPDATE ${fqTable} SET ${setSql}${where}${retCols}`, params);

      if (payload.single) return { data: res.rows[0] ?? null, error: null };
      if (payload.maybeSingle) return { data: res.rows[0] ?? null, error: null };
      return { data: res.rows, error: null };
    }

    if (payload.action === 'delete') {
      const where = buildWhere(payload.filters, params);
      const retCols = payload.returning !== false ? ` RETURNING ${parseColumns(payload.columns)}` : '';
      const res = await query(`DELETE FROM ${fqTable}${where}${retCols}`, params);
      return { data: res.rows, error: null };
    }

    return { data: null, error: { message: `Unsupported action: ${payload.action}` } };
  } catch (err: unknown) {
    const e = err as { message?: string; code?: string };
    return { data: null, error: { message: e.message || 'Database query error', code: e.code } };
  }
}

export async function executeLocalRpc(
  schema: AllowedSchema,
  fnName: string,
  args: Record<string, unknown> = {}
): Promise<QueryResponse> {
  try {
    if (fnName === 'get_user_accessible_channels') {
      const res = await query(
        `SELECT * FROM sudarshan.get_user_accessible_channels($1::uuid)`,
        [args.requesting_user_id ?? null]
      );
      return { data: res.rows, error: null };
    }

    if (fnName === 'search_youtube_content') {
      const res = await query(
        `SELECT * FROM sudarshan.search_youtube_content($1::text, $2::text[], $3::int, $4::uuid)`,
        [
          args.query_text ?? '',
          args.channel_ids ?? null,
          args.max_limit ?? 200,
          args.requesting_user_id ?? null,
        ]
      );
      return { data: res.rows, error: null };
    }

    if (fnName === 'get_random_shorts') {
      const res = await query(
        `SELECT * FROM sudarshan.get_random_shorts($1::text[], $2::int)`,
        [args.channel_ids ?? null, args.max_limit ?? 20]
      );
      return { data: res.rows, error: null };
    }

    return { data: null, error: { message: `Unknown RPC function: ${fnName} in schema ${schema}` } };
  } catch (err: unknown) {
    const e = err as { message?: string; code?: string };
    return { data: null, error: { message: e.message || 'RPC execution error', code: e.code } };
  }
}
