import { metrics } from '../core/metrics.js';

/**
 * Records every API request into the metrics registry. Mounted at app level so
 * the key is derived from req.originalUrl — req.baseUrl/req.route are restored
 * by Express while errors propagate to the outer error handler, which made
 * route-pattern lookups unreliable by the time res 'finish' fired.
 */
export function requestMetrics(req, res, next) {
  if (!req.originalUrl.startsWith('/api/')) return next();

  const start = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    metrics.record(req.originalUrl, req.method, res.statusCode, durationMs);
  });

  next();
}
