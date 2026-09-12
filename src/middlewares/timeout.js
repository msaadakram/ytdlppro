import { config } from '../config/index.js';
import { HttpError } from '../utils/HttpError.js';

export function requestTimeout(req, res, next) {
  // File downloads stream for an unbounded time (multi-GB over slow links) —
  // a fixed timeout would destroy healthy transfers mid-stream with req.destroy().
  if (req.path === '/download' || req.path.startsWith('/download/')) return next();
  const timer = setTimeout(() => {
    if (!res.headersSent) {
      res.status(408).json({
        success: false,
        error: { code: 'REQUEST_TIMEOUT', message: 'Request timed out' },
      });
    }
    req.destroy();
  }, config.requestTimeoutMs);

  res.on('finish', () => clearTimeout(timer));
  res.on('close', () => clearTimeout(timer));
  next();
}
