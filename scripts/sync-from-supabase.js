/**
 * Incremental delta sync from the 3 original Supabase databases (MAIN, IDKT, YT)
 * into the unified `sudarshan` schema in PostgreSQL (`DATABASE_URL`).
 *
 * Usage:
 *   node scripts/sync-from-supabase.js           # auto-detect cutoff from MAX(ts) - 2h per table
 *   node scripts/sync-from-supabase.js --days=4  # sync rows created/updated in the last 4 days
 */

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const projectDir = path.resolve(__dirname, '..');
for (const name of ['.env.local', '.env', '.env.supabase.backup']) {
  const p = path.join(projectDir, name);
  if (fs.existsSync(p)) {
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([^#=]+)=(.*)$/);
      if (m && !process.env[m[1].trim()]) {
        process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, '');
      }
    }
  }
}

const daysArg = process.argv.find((a) => a.startsWith('--days='));
const overrideDays = daysArg ? parseFloat(daysArg.split('=')[1]) : null;

const SOURCES = {
  MAIN: {
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  },
  IDKT: {
    url: process.env.NEXT_PUBLIC_SUPABASE_IDKT_URL,
    key: process.env.SUPABASE_IDKT_SERVICE_ROLE_KEY,
  },
  YT: {
    url: process.env.NEXT_PUBLIC_SUPABASE_YT_URL,
    key: process.env.SUPABASE_YT_SERVICE_ROLE_KEY,
  },
};

// Ordered parent-before-child to satisfy all foreign keys
const SYNC_PLAN = [
  // MAIN
  { source: 'MAIN', table: 'profiles', pk: 'id', tsCols: ['updated_at', 'created_at', 'last_visit_at'] },
  { source: 'MAIN', table: 'youtube_channels', pk: 'id', fullSync: true },
  { source: 'MAIN', table: 'youtube_channel_assignments', pk: 'id', tsCols: ['created_at'] },
  { source: 'MAIN', table: 'attendance_machines', pk: 'id', fullSync: true },
  { source: 'MAIN', table: 'attendance_settings', pk: 'id', fullSync: true },
  { source: 'MAIN', table: 'attendance_user_mapping', pk: 'id', tsCols: ['created_at'] },
  { source: 'MAIN', table: 'attendance_exceptions', pk: 'id', tsCols: ['created_at'] },
  { source: 'MAIN', table: 'bcdb', pk: 'id', tsCols: ['updated_at', 'created_at'] },
  { source: 'MAIN', table: 'bcdb_submissions', pk: 'id', tsCols: ['updated_at'] },
  { source: 'MAIN', table: 'harinam_attendance', pk: 'id', tsCols: ['updated_at', 'created_at'] },
  { source: 'MAIN', table: 'lectures', pk: 'id', tsCols: ['created_at'] },
  { source: 'MAIN', table: 'notifications_history', pk: 'id', tsCols: ['created_at'] },
  { source: 'MAIN', table: 'policies', pk: 'id', fullSync: true },
  { source: 'MAIN', table: 'portal_access_settings', pk: 'id', fullSync: true, skipIds: ['cache_mode'] },
  { source: 'MAIN', table: 'prasadam_daily_counts', pk: 'day', tsCols: ['updated_at'] },
  { source: 'MAIN', table: 'push_subscriptions', pk: 'id', tsCols: ['updated_at', 'created_at'] },
  { source: 'MAIN', table: 'travel_submissions', pk: 'id', tsCols: ['updated_at', 'created_at'] },
  { source: 'MAIN', table: 'user_audio_favorites', pk: 'id', tsCols: ['created_at'] },
  { source: 'MAIN', table: 'user_favorite_channels', pk: 'id', tsCols: ['created_at'] },
  { source: 'MAIN', table: 'user_favorites', pk: 'id', tsCols: ['created_at'] },
  { source: 'MAIN', table: 'user_visits', pk: 'id', tsCols: ['visited_at'] },
  { source: 'MAIN', table: 'virtual_machine_attendance', pk: 'id', tsCols: ['updated_at', 'created_at'] },
  { source: 'MAIN', table: 'virtual_machine_incharge_mapping', pk: 'id', fullSync: true },

  // IDKT
  { source: 'IDKT', table: 'store_users', pk: 'id', tsCols: ['updated_at', 'created_at'] },
  { source: 'IDKT', table: 'store_items', pk: 'id', fullSync: true },
  { source: 'IDKT', table: 'store_requests', pk: 'id', tsCols: ['updated_at', 'created_at'] },
  { source: 'IDKT', table: 'store_reimbursements', pk: 'id', tsCols: ['updated_at', 'created_at'] },
  { source: 'IDKT', table: 'store_activity_logs', pk: 'id', tsCols: ['created_at'] },
  { source: 'IDKT', table: 'physical_attendance', pk: 'id', tsCols: ['created_at', 'check_time'] },
  { source: 'IDKT', table: 'idkt_items', pk: 'id', tsCols: ['created_at'], checkCountFirst: true },

  // YT (youtube_channels updates sync fields on existing channel_id rows)
  { source: 'YT', table: 'youtube_channels', pk: 'channel_id', fullSync: true, updateOnlyCols: ['name', 'visibility', 'hide_shorts', 'sync_status', 'last_sync_at', 'sync_error', 'metadata', 'sync_cursor'] },
  { source: 'YT', table: 'yt_playlists', pk: 'id', tsCols: ['updated_at', 'created_at'] },
  { source: 'YT', table: 'yt_videos', pk: 'id', conflictCol: 'video_id', tsCols: ['updated_at', 'created_at', 'published_at'] },
];

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });

async function getTargetColumns(table) {
  const res = await pool.query(
    `SELECT column_name, data_type, udt_name
     FROM information_schema.columns
     WHERE table_schema = 'sudarshan' AND table_name = $1`,
    [table]
  );
  const map = new Map();
  for (const r of res.rows) {
    map.set(r.column_name, { dataType: r.data_type, udtName: r.udt_name });
  }
  return map;
}

async function getCutoffIso(table, tsCols) {
  if (overrideDays !== null && !Number.isNaN(overrideDays)) {
    return new Date(Date.now() - overrideDays * 86400_000).toISOString();
  }
  if (!tsCols || tsCols.length === 0) return null;
  const maxParts = tsCols.map((c) => `MAX("${c}")`).join(', ');
  const res = await pool.query(`SELECT GREATEST(${maxParts}) AS latest FROM sudarshan."${table}"`);
  const latest = res.rows[0]?.latest;
  if (!latest) return null;
  // 2-hour overlap buffer to catch in-flight writes
  return new Date(new Date(latest).getTime() - 2 * 3600_000).toISOString();
}

async function fetchSupabaseRows(sourceCfg, table, tsCols, cutoffIso, pk) {
  const rows = [];
  const pageSize = 1000;
  let offset = 0;

  let filterQs = '';
  if (cutoffIso && tsCols && tsCols.length > 0) {
    if (tsCols.length === 1) {
      filterQs = `&${tsCols[0]}=gte.${encodeURIComponent(cutoffIso)}`;
    } else {
      const orExpr = tsCols.map((c) => `${c}.gte.${cutoffIso}`).join(',');
      filterQs = `&or=(${encodeURIComponent(orExpr)})`;
    }
  }

  while (true) {
    const url = `${sourceCfg.url}/rest/v1/${table}?select=*${filterQs}&order=${pk}.asc`;
    const res = await fetch(url, {
      headers: {
        apikey: sourceCfg.key,
        Authorization: `Bearer ${sourceCfg.key}`,
        Range: `${offset}-${offset + pageSize - 1}`,
      },
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Supabase ${table} HTTP ${res.status}: ${txt}`);
    }
    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }
  return rows;
}

function serializeVal(val, colMeta) {
  if (val === undefined) return null;
  if (val === null) return null;
  if (colMeta && (colMeta.dataType === 'jsonb' || colMeta.dataType === 'json')) {
    return typeof val === 'string' ? val : JSON.stringify(val);
  }
  return val;
}

async function upsertRows(table, pk, rows, colMap, updateOnlyCols, conflictCol) {
  if (rows.length === 0) return 0;
  const targetConflictCol = conflictCol || pk;

  if (updateOnlyCols) {
    let updated = 0;
    for (const row of rows) {
      const cols = updateOnlyCols.filter((c) => c in row && colMap.has(c));
      if (cols.length === 0 || !(pk in row)) continue;
      const sets = cols.map((c, idx) => `"${c}" = $${idx + 1}`).join(', ');
      const vals = cols.map((c) => serializeVal(row[c], colMap.get(c)));
      vals.push(row[pk]);
      const res = await pool.query(
        `UPDATE sudarshan."${table}" SET ${sets} WHERE "${pk}" = $${cols.length + 1}`,
        vals
      );
      updated += res.rowCount || 0;
    }
    return updated;
  }

  const allCols = Object.keys(rows[0]).filter((c) => colMap.has(c));
  if (!allCols.includes(targetConflictCol)) {
    throw new Error(`Conflict key "${targetConflictCol}" missing from fetched rows for ${table}`);
  }

  const nonConflictCols = allCols.filter((c) => c !== targetConflictCol && c !== pk);
  const conflictAction =
    nonConflictCols.length > 0
      ? `DO UPDATE SET ${nonConflictCols.map((c) => `"${c}" = EXCLUDED."${c}"`).join(', ')}`
      : 'DO NOTHING';

  const batchSize = 200;
  let affected = 0;

  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const params = [];
    const valueTuples = [];

    for (const row of chunk) {
      const placeholders = [];
      for (const col of allCols) {
        params.push(serializeVal(row[col], colMap.get(col)));
        placeholders.push(`$${params.length}`);
      }
      valueTuples.push(`(${placeholders.join(', ')})`);
    }

    const sql = `
      INSERT INTO sudarshan."${table}" (${allCols.map((c) => `"${c}"`).join(', ')})
      VALUES ${valueTuples.join(', ')}
      ON CONFLICT ("${targetConflictCol}") ${conflictAction}
    `;
    const res = await pool.query(sql, params);
    affected += res.rowCount || 0;
  }

  // Sync identity/serial sequence if present
  await pool.query(
    `SELECT CASE
       WHEN pg_get_serial_sequence($1, $2) IS NOT NULL THEN
         setval(pg_get_serial_sequence($1, $2), COALESCE((SELECT MAX("${pk}"::bigint) FROM sudarshan."${table}"), 1), true)
       ELSE 0
     END`,
    [`sudarshan.${table}`, pk]
  ).catch(() => {});

  return affected;
}

(async () => {
  console.log(`Starting delta sync (${overrideDays !== null ? `last ${overrideDays} days` : 'auto MAX(ts) - 2h'})...`);
  for (const item of SYNC_PLAN) {
    const src = SOURCES[item.source];
    if (!src?.url || !src?.key) {
      console.warn(`[SKIP] Missing credentials for ${item.source} (${item.table})`);
      continue;
    }
    try {
      if (item.checkCountFirst) {
        const cntRes = await fetch(`${src.url}/rest/v1/${item.table}?select=${item.pk}&limit=1`, {
          headers: { apikey: src.key, Authorization: `Bearer ${src.key}`, Prefer: 'count=exact' },
        });
        const range = cntRes.headers.get('content-range') || '';
        const remoteCount = parseInt(range.split('/')[1] || '-1', 10);
        const localRes = await pool.query(`SELECT count(*)::int AS c FROM sudarshan."${item.table}"`);
        const localCount = localRes.rows[0].c;
        if (remoteCount >= 0 && remoteCount === localCount) {
          console.log(`[OK] ${item.source}.${item.table}: count matches (${localCount}), skipped`);
          continue;
        }
      }
      const colMap = await getTargetColumns(item.table);
      const cutoff = item.fullSync ? null : await getCutoffIso(item.table, item.tsCols);
      let rows = await fetchSupabaseRows(src, item.table, item.tsCols, cutoff, item.pk);
      if (item.skipIds) {
        rows = rows.filter((r) => !item.skipIds.includes(r[item.pk]));
      }
      const affected = await upsertRows(item.table, item.pk, rows, colMap, item.updateOnlyCols, item.conflictCol);
      console.log(`[OK] ${item.source}.${item.table}: fetched=${rows.length}, upserted=${affected}${cutoff ? ` (since ${cutoff})` : ' (full)'}`);
    } catch (err) {
      console.error(`[ERR] ${item.source}.${item.table}:`, err.message);
    }
  }
  await pool.end();
  console.log('Delta sync complete.');
})();
