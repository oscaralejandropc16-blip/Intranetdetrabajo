import { executeFileGet, executeFilePost, verifySessionToken } from '../server/neonHandler.mjs';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '12mb',
    },
  },
};

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const urlObj = new URL(req.url, 'http://localhost');
    const query = {
      bucket: req.query?.bucket || urlObj.searchParams.get('bucket'),
      path: req.query?.path || urlObj.searchParams.get('path'),
    };
    const result = await executeFileGet(query, process.env.DATABASE_URL);
    res.statusCode = result.status;
    if (result.status === 200) {
      res.setHeader('Content-Type', result.contentType);
      if (/^(application\/pdf|image\/|video\/|text\/)/i.test(result.contentType || '')) {
        res.setHeader('Content-Disposition', 'inline');
      }
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('CDN-Cache-Control', 'public, s-maxage=31536000, immutable');
      res.end(result.buffer);
    } else {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end(result.body);
    }
    return;
  }

  if (req.method === 'POST') {
    const auth = verifySessionToken(req.headers?.authorization || req.headers?.Authorization, process.env.DATABASE_URL);
    if (!auth.valid) {
      res.statusCode = 401;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: null, error: { message: 'Sesión no válida o expirada.', code: 'UNAUTHORIZED' } }));
      return;
    }
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }
    const result = await executeFilePost(body, process.env.DATABASE_URL);
    res.statusCode = result.status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result.body));
    return;
  }

  res.statusCode = 405;
  res.end('Method not allowed');
}
