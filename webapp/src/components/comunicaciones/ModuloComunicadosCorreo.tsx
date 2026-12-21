import React, { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import { AlertTriangle, Bell, Check, ExternalLink, Eye, FileText, Loader2, Mail, Paperclip, RefreshCw, Save, Send, Trash2, X } from 'lucide-react';
import {
  supabaseGetPlantillaNomina,
  supabaseGetSystemUsers,
  supabaseSavePlantillaNomina,
  supabaseUploadFile
} from '../../lib/supabaseAdapter';
import { supabase } from '../../lib/supabase';
import { buildComunicadoEmailPayload, enviarComunicadoPorCorreo, fileToEmailAttachment } from '../../lib/emailClient';
import { formatReadableFileSize, MAX_SERVERLESS_UPLOAD_BYTES, prepareFileForUpload } from '../../lib/fileUploadUtils';
import type { PlantillaEmpleadoNomina } from '../../types/nomina';
import PaginationBar, { usePagination } from '../common/PaginationBar';

type MessageKind = 'comunicado' | 'llamado_atencion';
type DeliveryChannel = 'email_and_kant' | 'only_kant';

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
  kind?: MessageKind;
  deliveryChannel?: DeliveryChannel;
  subject: string;
  bodyText: string;
  attachmentUrl?: string;
  attachmentName?: string;
  recipients: string[];
  recipientNames: string[];
  senderName: string;
  fromAddress?: string;
  provider?: string;
  sentAt: string;
}

interface KantAckItem {
  targetUser: string;
  read: boolean;
  confirmedAt?: string;
}

const PLANTILLAS_CIRCULAR: Array<{
  id: string;
  kind: MessageKind;
  label: string;
  subject: string;
  body: string;
}> = [
    {
      id: 'asueto_decembrino',
      kind: 'comunicado',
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
      id: 'llamado_oficina_piso8',
      kind: 'llamado_atencion',
      label: 'Llamado de Atención (Oficina Piso 8 / KANT)',
      subject: 'LLAMADO DE ATENCIÓN OFICIAL: Uso Obligatorio de KANT, Manual Operativo y Seguridad Eléctrica (Piso 8)',
      body: [
        'Estimado equipo (Héctor Ramos, Luis Alejandro Castillo García y Mariela Isabel Cordero Zapata):',
        '',
        'Por instrucciones expresas de la Jefatura (Víctor Román y Luis Delgado), se emite el presente LLAMADO DE ATENCIÓN OFICIAL de estricto cumplimiento:',
        '',
        '1. Uso Obligatorio del Sistema KANT: Se ratifica la obligatoriedad del uso continuo y oportuno de la plataforma KANT para el registro de jornada, actuaciones y seguimiento operativo del despacho.',
        '',
        '2. Lectura y Suscripción del Manual de Operatividad: Se exige la lectura íntegra y formal suscripción del Manual de Operatividad de la oficina del Piso 8, C.C. Multicentro Paseo El Parral.',
        '',
        '3. Seguridad Eléctrica (Equipos y Luces Navideñas): Queda terminantemente prohibido dejar equipos conectados o luces navideñas encendidas al retirarse de la oficina, so pena de ocasionar un evento irregular que afecte el espacio físico propiedad de Víctor Román y Luis Delgado, así como al Centro Comercial Multicentro Paseo El Parral, donde además el Dr. Víctor Román se desempeña como Presidente de la Junta Directiva de Condominio.',
        '',
        'Agradecemos confirmar la lectura de este llamado directamente en su usuario de la plataforma KANT y cumplir de inmediato con lo dispuesto.'
      ].join('\n')
    },
    {
      id: 'reunion',
      kind: 'comunicado',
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
      id: 'lectura_obligatoria',
      kind: 'llamado_atencion',
      label: 'Lectura Obligatoria / Reunión de Análisis',
      subject: 'LECTURA OBLIGATORIA: Artículo Académico para Discusión en Reunión • Román & Delgado',
      body: [
        'Estimado equipo de Román & Delgado C.A.:',
        '',
        'Se hace del conocimiento general que el ensayo/artículo académico adjunto es de LECTURA OBLIGATORIA para todo el personal del Despacho.',
        '',
        'El contenido de este material será analizado y discutido en nuestra reunión de este viernes a las 3:00 p. m.',
        '',
        'Agradecemos abrir o descargar el documento PDF adjunto y confirmar su lectura directamente en la plataforma KANT.'
      ].join('\n')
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

  const [activeTemplateId, setActiveTemplateId] = useState<string>('');
  const [messageKind, setMessageKind] = useState<MessageKind>('comunicado');
  const [deliveryChannel, setDeliveryChannel] = useState<DeliveryChannel>('email_and_kant');
  const [subject, setSubject] = useState<string>('');
  const [bodyText, setBodyText] = useState<string>('');
  const [editorMode, setEditorMode] = useState<'edit' | 'preview'>('edit');

  const [saveEditedEmailsToNomina, setSaveEditedEmailsToNomina] = useState<boolean>(true);
  const [notifyInKantBell, setNotifyInKantBell] = useState<boolean>(true);
  const [attachmentFile, setAttachmentFile] = useState<{ file?: File; name: string; size: number; url: string } | null>(null);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState<boolean>(false);
  const [attachmentError, setAttachmentError] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);
  const [sendFeedback, setSendFeedback] = useState<{ type: 'success' | 'warning' | 'error'; title: string; message: string } | null>(null);

  const [sentHistory, setSentHistory] = useState<SentCircularRecord[]>([]);
  const [ackMap, setAckMap] = useState<Record<string, { loading: boolean; items: KantAckItem[] }>>({});
  const historyPagination = usePagination(sentHistory, 5);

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
          } catch { }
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
    () =>
      DOMPurify.sanitize(
        buildComunicadoEmailPayload({
          subject: subject || '(Sin asunto)',
          bodyText,
          senderName: currentBossName,
          kind: messageKind,
          attachmentName: attachmentFile?.name,
          attachmentUrl: attachmentFile?.url
        }).html
      ),
    [subject, bodyText, currentBossName, messageKind, attachmentFile]
  );

  const selectedKantPeople = useMemo(
    () => recipients.filter((r) => r.selected && !r.isJefatura),
    [recipients]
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
    setSendFeedback(null);
    if (!tplId) {
      setActiveTemplateId('');
      setSubject('');
      setBodyText('');
      return;
    }
    const found = PLANTILLAS_CIRCULAR.find((t) => t.id === tplId);
    if (!found) return;
    setActiveTemplateId(found.id);
    setMessageKind(found.kind);
    setSubject(found.subject);
    setBodyText(found.body);
  };

  const handleAttachmentChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    e.target.value = '';
    if (!rawFile) return;

    setAttachmentError('');
    setSendFeedback(null);
    setIsUploadingAttachment(true);
    try {
      const prepared = await prepareFileForUpload(rawFile);
      if (prepared.size > MAX_SERVERLESS_UPLOAD_BYTES) {
        setAttachmentError(
          `El documento "${prepared.name}" pesa ${formatReadableFileSize(prepared.size)} y supera el máximo permitido (${formatReadableFileSize(MAX_SERVERLESS_UPLOAD_BYTES)}).`
        );
        return;
      }
      const uploadedUrl = await supabaseUploadFile('evidencias', prepared, 'comunicados');
      setAttachmentFile({
        file: prepared,
        name: rawFile.name || prepared.name,
        size: prepared.size,
        url: uploadedUrl
      });
    } catch (err: any) {
      setAttachmentError(err?.message || 'No se pudo subir el archivo adjunto al servidor.');
    } finally {
      setIsUploadingAttachment(false);
    }
  };

  const handleLoadKantAckStatus = async (circularId: string) => {
    setAckMap((prev) => ({
      ...prev,
      [circularId]: { loading: true, items: prev[circularId]?.items || [] }
    }));
    try {
      const { data, error } = await supabase
        .from('investigaciones_kant')
        .select('contenido, created_at')
        .eq('categoria', 'notificacion_empleado')
        .ilike('titulo', `%${circularId}%`);

      const items: KantAckItem[] = [];
      if (!error && Array.isArray(data)) {
        for (const row of data) {
          try {
            const parsed = typeof row.contenido === 'string' ? JSON.parse(row.contenido) : row.contenido;
            if (parsed && parsed.target_user) {
              items.push({
                targetUser: parsed.target_user,
                read: Boolean(parsed.read),
                confirmedAt: parsed.confirmedAt
              });
            }
          } catch { }
        }
      }
      setAckMap((prev) => ({
        ...prev,
        [circularId]: {
          loading: false,
          items: items.sort((a, b) => a.targetUser.localeCompare(b.targetUser, 'es'))
        }
      }));
    } catch {
      setAckMap((prev) => ({
        ...prev,
        [circularId]: { loading: false, items: [] }
      }));
    }
  };

  const publishKantBellNotifications = async (
    selectedPeople: RecipientItem[],
    circularId: string,
    kind: MessageKind,
    attachment?: { url: string; name: string }
  ): Promise<number> => {
    if (selectedPeople.length === 0) return 0;
    const todayStr = new Date().toISOString().split('T')[0];
    const isLlamado = kind === 'llamado_atencion';
    let delivered = 0;

    try {
      const localRaw = localStorage.getItem('rd_local_employee_notifications') || '[]';
      const localNotifs: any[] = JSON.parse(localRaw);

      for (const person of selectedPeople) {
        if (person.isJefatura) continue;
        const notifItem = {
          id: `notif_circ_${circularId}_${person.id}`,
          type: isLlamado ? 'llamado_atencion' : 'instruction',
          requiresAck: isLlamado,
          circularId,
          target_user: person.nombre,
          target_email: (person.email || '').trim().toLowerCase(),
          title: subject.trim(),
          message: bodyText.trim(),
          ...(attachment?.url ? { attachmentUrl: attachment.url, attachmentName: attachment.name } : {}),
          sender: currentBossName || 'Jefatura (Román & Delgado)',
          read: false,
          date: todayStr
        };
        localNotifs.unshift(notifItem);

        const { error: insertErr } = await supabase.from('investigaciones_kant').insert({
          titulo: `NOTIF-${isLlamado ? 'LLAMADO' : 'CIRC'}-${circularId}-${person.nombre}`,
          categoria: 'notificacion_empleado',
          autor: currentBossName || 'Jefatura',
          contenido: JSON.stringify(notifItem),
          tags: [
            person.nombre.toLowerCase(),
            isLlamado ? 'llamado_atencion' : 'comunicado_oficial',
            circularId
          ]
        });
        if (!insertErr) {
          delivered += 1;
        }
      }

      localStorage.setItem('rd_local_employee_notifications', JSON.stringify(localNotifs.slice(0, 120)));
    } catch { }
    return delivered;
  };

  const handleSendCircular = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendFeedback(null);

    if (!subject.trim()) {
      setSendFeedback({ type: 'error', title: 'Falta el asunto', message: 'Escribe el asunto antes de enviar.' });
      return;
    }
    if (!bodyText.trim()) {
      setSendFeedback({ type: 'error', title: 'Mensaje vacío', message: 'Escribe el texto completo antes de enviar.' });
      return;
    }

    const willSendEmail = deliveryChannel === 'email_and_kant';
    const willSendKant = deliveryChannel === 'only_kant' || notifyInKantBell;

    if (willSendEmail && invalidExtraEmails.length > 0) {
      setSendFeedback({
        type: 'error',
        title: 'Correo adicional inválido',
        message: `Corrige estos correos antes de enviar: ${invalidExtraEmails.join(', ')}`
      });
      return;
    }
    if (willSendEmail && selectedTargetEmails.length === 0) {
      setSendFeedback({
        type: 'error',
        title: 'Sin destinatarios válidos',
        message: 'Marca al menos un trabajador con correo válido o cambia el canal a "Solo Usuario en KANT".'
      });
      return;
    }
    if (!willSendEmail && selectedKantPeople.length === 0) {
      setSendFeedback({
        type: 'error',
        title: 'Sin usuarios seleccionados',
        message: 'Marca al menos un trabajador de la lista para enviarle la notificación en su usuario de KANT.'
      });
      return;
    }

    setIsSending(true);
    try {
      if (isUploadingAttachment) {
        setSendFeedback({
          type: 'warning',
          title: 'Subiendo documento',
          message: 'Espera unos segundos a que termine de subirse el archivo adjunto.'
        });
        return;
      }

      if (saveEditedEmailsToNomina && hasUnsavedEmailChanges) {
        await persistEmailsToNomina();
      }

      const attPayload = attachmentFile?.url
        ? { url: attachmentFile.url, name: attachmentFile.name }
        : undefined;
      const emailAtt =
        willSendEmail && attachmentFile?.file && attachmentFile.file.size > 0
          ? await fileToEmailAttachment(attachmentFile.file)
          : null;

      let sentEmails: string[] = [];
      let failedEmails: Array<{ email: string; message: string }> = [];
      let fromAddr = 'asistente@romanydelgado.com';
      let providerUsed: string | undefined;

      if (willSendEmail) {
        const res = await enviarComunicadoPorCorreo({
          recipients: selectedTargetEmails,
          subject: subject.trim(),
          bodyText: bodyText.trim(),
          senderName: currentBossName || 'Jefatura — Román & Delgado',
          kind: messageKind,
          attachment: emailAtt,
          attachmentName: attPayload?.name,
          attachmentUrl: attPayload?.url
        });

        if (!res.ok) {
          setSendFeedback({
            type: res.errorCode === 'EMAIL_NOT_CONFIGURED' ? 'warning' : 'error',
            title:
              res.errorCode === 'EMAIL_NOT_CONFIGURED'
                ? 'Falta configurar SMTP / Resend en Vercel'
                : 'No se pudo enviar el correo',
            message: res.errorMessage || 'Ocurrió un error al enviar los correos.'
          });
          return;
        }
        sentEmails = res.sent;
        failedEmails = res.failed;
        fromAddr = res.from || fromAddr;
        providerUsed = res.provider;
      }

      const circularId = `circ_${Date.now()}`;
      const selectedPeopleForKant = willSendEmail
        ? recipients.filter((r) => r.selected && !r.isJefatura)
        : selectedKantPeople;

      let kantDelivered = 0;
      if (willSendKant) {
        kantDelivered = await publishKantBellNotifications(selectedPeopleForKant, circularId, messageKind, attPayload);
      }

      const record: SentCircularRecord = {
        id: circularId,
        kind: messageKind,
        deliveryChannel,
        subject: subject.trim(),
        bodyText: bodyText.trim(),
        ...(attPayload ? { attachmentUrl: attPayload.url, attachmentName: attPayload.name } : {}),
        recipients: willSendEmail ? sentEmails : selectedPeopleForKant.map((p) => p.nombre),
        recipientNames: selectedPeopleForKant.map((p) => p.nombre),
        senderName: currentBossName || 'Jefatura',
        fromAddress: willSendEmail ? fromAddr : undefined,
        provider: providerUsed,
        sentAt: new Date().toLocaleString('es-VE')
      };

      try {
        const inserted = await supabase
          .from('investigaciones_kant')
          .insert({
            titulo: `${messageKind === 'llamado_atencion' ? 'LLAMADO' : 'CIRCULAR'}-${circularId}-${subject.trim().slice(0, 60)}`,
            categoria: 'comunicado_oficial',
            autor: currentBossName || 'Jefatura',
            contenido: JSON.stringify(record),
            tags: ['comunicado_oficial', messageKind]
          })
          .select('id');
        if (inserted?.data?.[0]?.id) {
          record.dbId = inserted.data[0].id;
        }
      } catch { }

      setSentHistory((prev) => [record, ...prev]);

      const partialWarn =
        failedEmails.length > 0
          ? ` No se pudo entregar a ${failedEmails.length}: ${failedEmails.map((f) => `${f.email} (${f.message})`).join(', ')}.`
          : '';

      // Reiniciar formulario y destinatarios tras enviar para evitar doble envío accidental
      setRecipients((prev) => prev.map((r) => ({ ...r, selected: false })));
      setExtraEmailsRaw('');
      setActiveTemplateId('');
      setMessageKind('comunicado');
      setSubject('');
      setBodyText('');
      setAttachmentFile(null);
      setAttachmentError('');
      setEditorMode('edit');

      const kindLabel = messageKind === 'llamado_atencion' ? 'Llamado de atención' : 'Comunicado';
      if (!willSendEmail) {
        setSendFeedback({
          type: 'success',
          title: `${kindLabel} enviado en KANT a ${kantDelivered || selectedPeopleForKant.length} usuario(s)`,
          message: `Publicado en el portal KANT de: ${selectedPeopleForKant.map((p) => p.nombre).join(', ')}. Verán la alerta al iniciar sesión y podrás revisar quién confirmó su lectura en el Historial inferior.`
        });
      } else {
        setSendFeedback({
          type: failedEmails.length > 0 ? 'warning' : 'success',
          title: `${kindLabel} enviado a ${sentEmails.length} correo(s)`,
          message: `Enviado desde ${fromAddr} a: ${sentEmails.join(', ')}.${willSendKant ? ` También enviado al usuario KANT de ${selectedPeopleForKant.length} trabajador(es).` : ''}${partialWarn}`
        });
      }
    } finally {
      setIsSending(false);
    }
  };

  const handleDeleteHistoryItem = async (item: SentCircularRecord) => {
    setSentHistory((prev) => prev.filter((x) => x.id !== item.id));
    if (item.dbId) {
      try {
        await supabase.from('investigaciones_kant').delete().eq('id', item.dbId);
      } catch { }
    }
  };

  const feedbackBanner = sendFeedback ? (
    <div
      className={`p-3.5 rounded-2xl border text-xs space-y-1 ${sendFeedback.type === 'success'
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
                1. Destinatarios ({deliveryChannel === 'only_kant' ? selectedKantPeople.length : selectedTargetEmails.length} seleccionado{(deliveryChannel === 'only_kant' ? selectedKantPeople.length : selectedTargetEmails.length) === 1 ? '' : 's'})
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
                    className={`p-3 rounded-2xl border transition-colors space-y-2 ${person.selected && emailValid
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
                      className={`w-full px-3 py-1.5 rounded-xl border text-xs font-medium focus:outline-none ${person.email && !emailValid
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
                  className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer ${editorMode === 'edit' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                    }`}
                >
                  Editar Texto
                </button>
                <button
                  type="button"
                  onClick={() => setEditorMode('preview')}
                  className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer ${editorMode === 'preview' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                    }`}
                >
                  Vista Previa Correo
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-500 block">Tipo de envío</span>
                <div className="grid grid-cols-2 bg-slate-100 p-1 rounded-xl border border-slate-200 gap-1">
                  <button
                    type="button"
                    onClick={() => setMessageKind('comunicado')}
                    className={`px-2.5 py-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${messageKind === 'comunicado'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    Comunicado
                  </button>
                  <button
                    type="button"
                    onClick={() => setMessageKind('llamado_atencion')}
                    className={`px-2.5 py-2 rounded-lg text-[11px] font-bold transition-colors inline-flex items-center justify-center gap-1 cursor-pointer ${messageKind === 'llamado_atencion'
                      ? 'bg-rose-700 text-white shadow-xs'
                      : 'text-rose-700 hover:bg-rose-50'
                      }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Llamado Atención</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="plantilla-rapida-select" className="text-[11px] font-bold text-slate-500">
                    Plantilla rápida (opcional)
                  </label>
                  {(subject.trim() || bodyText.trim()) && (
                    <button
                      type="button"
                      onClick={() => handleApplyTemplate('')}
                      className="text-[11px] font-bold text-slate-500 hover:text-rose-600 cursor-pointer"
                    >
                      Limpiar texto
                    </button>
                  )}
                </div>
                <select
                  id="plantilla-rapida-select"
                  value={activeTemplateId}
                  onChange={(e) => handleApplyTemplate(e.target.value)}
                  className="w-full h-[38px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 focus:outline-none focus:border-blue-500 focus:bg-white cursor-pointer"
                >
                  <option value="">Escribir desde cero (personalizado)</option>
                  {PLANTILLAS_CIRCULAR.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.label}
                    </option>
                  ))}
                  {activeTemplateId === 'custom' && (
                    <option value="custom">Copiado del historial anterior</option>
                  )}
                </select>
              </div>
            </div>
          </div>

          {messageKind === 'llamado_atencion' && (
            <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-[11px] text-rose-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>
                Se enviará como <strong>Llamado de Atención Oficial</strong>: aparecerá destacado en rojo al personal al entrar a su usuario de <strong>KANT</strong> y registrará la fecha en que presionen <strong>Confirmar Lectura y Suscripción</strong>.
              </span>
            </div>
          )}

          {editorMode === 'edit' ? (
            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-bold text-slate-500 block mb-1">Asunto del Correo</label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder={messageKind === 'llamado_atencion'
                    ? 'Ej: LLAMADO DE ATENCIÓN OFICIAL: Uso de KANT y Normativa Interna'
                    : 'Ej: COMUNICADO OFICIAL: Guardias y Reanudación de Labores'}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-500 block mb-1">Cuerpo del Comunicado</label>
                <textarea
                  rows={10}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  placeholder={messageKind === 'llamado_atencion'
                    ? 'Redacta el llamado de atención oficial o selecciona una plantilla rápida arriba...'
                    : 'Redacta el comunicado oficial para el equipo o selecciona una plantilla rápida arriba...'}
                  className="w-full px-3.5 py-3 rounded-2xl border border-slate-200 text-xs sm:text-sm text-slate-900 leading-relaxed focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-500 block">
                  Documento / Artículo PDF Adjunto (opcional)
                </span>
                {attachmentFile ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl border border-blue-200 bg-blue-50/70 text-xs">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <FileText className="w-4 h-4 text-blue-700 shrink-0" />
                      <span className="font-bold text-slate-900 truncate">{attachmentFile.name}</span>
                      {attachmentFile.size > 0 && (
                        <span className="text-[11px] text-slate-500 shrink-0">
                          ({formatReadableFileSize(attachmentFile.size)})
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <a
                        href={attachmentFile.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-blue-100 text-blue-700 border border-blue-200 font-bold text-[11px] inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" /> Abrir
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachmentFile(null);
                          setAttachmentError('');
                        }}
                        className="p-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 cursor-pointer"
                        title="Quitar documento adjunto"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <label
                    className={`flex items-center justify-center gap-2 px-4 py-3 rounded-2xl border border-dashed text-xs font-bold transition-colors ${isUploadingAttachment
                      ? 'border-blue-300 bg-blue-50/60 text-blue-700 cursor-wait'
                      : 'border-slate-300 bg-slate-50/70 hover:bg-blue-50/40 hover:border-blue-300 text-slate-700 cursor-pointer'
                      }`}
                  >
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,image/*"
                      onChange={handleAttachmentChange}
                      disabled={isUploadingAttachment}
                      className="hidden"
                    />
                    {isUploadingAttachment ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                        <span>Subiendo documento al servidor seguro...</span>
                      </>
                    ) : (
                      <>
                        <Paperclip className="w-4 h-4 text-blue-600" />
                        <span>Adjuntar PDF, ensayo o documento oficial (Máx. 3 MB)</span>
                      </>
                    )}
                  </label>
                )}
                {attachmentError && (
                  <p className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                    {attachmentError}
                  </p>
                )}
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

          <div className="space-y-2 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeliveryChannel('email_and_kant');
                  setNotifyInKantBell(true);
                }}
                className={`p-2.5 rounded-xl border text-left text-xs transition-all cursor-pointer ${deliveryChannel === 'email_and_kant'
                  ? 'bg-blue-50 border-blue-300 text-blue-950 font-bold'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
              >
                <span className="block font-black">Correo + Usuario KANT</span>
                <span className="text-[11px] font-normal text-slate-500">Envía al Gmail y alerta dentro de KANT</span>
              </button>

              <button
                type="button"
                onClick={() => setDeliveryChannel('only_kant')}
                className={`p-2.5 rounded-xl border text-left text-xs transition-all cursor-pointer ${deliveryChannel === 'only_kant'
                  ? 'bg-indigo-50 border-indigo-300 text-indigo-950 font-bold'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
              >
                <span className="block font-black">Solo Usuario en KANT</span>
                <span className="text-[11px] font-normal text-slate-500">Llega directo a la sesión KANT del personal</span>
              </button>
            </div>

            {deliveryChannel === 'email_and_kant' && (
              <label className="flex items-center gap-2 text-xs font-bold text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={notifyInKantBell}
                  onChange={(e) => setNotifyInKantBell(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                <span>También publicar aviso en el usuario de cada trabajador dentro de KANT</span>
              </label>
            )}
          </div>

          {feedbackBanner}

          {(() => {
            const countTarget = deliveryChannel === 'only_kant' ? selectedKantPeople.length : selectedTargetEmails.length;
            const isDisabled = isSending || isUploadingAttachment || countTarget === 0 || !subject.trim() || !bodyText.trim();
            return (
              <button
                type="submit"
                disabled={isDisabled}
                className={`w-full min-h-[46px] py-3.5 px-5 text-white rounded-2xl font-black text-xs sm:text-sm shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed ${messageKind === 'llamado_atencion'
                  ? 'bg-gradient-to-r from-rose-700 via-red-700 to-rose-600 hover:brightness-110 shadow-rose-900/20'
                  : 'bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] hover:brightness-110 shadow-blue-900/20'
                  }`}
              >
                {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : deliveryChannel === 'only_kant' ? <Bell className="w-4 h-4" /> : <Send className="w-4 h-4" />}
                <span>
                  {isSending
                    ? `Enviando a ${countTarget} destinatario(s)...`
                    : isDisabled
                      ? 'Selecciona destinatarios y redacta el mensaje para enviar'
                      : deliveryChannel === 'only_kant'
                        ? `Enviar ${messageKind === 'llamado_atencion' ? 'Llamado de Atención' : 'Aviso'} en KANT a ${countTarget} Usuario${countTarget === 1 ? '' : 's'}`
                        : `Enviar ${messageKind === 'llamado_atencion' ? 'Llamado de Atención' : 'Comunicado'} a ${countTarget} Destinatario${countTarget === 1 ? '' : 's'}`}
                </span>
              </button>
            );
          })()}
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
            {historyPagination.paginatedItems.map((item) => {
              const ackState = ackMap[item.id];
              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border p-4 flex flex-col gap-3 ${item.kind === 'llamado_atencion' ? 'border-rose-200 bg-rose-50/40' : 'border-slate-200 bg-slate-50/70'}`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {item.kind === 'llamado_atencion' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-900 border border-rose-300 text-[10px] font-black">
                            <AlertTriangle className="w-3 h-3" /> Llamado de Atención
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-black">
                            <Check className="w-3 h-3" /> {item.deliveryChannel === 'only_kant' ? `${item.recipients.length} usuario(s) KANT` : `${item.recipients.length} correo(s)`}
                          </span>
                        )}
                        {item.deliveryChannel === 'only_kant' && item.kind === 'llamado_atencion' && (
                          <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
                            Solo KANT
                          </span>
                        )}
                        <span className="text-[11px] font-semibold text-slate-500">{item.sentAt}</span>
                      </div>
                      <h4 className="font-black text-slate-900 text-sm break-words">{item.subject}</h4>
                      <p className="text-xs text-slate-600 line-clamp-2 whitespace-pre-line">{item.bodyText}</p>
                      {item.attachmentUrl && (
                        <div className="pt-0.5">
                          <a
                            href={item.attachmentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-bold"
                          >
                            <FileText className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate max-w-[260px]">{item.attachmentName || 'Ver documento adjunto (PDF)'}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        </div>
                      )}
                      <p className="text-[11px] font-mono text-slate-500 break-all">
                        Para: {item.recipients.join(', ')}
                      </p>
                    </div>

                    <div className="flex flex-wrap sm:flex-col items-center sm:items-end gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleLoadKantAckStatus(item.id)}
                        disabled={ackState?.loading}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        title="Consultar en la nube quién confirmó lectura en su usuario de KANT"
                      >
                        {ackState?.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5 text-blue-600" />}
                        <span>Acuse KANT</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSubject(item.subject);
                          setBodyText(item.bodyText);
                          setMessageKind(item.kind || 'comunicado');
                          setAttachmentFile(
                            item.attachmentUrl
                              ? { name: item.attachmentName || 'Documento adjunto (PDF)', size: 0, url: item.attachmentUrl }
                              : null
                          );
                          setAttachmentError('');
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

                  {ackState && !ackState.loading && (
                    <div className="pt-2.5 border-t border-slate-200/80 flex flex-wrap gap-2 text-[11px]">
                      {ackState.items.length === 0 ? (
                        <span className="text-slate-500 italic">Este envío no publicó notificación en usuarios de KANT.</span>
                      ) : (
                        ackState.items.map((ack) => (
                          <span
                            key={ack.targetUser}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-bold ${ack.read
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-amber-50 border-amber-200 text-amber-800'
                              }`}
                          >
                            {ack.read ? '✓ Lectura confirmada:' : '⏳ Pendiente:'} {ack.targetUser}
                            {ack.read && ack.confirmedAt ? ` (${new Date(ack.confirmedAt).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })})` : ''}
                          </span>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <PaginationBar
          totalItems={historyPagination.totalItems}
          currentPage={historyPagination.page}
          pageSize={historyPagination.pageSize}
          onPageChange={historyPagination.setPage}
          onPageSizeChange={historyPagination.setPageSize}
          itemLabel="comunicados"
        />
      </div>
    </div>
  );
}
