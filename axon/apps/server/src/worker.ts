// Worker-thread entry for research jobs; see jobs.ts.
import { parentPort, workerData } from 'node:worker_threads';
import { runJobInline, type Job } from './jobs';

parentPort?.postMessage({ started: true });
runJobInline(workerData as Job)
    .then((result) => parentPort?.postMessage({ ok: true, result }))
    .catch((e: unknown) => parentPort?.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) }));
