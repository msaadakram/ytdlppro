/**
 * In-memory request metrics for the status page. Tracks per-endpoint call
 * counts, errors and rolling latency so /api/status can report real numbers
 * instead of marketing copy. Resets when the process restarts.
 */

const MAX_TRACKED_ROUTES = 64;
const RECENT_WINDOW_MS = 15 * 60 * 1000; // stats window surfaced to the status page
const RECENT_DURATIONS = 100; // ring buffer size for avg latency

class RouteBucket {
  constructor(key) {
    this.key = key;
    this.totalCalls = 0;
    this.totalErrors = 0;
    // [timestamp, durationMs, isError][] — pruned to RECENT_WINDOW_MS on read
    this.recent = [];
  }

  record(ts, durationMs, isError) {
    this.totalCalls += 1;
    if (isError) this.totalErrors += 1;
    this.recent.push([ts, durationMs, isError]);
    if (this.recent.length > RECENT_DURATIONS * 4) this.prune(ts);
  }

  prune(now = Date.now()) {
    const cutoff = now - RECENT_WINDOW_MS;
    this.recent = this.recent.filter((s) => s[0] >= cutoff);
  }

  snapshot(now = Date.now()) {
    this.prune(now);
    const calls = this.recent.length;
    const errors = this.recent.filter((s) => s[2]).length;
    const durations = this.recent.map((s) => s[1]).sort((a, b) => a - b);
    const avg = calls ? Math.round(durations.reduce((a, b) => a + b, 0) / calls) : null;
    const p95 = calls ? durations[Math.min(durations.length - 1, Math.floor(calls * 0.95))] : null;
    return {
      key: this.key,
      windowMinutes: Math.round(RECENT_WINDOW_MS / 60000),
      calls,
      errors,
      avgLatencyMs: avg,
      p95LatencyMs: p95,
      successRate: calls ? Math.round(((calls - errors) / calls) * 1000) / 10 : null,
      totalCalls: this.totalCalls,
      totalErrors: this.totalErrors,
    };
  }
}

class MetricsRegistry {
  constructor() {
    this.routes = new Map();
    this.startedAt = Date.now();
  }

  /** Collapse concrete paths (/api/job/abc-123) into canonical keys (/api/job/:id). */
  static normalize(rawPath) {
    return rawPath
      .split('?')[0]
      .replace(/\/download\/[^/?#]+/gi, '/download/:file')
      .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:id')
      .replace(/\/\d+(?=\/|$)/g, '/:id')
      .replace(/\/{3,}/g, '/');
  }

  record(routeKey, method, statusCode, durationMs) {
    const key = `${method} ${MetricsRegistry.normalize(routeKey)}`;
    let bucket = this.routes.get(key);
    if (!bucket) {
      if (this.routes.size >= MAX_TRACKED_ROUTES) return; // cap: ignore unbounded unique paths
      bucket = new RouteBucket(key);
      this.routes.set(key, bucket);
    }
    bucket.record(Date.now(), Math.round(durationMs), statusCode >= 400);
  }

  getRoute(key) {
    return this.routes.get(key)?.snapshot() ?? null;
  }

  allRoutes() {
    return Array.from(this.routes.values()).map((b) => b.snapshot());
  }
}

export const metrics = new MetricsRegistry();
export default metrics;
