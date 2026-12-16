// CPU-heavy research (backtests, walk-forward, parameter search) runs in a worker thread so the event
// loop that serves market data never stalls. If a worker cannot be started the job runs inline instead.
import { Worker } from 'node:worker_threads';
import {
    DEFAULT_BACKTEST, runBacktest, strategyById, strategyResearch, walkForward,
    type AssetId, type BacktestConfig, type BacktestResponse, type Bar, type ClosedTrade, type Params, type ResearchReport,
} from '@axon/core';
import { errMsg, log } from './log';

export type Job =
    | { kind: 'backtest'; mode: 'single' | 'walk-forward'; strategyId: string; bars: Bar[]; tfMs: number; params?: Params; trainBars?: number; testBars?: number; config?: Partial<Omit<BacktestConfig, 'tfMs'>> }
    | { kind: 'research'; assetId: AssetId; bars: Bar[]; tfMs: number; closed: ClosedTrade[]; now: number };
export type JobResult<J extends Job> = J extends { kind: 'backtest' } ? BacktestResponse : ResearchReport;

export async function runJobInline(job: Job): Promise<BacktestResponse | ResearchReport> {
    if (job.kind === 'research') return strategyResearch(job.assetId, job.bars, job.tfMs, job.closed, job.now, () => new Promise((r) => setImmediate(r)));
    const s = strategyById(job.strategyId);
    if (!s) throw new Error(`Unknown strategy ${job.strategyId}`);
    const cfg: BacktestConfig = { ...DEFAULT_BACKTEST, ...job.config, tfMs: job.tfMs };
    const from = job.bars[0]?.t ?? 0, to = job.bars[job.bars.length - 1]?.t ?? 0;
    if (job.mode === 'walk-forward') {
        const train = job.trainBars ?? Math.floor(job.bars.length * 0.5), test = job.testBars ?? Math.floor(job.bars.length * 0.125);
        if (train < 50 || test < 10 || train + test > job.bars.length) throw new Error(`Walk-forward needs trainBars ≥ 50, testBars ≥ 10 and trainBars + testBars ≤ ${job.bars.length} bars`);
        return { mode: 'walk-forward', result: walkForward(job.bars, s, cfg, train, test), bars: job.bars.length, from, to };
    }
    return { mode: 'single', result: runBacktest(job.bars, s, { ...s.defaults, ...job.params }, cfg), bars: job.bars.length, from, to };
}

let workersBroken = false;
let active = 0;
const MAX_ACTIVE = 2;

export async function runJob<J extends Job>(job: J, timeoutMs = 120_000): Promise<JobResult<J>> {
    if (active >= MAX_ACTIVE) throw new Error('Research workers are busy; try again in a moment.');
    active++;
    try {
        if (!workersBroken) {
            try { return (await inWorker(job, timeoutMs)) as JobResult<J>; }
            catch (e) {
                if (!(e instanceof WorkerStartError)) throw e;
                workersBroken = true;
                log.warn('worker threads unavailable; running research inline', { error: e.message });
            }
        }
        return (await runJobInline(job)) as JobResult<J>;
    } finally { active--; }
}

class WorkerStartError extends Error {}

function inWorker(job: Job, timeoutMs: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
        let w: Worker, settled = false, started = false;
        try { w = new Worker(new URL('./worker.ts', import.meta.url), { workerData: job }); }
        catch (e) { reject(new WorkerStartError(errMsg(e))); return; }
        const done = (fn: () => void) => { if (settled) return; settled = true; clearTimeout(timer); fn(); void w.terminate(); };
        const timer = setTimeout(() => done(() => reject(new Error('Research job timed out'))), timeoutMs);
        w.on('message', (m: { started?: true; ok?: boolean; result?: unknown; error?: string }) => {
            if (m.started) { started = true; return; }
            done(() => (m.ok ? resolve(m.result) : reject(new Error(m.error ?? 'job failed'))));
        });
        // A failure before the worker announced itself means it could not load (e.g. no TypeScript loader).
        w.on('error', (e) => done(() => reject(started ? e : new WorkerStartError(errMsg(e)))));
        w.on('exit', (code) => done(() => reject(started ? new Error(`worker exited with code ${code}`) : new WorkerStartError(`worker exited with code ${code}`))));
    });
}
