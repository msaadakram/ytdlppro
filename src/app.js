import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import morgan from 'morgan';
import { config } from './config/index.js';
import logger from './utils/logger.js';
import router, { downloadRouter } from './routes/index.js';
import { errorHandler, notFound } from './middlewares/error.js';
import { apiLimiter } from './middlewares/rateLimit.js';
import { requestTimeout } from './middlewares/timeout.js';
import { requestMetrics } from './middlewares/metrics.js';
import { stripeWebhook } from './modules/billing/billing.controller.js';
import { wrapAsync } from './middlewares/error.js';
import { HttpError } from './utils/HttpError.js';
import { DETECTED_PLATFORM_NAMES } from './utils/platformDetector.js';

// Origins that may call this API cross-origin. `ALLOWED_ORIGINS` extends
// this; production fails closed for unknown origins.
const BUILTIN_FRONTEND_ORIGINS = [
    'https://kick-downloader.tech',
    'https://www.kick-downloader.tech',
    'https://nico-downloader.tech',
    'https://www.nico-downloader.tech',
    'https://downforge.me',
    'https://www.downforge.me',
    'https://niconico.figma.site',
    'http://localhost:3000',
    'http://localhost:5173',
    'http://localhost:8443',
];

export function createApp() {
  const app = express();

  // Behind Railway/Next.js proxy: trust the first proxy hop so req.ip is the
  // real client IP. Rate limiters key on req.ip — without this every user
  // shares the proxy's IP and hit the global limiter together.
  app.set('trust proxy', 1);

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(compression());
  // Metrics first: captures body-parse and CORS failures too, not just routed requests
  app.use(requestMetrics);

  // Stripe webhook needs the raw body BEFORE the JSON middleware.
  // This route is mounted early and matches only POST /webhooks/stripe.
  app.use('/webhooks/stripe',
    express.raw({ type: 'application/json' }),
    wrapAsync(stripeWebhook),
  );

  // Use express.text to intercept the raw JSON string and auto-fix shell-escaped URLs.
  // The matcher covers `application/json` with any parameters (e.g.
  // `; charset=utf-8`), which strict HTTP clients send and the plain string
  // form would miss (those bodies would otherwise parse as {} and fail
  // validation with a confusing 422).
  app.use(express.text({
    type: (req) => (req.headers['content-type'] || '').includes('application/json'),
    limit: '256kb',
  }));
  app.use((req, res, next) => {
    if (typeof req.body === 'string') {
      if (!req.body.trim()) {
        req.body = {};
        return next();
      }
      try {
        // Automatically remove \?, \=, \& which zsh pastes into terminal strings
        const cleaned = req.body.replace(/\\([?=&])/g, '$1');
        req.body = JSON.parse(cleaned);
      } catch (err) {
        return res.status(400).json({
          success: false,
          error: { code: 'BAD_REQUEST', message: 'Invalid JSON body. Check for incorrectly escaped characters.' },
        });
      }
    }
    next();
  });
  app.use(express.urlencoded({ extended: false }));

  app.use(
    cors({
      origin: (origin, cb) => {
        // Fail closed in production: an empty allowlist must deny
        // cross-origin requests (fail-open here = any site can call the API).
        if (!origin) return cb(null, true); // same-origin / non-browser
        if (config.allowedOrigins.includes(origin)) return cb(null, true);
        if (BUILTIN_FRONTEND_ORIGINS.includes(origin)) return cb(null, true);
        if (config.allowedOrigins.length === 0 && !config.isProd) return cb(null, true);
        return cb(new HttpError(403, 'CORS_FORBIDDEN', `Origin ${origin} not allowed`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key'],
      exposedHeaders: ['Content-Disposition', 'Content-Length', 'X-RateLimit-Remaining', 'X-RateLimit-Limit'],
    })
  );

  const stream = { write: (msg) => logger.info({ req: msg.trim() }, msg.trim().split(' ')[0]) };
  app.use(
    morgan(config.isProd ? 'combined' : 'dev', {
      stream,
      skip: (req) => {
        const u = req.originalUrl || req.url || '';
        return u.startsWith('/api/health') || u.startsWith('/api/status');
      },
    })
  );

  app.use(requestTimeout);
  app.use('/api', apiLimiter, router);
  app.use('/download', downloadRouter);

  app.get('/', (_req, res) => {
    res.json({
      success: true, data: {
        name: 'ytback', version: '2.1.0', platforms: DETECTED_PLATFORM_NAMES, docs: '/api/health'
      }
    });
  });

  // ─── ytdlppro Admin Console (proper UI, served by this backend) ───
  // Built from ./admin-ui (Vite/React) into ./admin-ui/dist and served at /admin.
  // The admin API lives under /api/admin; this only serves the static UI + SPA fallback.
  const __appDir = path.dirname(fileURLToPath(import.meta.url));
  const adminUiDist = path.resolve(__appDir, '../admin-ui/dist');
  if (fs.existsSync(adminUiDist)) {
    app.use('/admin', express.static(adminUiDist));
    // SPA history fallback for client-side routes under /admin/*
    app.get('/admin/*', (_req, res) => {
      res.sendFile(path.join(adminUiDist, 'index.html'));
    });
    app.get('/admin', (_req, res) => {
      res.sendFile(path.join(adminUiDist, 'index.html'));
    });
  }

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
