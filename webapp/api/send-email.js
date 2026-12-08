import { handleSendEmailRequest } from '../server/emailSender.mjs';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '8mb',
    },
  },
};

export default async function handler(req, res) {
  const result = await handleSendEmailRequest({
    method: req.method,
    body: req.body,
    authHeader: req.headers?.authorization || req.headers?.Authorization,
  });

  res.statusCode = result.status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(result.body));
}
