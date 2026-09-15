import PQueue from 'p-queue';
import { config } from '../config/index.js';
import logger from '../utils/logger.js';

export const MAX_QUEUE = 100;

export const downloadQueue = new PQueue({
  concurrency: config.maxConcurrentDownloads,
  timeout: config.maxDownloadTime * 1000,
  throwOnTimeout: false,
});

downloadQueue.on('error', (err) => {
  logger.error({ err: err.message }, 'queue error');
});

downloadQueue.on('idle', () => {
  logger.debug('download queue idle');
});

/**
 * Queue bound: p-queue has no max-size, so an unbounded burst of accepted
 * jobs would exhaust disk/RAM. Throws a 429-shaped error when full; the
 * quota middleware calls this as a single choke point for all metered POSTs.
 */
export function ensureQueueRoom() {
  if (downloadQueue.size >= MAX_QUEUE) {
    const err = new Error(`Server is busy — the download queue is full (${MAX_QUEUE}). Try again shortly.`);
    err.statusCode = 429;
    err.code = 'QUEUE_FULL';
    throw err;
  }
}

export function queueDepthSafe() {
  return downloadQueue.size < MAX_QUEUE;
}

export default downloadQueue;
