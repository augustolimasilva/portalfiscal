/**
 * Caminhos redigidos no pino-http (CA-69.8 / CA-69.10).
 * Inclui o header do webhook Asaas e demais credenciais de transporte.
 */
export const HTTP_LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  'res.headers["set-cookie"]',
  'req.headers["asaas-access-token"]',
  'req.headers["x-api-key"]',
  'req.headers["x-asaas-access-token"]',
  'req.headers["proxy-authorization"]',
] as const;
