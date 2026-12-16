// AXON server entry point: market data ingestion → bus → WebSocket gateway, plus trading desk, agents and REST.
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { D, type AssetId } from '@axon/core';
import { AgentRunner } from './agents/runner';
import { Gateway } from './api/gateway';
import { registerRoutes } from './api/routes';
import { createBus } from './bus';
import { config } from './config';
import { createStore } from './db/store';
import { Ingest } from './ingest';
import { errMsg, log } from './log';
import { FeedMonitor } from './net/feeds';
import { AppState } from './state';
import { Trading } from './trading';

// A fault in one feed or one request must never take the terminal down: log it and keep serving.
process.on('unhandledRejection', (e) => log.error('unhandled rejection', { error: errMsg(e), stack: e instanceof Error ? e.stack : undefined }));
process.on('uncaughtException', (e) => log.error('uncaught exception', { error: errMsg(e), stack: e.stack }));

async function main() {
    const startedAt = Date.now();
    log.info('AXON server starting', { version: config.version, universe: config.universe.length, tradfi: config.tradfi.length, venues: [...config.venues] });
    const [bus, store] = await Promise.all([createBus(config.redisUrl), createStore(config.databaseUrl)]);
    const state = new AppState();

    let trading: Trading | null = null;
    const monitor = new FeedMonitor(
        (all) => bus.publish({ ch: 'feeds', data: all }),
        (s, prev) => {
            // The primary venue's transitions go to the audit trail; secondary venues only to the log.
            if (s.venue === 'binance' && trading?.desk) trading.audit('FEED', 'feed-monitor', `${s.feed}: ${prev} → ${s.state}${s.detail ? ` (${s.detail})` : ''}`);
            log.throttled(s.venue !== 'binance' ? 'debug' : s.state === 'LIVE' ? 'info' : 'warn', `feed:${s.feed}:${s.state}`, 60_000, 'feed state changed', { feed: s.feed, from: prev, to: s.state, detail: s.detail });
        });

    let runner: AgentRunner | null = null;
    const ingest = new Ingest(config, bus, monitor, state, store, {
        onTick: (t) => trading?.onPrice(t.assetId, D(t.price), t.recvTs),
        onQuote: (assetId, price, recvTs) => trading?.onPrice(assetId, price, recvTs),
        onBook: (b) => trading?.onBook(b),
        onLargeTrade: (t) => runner?.onLargeTrade(t),
    });
    const t = new Trading(config, bus, state, store, (exec) => ingest.latencyStats(exec));
    await t.init();
    trading = t;
    runner = new AgentRunner(config, bus, state, store, ingest, t);
    const r = runner;
    t.hooks = {
        onTrade: (trade) => { r.onTrade(trade); ingest.pinBook(trade.assetId, config.agentAssets.includes(trade.assetId) || t.desk.portfolio.positions.has(trade.assetId)); },
        onCircuit: (reason) => r.onCircuit(reason),
    };
    // Open positions need a live book for realistic exits.
    for (const a of t.desk.portfolio.positions.keys()) ingest.pinBook(a, true);

    const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024 });
    // Clients often send `content-type: application/json` on bodiless DELETE/POST requests; treat that as no body.
    app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
        const text = (body as string).trim();
        if (!text) { done(null, undefined); return; }
        try { done(null, JSON.parse(text)); } catch { done(Object.assign(new Error('Request body is not valid JSON'), { statusCode: 400 }), undefined); }
    });
    await app.register(cors, { origin: true, methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] });
    await app.register(websocket, { options: { maxPayload: 64 * 1024 } });
    const gateway = new Gateway(bus, ingest, monitor, new Set<AssetId>(config.assets));
    gateway.register(app);
    registerRoutes(app, { cfg: config, bus, state, store, ingest, monitor, trading: t, runner, startedAt, connections: () => gateway.connections });

    monitor.start();
    await ingest.start();
    runner.start();
    await app.listen({ port: config.port, host: config.host });
    log.info('AXON server listening', { port: config.port, mode: t.mode, db: store.info.db, durable: store.info.durable, bus: bus.kind, llm: !!runner.llm, autoTrade: state.autoTrade });

    let closing = false;
    const shutdown = async (sig: string) => {
        if (closing) return;
        closing = true;
        log.info('shutting down', { signal: sig });
        const force = setTimeout(() => process.exit(1), 8000); force.unref();
        try {
            r.stop(); ingest.stop(); monitor.stop(); gateway.stop();
            await t.stop();
            await app.close();
            await store.close();
            await bus.close();
        } catch (e) { log.error('error during shutdown', { error: errMsg(e) }); }
        process.exit(0);
    };
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((e) => { log.error('fatal start-up error', { error: errMsg(e), stack: e instanceof Error ? e.stack : undefined }); process.exit(1); });
