import { handleBolsaPostulacionRequest } from '../server/bolsaIntake.mjs';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '8mb',
    },
  },
};

export default async function handler(req, res) {
  const result = await handleBolsaPostulacionRequest({
    method: req.method,
    body: req.body,
    origin: req.headers?.origin || req.headers?.Origin,
  });

  res.statusCode = result.status;
  res.setHeader('Access-Control-Allow-Origin', result.corsOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');

  if (result.body === null) {
    res.end();
    return;
  }

  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(result.body));
}
