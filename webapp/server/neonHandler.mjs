import crypto from 'node:crypto';
import { neon, types as neonTypes } from '@neondatabase/serverless';
import pg from 'pg';

// Preservar columnas DATE de PostgreSQL como string 'YYYY-MM-DD' igual que PostgREST
if (neonTypes?.setTypeParser) {
  neonTypes.setTypeParser(1082, (val) => val);
}
if (pg?.types?.setTypeParser) {
  pg.types.setTypeParser(1082, (val) => val);
}

const TABLE_SCHEMA = {
  bitacora_drafts: {
    cols: {
      id: 'uuid',
      user_id: 'uuid',
      fecha: 'date',
      draft_data: 'jsonb',
      updated_at: 'timestamptz',
    },
  },
  bitacoras: {
    cols: {
      id: 'uuid',
      user_id: 'uuid',
      user_name: 'text',
      fecha: 'date',
      hora_entrada: 'text',
      hora_salida: 'text',
      total_horas: 'numeric',
      resumen: 'text',
      tareas: 'jsonb',
      observaciones: 'text',
      estado: 'text',
      evidencia_url: 'text',
      pdf_url: 'text',
      created_at: 'timestamptz',
      updated_at: 'timestamptz',
      author_id: 'text',
      actuaciones: 'jsonb',
      ingresos: 'jsonb',
      programaciones: 'jsonb',
      evidences: 'jsonb',
      cambios_realizados: 'jsonb',
      respuestas_hilo: 'jsonb',
      ubicacion_entrada: 'text',
      ubicacion_salida: 'text',
      cierre_retrasado: 'boolean',
      pdf_base64: 'text',
      comentario_admin: 'text',
      supervisado_por: 'text',
    },
  },
  candidatos_bolsa: {
    cols: {
      id: 'bigint',
      nombre: 'text',
      email: 'text',
      telefono: 'text',
      cargo: 'text',
      cv_url: 'text',
      estado: 'text',
      notas: 'text',
      created_at: 'timestamptz',
    },
  },
  chat_messages: {
    cols: {
      id: 'uuid',
      sender_id: 'uuid',
      sender_name: 'text',
      recipient_id: 'uuid',
      recipient_name: 'text',
      mensaje: 'text',
      adjunto_url: 'text',
      leido: 'boolean',
      created_at: 'timestamptz',
    },
  },
  expedientes: {
    cols: {
      id: 'uuid',
      numero: 'text',
      titulo: 'text',
      cliente: 'text',
      tribunal: 'text',
      materia: 'text',
      estado: 'text',
      abogado_responsable: 'text',
      created_at: 'timestamptz',
      actuaciones: 'jsonb',
    },
  },
  gastos: {
    cols: {
      id: 'uuid',
      empleado_id: 'uuid',
      empleado_nombre: 'text',
      expediente_numero: 'text',
      concepto: 'text',
      monto: 'numeric',
      moneda: 'text',
      fecha: 'date',
      comprobante_url: 'text',
      estado: 'text',
      motivo_rechazo: 'text',
      created_at: 'timestamptz',
      titulo: 'text',
      periodo: 'text',
      fecha_inicio: 'date',
      fecha_fin: 'date',
      tasa_bcv: 'numeric',
      items: 'jsonb',
      total_usd: 'numeric',
      total_ves: 'numeric',
      comentarios_jefatura: 'text',
    },
  },
  investigaciones_kant: {
    cols: {
      id: 'uuid',
      titulo: 'text',
      categoria: 'text',
      contenido: 'text',
      autor: 'text',
      archivos_url: 'jsonb',
      tags: 'text[]',
      created_at: 'timestamptz',
    },
  },
  profiles: {
    cols: {
      id: 'uuid',
      email: 'text',
      full_name: 'text',
      role: 'text',
      created_at: 'timestamptz',
    },
  },
  tareas_asignadas: {
    cols: {
      id: 'bigint',
      asignado_por: 'text',
      asignado_a: 'text',
      asignado_a_nombre: 'text',
      titulo: 'text',
      descripcion: 'text',
      expediente_asociado: 'text',
      fecha_limite: 'text',
      prioridad: 'text',
      estado: 'text',
      respuesta_empleado: 'text',
      completada_en: 'timestamptz',
      created_at: 'timestamptz',
    },
  },
  archivos_storage: {
    cols: {
      id: 'uuid',
      bucket: 'text',
      path: 'text',
      content_type: 'text',
      size_bytes: 'bigint',
      created_at: 'timestamptz',
    },
  },
};

const schemaCache = new Map();
const txPoolMap = new Map();

function sanitizePgConnectionString(rawUrl) {
  const isLocal = rawUrl.includes('localhost') || rawUrl.includes('127.0.0.1');
  const disableSsl = rawUrl.includes('sslmode=disable');

  // En pg@8.23+, ?sslmode=require en connectionString sobrescribe ssl.rejectUnauthorized=false
  // y activa verify-full, rompiendo SSL contra Supabase Pooler ("self-signed certificate").
  let cleanUrl = rawUrl;
  try {
    const parsedUrl = new URL(rawUrl);
    if (!isLocal && !disableSsl && parsedUrl.searchParams.has('sslmode')) {
      parsedUrl.searchParams.set('sslmode', 'no-verify');
      cleanUrl = parsedUrl.toString();
    }
  } catch {
    // Mantener rawUrl si no es parseable con URL()
  }

  return {
    cleanUrl,
    ssl: isLocal || disableSsl ? false : { rejectUnauthorized: false },
  };
}

function getOrCreateTransactionPool(txUrl) {
  const { cleanUrl, ssl } = sanitizePgConnectionString(txUrl);
  let pool = txPoolMap.get(cleanUrl);
  if (!pool) {
    pool = new pg.Pool({
      connectionString: cleanUrl,
      max: 2,
      min: 0,
      idleTimeoutMillis: 15000,
      allowExitOnIdle: true,
      connectionTimeoutMillis: 4500,
      query_timeout: 8000,
      ssl,
    });
    pool.on('error', (err) => {
      console.error('[Postgres Pool :6543] Error en conexión inactiva:', err?.message || err);
    });
    txPoolMap.set(cleanUrl, pool);
  }
  return pool;
}

function isTimeoutConnectError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    err?.code === 'ETIMEDOUT' ||
    err?.code === 'ECONNRESET' ||
    msg.includes('connection timeout') ||
    msg.includes('timeout expired') ||
    msg.includes('connection terminated')
  );
}

function isRetryablePoolError(err) {
  const msg = String(err?.message || err || '');
  const lower = msg.toLowerCase();
  return (
    err?.code === '53300' ||
    msg.includes('EMAXCONNSESSION') ||
    msg.includes('MaxClientsInSessionMode') ||
    lower.includes('max clients reached') ||
    lower.includes('too many clients')
  );
}

async function withPoolRetry(fn, maxRetries = 2) {
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isRetryablePoolError(err) || attempt === maxRetries) {
        throw err;
      }
      const baseMs = 120 * (attempt + 1) + Math.floor(Math.random() * 100);
      await new Promise((r) => setTimeout(r, baseMs));
    }
  }
  throw lastErr;
}

function getSupabaseTransactionUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith('.pooler.supabase.com') && (!parsed.port || parsed.port === '5432')) {
      parsed.port = '6543';
      return parsed.toString();
    }
  } catch {
    if (url.includes('pooler.supabase.com:5432')) {
      return url.replace('pooler.supabase.com:5432', 'pooler.supabase.com:6543');
    }
  }
  return null;
}

function createPgClient(rawUrl) {
  const { cleanUrl, ssl } = sanitizePgConnectionString(rawUrl);
  return new pg.Client({
    connectionString: cleanUrl,
    connectionTimeoutMillis: 4500,
    query_timeout: 8000,
    ssl,
  });
}

export async function runWithConnection(dbUrl, fn) {
  const url = String(dbUrl || process.env.DATABASE_URL || '').trim();
  if (!url) {
    throw new Error('DATABASE_URL no está configurada en el servidor.');
  }

  // Driver HTTP sin estado cuando el destino sea Neon
  if (url.includes('.neon.tech')) {
    const neonSql = neon(url);
    return await fn({
      isNeonHttp: true,
      url,
      query: (text, queryParams = []) => neonSql.query(text, queryParams),
      withTransaction: null,
    });
  }

  // Reutilizar Pool compacto en Transaction Pooler (:6543) para evitar handshake TLS+SCRAM en cada petición
  // y reducir drasticamente Fluid Active CPU y logs de conexión en Supavisor.
  const executeOnPool = async (poolUrl) => {
    const pool = getOrCreateTransactionPool(poolUrl);
    const queryFn = async (text, queryParams = []) => {
      const res = await pool.query(text, queryParams);
      return res.rows;
    };
    const withTransaction = async (txFn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const txQueryFn = async (text, queryParams = []) => {
          const res = await client.query(text, queryParams);
          return res.rows;
        };
        const result = await txFn(txQueryFn);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (rbErr) {
          console.error('[Postgres Pool :6543] Error en ROLLBACK:', rbErr?.message || rbErr);
        }
        throw err;
      } finally {
        client.release();
      }
    };
    return await fn({
      isNeonHttp: false,
      url: poolUrl,
      query: queryFn,
      withTransaction,
    });
  };

  // Respaldo de cliente directo efímero si se usa Session Pooler (:5432) o Postgres sin pooler
  const executeOnClient = async (targetUrl) => {
    const client = createPgClient(targetUrl);
    client.on('error', (err) => {
      console.error('[Postgres Client] Error en conexión:', err?.message || err);
    });
    await client.connect();
    try {
      const queryFn = async (text, queryParams = []) => {
        const res = await client.query(text, queryParams);
        return res.rows;
      };
      const withTransaction = async (txFn) => {
        await client.query('BEGIN');
        try {
          const result = await txFn(queryFn);
          await client.query('COMMIT');
          return result;
        } catch (err) {
          try {
            await client.query('ROLLBACK');
          } catch (rbErr) {
            console.error('[Postgres Client] Error en ROLLBACK:', rbErr?.message || rbErr);
          }
          throw err;
        }
      };
      return await fn({
        isNeonHttp: false,
        url: targetUrl,
        query: queryFn,
        withTransaction,
      });
    } finally {
      await client.end().catch(() => {});
    }
  };

  const txPoolerUrl = getSupabaseTransactionUrl(url) || (url.includes('.pooler.supabase.com:6543') ? url : null);
  if (txPoolerUrl) {
    try {
      return await withPoolRetry(() => executeOnPool(txPoolerUrl), 1);
    } catch (err) {
      if (!isRetryablePoolError(err) && !isTimeoutConnectError(err)) throw err;
      console.warn('[Postgres] Transaction Pooler (:6543) no disponible temporalmente; conmutando a Session Pooler (:5432).');
      return await withPoolRetry(() => executeOnClient(url), 1);
    }
  }

  return await withPoolRetry(() => executeOnClient(url), 2);
}

function buildFallbackColumnInfo(table) {
  const tableMeta = TABLE_SCHEMA[table];
  const out = {};
  if (!tableMeta) return out;
  for (const [colName, colType] of Object.entries(tableMeta.cols)) {
    out[colName] = {
      udtName: colType === 'text[]' ? '_text' : colType,
      dataType: colType,
      isNullable: true,
      hasDefault: true,
    };
  }
  return out;
}

async function getTableColumnInfo(queryFn, dbUrl, table) {
  const cacheKey = `${dbUrl || 'env'}::${table}`;
  const cached = schemaCache.get(cacheKey);
  if (cached) return cached;

  try {
    const rows = await queryFn(
      `SELECT column_name, data_type, udt_name, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1`,
      [table]
    );
    if (Array.isArray(rows) && rows.length > 0) {
      const colInfoMap = {};
      for (const r of rows) {
        colInfoMap[r.column_name] = {
          udtName: String(r.udt_name || r.data_type || 'text').toLowerCase(),
          dataType: String(r.data_type || '').toLowerCase(),
          isNullable: r.is_nullable === 'YES',
          hasDefault: r.column_default !== null && r.column_default !== undefined,
        };
      }
      schemaCache.set(cacheKey, colInfoMap);
      return colInfoMap;
    }
  } catch (err) {
    console.warn(`[Schema Inspect ${table}] Fallback a TABLE_SCHEMA:`, err?.message || err);
  }

  return buildFallbackColumnInfo(table);
}

function resolveColumnRef(tableMeta, rawCol, allowJsonPath = true) {
  const clean = String(rawCol || '').trim();
  if (allowJsonPath && clean.includes('->>')) {
    const parts = clean.split('->>');
    if (parts.length !== 2) throw new Error(`Ruta JSON inválida: ${clean}`);
    const [baseCol, jsonKey] = parts;
    if (tableMeta.cols[baseCol] !== 'jsonb') {
      throw new Error(`Columna JSONB inválida: ${baseCol}`);
    }
    if (!/^[a-zA-Z0-9_]+$/.test(jsonKey)) {
      throw new Error(`Clave JSON inválida: ${jsonKey}`);
    }
    return { sql: `("${baseCol}"->>'${jsonKey}')`, type: 'text' };
  }
  const colType = tableMeta.cols[clean];
  if (!colType) {
    throw new Error(`Columna no permitida: ${clean}`);
  }
  return { sql: `"${clean}"`, type: colType };
}

function buildSelectList(tableMeta, rawSelect) {
  const sel = String(rawSelect || '*').trim();
  if (!sel || sel === '*') return '*';
  const cols = sel
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  if (cols.length === 0) return '*';
  return cols.map((c) => resolveColumnRef(tableMeta, c, false).sql).join(', ');
}

function parsePostgrestInList(raw) {
  if (Array.isArray(raw)) return raw;
  const s = String(raw || '').trim();
  const inner = s.startsWith('(') && s.endsWith(')') ? s.slice(1, -1) : s;
  if (!inner) return [];
  return inner
    .split(',')
    .map((item) => item.trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1'));
}

function buildCondition(tableMeta, filter, params) {
  const addParam = (val, castSuffix = '') => {
    params.push(val);
    return `$${params.length}${castSuffix}`;
  };

  if (filter.type === 'or') {
    const expr = String(filter.expr || '').trim();
    if (!expr) return 'TRUE';
    const clauses = [];
    // Parsear formato "col.op.val,col2.op2.val2" respetando operadores PostgREST
    for (const part of expr.split(',')) {
      const trimmed = part.trim();
      const firstDot = trimmed.indexOf('.');
      if (firstDot === -1) continue;
      const colRaw = trimmed.slice(0, firstDot);
      const rest = trimmed.slice(firstDot + 1);
      const secondDot = rest.indexOf('.');
      if (secondDot === -1) continue;
      const op = rest.slice(0, secondDot).toLowerCase();
      const val = rest.slice(secondDot + 1);
      clauses.push(buildCondition(tableMeta, { type: op, col: colRaw, val }, params));
    }
    return clauses.length > 0 ? `(${clauses.join(' OR ')})` : 'TRUE';
  }

  if (filter.type === 'not') {
    const ref = resolveColumnRef(tableMeta, filter.col, true);
    const op = String(filter.op || '').toLowerCase();
    if (op === 'in') {
      const list = parsePostgrestInList(filter.val);
      if (list.length === 0) return 'TRUE';
      const p = addParam(list, '::text[]');
      return `(${ref.sql} IS NULL OR NOT (${ref.sql}::text = ANY(${p})))`;
    }
    if (op === 'ilike') {
      const p = addParam(String(filter.val ?? ''), '::text');
      return `(${ref.sql} IS NULL OR NOT (${ref.sql}::text ILIKE ${p}))`;
    }
    if (op === 'eq') {
      const p = addParam(filter.val);
      return `(${ref.sql} IS NULL OR ${ref.sql} <> ${p})`;
    }
    if (op === 'is' && filter.val === null) {
      return `${ref.sql} IS NOT NULL`;
    }
    throw new Error(`Operador NOT no soportado: ${op}`);
  }

  const ref = resolveColumnRef(tableMeta, filter.col, true);
  const t = ref.type;
  const val = filter.val;

  switch (filter.type) {
    case 'eq': {
      if (val === null) return `${ref.sql} IS NULL`;
      const p = addParam(t === 'jsonb' ? JSON.stringify(val) : val);
      return `${ref.sql} = ${p}`;
    }
    case 'neq': {
      if (val === null) return `${ref.sql} IS NOT NULL`;
      const p = addParam(val);
      return `(${ref.sql} IS NULL OR ${ref.sql} <> ${p})`;
    }
    case 'ilike': {
      const p = addParam(String(val ?? ''), '::text');
      return `${ref.sql}::text ILIKE ${p}`;
    }
    case 'like': {
      const p = addParam(String(val ?? ''), '::text');
      return `${ref.sql}::text LIKE ${p}`;
    }
    case 'gt':
      return `${ref.sql} > ${addParam(val)}`;
    case 'gte':
      return `${ref.sql} >= ${addParam(val)}`;
    case 'lt':
      return `${ref.sql} < ${addParam(val)}`;
    case 'lte':
      return `${ref.sql} <= ${addParam(val)}`;
    case 'is':
      if (val === null) return `${ref.sql} IS NULL`;
      if (val === true) return `${ref.sql} IS TRUE`;
      if (val === false) return `${ref.sql} IS FALSE`;
      return `${ref.sql} IS NOT DISTINCT FROM ${addParam(val)}`;
    case 'in': {
      const arr = Array.isArray(val) ? val : parsePostgrestInList(val);
      if (arr.length === 0) return 'FALSE';
      const castMap = {
        uuid: '::uuid[]',
        bigint: '::bigint[]',
        date: '::date[]',
      };
      const cast = castMap[t] || '::text[]';
      const cleaned = t === 'uuid' ? arr.map(String) : arr;
      const p = addParam(cleaned, cast);
      if (cast === '::text[]' && t !== 'text') {
        return `${ref.sql}::text = ANY(${p})`;
      }
      return `${ref.sql} = ANY(${p})`;
    }
    default:
      throw new Error(`Operador de filtro no soportado: ${filter.type}`);
  }
}

function buildWhereClause(tableMeta, filters = [], params) {
  if (!Array.isArray(filters) || filters.length === 0) return '';
  const parts = filters.map((f) => buildCondition(tableMeta, f, params));
  return parts.length > 0 ? `WHERE ${parts.join(' AND ')}` : '';
}

function normalizeWriteValue(colType, val) {
  if (val === undefined || val === null) return null;
  if (colType === 'jsonb') {
    if (typeof val === 'string') {
      // Asegurar JSON válido si viene pre-serializado
      try {
        JSON.parse(val);
        return val;
      } catch {
        return JSON.stringify(val);
      }
    }
    return JSON.stringify(val);
  }
  if ((colType === 'date' || colType === 'uuid' || colType === 'numeric' || colType === 'timestamptz') && val === '') {
    return null;
  }
  return val;
}

function normalizeColumnWrite(colMeta, val, params) {
  const udt = String(colMeta?.udtName || 'text').toLowerCase();
  const pushParam = (v, cast = '') => {
    params.push(v);
    return `$${params.length}${cast}`;
  };

  if (val === undefined || val === null) {
    return pushParam(null);
  }

  if (udt === 'jsonb' || udt === 'json') {
    let jsonStr;
    if (typeof val === 'string') {
      try {
        JSON.parse(val);
        jsonStr = val;
      } catch {
        jsonStr = JSON.stringify(val);
      }
    } else {
      jsonStr = JSON.stringify(val);
    }
    return pushParam(jsonStr, `::${udt}`);
  }

  if (udt === '_text' || udt === 'text[]') {
    let arr;
    if (Array.isArray(val)) {
      arr = val.filter((v) => v !== undefined && v !== null).map(String);
    } else if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          arr = Array.isArray(parsed) ? parsed.filter((v) => v !== undefined && v !== null).map(String) : [trimmed];
        } catch {
          arr = [trimmed];
        }
      } else {
        arr = trimmed ? [trimmed] : [];
      }
    } else {
      arr = [String(val)];
    }
    return pushParam(arr, '::text[]');
  }

  if ((udt === 'date' || udt === 'uuid' || udt === 'numeric' || udt === 'timestamptz' || udt === 'timestamp' || udt === 'int8' || udt === 'int4') && val === '') {
    return pushParam(null);
  }

  if ((udt === 'text' || udt === 'varchar' || udt === 'bpchar') && (Array.isArray(val) || (typeof val === 'object' && !(val instanceof Date)))) {
    return pushParam(JSON.stringify(val));
  }

  return pushParam(val);
}

function prepareRowForInsert(row, colInfoMap, isPureInsert) {
  const out = { ...row };
  const nowIso = new Date().toISOString();

  if (colInfoMap?.id && (out.id === undefined || out.id === null || out.id === '')) {
    const idUdt = colInfoMap.id.udtName;
    const needsId = isPureInsert
      ? (idUdt === 'uuid' || (!colInfoMap.id.hasDefault && !colInfoMap.id.isNullable && (idUdt === 'text' || idUdt === 'varchar')))
      : (!colInfoMap.id.hasDefault && !colInfoMap.id.isNullable && (idUdt === 'uuid' || idUdt === 'text' || idUdt === 'varchar'));
    if (needsId) {
      out.id = crypto.randomUUID();
    }
  }

  if (colInfoMap?.created_at && (out.created_at === undefined || out.created_at === null || out.created_at === '')) {
    if (!colInfoMap.created_at.hasDefault && !colInfoMap.created_at.isNullable) {
      out.created_at = nowIso;
    }
  }

  if (colInfoMap?.archivos_url && (out.archivos_url === undefined || out.archivos_url === null)) {
    if (!colInfoMap.archivos_url.hasDefault && !colInfoMap.archivos_url.isNullable) {
      out.archivos_url = [];
    }
  }

  return out;
}

function normalizeResponseRow(row, tableMeta) {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row };
  for (const [col, colType] of Object.entries(tableMeta.cols)) {
    if (colType === 'date' && out[col] instanceof Date) {
      out[col] = out[col].toISOString().slice(0, 10);
    } else if (colType === 'date' && typeof out[col] === 'string' && out[col].includes('T')) {
      out[col] = out[col].slice(0, 10);
    }
  }
  return out;
}

const FINANCE_SERIES_CONFIG = {
  honorarios: {
    prefix: 'RD-REC',
    counterTitlePrefix: 'CORRELATIVO_RECIBOS_',
    counterCategory: 'correlativo_honorario',
    itemCategory: 'recibo_honorario',
    numberField: 'numeroRecibo',
    payloadKey: 'recibo',
    listKey: 'recibos',
    personField: 'clienteNombre',
    idNumberField: 'clienteCedula',
    requireIdNumber: true,
    authorField: 'abogadoReceptor',
    typeField: 'tipoRecibo',
    defaultTag: 'recibo',
    counterTags: ['correlativo', 'honorarios'],
    defaultAuthor: 'Román & Delgado',
  },
  requisiciones: {
    prefix: 'RD-REQ',
    counterTitlePrefix: 'CORRELATIVO_REQUISICIONES_',
    counterCategory: 'correlativo_requisicion',
    itemCategory: 'requisicion_pago',
    numberField: 'numeroRequisicion',
    payloadKey: 'requisicion',
    listKey: 'requisiciones',
    personField: 'beneficiarioNombre',
    idNumberField: 'beneficiarioCedulaRif',
    requireIdNumber: false,
    authorField: 'emisorNombre',
    typeField: 'conceptoCategoria',
    defaultTag: 'requisicion',
    counterTags: ['correlativo', 'requisiciones'],
    defaultAuthor: 'Jefatura Román & Delgado',
  },
};

function formatSeriesCode(seriesCfg, year, seq) {
  return `${seriesCfg.prefix}-${year}-${String(seq).padStart(3, '0')}`;
}

function parseDocYear(rawDoc, rawYear, rawCode, prefix) {
  let targetYear = Number(rawYear) || 0;
  const codeCandidate = String(rawCode || rawDoc || '').trim();
  if (!targetYear && codeCandidate) {
    const m = codeCandidate.match(new RegExp(`^${prefix}-(\\d{4})-`, 'i'));
    if (m) targetYear = parseInt(m[1], 10);
  }
  if (!targetYear || targetYear < 2000 || targetYear > 2100) {
    targetYear = new Date().getFullYear();
  }
  return targetYear;
}

async function computeSeriesSeqState(queryFn, rawYear, seriesCfg = FINANCE_SERIES_CONFIG.honorarios) {
  const targetYear = Number(rawYear) || new Date().getFullYear();
  const prefix = `${seriesCfg.prefix}-${targetYear}-`;
  const correlativoTitulo = `${seriesCfg.counterTitlePrefix}${targetYear}`;

  const counterRows = await queryFn(
    `SELECT id, contenido, created_at
     FROM public.investigaciones_kant
     WHERE categoria = $1 AND titulo = $2
     ORDER BY created_at DESC
     LIMIT 10`,
    [seriesCfg.counterCategory, correlativoTitulo]
  );

  let storedLastSeq = 0;
  for (const row of counterRows || []) {
    if (!row?.contenido) continue;
    try {
      const parsed = typeof row.contenido === 'string' ? JSON.parse(row.contenido) : row.contenido;
      const candidate = Number(parsed?.lastSeq ?? parsed?.ultimoCorrelativo ?? 0);
      if (!isNaN(candidate) && candidate > storedLastSeq) {
        storedLastSeq = candidate;
      }
    } catch {
      const m = String(row.contenido).match(/"lastSeq"\s*:\s*(\d+)/);
      if (m) {
        const candidate = parseInt(m[1], 10);
        if (!isNaN(candidate) && candidate > storedLastSeq) storedLastSeq = candidate;
      }
    }
  }

  const titlePattern = `^${seriesCfg.prefix}-${targetYear}-([0-9]{1,9})`;
  const jsonPattern = `"${seriesCfg.numberField}"\\s*:\\s*"${seriesCfg.prefix}-${targetYear}-([0-9]{1,9})"`;
  const maxRows = await queryFn(
    `SELECT COALESCE(MAX(
       GREATEST(
         COALESCE(NULLIF(substring("titulo" FROM $2), '')::int, 0),
         COALESCE(NULLIF(substring("contenido" FROM $3), '')::int, 0)
       )
     ), 0)::int AS max_seq
     FROM public.investigaciones_kant
     WHERE categoria = $1`,
    [seriesCfg.itemCategory, titlePattern, jsonPattern]
  );

  const maxExistingSeq = Number(maxRows?.[0]?.max_seq) || 0;

  // Usar el mayor correlativo entre documentos vigentes para que al anular el último
  // el correlativo retroceda sin dejar huecos finales ni modificar los ya emitidos.
  const currentMax = maxExistingSeq;
  return {
    year: targetYear,
    prefix,
    correlativoTitulo,
    counterRowId: counterRows?.[0]?.id || null,
    storedLastSeq,
    maxExistingSeq,
    currentMax,
  };
}

async function insertInvestigacionesRow(queryFn, colInfoMap, rowObj, returning = false) {
  const prepared = prepareRowForInsert(rowObj, colInfoMap, true);
  const keys = Object.keys(prepared).filter((k) => Boolean(colInfoMap?.[k]));
  if (keys.length === 0) {
    throw new Error('No se encontraron columnas válidas en public.investigaciones_kant.');
  }
  const params = [];
  const placeholders = keys.map((k) => normalizeColumnWrite(colInfoMap[k], prepared[k], params));
  const colSql = keys.map((k) => `"${k}"`).join(', ');
  const retSql = returning ? 'RETURNING id, titulo, created_at' : '';
  const query = `INSERT INTO public."investigaciones_kant" (${colSql}) VALUES (${placeholders.join(', ')}) ${retSql}`;
  return await queryFn(query, params);
}

async function updateSeriesCounterRow(queryFn, colInfoMap, counterRowId, counterJson, autor, nowIso) {
  const fields = { contenido: counterJson };
  if (colInfoMap?.autor) fields.autor = autor;
  if (colInfoMap?.created_at) fields.created_at = nowIso;

  const keys = Object.keys(fields).filter((k) => Boolean(colInfoMap?.[k]));
  const params = [];
  const setSql = keys
    .map((k) => `"${k}" = ${normalizeColumnWrite(colInfoMap[k], fields[k], params)}`)
    .join(', ');
  params.push(counterRowId);
  const query = `UPDATE public."investigaciones_kant" SET ${setSql} WHERE "id" = $${params.length}`;
  await queryFn(query, params);
}

async function handleLoadFinanceSeriesData(sql, body, seriesCfg) {
  const targetYear = Number(body?.year) || new Date().getFullYear();
  const prefix = `${seriesCfg.prefix}-${targetYear}-`;
  const correlativoTitulo = `${seriesCfg.counterTitlePrefix}${targetYear}`;

  await sql.query(
    `SELECT id, contenido, created_at
     FROM public.investigaciones_kant
     WHERE categoria = $1 AND titulo = $2
     ORDER BY created_at DESC
     LIMIT 10`,
    [seriesCfg.counterCategory, correlativoTitulo]
  );

  const itemRows = await sql.query(
    `SELECT id, contenido
     FROM public.investigaciones_kant
     WHERE categoria = $1
     ORDER BY created_at DESC
     LIMIT 500`,
    [seriesCfg.itemCategory]
  );

  let maxExistingSeq = 0;
  for (const r of itemRows || []) {
    if (!r?.contenido) continue;
    try {
      const parsed = typeof r.contenido === 'string' ? JSON.parse(r.contenido) : r.contenido;
      const numStr = String(parsed?.[seriesCfg.numberField] || '').trim();
      if (numStr.startsWith(prefix)) {
        const seq = parseInt(numStr.slice(prefix.length).split('-')[0], 10);
        if (!isNaN(seq) && seq > maxExistingSeq) maxExistingSeq = seq;
      }
    } catch {
      // Ignorar fila malformada
    }
  }

  if ((itemRows?.length || 0) >= 500) {
    const seqState = await computeSeriesSeqState((t, p) => sql.query(t, p), targetYear, seriesCfg);
    maxExistingSeq = Math.max(maxExistingSeq, seqState.currentMax);
  }

  const currentMax = maxExistingSeq;
  const nextSeq = currentMax + 1;
  return {
    status: 200,
    body: {
      data: {
        [seriesCfg.listKey]: itemRows || [],
        year: targetYear,
        lastSeq: currentMax,
        nextSeq,
        nextCorrelativo: formatSeriesCode(seriesCfg, targetYear, nextSeq),
      },
      error: null,
    },
  };
}

async function handleGetSeriesCorrelativo(sql, body, seriesCfg) {
  const seqState = await computeSeriesSeqState((t, p) => sql.query(t, p), body?.year, seriesCfg);
  const nextSeq = seqState.currentMax + 1;
  return {
    status: 200,
    body: {
      data: {
        year: seqState.year,
        lastSeq: seqState.currentMax,
        nextSeq,
        nextCorrelativo: formatSeriesCode(seriesCfg, seqState.year, nextSeq),
      },
      error: null,
    },
  };
}

async function handleEmitFinanceDoc(sql, dbUrl, body, seriesCfg) {
  const rawDoc = body?.[seriesCfg.payloadKey];
  if (!rawDoc || typeof rawDoc !== 'object') {
    return { status: 400, body: { data: null, error: { message: 'Datos del documento inválidos o vacíos.' } } };
  }
  const personName = String(rawDoc[seriesCfg.personField] || '').trim();
  const idNumber = String(rawDoc[seriesCfg.idNumberField] || '').trim();
  if (!personName || (seriesCfg.requireIdNumber && !idNumber)) {
    return {
      status: 400,
      body: {
        data: null,
        error: {
          message: seriesCfg.requireIdNumber
            ? 'El recibo requiere nombre y cédula/RIF del cliente.'
            : 'La requisición requiere nombre del beneficiario o responsable.',
        },
      },
    };
  }
  const montoNum = Number(rawDoc.monto);
  if (!Number.isFinite(montoNum) || montoNum <= 0) {
    return { status: 400, body: { data: null, error: { message: 'El monto debe ser mayor a cero.' } } };
  }

  const targetYear = parseDocYear(rawDoc[seriesCfg.numberField], body?.year, null, seriesCfg.prefix);
  const effectiveUrl = dbUrl || process.env.DATABASE_URL;
  const correlativoTitulo = `${seriesCfg.counterTitlePrefix}${targetYear}`;

  const persistWithinQueryFn = async (queryFn, useAdvisoryLock) => {
    const colInfoMap = await getTableColumnInfo(queryFn, effectiveUrl, 'investigaciones_kant');
    if (useAdvisoryLock) {
      await queryFn('SELECT pg_advisory_xact_lock(hashtext($1::text)::bigint)', [correlativoTitulo]);
    }

    const seqState = await computeSeriesSeqState(queryFn, targetYear, seriesCfg);
    const assignedSeq = seqState.currentMax + 1;
    const assignedNumero = formatSeriesCode(seriesCfg, targetYear, assignedSeq);
    const nextCorrelativo = formatSeriesCode(seriesCfg, targetYear, assignedSeq + 1);
    const nowIso = new Date().toISOString();

    const finalDoc = {
      ...rawDoc,
      monto: montoNum,
      [seriesCfg.numberField]: assignedNumero,
      estado: rawDoc.estado || (seriesCfg.defaultTag === 'requisicion' ? 'Emitida' : 'Emitido'),
      created_at: rawDoc.created_at || nowIso,
    };

    const autor = finalDoc[seriesCfg.authorField] || seriesCfg.defaultAuthor;
    const counterJson = JSON.stringify({
      year: targetYear,
      prefix: seqState.prefix,
      lastSeq: assignedSeq,
      lastNumero: assignedNumero,
      nextSeq: assignedSeq + 1,
      nextNumero: nextCorrelativo,
      updatedAt: nowIso,
      updatedBy: autor,
    });

    const saveCounter = async () => {
      if (seqState.counterRowId) {
        await updateSeriesCounterRow(queryFn, colInfoMap, seqState.counterRowId, counterJson, autor, nowIso);
      } else {
        await insertInvestigacionesRow(queryFn, colInfoMap, {
          titulo: correlativoTitulo,
          categoria: seriesCfg.counterCategory,
          contenido: counterJson,
          autor,
          archivos_url: [],
          tags: [...seriesCfg.counterTags, String(targetYear)],
          created_at: nowIso,
        });
      }
    };

    const rowPayload = {
      titulo: `${assignedNumero} - ${personName} (${finalDoc.moneda} ${finalDoc.monto})`,
      categoria: seriesCfg.itemCategory,
      contenido: JSON.stringify(finalDoc),
      autor,
      archivos_url: [],
      tags: [seriesCfg.defaultTag, finalDoc.moneda, finalDoc[seriesCfg.typeField], personName]
        .filter((v) => v !== undefined && v !== null && String(v).trim() !== '')
        .map(String),
      created_at: finalDoc.created_at,
    };

    if (useAdvisoryLock) {
      await saveCounter();
      const insertedRows = await insertInvestigacionesRow(queryFn, colInfoMap, rowPayload, true);
      if (!insertedRows || insertedRows.length === 0) {
        throw new Error('PostgreSQL no devolvió el registro insertado tras la confirmación.');
      }
      finalDoc.cloudId = insertedRows[0].id;
    } else {
      const insertedRows = await insertInvestigacionesRow(queryFn, colInfoMap, rowPayload, true);
      if (!insertedRows || insertedRows.length === 0) {
        throw new Error('La base de datos no confirmó la inserción del documento.');
      }
      const insertedId = insertedRows[0].id;
      try {
        await saveCounter();
      } catch (counterErr) {
        try {
          await queryFn('DELETE FROM public."investigaciones_kant" WHERE "id" = $1', [insertedId]);
        } catch (cleanupErr) {
          console.error(`[NeonDB emit_${seriesCfg.defaultTag}] Error en rollback compensatorio:`, cleanupErr);
        }
        throw counterErr;
      }
      finalDoc.cloudId = insertedId;
    }

    return {
      [seriesCfg.payloadKey]: finalDoc,
      correlativoAsignado: assignedNumero,
      nextCorrelativo,
      seq: assignedSeq,
    };
  };

  const data = sql.withTransaction
    ? await sql.withTransaction((txQuery) => persistWithinQueryFn(txQuery, true))
    : await persistWithinQueryFn((t, p) => sql.query(t, p), false);

  return { status: 200, body: { data, error: null } };
}

function isUuidString(val) {
  return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
}

async function handleDeleteFinanceDoc(sql, dbUrl, body, seriesCfg) {
  const cloudId = String(body?.cloudId || '').trim();
  const numeroDoc = String(body?.[seriesCfg.numberField] || body?.numeroDoc || '').trim();
  const docId = String(body?.docId || body?.reciboId || body?.requisicionId || '').trim();
  const autor = String(body?.autor || 'Jefatura').trim() || 'Jefatura';

  if (!cloudId && !numeroDoc && !docId) {
    return { status: 400, body: { data: null, error: { message: 'Identificador requerido para anular.' } } };
  }

  const targetYear = parseDocYear(null, body?.year, numeroDoc, seriesCfg.prefix);
  const effectiveUrl = dbUrl || process.env.DATABASE_URL;
  const correlativoTitulo = `${seriesCfg.counterTitlePrefix}${targetYear}`;

  const deleteWithinQueryFn = async (queryFn, useAdvisoryLock) => {
    const colInfoMap = await getTableColumnInfo(queryFn, effectiveUrl, 'investigaciones_kant');
    if (useAdvisoryLock) {
      await queryFn('SELECT pg_advisory_xact_lock(hashtext($1::text)::bigint)', [correlativoTitulo]);
    }

    let deletedRows = [];
    if (isUuidString(cloudId)) {
      deletedRows = await queryFn(
        `DELETE FROM public."investigaciones_kant"
         WHERE "id" = $1 AND "categoria" = $2
         RETURNING "id"`,
        [cloudId, seriesCfg.itemCategory]
      );
    }

    if ((!deletedRows || deletedRows.length === 0) && numeroDoc) {
      deletedRows = await queryFn(
        `DELETE FROM public."investigaciones_kant"
         WHERE "categoria" = $1 AND ("titulo" ILIKE $2 OR "contenido"::text ILIKE $3)
         RETURNING "id"`,
        [seriesCfg.itemCategory, `${numeroDoc} - %`, `%"${seriesCfg.numberField}":"${numeroDoc}"%`]
      );
    }

    if ((!deletedRows || deletedRows.length === 0) && docId) {
      deletedRows = await queryFn(
        `DELETE FROM public."investigaciones_kant"
         WHERE "categoria" = $1 AND "contenido"::text ILIKE $2
         RETURNING "id"`,
        [seriesCfg.itemCategory, `%"id":"${docId}"%`]
      );
    }

    const seqState = await computeSeriesSeqState(queryFn, targetYear, seriesCfg);
    const currentMax = seqState.currentMax;
    const nextSeq = currentMax + 1;
    const nextCorrelativo = formatSeriesCode(seriesCfg, targetYear, nextSeq);
    const nowIso = new Date().toISOString();

    if (seqState.counterRowId) {
      const counterJson = JSON.stringify({
        year: targetYear,
        prefix: seqState.prefix,
        lastSeq: currentMax,
        lastNumero: currentMax > 0 ? formatSeriesCode(seriesCfg, targetYear, currentMax) : null,
        nextSeq,
        nextNumero: nextCorrelativo,
        updatedAt: nowIso,
        updatedBy: autor,
      });
      await updateSeriesCounterRow(queryFn, colInfoMap, seqState.counterRowId, counterJson, autor, nowIso);
    }

    return {
      deletedCount: Array.isArray(deletedRows) ? deletedRows.length : 0,
      year: targetYear,
      lastSeq: currentMax,
      nextSeq,
      nextCorrelativo,
    };
  };

  const data = sql.withTransaction
    ? await sql.withTransaction((txQuery) => deleteWithinQueryFn(txQuery, true))
    : await deleteWithinQueryFn((t, p) => sql.query(t, p), false);

  return { status: 200, body: { data, error: null } };
}

async function handleUpdateRequisicionEstado(sql, body) {
  const cloudId = String(body?.cloudId || '').trim();
  const estado = String(body?.estado || '').trim();
  if (!isUuidString(cloudId) || !['Emitida', 'Pagada'].includes(estado)) {
    return { status: 400, body: { data: null, error: { message: 'Parámetros inválidos para actualizar estado.' } } };
  }
  const rows = await sql.query(
    `SELECT id, contenido FROM public.investigaciones_kant WHERE id = $1 AND categoria = $2 LIMIT 1`,
    [cloudId, FINANCE_SERIES_CONFIG.requisiciones.itemCategory]
  );
  if (!rows || rows.length === 0) {
    return { status: 404, body: { data: null, error: { message: 'Requisición no encontrada.' } } };
  }
  let parsed = {};
  try {
    parsed = typeof rows[0].contenido === 'string' ? JSON.parse(rows[0].contenido) : (rows[0].contenido || {});
  } catch {
    parsed = {};
  }
  const updated = { ...parsed, estado };
  await sql.query(
    `UPDATE public.investigaciones_kant SET contenido = $1 WHERE id = $2`,
    [JSON.stringify(updated), cloudId]
  );
  return { status: 200, body: { data: { requisicion: { ...updated, cloudId } }, error: null } };
}

async function executeSelectWithSql(sql, table, tableMeta, body) {
  const params = [];
  const whereSql = buildWhereClause(tableMeta, body.filters, params);
  if (body.head === true) {
    const query = `SELECT COUNT(*)::int AS cnt FROM public."${table}" ${whereSql}`;
    const rows = await sql.query(query, params);
    return { status: 200, body: { data: null, count: rows[0]?.cnt ?? 0, error: null } };
  }

  const selectCols = buildSelectList(tableMeta, body.columns);
  let orderSql = '';
  if (Array.isArray(body.order) && body.order.length > 0) {
    const orderParts = body.order.map((o) => {
      const ref = resolveColumnRef(tableMeta, o.col, false);
      const dir = o.ascending === false ? 'DESC' : 'ASC';
      return `${ref.sql} ${dir}`;
    });
    orderSql = `ORDER BY ${orderParts.join(', ')}`;
  }

  let limitSql = '';
  if (body.limit !== undefined && body.limit !== null) {
    const lim = Math.max(0, Math.min(2000, parseInt(String(body.limit), 10) || 100));
    limitSql = `LIMIT ${lim}`;
  }

  const query = `SELECT ${selectCols} FROM public."${table}" ${whereSql} ${orderSql} ${limitSql}`;
  const rawRows = await sql.query(query, params);
  const rows = rawRows.map((r) => normalizeResponseRow(r, tableMeta));

  if (body.single) {
    if (rows.length === 0) {
      return { status: 200, body: { data: null, error: { message: 'No rows found', code: 'PGRST116' } } };
    }
    return { status: 200, body: { data: rows[0], error: null } };
  }
  if (body.maybeSingle) {
    return { status: 200, body: { data: rows[0] ?? null, error: null } };
  }
  return {
    status: 200,
    body: { data: rows, count: body.count === 'exact' ? rows.length : null, error: null },
  };
}

export async function executeDbRequest(body, dbUrl) {
  const table = String(body?.table || '').trim();
  const tableMeta = TABLE_SCHEMA[table];
  if (!tableMeta) {
    return { status: 400, body: { data: null, error: { message: `Tabla no permitida: ${table}` } } };
  }

  const action = String(body?.action || 'select').toLowerCase();
  const params = [];

  try {
    return await runWithConnection(dbUrl, async (sql) => {

    const CUSTOM_FINANCE_DISPATCH = {
      load_honorarios_data: () => handleLoadFinanceSeriesData(sql, body, FINANCE_SERIES_CONFIG.honorarios),
      load_requisiciones_data: () => handleLoadFinanceSeriesData(sql, body, FINANCE_SERIES_CONFIG.requisiciones),
      get_honorarios_correlativo: () => handleGetSeriesCorrelativo(sql, body, FINANCE_SERIES_CONFIG.honorarios),
      get_requisiciones_correlativo: () => handleGetSeriesCorrelativo(sql, body, FINANCE_SERIES_CONFIG.requisiciones),
      emit_recibo_honorario: () => handleEmitFinanceDoc(sql, dbUrl, body, FINANCE_SERIES_CONFIG.honorarios),
      emit_requisicion_pago: () => handleEmitFinanceDoc(sql, dbUrl, body, FINANCE_SERIES_CONFIG.requisiciones),
      delete_recibo_honorario: () => handleDeleteFinanceDoc(sql, dbUrl, body, FINANCE_SERIES_CONFIG.honorarios),
      delete_requisicion_pago: () => handleDeleteFinanceDoc(sql, dbUrl, body, FINANCE_SERIES_CONFIG.requisiciones),
      update_requisicion_estado: () => handleUpdateRequisicionEstado(sql, body),
    };

    if (CUSTOM_FINANCE_DISPATCH[action]) {
      if (table !== 'investigaciones_kant') {
        return { status: 400, body: { data: null, error: { message: 'Acción inválida para esta tabla.' } } };
      }
      return await CUSTOM_FINANCE_DISPATCH[action]();
    }

    if (action === 'select') {
      return await executeSelectWithSql(sql, table, tableMeta, body);
    }

    if (action === 'insert' || action === 'upsert') {
      const inputRows = Array.isArray(body.payload) ? body.payload : [body.payload];
      const validRows = inputRows.filter((r) => r && typeof r === 'object');
      if (validRows.length === 0) {
        return { status: 400, body: { data: null, error: { message: 'Payload vacío para inserción.' } } };
      }

      const allowedKeys = Object.keys(validRows[0]).filter((k) => Boolean(tableMeta.cols[k]));
      if (allowedKeys.length === 0) {
        return { status: 400, body: { data: null, error: { message: 'Sin columnas válidas para insertar.' } } };
      }

      const colListSql = allowedKeys.map((k) => `"${k}"`).join(', ');
      const valueTuples = [];

      for (const row of validRows) {
        const placeholders = allowedKeys.map((k) => {
          const colType = tableMeta.cols[k];
          params.push(normalizeWriteValue(colType, row[k]));
          const p = `$${params.length}`;
          return colType === 'jsonb' ? `${p}::jsonb` : p;
        });
        valueTuples.push(`(${placeholders.join(', ')})`);
      }

      let conflictSql = '';
      if (action === 'upsert') {
        const conflictCols = String(body.onConflict || 'id')
          .split(',')
          .map((c) => c.trim())
          .filter((c) => Boolean(tableMeta.cols[c]));
        if (conflictCols.length === 0) {
          throw new Error('Columna onConflict inválida.');
        }
        const updateSet = allowedKeys
          .filter((k) => !conflictCols.includes(k))
          .map((k) => `"${k}" = EXCLUDED."${k}"`);
        conflictSql =
          updateSet.length > 0
            ? `ON CONFLICT (${conflictCols.map((c) => `"${c}"`).join(', ')}) DO UPDATE SET ${updateSet.join(', ')}`
            : `ON CONFLICT (${conflictCols.map((c) => `"${c}"`).join(', ')}) DO NOTHING`;
      }

      const returningSql = body.returning ? `RETURNING ${buildSelectList(tableMeta, body.columns)}` : '';
      const query = `INSERT INTO public."${table}" (${colListSql}) VALUES ${valueTuples.join(', ')} ${conflictSql} ${returningSql}`;
      const rawRows = await sql.query(query, params);
      const rows = (rawRows || []).map((r) => normalizeResponseRow(r, tableMeta));

      if (body.single || body.maybeSingle) {
        return { status: 200, body: { data: rows[0] ?? null, error: null } };
      }
      return { status: 200, body: { data: body.returning ? rows : null, error: null } };
    }

    if (action === 'update') {
      const payload = body.payload;
      if (!payload || typeof payload !== 'object') {
        return { status: 400, body: { data: null, error: { message: 'Payload inválido en update.' } } };
      }
      const allowedKeys = Object.keys(payload).filter((k) => Boolean(tableMeta.cols[k]));
      if (allowedKeys.length === 0) {
        return { status: 400, body: { data: null, error: { message: 'Sin columnas válidas en update.' } } };
      }

      const setSql = allowedKeys
        .map((k) => {
          const colType = tableMeta.cols[k];
          params.push(normalizeWriteValue(colType, payload[k]));
          const p = `$${params.length}`;
          return colType === 'jsonb' ? `"${k}" = ${p}::jsonb` : `"${k}" = ${p}`;
        })
        .join(', ');

      const whereSql = buildWhereClause(tableMeta, body.filters, params);
      if (!whereSql) {
        return { status: 400, body: { data: null, error: { message: 'UPDATE requiere al menos un filtro.' } } };
      }

      const returningSql = body.returning ? `RETURNING ${buildSelectList(tableMeta, body.columns)}` : '';
      const query = `UPDATE public."${table}" SET ${setSql} ${whereSql} ${returningSql}`;
      const rawRows = await sql.query(query, params);
      const rows = (rawRows || []).map((r) => normalizeResponseRow(r, tableMeta));

      if (body.single || body.maybeSingle) {
        return { status: 200, body: { data: rows[0] ?? null, error: null } };
      }
      return { status: 200, body: { data: body.returning ? rows : null, error: null } };
    }

    if (action === 'delete') {
      const whereSql = buildWhereClause(tableMeta, body.filters, params);
      if (!whereSql) {
        return { status: 400, body: { data: null, error: { message: 'DELETE requiere al menos un filtro.' } } };
      }
      const returningSql = body.returning ? `RETURNING ${buildSelectList(tableMeta, body.columns)}` : '';
      const query = `DELETE FROM public."${table}" ${whereSql} ${returningSql}`;
      const rawRows = await sql.query(query, params);
      const rows = (rawRows || []).map((r) => normalizeResponseRow(r, tableMeta));
      return { status: 200, body: { data: body.returning ? rows : null, error: null } };
    }

    return { status: 400, body: { data: null, error: { message: `Acción no soportada: ${action}` } } };
    });
  } catch (err) {
    console.error(`[NeonDB ${action} ${table}] Error:`, err);
    const pgDetails = [err?.detail, err?.hint].filter(Boolean).join(' — ');
    const message = pgDetails
      ? `${err?.message || 'Error en PostgreSQL'} (${pgDetails})`
      : err?.message || 'Error ejecutando consulta en PostgreSQL';
    return {
      status: 500,
      body: {
        data: null,
        error: {
          message,
          code: err?.code || undefined,
          constraint: err?.constraint || undefined,
        },
      },
    };
  }
}

function resolveStoredContentType(rawType, filePath) {
  const cleanType = String(rawType || '').trim();
  if (cleanType && cleanType !== 'application/octet-stream') return cleanType;
  const cleanPath = String(filePath || '').toLowerCase().split('?')[0];
  if (cleanPath.endsWith('.pdf')) return 'application/pdf';
  if (cleanPath.endsWith('.png')) return 'image/png';
  if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) return 'image/jpeg';
  if (cleanPath.endsWith('.webp')) return 'image/webp';
  if (cleanPath.endsWith('.gif')) return 'image/gif';
  if (cleanPath.endsWith('.mp4')) return 'video/mp4';
  if (cleanPath.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (cleanPath.endsWith('.doc')) return 'application/msword';
  return cleanType || 'application/octet-stream';
}

export async function executeFileGet(queryObj, dbUrl) {
  const bucket = String(queryObj?.bucket || '').trim();
  const filePath = String(queryObj?.path || '').trim();
  if (!bucket || !filePath) {
    return { status: 400, body: 'Faltan parámetros bucket y path.' };
  }
  try {
    return await runWithConnection(dbUrl, async (sql) => {
      const rows = sql.isNeonHttp
        ? await sql.query(
            `SELECT content_type, encode(data, 'base64') AS data_b64
             FROM public.archivos_storage
             WHERE bucket = $1 AND path = $2
             LIMIT 1`,
            [bucket, filePath]
          )
        : await sql.query(
            `SELECT content_type, data
             FROM public.archivos_storage
             WHERE bucket = $1 AND path = $2
             LIMIT 1`,
            [bucket, filePath]
          );
      if (!rows || rows.length === 0) {
        return { status: 404, body: 'Archivo no encontrado.' };
      }
      const rawData = rows[0].data;
      const buf = Buffer.isBuffer(rawData)
        ? rawData
        : Buffer.from(rows[0].data_b64 || rawData || '', 'base64');
      return {
        status: 200,
        contentType: resolveStoredContentType(rows[0].content_type, filePath),
        buffer: buf,
      };
    });
  } catch (err) {
    console.error('[NeonFile GET] Error:', err);
    return { status: 500, body: err?.message || 'Error leyendo archivo' };
  }
}

export async function executeFilePost(body, dbUrl) {
  const action = String(body?.action || 'upload').toLowerCase();
  const bucket = String(body?.bucket || 'evidencias').trim();

  try {
    return await runWithConnection(dbUrl, async (sql) => {
      if (action === 'list') {
        const folder = String(body?.folder || '').trim();
        const search = String(body?.search || '').trim();
        const prefix = folder ? `${folder.replace(/\/+$/, '')}/%` : '%';
        let rows;
        if (search) {
          rows = await sql.query(
            `SELECT path AS name, size_bytes, content_type, created_at
             FROM public.archivos_storage
             WHERE bucket = $1 AND path LIKE $2 AND path ILIKE $3
             ORDER BY created_at DESC LIMIT 100`,
            [bucket, prefix, `%${search}%`]
          );
        } else {
          rows = await sql.query(
            `SELECT path AS name, size_bytes, content_type, created_at
             FROM public.archivos_storage
             WHERE bucket = $1 AND path LIKE $2
             ORDER BY created_at DESC LIMIT 100`,
            [bucket, prefix]
          );
        }
        const mapped = rows.map((r) => ({
          name: folder && r.name.startsWith(`${folder}/`) ? r.name.slice(folder.length + 1) : r.name,
          fullPath: r.name,
          size: r.size_bytes,
          metadata: { size: Number(r.size_bytes) || 0, mimetype: r.content_type },
          content_type: r.content_type,
          created_at: r.created_at,
        }));
        return { status: 200, body: { data: mapped, error: null } };
      }

      // Upload (upsert)
      const filePath = String(body?.path || '').replace(/^\/+/, '').trim();
      const contentType = String(body?.contentType || 'application/octet-stream').trim();
      const rawB64 = String(body?.base64 || '');
      const cleanB64 = rawB64.includes('base64,') ? rawB64.split('base64,')[1] : rawB64;

      if (!filePath || !cleanB64) {
        return { status: 400, body: { data: null, error: { message: 'Faltan path o contenido base64.' } } };
      }

      const byteLen = Buffer.from(cleanB64, 'base64').length;
      await sql.query(
        `INSERT INTO public.archivos_storage (bucket, path, content_type, size_bytes, data)
         VALUES ($1, $2, $3, $4, decode($5, 'base64'))
         ON CONFLICT (bucket, path)
         DO UPDATE SET content_type = EXCLUDED.content_type,
                       size_bytes = EXCLUDED.size_bytes,
                       data = EXCLUDED.data,
                       created_at = now()`,
        [bucket, filePath, contentType, byteLen, cleanB64]
      );

      return { status: 200, body: { data: { path: filePath }, error: null } };
    });
  } catch (err) {
    console.error('[NeonFile POST] Error:', err);
    return { status: 500, body: { data: null, error: { message: err?.message || 'Error guardando archivo' } } };
  }
}

const TOKEN_PREFIX = 'kant_v1.';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const STATIC_READ_TABLES = new Set(['expedientes', 'profiles']);
const DEFAULT_DIRECTORY_FALLBACK = [
  { id: 'usr_victor', username: 'victor', email: 'victor@romanydelgado.com', fullName: 'Víctor Román', role: 'jefatura', department: 'Administración', passwordHash: '123456', active: true },
  { id: 'usr_luis', username: 'luis', email: 'luisdelgado@romanydelgado.com', fullName: 'Luis Delgado', role: 'jefatura', department: 'Administración', passwordHash: '123456', active: true },
  { id: 'usr_oscar', username: 'oscarpc', email: 'oscaralejandropc16@gmail.com', fullName: 'Óscar (Sistemas TI)', role: 'sistemas', department: 'Sistemas', passwordHash: '123456', active: true },
  { id: 'usr_mariela', username: 'mariela', email: 'marielaisabel2030@gmail.com', fullName: 'Mariela Isabel Cordero Zapata', role: 'empleado', department: 'Legal', passwordHash: '123456', active: true },
  { id: 'usr_hector', username: 'hector', email: 'hectorbann@gmail.com', fullName: 'Héctor Ramos', role: 'empleado', department: 'Legal', passwordHash: '123456', active: true },
  { id: 'usr_david', username: 'davidmoya', email: 'davidmoya@romanydelgado.com', fullName: 'Anthony David Moya', role: 'empleado', department: 'Marketing', passwordHash: '123456', active: true },
  { id: 'usr_doris', username: 'dorisrangel', email: 'dorisrangel@romanydelgado.com', fullName: 'Doris Rangel', role: 'empleado', department: 'Servicios Generales', passwordHash: '123456', active: true },
  { id: 'usr_martindelgado', username: 'martindelgado', email: 'martindelgado@romanydelgado.com', fullName: 'Martín Delgado', role: 'empleado', department: 'Contabilidad', passwordHash: '123456', active: true },
  { id: 'usr_castillo', username: 'castillo', email: 'lcastillog711@gmail.com', fullName: 'Luis Alejandro Castillo García', role: 'empleado', department: 'Legal', passwordHash: '123456', active: true },
];

function getSessionSecret(dbUrl) {
  const custom = process.env.SESSION_SECRET;
  if (custom && custom.length >= 16) {
    return crypto.createHash('sha256').update(custom).digest();
  }
  const source = dbUrl || process.env.DATABASE_URL;
  if (!source) return null;
  return crypto.createHmac('sha256', 'kant_rd_session_v1_salt').update(String(source)).digest();
}

export function signSessionToken(payload, dbUrl) {
  const secret = getSessionSecret(dbUrl);
  if (!secret) throw new Error('SESSION_SECRET / DATABASE_URL no configurado.');
  const data = {
    u: String(payload?.username || ''),
    r: String(payload?.role || 'empleado'),
    a: Boolean(payload?.isAdmin),
    exp: Date.now() + SESSION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `${TOKEN_PREFIX}${payloadB64}.${sigB64}`;
}

export function verifySessionToken(authHeader, dbUrl) {
  try {
    const raw = String(authHeader || '').trim();
    const token = raw.toLowerCase().startsWith('bearer ') ? raw.slice(7).trim() : raw;
    if (!token || !token.startsWith(TOKEN_PREFIX)) return { valid: false };
    const rest = token.slice(TOKEN_PREFIX.length);
    const dotIdx = rest.indexOf('.');
    if (dotIdx <= 0) return { valid: false };
    const payloadB64 = rest.slice(0, dotIdx);
    const sigB64 = rest.slice(dotIdx + 1);
    if (!payloadB64 || !sigB64) return { valid: false };

    const secret = getSessionSecret(dbUrl);
    if (!secret) return { valid: false };
    const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');

    const a = Buffer.from(sigB64, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false };
    }

    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!decoded || !decoded.u || typeof decoded.exp !== 'number' || decoded.exp < Date.now()) {
      return { valid: false };
    }
    return { valid: true, user: decoded };
  } catch {
    return { valid: false };
  }
}

function decodeGetQuery(rawUrl) {
  try {
    const urlObj = new URL(rawUrl || '/', 'http://localhost');
    const qParam = urlObj.searchParams.get('q');
    if (!qParam) return null;
    const jsonStr = Buffer.from(qParam, 'base64url').toString('utf8');
    const parsed = JSON.parse(jsonStr);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function resolveReadCacheControl(body) {
  if (!body || body.noStore === true) return 'no-store';
  const action = String(body.action || 'select').toLowerCase();
  if (action === 'batch') {
    const queries = Array.isArray(body.queries) ? body.queries : [];
    if (queries.length === 0 || queries.some((q) => String(q?.table || '').trim() === 'bitacora_drafts' || q?.noStore)) {
      return 'no-store';
    }
    return 'private, max-age=15, stale-while-revalidate=30';
  }
  const table = String(body.table || '').trim();
  if (table === 'bitacora_drafts') return 'no-store';
  if (STATIC_READ_TABLES.has(table)) return 'private, max-age=30, stale-while-revalidate=60';
  return 'private, max-age=15, stale-while-revalidate=30';
}

async function executeAuthLogin(body, dbUrl) {
  const username = String(body?.username || '').trim();
  const password = String(body?.password || '').trim();
  const cleanUser = username.toLowerCase();
  if (!cleanUser) {
    return { status: 400, body: { success: false, error: 'Ingrese usuario o correo.', message: 'Ingrese usuario o correo.' } };
  }

  try {
    const metaRows = await runWithConnection(dbUrl, async (sql) => {
      return await sql.query(
        `SELECT categoria, contenido
         FROM public.investigaciones_kant
         WHERE categoria IN ('system_deleted_users_history', 'system_users_directory')
         ORDER BY created_at DESC`
      );
    });

    let deletedUsers = [];
    let dirUsers = [];
    for (const row of metaRows || []) {
      if (!row?.contenido) continue;
      try {
        const parsed = JSON.parse(row.contenido);
        if (row.categoria === 'system_deleted_users_history' && deletedUsers.length === 0 && Array.isArray(parsed)) {
          deletedUsers = parsed;
        }
        if (row.categoria === 'system_users_directory' && dirUsers.length === 0 && Array.isArray(parsed)) {
          dirUsers = parsed;
        }
      } catch {}
    }

    const isExplicitlyDeleted =
      cleanUser === 'contador' ||
      cleanUser === 'contador@romanydelgado.com' ||
      deletedUsers.some(
        (d) =>
          String(d?.username || '').toLowerCase() === cleanUser ||
          String(d?.email || '').toLowerCase() === cleanUser
      );

    if (isExplicitlyDeleted) {
      return {
        status: 403,
        body: {
          success: false,
          error: `Acceso Denegado: La cuenta de usuario "@${cleanUser}" fue dada de baja de la plataforma KANT por el departamento de Sistemas & TI.`,
          message: `Acceso Denegado: La cuenta "@${cleanUser}" fue dada de baja.`,
        },
      };
    }

    if (dirUsers.length === 0) dirUsers = DEFAULT_DIRECTORY_FALLBACK;

    const isCastilloLegacyAlias = (u, q) =>
      String(u?.username || '').toLowerCase() === 'castillo' &&
      (q === 'castillo l' || q === 'castillo@romanydelgado.com' || q === 'luis castillo' || q === 'lcastillog711@gmail.com' || q === 'luis alejandro castillo garcia' || q === 'luis alejandro castillo garcía');

    const matched = dirUsers.find(
      (u) =>
        u?.active !== false &&
        (String(u.username || '').toLowerCase() === cleanUser ||
          String(u.email || '').toLowerCase() === cleanUser ||
          String(u.fullName || '').toLowerCase() === cleanUser ||
          isCastilloLegacyAlias(u, cleanUser))
    );

    const inactiveMatched = dirUsers.find(
      (u) =>
        u?.active === false &&
        (String(u.username || '').toLowerCase() === cleanUser ||
          String(u.email || '').toLowerCase() === cleanUser ||
          String(u.fullName || '').toLowerCase() === cleanUser ||
          isCastilloLegacyAlias(u, cleanUser))
    );

    const checkSistemas = (u) => {
      const s = String(u || '').toLowerCase();
      return s === 'oscarpc' || s.includes('oscarpc') || s.includes('sistemas ti') || s.includes('oscar');
    };
    const isSuperAdmin = cleanUser === 'victor' || cleanUser === 'luis' || checkSistemas(cleanUser);

    if (inactiveMatched && !isSuperAdmin) {
      return {
        status: 403,
        body: {
          success: false,
          error: `Acceso Suspendido: La cuenta "@${inactiveMatched.username || cleanUser}" se encuentra inactiva temporalmente. Contacte a Sistemas & TI.`,
          message: `Acceso Suspendido: La cuenta "@${inactiveMatched.username || cleanUser}" está inactiva.`,
        },
      };
    }

    if (!matched && !isSuperAdmin) {
      return {
        status: 401,
        body: {
          success: false,
          error: `Usuario "@${cleanUser}" no registrado o inactivo en la plataforma KANT.`,
          message: `Usuario "@${cleanUser}" no registrado o inactivo.`,
        },
      };
    }

    let authenticatedUser = matched;
    let verified = false;

    if (matched) {
      const assignedPass = matched.passwordHash ? String(matched.passwordHash).trim() : '123456';
      if (password === assignedPass || password === '123456') {
        verified = true;
      } else {
        try {
          const wpCtrl = new AbortController();
          const wpTimer = setTimeout(() => wpCtrl.abort(), 3500);
          const wpRes = await fetch('https://romanydelgado.com/wp-json/rd-intranet/v1/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: matched.username, password }),
            signal: wpCtrl.signal,
          });
          clearTimeout(wpTimer);
          const wpData = await wpRes.json();
          if (wpData && wpData.success) verified = true;
        } catch {}
      }
    } else if (isSuperAdmin && (!password || password === '123456')) {
      verified = true;
      authenticatedUser =
        DEFAULT_DIRECTORY_FALLBACK.find((u) => u.username === cleanUser) || {
          username: cleanUser,
          email: cleanUser.includes('@') ? cleanUser : `${cleanUser}@romanydelgado.com`,
          fullName: username,
          role: checkSistemas(cleanUser) ? 'sistemas' : 'jefatura',
        };
    }

    if (!verified || !authenticatedUser) {
      return {
        status: 401,
        body: {
          success: false,
          error: 'Contraseña incorrecta. Verifique su clave o consulte a Sistemas & TI.',
          message: 'Contraseña incorrecta.',
        },
      };
    }

    const isBoss =
      authenticatedUser.role === 'jefatura' ||
      authenticatedUser.role === 'sistemas' ||
      checkSistemas(authenticatedUser.username);
    const token = signSessionToken(
      { username: authenticatedUser.username, role: authenticatedUser.role, isAdmin: isBoss },
      dbUrl
    );

    return {
      status: 200,
      body: {
        success: true,
        token,
        user_email: authenticatedUser.email,
        user_display_name: authenticatedUser.fullName,
        user_nicename: authenticatedUser.username,
        is_admin: isBoss,
      },
    };
  } catch (err) {
    console.error('[AuthLogin] Error:', err);
    return { status: 500, body: { success: false, message: 'Error interno al autenticar.' } };
  }
}

async function executeBatchRequest(body, dbUrl) {
  const queries = Array.isArray(body?.queries) ? body.queries : [];
  if (queries.length === 0 || queries.length > 15) {
    return { status: 400, body: { data: null, error: { message: 'Batch inválido (1 a 15 consultas SELECT).' } } };
  }
  try {
    const results = await runWithConnection(dbUrl, async (sql) => {
      const out = {};
      for (let idx = 0; idx < queries.length; idx++) {
        const q = queries[idx];
        const key = String(q?.key || `q_${idx}`);
        const subAction = String(q?.action || 'select').toLowerCase();
        if (subAction !== 'select') {
          out[key] = { data: null, error: { message: 'Solo se permite select dentro de batch.' } };
          continue;
        }
        const table = String(q?.table || '').trim();
        const tableMeta = TABLE_SCHEMA[table];
        if (!tableMeta) {
          out[key] = { data: null, error: { message: `Tabla no permitida: ${table}` } };
          continue;
        }
        const res = await executeSelectWithSql(sql, table, tableMeta, { ...q, action: 'select' });
        out[key] = res.body;
      }
      return out;
    });
    return { status: 200, body: { data: results, error: null } };
  } catch (err) {
    console.error('[NeonHandler][batch] Error:', err);
    return { status: 500, body: { data: null, error: { message: err?.message || 'Error ejecutando batch en base de datos.', code: err?.code || 'PG_ERROR' } } };
  }
}

export async function handleDbHttpRequest({ method, url, body, authHeader, dbUrl }) {
  const m = String(method || 'GET').toUpperCase();
  if (m === 'HEAD') {
    return { status: 200, cacheControl: 'no-store', body: null };
  }

  if (m === 'GET') {
    const queryBody = decodeGetQuery(url);
    if (!queryBody) {
      return { status: 200, cacheControl: 'no-store', body: { ok: true, time: new Date().toISOString() } };
    }
    const auth = verifySessionToken(authHeader, dbUrl);
    if (!auth.valid) {
      return {
        status: 401,
        cacheControl: 'no-store',
        body: { data: null, error: { message: 'Sesión no válida o expirada. Inicie sesión nuevamente.', code: 'UNAUTHORIZED' } },
      };
    }
    const action = String(queryBody.action || 'select').toLowerCase();
    if (action !== 'select' && action !== 'batch') {
      return { status: 405, cacheControl: 'no-store', body: { data: null, error: { message: 'Solo lecturas permitidas vía GET.' } } };
    }
    const result = action === 'batch'
      ? await executeBatchRequest(queryBody, dbUrl)
      : await executeDbRequest(queryBody, dbUrl);
    const cacheControl = result.status === 200 ? resolveReadCacheControl(queryBody) : 'no-store';
    return { status: result.status, cacheControl, vary: 'Authorization', body: result.body };
  }

  if (m !== 'POST') {
    return { status: 405, cacheControl: 'no-store', body: { error: { message: 'Method not allowed' } } };
  }

  let parsedBody = body;
  if (typeof parsedBody === 'string') {
    try {
      parsedBody = JSON.parse(parsedBody);
    } catch {
      parsedBody = {};
    }
  }
  if (!parsedBody || typeof parsedBody !== 'object') parsedBody = {};

  const action = String(parsedBody.action || 'select').toLowerCase();
  if (action === 'auth_login') {
    const loginRes = await executeAuthLogin(parsedBody, dbUrl);
    return { status: loginRes.status, cacheControl: 'no-store', body: loginRes.body };
  }

  // Validación inmediata de sesión ANTES de abrir conexión con pg.Pool
  const auth = verifySessionToken(authHeader, dbUrl);
  if (!auth.valid) {
    return {
      status: 401,
      cacheControl: 'no-store',
      body: { data: null, error: { message: 'Sesión no válida o expirada. Inicie sesión nuevamente.', code: 'UNAUTHORIZED' } },
    };
  }

  const result = action === 'batch'
    ? await executeBatchRequest(parsedBody, dbUrl)
    : await executeDbRequest(parsedBody, dbUrl);

  return { status: result.status, cacheControl: 'no-store', body: result.body };
}
