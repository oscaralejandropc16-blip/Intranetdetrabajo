import { handleDbHttpRequest } from '../server/neonHandler.mjs';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '10mb',
    },
  },
};

export default async function handler(req, res) {
  const result = await handleDbHttpRequest({
    method: req.method,
    url: req.url,
    body: req.body,
    authHeader: req.headers?.authorization || req.headers?.Authorization,
    dbUrl: process.env.DATABASE_URL,
  });

  res.statusCode = result.status;
  res.setHeader('Cache-Control', result.cacheControl || 'no-store');
  if (result.vary) {
    res.setHeader('Vary', result.vary);
  }
  if (req.method === 'HEAD' || result.body === null) {
    res.end();
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(result.body));
}
