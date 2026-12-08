import React, { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import { Check, Loader2, Mail, RefreshCw, Save, Send, Trash2 } from 'lucide-react';
import {
  supabaseGetPlantillaNomina,
  supabaseGetSystemUsers,
  supabaseSavePlantillaNomina
} from '../../lib/supabaseAdapter';
import { supabase } from '../../lib/supabase';
import { buildComunicadoEmailPayload, enviarComunicadoPorCorreo } from '../../lib/emailClient';
import type { PlantillaEmpleadoNomina } from '../../types/nomina';

interface ModuloComunicadosCorreoProps {
  currentBossName: string;
}

interface RecipientItem {
  id: string;
  plantillaId?: string;
  nombre: string;
  cargo: string;
  departamento: string;
  email: string;
  originalEmail: string;
  selected: boolean;
  isJefatura: boolean;
}

interface SentCircularRecord {
  id: string;
  dbId?: string;
  subject: string;
  bodyText: string;
  recipients: string[];
  recipientNames: string[];
  senderName: string;
  fromAddress?: string;
  provider?: string;
  sentAt: string;
}

const PLANTILLAS_CIRCULAR = [
  {
    id: 'asueto_decembrino',
    label: 'Asueto Decembrino 2026–2027',
    subject: 'COMUNICADO OFICIAL: Guardias y Reanudación de Labores (Asueto Decembrino 2026–2027)',
    body: [
      'Estimado equipo de Román & Delgado C.A.:',
      '',
      'Durante el asueto decembrino el Despacho mantendrá labores durante los días lunes 21 y martes 22 de diciembre, lunes 28 y martes 29 de diciembre, reiniciando labores el día jueves 7 de enero de 2027.',
      '',
      'Con carácter obligatorio para todo el personal interno, Abogados y asistentes.',
      '',
      'Todo esto en virtud de la continuidad de servicios notariales, registrales, tribunales penales y tribunales civiles en funciones de guardia, garantizando la asistencia a nuestros clientes y empresas patrocinadas.'
    ].join('\n')
  },
  {
    id: 'reunion',
    label: 'Convocatoria / Reunión',
    subject: 'CONVOCATORIA: Reunión de Coordinación Operativa • Román & Delgado',
    body: [
      'Estimado equipo de Román & Delgado C.A.:',
      '',
      'Se les convoca de carácter obligatorio a reunión de coordinación para revisar agenda de expedientes, guardias y asignaciones de la semana.',
      '',
      '- Fecha:',
      '- Hora:',
      '- Modalidad / Lugar:'
    ].join('\n')
  },
  {
    id: 'blanco',
    label: 'En Blanco',
    subject: '',
    body: ''
  }
];

const EMAIL_VALID_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normName(val?: string): string {
  return (val || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normDept(val?: string): string {
  return normName(val).split(' ')[0] || '';
}

function samePerson(aName?: string, bName?: string, aDept?: string, bDept?: string, aEmail?: string, bEmail?: string): boolean {
  const ea = (aEmail || '').toLowerCase().trim();
  const eb = (bEmail || '').toLowerCase().trim();
  if (ea && eb && ea === eb) return true;

  const stripParens = (s?: string) => String(s || '').replace(/\([^)]*\)/g, ' ');
  const na = normName(stripParens(aName));
  const nb = normName(stripParens(bName));
  if (!na || !nb) return false;
  if (na === nb) return true;

  const ta = na.split(' ').filter((w) => w.length >= 2);
  const tb = nb.split(' ').filter((w) => w.length >= 2);
  if (ta.length === 0 || tb.length === 0) return false;

  const [shortT, longT] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const setLong = new Set(longT);
  if (shortT.length >= 2 && shortT.every((w) => setLong.has(w))) {
    return true;
  }

  // Coincidencia de cuentas alias del sistema (ej. "Castillo L" <-> "Luis Alejandro Castillo García", u "Óscar (Sistemas TI)" <-> "Oscar Alejandro Pérez" en el mismo dpto)
  if (shortT.includes('castillo') && setLong.has('castillo')) {
    return true;
  }

  const da = normDept(aDept);
  const db = normDept(bDept);
  if (da && db && da === db) {
    return shortT.some((w) => w.length >= 4 && setLong.has(w));
  }

  return false;
}

export default function ModuloComunicadosCorreo({ currentBossName }: ModuloComunicadosCorreoProps) {
  const [plantilla, setPlantilla] = useState<PlantillaEmpleadoNomina[]>([]);
  const [recipients, setRecipients] = useState<RecipientItem[]>([]);
  const [extraEmailsRaw, setExtraEmailsRaw] = useState<string>('');
  const [isLoadingTeam, setIsLoadingTeam] = useState<boolean>(true);
  const [isSavingEmails, setIsSavingEmails] = useState<boolean>(false);
  const [saveEmailFeedback, setSaveEmailFeedback] = useState<string>('');

  const [activeTemplateId, setActiveTemplateId] = useState<string>('asueto_decembrino');
  const [subject, setSubject] = useState<string>(PLANTILLAS_CIRCULAR[0].subject);
  const [bodyText, setBodyText] = useState<string>(PLANTILLAS_CIRCULAR[0].body);
  const [editorMode, setEditorMode] = useState<'edit' | 'preview'>('edit');

  const [saveEditedEmailsToNomina, setSaveEditedEmailsToNomina] = useState<boolean>(true);
  const [notifyInKantBell, setNotifyInKantBell] = useState<boolean>(true);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [sendFeedback, setSendFeedback] = useState<{ type: 'success' | 'warning' | 'error'; title: string; message: string } | null>(null);

  const [sentHistory, setSentHistory] = useState<SentCircularRecord[]>([]);

  const loadDirectoryAndHistory = async () => {
    setIsLoadingTeam(true);
    try {
      const [nominaList, sysUsers, histRes] = await Promise.all([
        supabaseGetPlantillaNomina(),
        supabaseGetSystemUsers(),
        supabase
          .from('investigaciones_kant')
          .select('id, titulo, contenido, created_at')
          .eq('categoria', 'comunicado_oficial')
          .order('created_at', { ascending: false })
          .limit(20)
      ]);

      setPlantilla(nominaList);
      const merged: RecipientItem[] = [];

      // 1. Personal activo en plantilla de Nómina (fuente principal de correos reales)
      for (const emp of nominaList) {
        const empDept = emp.departamento || 'Legal';
        const sysMatch = sysUsers.find(
          (u) => u.active && samePerson(u.fullName, emp.nombre, u.department, empDept, u.email, emp.email)
        );
        const rawEmpEmail = (emp.email || '').trim();
        const rawSysEmail = (sysMatch?.email || '').trim();
        const resolvedEmail =
          rawEmpEmail && !rawEmpEmail.toLowerCase().includes('castillo@romanydelgado.com')
            ? rawEmpEmail
            : rawSysEmail || rawEmpEmail;

        const dupIdx = merged.findIndex((m) =>
          samePerson(m.nombre, emp.nombre, m.departamento, empDept, m.email, resolvedEmail)
        );
        if (dupIdx >= 0) {
          if (!merged[dupIdx].email && resolvedEmail) {
            merged[dupIdx] = {
              ...merged[dupIdx],
              email: resolvedEmail,
              originalEmail: resolvedEmail,
              selected: EMAIL_VALID_RE.test(resolvedEmail)
            };
          }
          continue;
        }

        merged.push({
          id: `emp_${emp.id}`,
          plantillaId: emp.id,
          nombre: emp.nombre,
          cargo: emp.cargo,
          departamento: empDept,
          email: resolvedEmail,
          originalEmail: resolvedEmail,
          selected: EMAIL_VALID_RE.test(resolvedEmail),
          isJefatura: false
        });
      }

      // 2. Usuarios activos del sistema que no estuvieran ya en Nómina (ej. Jefatura: Víctor / Luis)
      for (const u of sysUsers) {
        if (!u.active) continue;
        const already = merged.some((m) =>
          samePerson(m.nombre, u.fullName, m.departamento, u.department, m.email, u.email)
        );
        if (already) continue;

        const isBoss = u.role === 'jefatura';
        merged.push({
          id: `usr_${u.id}`,
          nombre: u.fullName,
          cargo: isBoss ? 'Socio / Jefatura' : u.role === 'sistemas' ? 'Sistemas TI' : 'Personal',
          departamento: u.department || 'General',
          email: (u.email || '').trim(),
          originalEmail: (u.email || '').trim(),
          selected: !isBoss && EMAIL_VALID_RE.test(u.email || ''),
          isJefatura: isBoss
        });
      }

      setRecipients(merged.sort((a, b) => Number(a.isJefatura) - Number(b.isJefatura) || a.nombre.localeCompare(b.nombre, 'es')));

      if (histRes?.data && Array.isArray(histRes.data)) {
        const parsedHist: SentCircularRecord[] = [];
        for (const row of histRes.data) {
          try {
            const parsed = JSON.parse(row.contenido || '{}');
            if (parsed && parsed.subject) {
              parsedHist.push({ ...parsed, dbId: row.id });
            }
          } catch {}
        }
        setSentHistory(parsedHist);
      }
    } finally {
      setIsLoadingTeam(false);
    }
  };

  useEffect(() => {
    void loadDirectoryAndHistory();
  }, []);

  const hasUnsavedEmailChanges = useMemo(
    () => recipients.some((r) => r.plantillaId && r.email.trim() !== r.originalEmail.trim()),
    [recipients]
  );

  const extraEmailsParsed = useMemo(() => {
    return extraEmailsRaw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => EMAIL_VALID_RE.test(s));
  }, [extraEmailsRaw]);

  const invalidExtraEmails = useMemo(() => {
    return extraEmailsRaw
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !EMAIL_VALID_RE.test(s));
  }, [extraEmailsRaw]);

  const selectedTargetEmails = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const r of recipients) {
      if (!r.selected) continue;
      const clean = r.email.trim().toLowerCase();
      if (EMAIL_VALID_RE.test(clean) && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    for (const extra of extraEmailsParsed) {
      if (!seen.has(extra)) {
        seen.add(extra);
        out.push(extra);
      }
    }
    return out;
  }, [recipients, extraEmailsParsed]);

  const previewHtml = useMemo(
    () => DOMPurify.sanitize(buildComunicadoEmailPayload({ subject: subject || '(Sin asunto)', bodyText, senderName: currentBossName }).html),
    [subject, bodyText, currentBossName]
  );

  const handleToggleRecipient = (id: string) => {
    setRecipients((prev) => prev.map((r) => (r.id === id ? { ...r, selected: !r.selected } : r)));
  };

  const handleEmailChange = (id: string, nextEmail: string) => {
    setRecipients((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              email: nextEmail,
              selected: EMAIL_VALID_RE.test(nextEmail.trim()) ? true : r.selected
            }
          : r
      )
    );
  };

  const persistEmailsToNomina = async (): Promise<boolean> => {
    const updates = new Map<string, string>();
    for (const r of recipients) {
      if (r.plantillaId && r.email.trim() !== r.originalEmail.trim()) {
        updates.set(r.plantillaId, r.email.trim());
      }
    }
    if (updates.size === 0) return true;

    setIsSavingEmails(true);
    setSaveEmailFeedback('');
    try {
      const nextPlantilla = plantilla.map((emp) =>
        updates.has(emp.id) ? { ...emp, email: updates.get(emp.id) || '' } : emp
      );
      await supabaseSavePlantillaNomina(nextPlantilla);
      setPlantilla(nextPlantilla);
      setRecipients((prev) =>
        prev.map((r) =>
          r.plantillaId && updates.has(r.plantillaId)
            ? { ...r, originalEmail: updates.get(r.plantillaId) || '' }
            : r
        )
      );
      setSaveEmailFeedback(`Se guardaron ${updates.size} correo(s) en la plantilla de Nómina.`);
      return true;
    } catch {
      setSaveEmailFeedback('No se pudieron actualizar los correos en Nómina.');
      return false;
    } finally {
      setIsSavingEmails(false);
    }
  };

  const handleSelectAllTeam = (includeJefatura: boolean) => {
    setRecipients((prev) =>
      prev.map((r) => ({
        ...r,
        selected: EMAIL_VALID_RE.test(r.email.trim()) && (includeJefatura || !r.isJefatura)
      }))
    );
  };

  const handleSelectNone = () => {
    setRecipients((prev) => prev.map((r) => ({ ...r, selected: false })));
  };

  const handleApplyTemplate = (tplId: string) => {
    const found = PLANTILLAS_CIRCULAR.find((t) => t.id === tplId);
    if (!found) return;
    setActiveTemplateId(found.id);
    setSubject(found.subject);
    setBodyText(found.body);
    setSendFeedback(null);
  };

  const publishKantBellNotifications = async (selectedPeople: RecipientItem[], circularId: string) => {
    if (selectedPeople.length === 0) return;
    const todayStr = new Date().toISOString().split('T')[0];

    try {
      const localRaw = localStorage.getItem('rd_local_employee_notifications') || '[]';
      const localNotifs: any[] = JSON.parse(localRaw);

      for (const person of selectedPeople) {
        if (person.isJefatura) continue;
        const notifItem = {
          id: `notif_circ_${circularId}_${person.id}`,
          type: 'instruction',
          target_user: person.nombre,
          title: subject.trim(),
          message: bodyText.trim(),
          sender: currentBossName || 'Jefatura (Román & Delgado)',
          read: false,
          date: todayStr
        };
        localNotifs.unshift(notifItem);

        await supabase.from('investigaciones_kant').insert({
          titulo: `NOTIF-CIRC-${circularId}-${person.nombre}`,
          categoria: 'notificacion_empleado',
          autor: currentBossName || 'Jefatura',
          contenido: JSON.stringify(notifItem),
          tags: [person.nombre.toLowerCase(), 'comunicado_oficial', circularId]
        });
      }

      localStorage.setItem('rd_local_employee_notifications', JSON.stringify(localNotifs.slice(0, 120)));
    } catch {}
  };

  const handleSendCircular = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendFeedback(null);

    if (!subject.trim()) {
      setSendFeedback({ type: 'error', title: 'Falta el asunto', message: 'Escribe el asunto del comunicado antes de enviar.' });
      return;
    }
    if (!bodyText.trim()) {
      setSendFeedback({ type: 'error', title: 'Mensaje vacío', message: 'Escribe el texto del comunicado oficial.' });
      return;
    }
    if (invalidExtraEmails.length > 0) {
      setSendFeedback({
        type: 'error',
        title: 'Correo adicional inválido',
        message: `Corrige estos correos antes de enviar: ${invalidExtraEmails.join(', ')}`
      });
      return;
    }
    if (selectedTargetEmails.length === 0) {
      setSendFeedback({
        type: 'error',
        title: 'Sin destinatarios válidos',
        message: 'Marca al menos un trabajador con correo válido o agrega un correo externo.'
      });
      return;
    }

    setIsSending(true);
    try {
      if (saveEditedEmailsToNomina && hasUnsavedEmailChanges) {
        await persistEmailsToNomina();
      }

      const res = await enviarComunicadoPorCorreo({
        recipients: selectedTargetEmails,
        subject: subject.trim(),
        bodyText: bodyText.trim(),
        senderName: currentBossName || 'Jefatura — Román & Delgado'
      });

      if (!res.ok) {
        setSendFeedback({
          type: res.errorCode === 'EMAIL_NOT_CONFIGURED' ? 'warning' : 'error',
          title:
            res.errorCode === 'EMAIL_NOT_CONFIGURED'
              ? 'Falta configurar SMTP / Resend en Vercel'
              : 'No se pudo enviar el comunicado',
          message: res.errorMessage || 'Ocurrió un error al enviar los correos.'
        });
        return;
      }

      const circularId = `circ_${Date.now()}`;
      const selectedPeople = recipients.filter((r) => r.selected && EMAIL_VALID_RE.test(r.email.trim()));

      if (notifyInKantBell) {
        await publishKantBellNotifications(selectedPeople, circularId);
      }

      const record: SentCircularRecord = {
        id: circularId,
        subject: subject.trim(),
        bodyText: bodyText.trim(),
        recipients: res.sent,
        recipientNames: selectedPeople.map((p) => p.nombre),
        senderName: currentBossName || 'Jefatura',
        fromAddress: res.from,
        provider: res.provider,
        sentAt: new Date().toLocaleString('es-VE')
      };

      try {
        const inserted = await supabase
          .from('investigaciones_kant')
          .insert({
            titulo: `CIRCULAR-${circularId}-${subject.trim().slice(0, 60)}`,
            categoria: 'comunicado_oficial',
            autor: currentBossName || 'Jefatura',
            contenido: JSON.stringify(record),
            tags: ['comunicado_oficial']
          })
          .select('id');
        if (inserted?.data?.[0]?.id) {
          record.dbId = inserted.data[0].id;
        }
      } catch {}

      setSentHistory((prev) => [record, ...prev]);

      const partialWarn =
        res.failed.length > 0
          ? ` No se pudo entregar a ${res.failed.length}: ${res.failed.map((f) => `${f.email} (${f.message})`).join(', ')}.`
          : '';

      // Reiniciar formulario y destinatarios tras enviar para evitar doble envío accidental
      setRecipients((prev) => prev.map((r) => ({ ...r, selected: false })));
      setExtraEmailsRaw('');
      setActiveTemplateId('blanco');
      setSubject('');
      setBodyText('');
      setEditorMode('edit');

      setSendFeedback({
        type: res.failed.length > 0 ? 'warning' : 'success',
        title: `Comunicado enviado a ${res.sent.length} correo(s)`,
        message: `Enviado desde ${res.from || 'asistente@romanydelgado.com'} a: ${res.sent.join(', ')}.${notifyInKantBell ? ' También publicado en la campanita de KANT.' : ''}${partialWarn} El formulario se reinició automáticamente; puedes recuperarlo abajo en Historial si necesitas reutilizarlo.`
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleDeleteHistoryItem = async (item: SentCircularRecord) => {
    setSentHistory((prev) => prev.filter((x) => x.id !== item.id));
    if (item.dbId) {
      try {
        await supabase.from('investigaciones_kant').delete().eq('id', item.dbId);
      } catch {}
    }
  };

  const feedbackBanner = sendFeedback ? (
    <div
      className={`p-3.5 rounded-2xl border text-xs space-y-1 ${
        sendFeedback.type === 'success'
          ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
          : sendFeedback.type === 'warning'
            ? 'bg-amber-50 border-amber-200 text-amber-950'
            : 'bg-rose-50 border-rose-200 text-rose-950'
      }`}
    >
      <strong className="block font-black">{sendFeedback.title}</strong>
      <p className="leading-relaxed break-words">{sendFeedback.message}</p>
    </div>
  ) : null;

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Cabecera Ejecutiva */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 lg:p-7 shadow-sm flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 min-w-0">
        <div className="space-y-1.5 min-w-0">
          <div className="inline-flex items-center px-3 py-1 bg-blue-50 text-blue-800 border border-blue-200 rounded-full text-[11px] sm:text-xs font-black uppercase tracking-wider">
            <span>Comunicaciones Oficiales • Román &amp; Delgado C.A.</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900">
            Comunicados y Circulares por Correo
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 max-w-3xl leading-relaxed">
            Envía circulares, avisos de guardias o lineamientos directamente desde{' '}
            <code className="px-1.5 py-0.5 bg-slate-100 rounded font-mono text-slate-800">asistente@romanydelgado.com</code>{' '}
            al correo personal o corporativo de cada trabajador.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadDirectoryAndHistory()}
          disabled={isLoadingTeam}
          className="w-full sm:w-auto px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 border border-slate-200"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoadingTeam ? 'animate-spin' : ''}`} />
          <span>Recargar Directorio</span>
        </button>
      </div>

      {/* Formulario Principal Responsive (Destinatarios + Editor) */}
      <form onSubmit={handleSendCircular} className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* Columna Izquierda: Lista Editable de Destinatarios */}
        <div className="lg:col-span-5 min-w-0 bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
                1. Destinatarios ({selectedTargetEmails.length} seleccionado{selectedTargetEmails.length === 1 ? '' : 's'})
              </h3>
              <p className="text-[11px] text-slate-500">
                Puedes corregir o completar cualquier correo directo aquí.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleSelectAllTeam(false)}
                className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-bold border border-blue-200 cursor-pointer"
              >
                Equipo
              </button>
              <button
                type="button"
                onClick={() => handleSelectAllTeam(true)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold border border-slate-200 cursor-pointer"
              >
                Todos
              </button>
              <button
                type="button"
                onClick={handleSelectNone}
                className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-500 text-[11px] font-bold border border-slate-200 cursor-pointer"
              >
                Ninguno
              </button>
            </div>
          </div>

          {hasUnsavedEmailChanges && (
            <div className="p-2.5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900">
              <span>Editaste correos del equipo.</span>
              <button
                type="button"
                onClick={() => void persistEmailsToNomina()}
                disabled={isSavingEmails}
                className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {isSavingEmails ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                <span>Guardar en Nómina</span>
              </button>
            </div>
          )}

          {saveEmailFeedback && (
            <p className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
              {saveEmailFeedback}
            </p>
          )}

          <div className="space-y-2.5 max-h-[430px] overflow-y-auto pr-1">
            {isLoadingTeam && recipients.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">Cargando directorio del personal...</div>
            ) : (
              recipients.map((person) => {
                const emailValid = EMAIL_VALID_RE.test(person.email.trim());

                return (
                  <div
                    key={person.id}
                    className={`p-3 rounded-2xl border transition-colors space-y-2 ${
                      person.selected && emailValid
                        ? 'bg-blue-50/40 border-blue-200'
                        : 'bg-slate-50/60 border-slate-200/80'
                    }`}
                  >
                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={person.selected}
                        onChange={() => handleToggleRecipient(person.id)}
                        className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-600 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-extrabold text-slate-900 truncate">{person.nombre}</span>
                          {person.isJefatura && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[9px] font-black uppercase">
                              Jefatura
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500 block truncate">{person.cargo}</span>
                      </div>
                    </label>

                    <input
                      type="email"
                      value={person.email}
                      onChange={(e) => handleEmailChange(person.id, e.target.value)}
                      placeholder="correo@ejemplo.com"
                      className={`w-full px-3 py-1.5 rounded-xl border text-xs font-medium focus:outline-none ${
                        person.email && !emailValid
                          ? 'border-rose-300 bg-rose-50 text-rose-800 focus:border-rose-500'
                          : 'border-slate-200 bg-white text-slate-800 focus:border-blue-500'
                      }`}
                    />
                  </div>
                );
              })
            )}
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-1.5">
            <label className="text-[11px] font-bold text-slate-600 block">
              Otros correos adicionales (separados por coma o espacio)
            </label>
            <textarea
              rows={2}
              value={extraEmailsRaw}
              onChange={(e) => setExtraEmailsRaw(e.target.value)}
              placeholder="Ej: ejemplo1@gmail.com, ejemplo2@gmail.com"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-blue-500 resize-none"
            />
            {invalidExtraEmails.length > 0 && (
              <p className="text-[11px] font-bold text-rose-600">
                Correo(s) con formato incorrecto: {invalidExtraEmails.join(', ')}
              </p>
            )}
          </div>

          <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={saveEditedEmailsToNomina}
              onChange={(e) => setSaveEditedEmailsToNomina(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-600"
            />
            <span>Guardar automáticamente en Nómina los correos que edite arriba</span>
          </label>
        </div>

        {/* Columna Derecha: Redacción y Vista Previa del Comunicado */}
        <div className="lg:col-span-7 min-w-0 bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 shadow-sm space-y-4">
          {feedbackBanner}

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-black uppercase tracking-wider text-slate-700">
                2. Redacción del Comunicado Oficial
              </label>

              <div className="grid grid-cols-2 bg-slate-100 p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditorMode('edit')}
                  className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                    editorMode === 'edit' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Editar Texto
                </button>
                <button
                  type="button"
                  onClick={() => setEditorMode('preview')}
                  className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                    editorMode === 'preview' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Vista Previa Correo
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] font-bold text-slate-400">Plantillas:</span>
              {PLANTILLAS_CIRCULAR.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => handleApplyTemplate(tpl.id)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                    activeTemplateId === tpl.id
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          {editorMode === 'edit' ? (
            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-bold text-slate-500 block mb-1">Asunto del Correo</label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Ej: COMUNICADO OFICIAL: Guardias y Reanudación de Labores"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-500 block mb-1">Cuerpo del Comunicado</label>
                <textarea
                  rows={10}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  placeholder="Redacta el comunicado oficial para el equipo..."
                  className="w-full px-3.5 py-3 rounded-2xl border border-slate-200 text-xs sm:text-sm text-slate-900 leading-relaxed focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-2xl p-3 sm:p-4 bg-slate-50 overflow-x-auto">
              <div
                className="mx-auto"
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            </div>
          )}

          <label className="flex items-center gap-2 text-xs font-bold text-slate-600 cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={notifyInKantBell}
              onChange={(e) => setNotifyInKantBell(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-600"
            />
            <span>También publicar aviso en la campanita de notificaciones dentro de KANT</span>
          </label>

          {feedbackBanner}

          <button
            type="submit"
            disabled={isSending || selectedTargetEmails.length === 0 || !subject.trim() || !bodyText.trim()}
            className="w-full min-h-[46px] py-3.5 px-5 bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-2xl font-black text-xs sm:text-sm shadow-lg shadow-blue-900/20 flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.99]"
          >
            {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>
              {isSending
                ? `Enviando a ${selectedTargetEmails.length} correo(s)...`
                : selectedTargetEmails.length === 0 || !subject.trim() || !bodyText.trim()
                  ? 'Selecciona destinatarios y redacta el comunicado para enviar'
                  : `Enviar Comunicado a ${selectedTargetEmails.length} Correo${selectedTargetEmails.length === 1 ? '' : 's'}`}
            </span>
          </button>
        </div>
      </form>

      {/* Historial de Comunicados Enviados */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 shadow-sm space-y-4">
        <div>
          <h3 className="text-base sm:text-lg font-black text-slate-900">
            Historial de Comunicados Enviados ({sentHistory.length})
          </h3>
          <p className="text-xs text-slate-500">
            Registro de circulares enviadas desde el sistema para reutilizar o auditar destinatarios.
          </p>
        </div>

        {sentHistory.length === 0 ? (
          <div className="py-10 text-center border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50/50 text-xs text-slate-500">
            Aún no se han enviado circulares desde este módulo.
          </div>
        ) : (
          <div className="space-y-3">
            {sentHistory.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-black">
                      <Check className="w-3 h-3" /> {item.recipients.length} correo(s)
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">{item.sentAt}</span>
                  </div>
                  <h4 className="font-black text-slate-900 text-sm break-words">{item.subject}</h4>
                  <p className="text-xs text-slate-600 line-clamp-2 whitespace-pre-line">{item.bodyText}</p>
                  <p className="text-[11px] font-mono text-slate-500 break-all">
                    Para: {item.recipients.join(', ')}
                  </p>
                </div>

                <div className="flex sm:flex-col items-center sm:items-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSubject(item.subject);
                      setBodyText(item.bodyText);
                      setActiveTemplateId('custom');
                      setEditorMode('edit');
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5" /> Reutilizar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteHistoryItem(item)}
                    className="min-h-[36px] p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 cursor-pointer"
                    title="Eliminar registro"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
