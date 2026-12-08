import React, { useState } from 'react';
import { Briefcase, CheckCircle2, FileText, Loader2, Mail, Send, Upload } from 'lucide-react';
import KantMascot from '../common/KantMascot';

const AREAS_POSTULACION = [
  'Pasante Jurídico',
  'Abogado Adjunto',
  'Asistente Legal',
  'Contabilidad & Finanzas',
  'Marketing Digital',
  'Sistemas & TI',
  'Administración & Servicios'
];

const MAX_CV_FILE_BYTES = Math.floor(4.2 * 1024 * 1024);

function fileToBase64Content(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const comma = dataUrl.indexOf(',');
      resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

export default function PublicPostulacionPage() {
  const [nombre, setNombre] = useState('');
  const [email, setEmail] = useState('');
  const [telefono, setTelefono] = useState('');
  const [cargo, setCargo] = useState(AREAS_POSTULACION[0]);
  const [cvFile, setCvFile] = useState<File | null>(null);
  const [honeypot, setHoneypot] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submittedInfo, setSubmittedInfo] = useState<{
    nombre: string;
    email: string;
    cargo: string;
    emailSent: boolean;
  } | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg('');
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > MAX_CV_FILE_BYTES) {
      setErrorMsg('El archivo de CV supera el máximo permitido (4 MB). Por favor compáctalo antes de subir.');
      return;
    }
    setCvFile(f);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!nombre.trim() || !email.trim()) {
      setErrorMsg('Completa tu nombre completo y correo electrónico.');
      return;
    }

    setIsSubmitting(true);
    try {
      let cvPayload: { filename: string; contentType: string; base64: string } | undefined;
      if (cvFile) {
        const b64 = await fileToBase64Content(cvFile);
        cvPayload = {
          filename: cvFile.name,
          contentType: cvFile.type || 'application/pdf',
          base64: b64
        };
      }

      const res = await fetch('/api/bolsa-postulacion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: nombre.trim(),
          email: email.trim(),
          telefono: telefono.trim() || 'No indicado',
          cargo: cargo.trim(),
          _gotcha: honeypot,
          ...(cvPayload ? { cvFile: cvPayload } : {})
        })
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.error) {
        setErrorMsg(json?.error?.message || 'No se pudo enviar tu postulación. Intenta nuevamente.');
        return;
      }

      setSubmittedInfo({
        nombre: nombre.trim(),
        email: email.trim(),
        cargo: cargo.trim(),
        emailSent: Boolean(json?.data?.emailSent)
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error de conexión al enviar tu currículum.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#0f172a] via-[#172554] to-[#1e3a8a] flex flex-col justify-center py-8 px-4">
      <div className="max-w-xl w-full mx-auto bg-white rounded-3xl shadow-2xl border border-blue-200 overflow-hidden">
        <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-6 sm:p-8 flex items-center gap-4 border-b border-blue-800/60">
          <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
            <KantMascot className="w-9 h-9" />
          </div>
          <div>
            <span className="text-[10px] font-black uppercase tracking-widest text-sky-200 block">
              Román &amp; Delgado C.A. • Asesores Jurídicos
            </span>
            <h1 className="text-xl sm:text-2xl font-black text-white leading-tight">
              Bolsa de Empleo &amp; Talento
            </h1>
            <p className="text-xs text-blue-100/85 mt-0.5">
              Envía tu currículum y recibe confirmación automática de recepción en tu correo.
            </p>
          </div>
        </div>

        {submittedInfo ? (
          <div className="p-6 sm:p-8 space-y-5 text-center">
            <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-black text-slate-900">Postulación Recibida</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Gracias, <strong>{submittedInfo.nombre}</strong>. Tu currículum para el área de{' '}
                <strong>{submittedInfo.cargo}</strong> quedó registrado en nuestro equipo de Talento Humano y Jefatura.
              </p>
              <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs text-blue-900 font-medium">
                {submittedInfo.emailSent
                  ? `Hemos enviado un correo formal de confirmación a ${submittedInfo.email} con los próximos pasos.`
                  : `Nuestro equipo revisará tus credenciales y se pondrá en contacto contigo al correo ${submittedInfo.email}.`}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSubmittedInfo(null);
                setNombre('');
                setEmail('');
                setTelefono('');
                setCvFile(null);
              }}
              className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold cursor-pointer"
            >
              Enviar otra postulación
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-4">
            {errorMsg && (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                {errorMsg}
              </div>
            )}

            {/* Honeypot invisible contra bots */}
            <input
              type="text"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              className="hidden"
              aria-hidden="true"
            />

            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                Nombre Completo *
              </label>
              <input
                type="text"
                required
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej: Victoria Calabrese"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 text-xs sm:text-sm font-bold text-slate-900 outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                  Correo Electrónico *
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="tucorreo@gmail.com"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 text-xs sm:text-sm font-medium text-slate-900 outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                  Teléfono / WhatsApp *
                </label>
                <input
                  type="tel"
                  required
                  value={telefono}
                  onChange={(e) => setTelefono(e.target.value)}
                  placeholder="0414-0000000"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 text-xs sm:text-sm font-bold text-slate-900 outline-none"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                Área o Cargo al que Postulas *
              </label>
              <div className="relative">
                <Briefcase className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <select
                  value={cargo}
                  onChange={(e) => setCargo(e.target.value)}
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 text-xs sm:text-sm font-bold text-slate-900 outline-none cursor-pointer"
                >
                  {AREAS_POSTULACION.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                Adjuntar Currículum Vitae (PDF, máx. 4 MB)
              </label>
              <label className="flex items-center justify-center gap-2.5 px-4 py-4 rounded-2xl border-2 border-dashed border-slate-300 hover:border-blue-500 bg-slate-50/70 hover:bg-blue-50/40 text-xs font-bold text-slate-700 cursor-pointer transition-all">
                {cvFile ? <FileText className="w-4 h-4 text-blue-600 shrink-0" /> : <Upload className="w-4 h-4 text-blue-600 shrink-0" />}
                <span className="truncate">
                  {cvFile ? `CV listo: ${cvFile.name}` : 'Seleccionar archivo PDF o imagen de tu CV'}
                </span>
                <input
                  type="file"
                  accept=".pdf,application/pdf,image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 px-6 bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] hover:brightness-110 disabled:opacity-60 text-white rounded-2xl font-black text-sm shadow-lg shadow-blue-900/20 flex items-center justify-center gap-2 cursor-pointer transition-all"
            >
              {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              <span>{isSubmitting ? 'Registrando Postulación...' : 'Enviar Currículum & Recibir Confirmación'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
