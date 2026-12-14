import {
  handleBolsaPostulacionRequest,
  parseBolsaHttpRequestBody,
  resolveCorsOrigin
} from '../server/bolsaIntake.mjs';

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  const origin = req.headers?.origin || req.headers?.Origin;
  const corsOrigin = resolveCorsOrigin(origin);

  res.setHeader('Access-Control-Allow-Origin', corsOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');

  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  let parsedBody = {};
  if (method === 'POST') {
    try {
      parsedBody = await parseBolsaHttpRequestBody(req);
    } catch (err) {
      const status = Number(err?.status) || 400;
      const msg = err?.message || 'No se pudo leer la solicitud de postulación.';
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          success: false,
          data: { message: msg },
          error: { code: err?.code || 'BODY_PARSE_ERROR', message: msg }
        })
      );
      return;
    }
  }

  const result = await handleBolsaPostulacionRequest({
    method,
    body: parsedBody,
    origin,
  });

  res.statusCode = result.status;
  res.setHeader('Access-Control-Allow-Origin', result.corsOrigin);

  if (result.body === null) {
    res.end();
    return;
  }

  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(result.body));
}
