import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config/index.js';
import logger from '../utils/logger.js';

const SNAPSHOT_FILE = '.jobs.snapshot.json';
const MAX_SNAPSHOT_JOBS = 200;

export const JobStatus = Object.freeze({
    QUEUED: 'queued',
    DOWNLOADING: 'downloading',
    PROCESSING: 'processing',
    COMPLETED: 'completed',
    FAILED: 'failed',
    EXPIRED: 'expired',
});

function ttlMs() {
    return config.autoDeleteMinutes * 60 * 1000;
}

class JobStore {
    constructor() {
        this.jobs = new Map();
    }

    create({ type, url, ...rest }) {
        const now = Date.now();
        const id = randomUUID();
        const job = {
            id,
            type,
            url,
            status: JobStatus.QUEUED,
            progress: 0,
            speed: null,
            eta: null,
            downloaded: 0,
            total: 0,
            filename: null,
            filepath: null,
            size: 0,
            downloadUrl: null,
            transcript: null,
            segments: null,
            jsonFilename: null,
            jsonDownloadUrl: null,
            jsonSize: 0,
            error: null,
            createdAt: now,
            startedAt: null,
            completedAt: null,
            expiresAt: now + ttlMs(),
            ...rest,
        };
        this.jobs.set(id, job);
        return job;
    }

    get(id) {
        return this.jobs.get(id);
    }

    update(id, patch) {
        const job = this.jobs.get(id);
        if (!job) return null;
        Object.assign(job, patch);
        // TTL starts when the job finishes, not when it was created — a long
        // VOD can take hours and must not expire while yt-dlp is still running.
        if (patch.status === JobStatus.COMPLETED || patch.status === JobStatus.FAILED) {
            job.completedAt = job.completedAt || Date.now();
            job.expiresAt = job.completedAt + ttlMs();
        }
        return job;
    }

    list() {
        return Array.from(this.jobs.values());
    }

    remove(id) {
        return this.jobs.delete(id);
    }

    /** Mark expired jobs and return their filepaths for cleanup. */
    collectExpired() {
        const now = Date.now();
        const expired = [];
        const active = new Set([JobStatus.QUEUED, JobStatus.DOWNLOADING, JobStatus.PROCESSING]);
        // Hard cap for active jobs: normal downloads finish (or are killed by
        // the queue timeout) well before this. It only catches stuck jobs.
        const hardCapMs = ttlMs() + config.maxDownloadTime * 1000;
        for (const job of this.jobs.values()) {
            if (!job.expiresAt || job.expiresAt >= now) continue;
            if (active.has(job.status)) {
                const hardCap = (job.createdAt || now) + hardCapMs;
                if (now < hardCap) continue;
            }
            if (job.status !== JobStatus.EXPIRED) {
                job.status = JobStatus.EXPIRED;
            }
            expired.push(job);
        }
        return expired;
    }

    purgeExpired() {
        const expired = this.collectExpired();
        for (const job of expired) {
            this.jobs.delete(job.id);
            logger.debug({ jobId: job.id }, 'purged expired job');
        }
        return expired;
    }

    snapshotPath() {
        try {
            return path.join(config.downloadDir, SNAPSHOT_FILE);
        } catch {
            return null;
        }
    }

    /** Persist completed/failed + still-valid jobs so results survive restarts. */
    persist() {
        const file = this.snapshotPath();
        if (!file) return;
        try {
            const now = Date.now();
            const jobs = Array.from(this.jobs.values())
                .filter((j) => j.expiresAt && j.expiresAt > now)
                .slice(-MAX_SNAPSHOT_JOBS);
            // Don't persist transient progress fields for in-flight jobs —
            // they are marked FAILED on restore anyway.
            fs.writeFileSync(file, JSON.stringify({ savedAt: now, jobs }), { encoding: 'utf8' });
        } catch (err) {
            logger.debug({ err: err.message }, 'job snapshot failed');
        }
    }

    /** Restore snapshot on boot. In-flight jobs can't resume — mark FAILED. */
    restore() {
        const file = this.snapshotPath();
        if (!file) return 0;
        try {
            if (!fs.existsSync(file)) return 0;
            const raw = fs.readFileSync(file, 'utf8');
            const parsed = JSON.parse(raw);
            const jobs = Array.isArray(parsed.jobs) ? parsed.jobs : [];
            let restored = 0;
            const now = Date.now();
            for (const job of jobs) {
                if (!job || !job.id || !job.expiresAt || job.expiresAt <= now) continue;
                // Verify file still on disk for completed jobs, else drop.
                if (job.status === JobStatus.COMPLETED) {
                    const fp = job.filepath;
                    if (!fp || !fs.existsSync(fp)) continue;
                } else if (
                    job.status === JobStatus.QUEUED ||
                    job.status === JobStatus.DOWNLOADING ||
                    job.status === JobStatus.PROCESSING
                ) {
                    job.status = JobStatus.FAILED;
                    job.error = 'Server restarted during download — please retry.';
                    job.completedAt = now;
                    job.progress = 0;
                }
                this.jobs.set(job.id, job);
                restored++;
            }
            logger.info({ restored }, 'job snapshot restored');
            return restored;
        } catch (err) {
            logger.warn({ err: err.message }, 'job snapshot restore failed');
            return 0;
        }
    }
}

export const jobStore = new JobStore();
export default jobStore;
