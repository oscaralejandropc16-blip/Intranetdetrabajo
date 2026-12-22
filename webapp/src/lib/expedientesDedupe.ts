const GENERIC_PARTES_KEYS = new Set([
  '',
  'partesnoespecificadas',
  'nuevoingreso',
  'sinpartes',
  'pordefinir',
  'general',
  'romanydelgado',
]);

const GENERIC_TRIBUNAL_KEYS = new Set([
  '',
  'tribunalnoespecificado',
  'desconocido',
  'sinjuzgado',
  'pordefinir',
  'general',
  'noespecificado',
]);

export function normalizeExpKey(str?: string | null): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export function isGenericPartes(partes?: string | null): boolean {
  const key = normalizeExpKey(partes);
  return key.length < 4 || GENERIC_PARTES_KEYS.has(key);
}

export function isGenericTribunal(tribunal?: string | null): boolean {
  const key = normalizeExpKey(tribunal);
  return key.length === 0 || GENERIC_TRIBUNAL_KEYS.has(key);
}

export function areTribunalesEquivalentOrCompatible(t1?: string | null, t2?: string | null): boolean {
  if (isGenericTribunal(t1) || isGenericTribunal(t2)) return true;
  const n1 = normalizeExpKey(t1);
  const n2 = normalizeExpKey(t2);
  if (n1 === n2) return true;
  const minLen = Math.min(n1.length, n2.length);
  return minLen >= 10 && (n1.includes(n2) || n2.includes(n1));
}

export function isAutoInternalExpNumber(num?: string | null): boolean {
  return /^RD-[A-Z]+-\d{4}-\d+$/i.test(String(num || '').trim());
}

function getExpNumber(exp: any): string {
  return String(exp?.numeroExpediente || exp?.numero || exp?.codigoCorrelativo || '').trim();
}

function getExpTribunal(exp: any): string {
  return String(exp?.juzgado || exp?.tribunal || exp?.organismoTribunal || '').trim();
}

function getExpPartes(exp: any): string {
  return String(exp?.partes || exp?.titulo || exp?.cliente || '').trim();
}

function extractAutoSeqNumber(num?: string): number {
  const m = String(num || '').trim().match(/^RD-[A-Z]+-\d{4}-(\d+)$/i);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

export function dedupeActuacionesList(acts: any[]): any[] {
  const sorted = [...(acts || [])]
    .filter(a => a && a.actuacion)
    .sort((a, b) => {
      const cmpDate = String(b.fecha || '').localeCompare(String(a.fecha || ''));
      if (cmpDate !== 0) return cmpDate;
      return String(b.hora || '').localeCompare(String(a.hora || ''));
    });

  const out: any[] = [];
  const seen = new Set<string>();
  for (const act of sorted) {
    const k = `${String(act.fecha || '').trim()}_${normalizeExpKey(act.actuacion)}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(act);
    }
  }
  return out;
}

function scoreCanonicalExpediente(exp: any): number {
  let score = 0;
  const num = getExpNumber(exp);
  if (!String(exp?.id || '').startsWith('ing-synth-')) score += 1000;
  if (num && !isAutoInternalExpNumber(num)) score += 500;
  if (!isGenericTribunal(getExpTribunal(exp))) score += 300;
  if (exp?.controlProcesal?.etapaActualNombre) score += 150;
  if (exp?.cliente && exp.cliente !== 'Román & Delgado') score += 50;
  score += Math.min(200, (Array.isArray(exp?.actuaciones) ? exp.actuaciones.length : 0) * 10);
  // Entre códigos internos RD-J-2026-XXX, favorecer ligeramente el correlativo menor (original)
  const seq = extractAutoSeqNumber(num);
  if (seq < Number.MAX_SAFE_INTEGER) {
    score += Math.max(0, 100 - Math.min(99, Math.floor(seq / 100)));
  }
  return score;
}

export function mergeExpedientesGroup(
  group: any[],
  preferredPrincipalKey?: string
): {
  canonical: any;
  absorbedNumeros: string[];
  absorbedIds: string[];
  absorbedSources: any[];
} {
  if (!group || group.length === 0) {
    throw new Error('Grupo de expedientes vacío para fusionar');
  }
  if (group.length === 1) {
    return { canonical: group[0], absorbedNumeros: [], absorbedIds: [], absorbedSources: [] };
  }

  let principal = group[0];
  if (preferredPrincipalKey) {
    const matchPref = group.find(
      item => item.id === preferredPrincipalKey || getExpNumber(item) === preferredPrincipalKey
    );
    if (matchPref) {
      principal = matchPref;
    } else {
      principal = [...group].sort((a, b) => scoreCanonicalExpediente(b) - scoreCanonicalExpediente(a))[0];
    }
  } else {
    principal = [...group].sort((a, b) => {
      const diff = scoreCanonicalExpediente(b) - scoreCanonicalExpediente(a);
      if (diff !== 0) return diff;
      const numA = extractAutoSeqNumber(getExpNumber(a));
      const numB = extractAutoSeqNumber(getExpNumber(b));
      if (numA !== numB) return numA - numB;
      return String(a?.fechaRegistro || '').localeCompare(String(b?.fechaRegistro || ''));
    })[0];
  }

  const others = group.filter(item => item !== principal);
  const principalNum = getExpNumber(principal);
  const principalTrib = getExpTribunal(principal);

  const allActs: any[] = [...(Array.isArray(principal.actuaciones) ? principal.actuaciones : [])];
  const absorbedNumerosSet = new Set<string>(
    Array.isArray(principal.mergedFromRefs) ? principal.mergedFromRefs : []
  );
  const absorbedIds: string[] = [];

  let resolvedTribunal = isGenericTribunal(principalTrib) ? '' : principalTrib;
  let resolvedPartes = !isGenericPartes(getExpPartes(principal)) ? getExpPartes(principal) : '';
  let resolvedCliente = principal.cliente && principal.cliente !== 'Román & Delgado' ? principal.cliente : '';
  let resolvedControl = principal.controlProcesal;
  let resolvedProcedimiento =
    principal.procedimiento && principal.procedimiento !== 'General' ? principal.procedimiento : '';

  for (const src of others) {
    const srcNum = getExpNumber(src);
    const srcTrib = getExpTribunal(src);
    const srcPartes = getExpPartes(src);

    if (src.id) absorbedIds.push(String(src.id));
    if (srcNum && normalizeExpKey(srcNum) !== normalizeExpKey(principalNum)) {
      absorbedNumerosSet.add(srcNum);
    }
    if (Array.isArray(src.mergedFromRefs)) {
      src.mergedFromRefs.forEach((r: string) => {
        if (r && normalizeExpKey(r) !== normalizeExpKey(principalNum)) {
          absorbedNumerosSet.add(r);
        }
      });
    }

    if (Array.isArray(src.actuaciones)) {
      allActs.push(...src.actuaciones);
    }

    // Si los tribunales son distintos y concretos (ej. Primera Instancia + Tribunal Superior), conservar referencia histórica
    if (
      !isGenericTribunal(srcTrib) &&
      resolvedTribunal &&
      !areTribunalesEquivalentOrCompatible(resolvedTribunal, srcTrib)
    ) {
      allActs.push({
        id: `act-merge-${normalizeExpKey(srcNum)}`,
        fecha: src.ultimaActualizacion || src.fechaRegistro || new Date().toISOString().split('T')[0],
        hora: '08:00',
        actuacion: `Expediente unificado (#${srcNum} • ${srcTrib})`,
        estatusResultante: src.estatusActual || principal.estatusActual || 'EN TRÁMITE',
        registradoPor: src.responsableAsignado || src.usuario || 'Jefatura',
      });
    }

    if (!resolvedTribunal && !isGenericTribunal(srcTrib)) resolvedTribunal = srcTrib;
    if (!resolvedPartes && !isGenericPartes(srcPartes)) resolvedPartes = srcPartes;
    if (!resolvedCliente && src.cliente && src.cliente !== 'Román & Delgado') resolvedCliente = src.cliente;
    if (!resolvedControl && src.controlProcesal) resolvedControl = src.controlProcesal;
    if (!resolvedProcedimiento && src.procedimiento && src.procedimiento !== 'General') {
      resolvedProcedimiento = src.procedimiento;
    }
  }

  const dedupedActs = dedupeActuacionesList(allActs);
  const latestDate = dedupedActs[0]?.fecha || principal.ultimaActualizacion || new Date().toISOString().split('T')[0];
  const oldestDate =
    dedupedActs[dedupedActs.length - 1]?.fecha || principal.fechaRegistro || latestDate;
  const latestAutor = dedupedActs[0]?.registradoPor || principal.responsableAsignado || 'Román & Delgado';
  const finalTribunal = resolvedTribunal || principalTrib || 'Tribunal no especificado';

  const existingPending = Array.isArray(principal.mergedPendingSources)
    ? principal.mergedPendingSources
    : [];
  const nextPendingMap = new Map<string, any>();
  for (const p of [...existingPending, ...others]) {
    if (!p) continue;
    if (String(p.id || '').startsWith('ing-synth-')) continue;
    const pKey = getExpNumber(p) || String(p.id || '');
    if (pKey && normalizeExpKey(pKey) !== normalizeExpKey(principalNum)) {
      nextPendingMap.set(normalizeExpKey(pKey), p);
    }
  }

  const canonical = {
    ...principal,
    partes: resolvedPartes || principal.partes || 'Partes no especificadas',
    cliente: resolvedCliente || principal.cliente || 'Román & Delgado',
    juzgado: finalTribunal,
    tribunal: finalTribunal,
    procedimiento: resolvedProcedimiento || principal.procedimiento || 'General',
    materia: principal.materia || resolvedProcedimiento || 'Judicial',
    controlProcesal: resolvedControl,
    actuaciones: dedupedActs,
    fechaRegistro: oldestDate,
    ultimaActualizacion: latestDate,
    usuario: latestAutor,
    responsableAsignado: latestAutor,
    mergedFromRefs: Array.from(absorbedNumerosSet),
    mergedPendingSources: Array.from(nextPendingMap.values()),
  };

  return {
    canonical,
    absorbedNumeros: Array.from(absorbedNumerosSet),
    absorbedIds,
    absorbedSources: others,
  };
}

/**
 * Fusiona automáticamente registros que SON duplicados exactos en la realidad:
 * 1) Mismo número de expediente normalizado
 * 2) Mismas partes procesales concretas + mismo tribunal (o equivalente)
 * Luego adjunta entradas huérfanas con tribunal genérico solo si existe un único caso concreto para esas partes.
 */
export function autoConsolidateExactDuplicates<T extends Record<string, any>>(list: T[]): T[] {
  if (!Array.isArray(list) || list.length <= 1) return list || [];

  // Paso 1: Agrupar por número exacto primero
  const byNum = new Map<string, any[]>();
  const noNumItems: any[] = [];
  for (const item of list) {
    const nKey = normalizeExpKey(getExpNumber(item));
    if (nKey.length >= 3) {
      const arr = byNum.get(nKey) || [];
      arr.push(item);
      byNum.set(nKey, arr);
    } else {
      noNumItems.push(item);
    }
  }

  const afterNumMerge: any[] = [];
  for (const group of byNum.values()) {
    afterNumMerge.push(group.length > 1 ? mergeExpedientesGroup(group).canonical : group[0]);
  }
  afterNumMerge.push(...noNumItems);

  // Paso 2: Agrupar duplicados reales con mismo partes + tribunal concreto compatible (sin transitivity bridge por genéricos)
  const concreteGroups: any[][] = [];
  const genericItems: any[] = [];

  for (const item of afterNumMerge) {
    const pKey = normalizeExpKey(getExpPartes(item));
    const trib = getExpTribunal(item);

    if (isGenericPartes(getExpPartes(item))) {
      concreteGroups.push([item]);
      continue;
    }

    if (isGenericTribunal(trib)) {
      genericItems.push(item);
      continue;
    }

    const matchGroup = concreteGroups.find(grp => {
      const first = grp[0];
      return (
        !isGenericPartes(getExpPartes(first)) &&
        normalizeExpKey(getExpPartes(first)) === pKey &&
        !isGenericTribunal(getExpTribunal(first)) &&
        areTribunalesEquivalentOrCompatible(getExpTribunal(first), trib)
      );
    });

    if (matchGroup) {
      matchGroup.push(item);
    } else {
      concreteGroups.push([item]);
    }
  }

  // Paso 3: Asociar entradas de tribunal genérico si para esas partes hay exactamente un grupo concreto
  for (const gen of genericItems) {
    const pKey = normalizeExpKey(getExpPartes(gen));
    const candidates = concreteGroups.filter(
      grp => !isGenericPartes(getExpPartes(grp[0])) && normalizeExpKey(getExpPartes(grp[0])) === pKey
    );
    if (candidates.length === 1) {
      candidates[0].push(gen);
    } else {
      concreteGroups.push([gen]);
    }
  }

  return concreteGroups.map(grp =>
    grp.length > 1 ? mergeExpedientesGroup(grp).canonical : grp[0]
  );
}
