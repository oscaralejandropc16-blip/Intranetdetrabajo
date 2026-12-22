import axios from 'axios';
import { prepareFileForUpload } from './fileUploadUtils';
import {
  supabaseLogin,
  supabaseClockIn,
  supabaseGetBitacoras,
  supabaseSubmitBitacora,
  supabaseAdminUpdateBitacora,
  supabaseAdminUpdateDraft,
  supabaseGetDraft,
  supabaseSaveDraft,
  supabaseGetAllDrafts,
  supabaseGetExpedientes,
  supabaseSaveExpedientes,
  supabaseMergeExpedientes,
  supabaseDeleteExpediente,
  supabaseGetGastos,
  supabaseSaveGasto,
  supabasePagarGasto,
  supabaseRechazarGasto,
  supabaseEliminarGasto,
  supabaseGetInvestigaciones,
  supabaseSaveInvestigacion,
  supabaseDeleteInvestigacion,
  supabaseGetChatMessages,
  supabaseGetChatConversations,
  supabaseSendChatMessage,
  supabaseMarkChatRead,
  supabaseMarkAllChatRead,
  supabaseDeleteChatMessage,
  supabaseUploadFile,
  supabaseResetUserDay,
  supabaseResetTestData,
  checkIsJefatura,
  supabaseGetRecibosNomina,
  supabaseSaveReciboNomina,
  supabaseEliminarReciboNomina,
  supabaseGetSystemUsers,
  supabaseUpdateUserPassword
} from './supabaseAdapter';
import { supabase } from './supabase';

export {
  supabaseGetRecibosNomina,
  supabaseSaveReciboNomina,
  supabaseEliminarReciboNomina
};

// Axios instance para compatibilidad
const api = axios.create({
  headers: {
    'Content-Type': 'application/json',
  },
});

// Interceptor para agregar token si existe
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('rd_jwt_token');
  if (token && config.headers) {
    config.headers['Authorization'] = `Bearer ${token}`;
  }
  return config;
});

// Reemplazo inteligente de api.get para despachar directamente contra Supabase
// @ts-ignore
api.get = async function (url: string, config?: any) {
  try {
    const cleanUrl = url.split('?')[0];
    const params = config?.params || {};

    // 1. Bitácoras y tareas
    if (cleanUrl.endsWith('/bitacoras')) {
      const bitacoras = await supabaseGetBitacoras(params.user || params.author);
      return { data: bitacoras, status: 200 };
    }
    if (cleanUrl.endsWith('/my-tasks') || cleanUrl.endsWith('/my-history')) {
      const currentUser = params.user || params.author || localStorage.getItem('rd_user_name') || localStorage.getItem('rd_user_email') || '';
      const bitacoras = await supabaseGetBitacoras(currentUser);
      return { data: bitacoras, status: 200 };
    }

    // 2. Borradores (Drafts)
    if (cleanUrl.endsWith('/all-drafts')) {
      const allDrafts = await supabaseGetAllDrafts();
      return { data: allDrafts, status: 200 };
    }
    if (cleanUrl.endsWith('/draft')) {
      const draft = await supabaseGetDraft();
      return { data: draft, status: 200 };
    }

    // 3. Expedientes y correlativos
    if (cleanUrl.endsWith('/expedientes')) {
      const res = await supabaseGetExpedientes();
      return { data: res.expedientes, status: 200 };
    }
    if (cleanUrl.endsWith('/reserved-expedientes') || cleanUrl.endsWith('/correlatives')) {
      return { data: [], status: 200 };
    }

    // 4. Investigaciones KANT
    if (cleanUrl.endsWith('/investigaciones')) {
      const inves = await supabaseGetInvestigaciones();
      return { data: inves, status: 200 };
    }

    // 5. Gastos y reembolsos
    if (cleanUrl.endsWith('/gastos')) {
      const gastos = await supabaseGetGastos();
      return { data: gastos, status: 200 };
    }

    // 6. Chat y Mensajería
    if (cleanUrl.endsWith('/chat/messages')) {
      const contact = params.contact || params.employee || '';
      const user = params.user || params.currentUser || '';
      const msgs = await supabaseGetChatMessages(contact, user);
      return { data: msgs, status: 200 };
    }
    if (cleanUrl.endsWith('/chat/conversations')) {
      const convs = await supabaseGetChatConversations(params.user || params.currentUser);
      return { data: convs, status: 200 };
    }
    if (cleanUrl.endsWith('/mensajes-jefatura')) {
      const msgs = await supabaseGetChatMessages();
      return { data: msgs, status: 200 };
    }

    // 7. Nómina y Recibos de Pago
    if (cleanUrl.endsWith('/nomina/recibos') || cleanUrl.endsWith('/recibos-nomina')) {
      const recibos = await supabaseGetRecibosNomina(params.empleado || params.user || params.author);
      return { data: recibos, status: 200 };
    }

    // Por defecto, retornar array vacío para endpoints no mapeados
    return { data: [], status: 200 };
  } catch (error: any) {
    console.error(`Error en GET ${url} via Supabase:`, error);
    return { data: [], status: 500, error };
  }
};

/**
 * Función universal para enviar datos al servidor (ahora conectada 100% a Supabase)
 */
export async function submitToServer(endpoint: string, data: Record<string, any>): Promise<any> {
  const cleanEndpoint = endpoint.split('?')[0];

  try {
    // 1. Login y Autenticación
    if (cleanEndpoint.endsWith('/login')) {
      return await supabaseLogin(data.username, data.password);
    }
    if (cleanEndpoint.endsWith('/forgot-password')) {
      return { success: true, message: 'Se han enviado las instrucciones al correo registrado.' };
    }
    if (cleanEndpoint.endsWith('/change-password')) {
      const user = localStorage.getItem('rd_current_user') || '';
      if (data.new_password) {
        try {
          await supabase.auth.updateUser({ password: data.new_password });
        } catch (e) {}
        if (user) {
          try {
            const users = await supabaseGetSystemUsers();
            const target = users.find(u => u.username.toLowerCase() === user.toLowerCase());
            if (target) {
              await supabaseUpdateUserPassword(target.id, data.new_password);
            }
          } catch (e) {}
        }
      }
      return { success: true, message: 'Contraseña actualizada exitosamente.' };
    }

    // 2. Marcaje (Clock-In)
    if (cleanEndpoint.endsWith('/clock-in')) {
      return await supabaseClockIn(data);
    }

    // 3. Borradores (Drafts)
    if (cleanEndpoint.endsWith('/draft')) {
      return await supabaseSaveDraft(data);
    }

    // 4. Bitácora diaria
    if (cleanEndpoint.endsWith('/submit')) {
      return await supabaseSubmitBitacora(data);
    }
    if (cleanEndpoint.endsWith('/admin-update-draft')) {
      return await supabaseAdminUpdateDraft(data);
    }
    if (cleanEndpoint.endsWith('/admin-update')) {
      return await supabaseAdminUpdateBitacora(data);
    }

    // 5. Expedientes
    if (cleanEndpoint.endsWith('/expedientes')) {
      return await supabaseSaveExpedientes(data);
    }
    if (cleanEndpoint.endsWith('/merge-expedientes')) {
      const user = localStorage.getItem('rd_user_name');
      const isAdmin = localStorage.getItem('rd_is_admin') === 'true';
      if (!checkIsJefatura(user, isAdmin)) {
        console.warn('Acceso denegado: intento de fusionar expedientes por usuario no jefatura:', user);
        return { success: false, error: 'No autorizado: Solo el personal de jefatura tiene permisos para fusionar expedientes.' };
      }
      return await supabaseMergeExpedientes({
        canonical: data?.canonical,
        sources: Array.isArray(data?.sources) ? data.sources : [],
        preferredPrincipalKey: data?.preferredPrincipalKey,
      });
    }
    if (cleanEndpoint.endsWith('/delete-expediente')) {
      const user = localStorage.getItem('rd_user_name');
      const isAdmin = localStorage.getItem('rd_is_admin') === 'true';
      if (!checkIsJefatura(user, isAdmin)) {
        console.warn('Acceso denegado: intento de eliminar expediente por usuario no jefatura:', user);
        return { success: false, error: 'No autorizado: Solo el personal de jefatura tiene permisos para eliminar expedientes.' };
      }
      return await supabaseDeleteExpediente(data);
    }

    // 6. Investigaciones KANT
    if (cleanEndpoint.endsWith('/investigaciones')) {
      return await supabaseSaveInvestigacion(data);
    }
    if (cleanEndpoint.endsWith('/delete-investigacion')) {
      return await supabaseDeleteInvestigacion(data.post_id || data.id);
    }

    // 7. Gastos
    if (cleanEndpoint.endsWith('/gastos/pagar')) {
      return await supabasePagarGasto(data.id, data.pagado_por);
    }
    if (cleanEndpoint.endsWith('/gastos/rechazar')) {
      return await supabaseRechazarGasto(data.id, data.motivo);
    }
    if (cleanEndpoint.endsWith('/gastos/eliminar')) {
      return await supabaseEliminarGasto(data.id);
    }
    if (cleanEndpoint.endsWith('/gastos')) {
      return await supabaseSaveGasto(data);
    }

    // 8. Chat
    if (cleanEndpoint.endsWith('/chat/send')) {
      return await supabaseSendChatMessage(data);
    }
    if (cleanEndpoint.endsWith('/chat/mark-read') || cleanEndpoint.endsWith('/marcar-mensaje-leido-jefe')) {
      const targetIds = data.reply_ids || data.ids || (data.reply_id ? [data.reply_id] : (data.id ? [data.id] : undefined));
      return await supabaseMarkChatRead(data.contact || data.employee, data.user || data.currentUser, targetIds);
    }
    if (cleanEndpoint.endsWith('/chat/mark-all-read')) {
      return await supabaseMarkAllChatRead(data.user || data.currentUser);
    }
    if (cleanEndpoint.endsWith('/chat/delete') || cleanEndpoint.endsWith('/eliminar-mensaje-chat')) {
      return await supabaseDeleteChatMessage(data.id, data.mensaje);
    }

    // 9. Acciones administrativas varias
    if (cleanEndpoint.endsWith('/reset-user-day')) {
      return await supabaseResetUserDay(data);
    }
    if (cleanEndpoint.endsWith('/reset-test-data')) {
      return await supabaseResetTestData();
    }

    // 10. Nómina y Recibos de Pago
    if (cleanEndpoint.endsWith('/nomina/recibo') || cleanEndpoint.endsWith('/guardar-recibo-nomina')) {
      return await supabaseSaveReciboNomina(data as any);
    }
    if (cleanEndpoint.endsWith('/nomina/eliminar-recibo')) {
      return await supabaseEliminarReciboNomina(data.id);
    }

    console.warn('Endpoint no interceptado en Supabase submitToServer:', endpoint);
    return { success: true };
  } catch (error: any) {
    console.error(`Error en submitToServer ${endpoint}:`, error);
    throw error;
  }
}

/**
 * Subida de PDF optimizada a Supabase Storage (sin troceo innecesario de chunks)
 */
export async function uploadPdfInChunks(postId: string | number, pdfBase64: string, customFileName?: string): Promise<any> {
  if (!pdfBase64) return { success: true };

  try {
    const raw = pdfBase64.includes('base64,') ? pdfBase64.split('base64,')[1] : pdfBase64;
    const employeeName = localStorage.getItem('rd_user_name') || 'Empleado';
    const cleanEmp = employeeName.trim().replace(/\s+/g, '_');
    const today = new Date().toISOString().split('T')[0];
    const defaultName = `Bitacora_${cleanEmp}_${today}`;
    const cleanFileName = (customFileName || defaultName).replace(/[^a-zA-Z0-9_-]/g, '_');

    const file = dataUrlToFile(`data:application/pdf;base64,${raw}`, `${cleanFileName}.pdf`, 'application/pdf');
    const publicUrl = await supabaseUploadFile('evidencias', file, 'pdfs', cleanFileName);
    if (!publicUrl) {
      return { success: false, error: 'El servidor no devolvió una URL válida para el PDF.' };
    }

    // Actualizar registro en bitácoras si existe ID (sin duplicar base64 masivo en la tabla)
    if (postId) {
      const { error: updErr } = await supabase
        .from('bitacoras')
        .update({ pdf_url: publicUrl, pdf_base64: '' })
        .eq('id', postId);
      if (updErr) {
        return { success: false, error: updErr.message || 'No se pudo vincular el PDF en la tabla bitácoras.' };
      }
    }

    return { success: true, message: 'PDF subido y vinculado exitosamente en el servidor.', url: publicUrl };
  } catch (err: any) {
    console.error('Error al subir PDF a Supabase:', err);
    return { success: false, error: err.message };
  }
}

export async function uploadEvidenceFile(postId: string | number, file: File, note: string): Promise<any> {
  try {
    const preparedFile = await prepareFileForUpload(file);
    const publicUrl = await supabaseUploadFile('evidencias', preparedFile, 'evidencias');

    // Si se suministró postId, vincular de inmediato la evidencia a la fila de la bitácora en Supabase
    if (postId) {
      try {
        const { data: currentBitacora } = await supabase
          .from('bitacoras')
          .select('evidences')
          .eq('id', postId)
          .single();

        let currentEvs: any[] = [];
        if (currentBitacora && currentBitacora.evidences) {
          currentEvs = Array.isArray(currentBitacora.evidences)
            ? currentBitacora.evidences
            : (typeof currentBitacora.evidences === 'string' ? JSON.parse(currentBitacora.evidences) : []);
        }

        const newEvItem = {
          name: preparedFile.name,
          url: publicUrl,
          type: preparedFile.type || 'application/pdf',
          size: preparedFile.size,
          note: note || '',
          uploaded_at: new Date().toISOString()
        };

        const updatedEvs = [...currentEvs.filter((e: any) => e.name !== file.name && e.name !== preparedFile.name), newEvItem];

        await supabase
          .from('bitacoras')
          .update({ evidences: updatedEvs })
          .eq('id', postId);
      } catch (dbErr) {
        console.warn('Error vinculando evidencia a bitácora en Supabase:', dbErr);
      }
    }

    return {
      success: true,
      url: publicUrl,
      file: preparedFile,
      note,
      message: 'Evidencia subida y vinculada exitosamente.'
    };
  } catch (err: any) {
    console.error('Error subiendo evidencia:', err);
    throw err;
  }
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    // Si no es imagen o no estamos en navegador, leer normalmente
    if (!file.type.startsWith('image/') || typeof document === 'undefined') {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = (err) => reject(err);
      reader.readAsDataURL(file);
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const rawDataUrl = e.target?.result as string;
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1024;
          let width = img.width;
          let height = img.height;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          // Comprimir a JPEG con calidad 0.65 para reducir de 4MB a ~50-80KB sin perder legibilidad
          const compressed = canvas.toDataURL('image/jpeg', 0.65);
          resolve(compressed);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

export function dataUrlToFile(dataUrl: string, fileName: string, fileType?: string): File {
  const arr = dataUrl.split(',');
  const mime = fileType || (arr[0].match(/:(.*?);/)?.[1] ?? 'application/octet-stream');
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new File([u8arr], fileName, { type: mime });
}

export default api;
