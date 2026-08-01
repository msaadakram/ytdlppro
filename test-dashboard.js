import { connectDb, ObjectId } from './src/db/index.js';
import { getOverview, getTimeseries, getRecentDownloads, getDownloadsHistory } from './src/modules/dashboard/dashboard.controller.js';

async function mockRun(fn, user, query = {}) {
    const req = { user, query };
    return new Promise((resolve, reject) => {
        const res = {
            json: (data) => resolve(data),
            status: (c) => ({ json: (d) => resolve({ status: c, ...d }) }),
        };
        fn(req, res, reject).catch(reject);
    });
}

function subDays(d, days) {
    const c = new Date(d);
    c.setDate(c.getDate() - days);
    return c;
}

async function run() {
    const db = await connectDb();
    const uid = new ObjectId();
    console.log("Running tests for mock UID:", uid.toString());

    // Seed sample data
    const now = new Date();

    await db.collection('downloads').insertMany([
        { user_id: uid, created_at: subDays(now, 1), platform: 'youtube', filename: 'vid1.mp4' },
        { user_id: uid, created_at: subDays(now, 8), platform: 'tiktok', filename: 'vid2.mp4' },
    ]);

    await db.collection('usage_events').insertMany([
        { user_id: uid, created_at: subDays(now, 1), status: 'success' },
        { user_id: uid, created_at: subDays(now, 1), status: 'error' },
        { user_id: uid, created_at: subDays(now, 8), status: 'success' },
    ]);

    const user = { id: uid.toString() };

    try {
        console.log("=== 1. OVERVIEW ===");
        console.dir(await mockRun(getOverview, user), { depth: null });

        console.log("\n=== 2. TIMESERIES ===");
        console.dir(await mockRun(getTimeseries, user, { range: '4' }), { depth: null });

        console.log("\n=== 3. RECENT ===");
        console.dir(await mockRun(getRecentDownloads, user, { limit: 1 }), { depth: null });

        console.log("\n=== 4. HISTORY ===");
        console.dir(await mockRun(getDownloadsHistory, user, { limit: 10 }), { depth: null });
    } catch (err) {
        console.error("\n[!] CAUGHT ERROR:", err);
    }

    process.exit(0);
}

run();
