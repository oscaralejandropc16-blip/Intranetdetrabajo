import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areTribunalesEquivalentOrCompatible,
  autoConsolidateExactDuplicates,
  mergeExpedientesGroup,
} from './expedientesDedupe.ts';

test('autoConsolidateExactDuplicates fusiona duplicados exactos (mismas partes + mismo tribunal) y separa tribunal distinto', () => {
  const input = [
    {
      id: 'exp-372',
      numeroExpediente: 'RD-J-2026-372',
      juzgado: 'Tribunal Superior',
      partes: 'Yessika Ruiz',
      fechaRegistro: '2026-12-08',
      ultimaActualizacion: '2026-12-08',
      actuaciones: [
        { id: 'a1', fecha: '2026-12-08', actuacion: 'Se presentó escrito de oposición a pruebas', registradoPor: 'Castillo L' },
      ],
    },
    {
      id: 'exp-357',
      numeroExpediente: 'RD-J-2026-357',
      juzgado: 'Tribunal Superior',
      partes: 'Yessika Ruiz',
      fechaRegistro: '2026-12-05',
      ultimaActualizacion: '2026-12-08',
      actuaciones: [
        { id: 'a2', fecha: '2026-12-08', actuacion: 'Se presentó escrito de oposición a pruebas', registradoPor: 'Castillo L' },
        { id: 'a3', fecha: '2026-12-05', actuacion: 'Se consignó escrito de promoción', registradoPor: 'Castillo L' },
      ],
    },
    {
      id: 'exp-761',
      numeroExpediente: 'RD-J-2026-761',
      juzgado: 'Tribunal 5to de Primera Instancia del Area Metropolitana de Caracas',
      partes: 'Yessika Ruiz',
      fechaRegistro: '2026-12-01',
      ultimaActualizacion: '2026-12-02',
      actuaciones: [
        { id: 'a4', fecha: '2026-12-02', actuacion: 'Admisión de la demanda', registradoPor: 'Castillo L' },
      ],
    },
  ];

  const consolidated = autoConsolidateExactDuplicates(input);
  assert.equal(consolidated.length, 2);

  const superior = consolidated.find(c => c.juzgado === 'Tribunal Superior');
  const primera = consolidated.find(c => c.juzgado.includes('Primera Instancia'));
  assert.ok(superior);
  assert.ok(primera);
  assert.equal(superior.numeroExpediente, 'RD-J-2026-357');
  assert.deepEqual(superior.mergedFromRefs, ['RD-J-2026-372']);
  assert.equal(superior.actuaciones.length, 2);
});

test('mergeExpedientesGroup unifica casos de distintos tribunales conservando todas las actuaciones', () => {
  const superior = {
    id: 'exp-357',
    numeroExpediente: 'RD-J-2026-357',
    juzgado: 'Tribunal Superior',
    partes: 'Yessika Ruiz',
    actuaciones: [
      { id: 'a2', fecha: '2026-12-08', actuacion: 'Oposición a pruebas', registradoPor: 'Castillo L' },
    ],
  };
  const primera = {
    id: 'exp-761',
    numeroExpediente: 'RD-J-2026-761',
    juzgado: 'Tribunal 5to de Primera Instancia',
    partes: 'Yessika Ruiz',
    actuaciones: [
      { id: 'a4', fecha: '2026-12-02', actuacion: 'Admisión de demanda', registradoPor: 'Castillo L' },
    ],
  };

  const merged = mergeExpedientesGroup([superior, primera], 'exp-761');
  assert.equal(merged.canonical.numeroExpediente, 'RD-J-2026-761');
  assert.deepEqual(merged.absorbedNumeros, ['RD-J-2026-357']);
  assert.equal(merged.canonical.actuaciones.length, 3);
  assert.ok(
    merged.canonical.actuaciones.some(a => a.actuacion.includes('Expediente unificado (#RD-J-2026-357'))
  );
});

test('areTribunalesEquivalentOrCompatible distingue Tribunal Superior de Primera Instancia', () => {
  assert.equal(areTribunalesEquivalentOrCompatible('Tribunal Superior', 'Tribunal Superior'), true);
  assert.equal(areTribunalesEquivalentOrCompatible('Tribunal Superior', 'Tribunal no especificado'), true);
  assert.equal(
    areTribunalesEquivalentOrCompatible('Tribunal Superior', 'Tribunal 5to de Primera Instancia'),
    false
  );
});
