import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { apiTradeToTrade, parseApiTrade } from "../src/lib/apiTrade";
import { cleanLinkCode, COMMANDS, leaderboardEmbed, newLinkCode, periodStart, statsEmbed, summarize, verifyDiscord } from "../src/lib/discord";
import { emptyState } from "../src/lib/defaults";
import { POST } from "../src/app/api/discord/interactions/route";

const keys = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const hex = (publicKey.export({ format: "der", type: "spki" }) as Buffer).subarray(-32).toString("hex");
  return { hex, sig: (msg: string) => sign(null, Buffer.from(msg), privateKey).toString("hex") };
};

describe("Discord signatures", () => {
  it("accepts Discord's signature and rejects anything changed", () => {
    const k = keys(), ts = "1700000000", body = '{"type":1}';
    expect(verifyDiscord(body, k.sig(ts + body), ts, k.hex)).toBe(true);
    expect(verifyDiscord(body + " ", k.sig(ts + body), ts, k.hex)).toBe(false);
    expect(verifyDiscord(body, k.sig(ts + body), "1700000001", k.hex)).toBe(false);
    expect(verifyDiscord(body, "zz", ts, k.hex)).toBe(false);
    expect(verifyDiscord(body, k.sig(ts + body), ts, keys().hex)).toBe(false);
  });
});

describe("interactions endpoint", () => {
  afterEach(() => { delete process.env.DISCORD_PUBLIC_KEY; });
  const req = (body: string, sig: string, ts = "1700000000") => new Request("http://x/api/discord/interactions", { method: "POST", body, headers: { "x-signature-ed25519": sig, "x-signature-timestamp": ts } });
  it("answers Discord's PING and refuses unsigned requests", async () => {
    const k = keys(); process.env.DISCORD_PUBLIC_KEY = k.hex;
    const body = '{"type":1}';
    const ok = await POST(req(body, k.sig("1700000000" + body)));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ type: 1 });
    expect((await POST(req(body, "00".repeat(64)))).status).toBe(401);
  });
  it("answers /ledgr help privately without touching the database", async () => {
    const k = keys(); process.env.DISCORD_PUBLIC_KEY = k.hex;
    const body = JSON.stringify({ type: 2, user: { id: "123456789", username: "t" }, data: { name: "ledgr", options: [{ type: 1, name: "help" }] } });
    const j = await (await POST(req(body, k.sig("1700000000" + body)))).json();
    expect(j.type).toBe(4);
    expect(j.data.flags).toBe(64);
    expect(j.data.content).toContain("/ledgr link");
  });
});

describe("link codes", () => {
  it("are 8 unambiguous characters and survive pasting", () => {
    const c = newLinkCode();
    expect(c).toMatch(/^[A-Z2-9]{8}$/);
    expect(c).not.toMatch(/[01IO]/);
    expect(cleanLinkCode(` ${c.toLowerCase().slice(0, 4)}-${c.slice(4)} `)).toBe(c);
    expect(cleanLinkCode("short")).toBeNull();
  });
});

describe("stats for Discord", () => {
  const now = new Date("2026-12-02T12:00:00Z"); // a Wednesday
  const trade = (id: string, date: string, pnl: number, setup = "ORB", accountId = "acc_1") => {
    const t = apiTradeToTrade(parseApiTrade({ symbol: "NQ", side: "buy", pnl, entryTime: `${date}T14:00:00Z`, account: accountId }, [{ id: accountId, name: accountId, status: "active" }] as never), id);
    return { ...t, date, setup, accountId };
  };
  const state = () => {
    const s = emptyState();
    s.accounts = [{ ...(s.accounts[0] ?? {}), id: "acc_1", name: "Main", type: "Funded" }, { ...(s.accounts[0] ?? {}), id: "acc_p", name: "Paper", type: "Paper" }] as typeof s.accounts;
    s.trades = [
      trade("a", "2026-11-25", -100), trade("b", "2026-11-30", 200, "VWAP"), trade("c", "2026-12-01", 50), trade("d", "2026-12-02", 120),
      trade("p", "2026-12-02", 9999, "ORB", "acc_p"),
    ];
    return s;
  };

  it("works out periods from Monday and the first of the month", () => {
    expect(periodStart("week", now)).toBe("2026-11-30");
    expect(periodStart("month", now)).toBe("2026-12-01");
    expect(periodStart("today", now)).toBe("2026-12-02");
    expect(periodStart("all", now)).toBeNull();
  });

  it("summarizes a period, leaves paper accounts out and counts the green streak", () => {
    const w = summarize(state(), "week", now);
    expect(w.trades).toBe(3);
    expect(w.net).toBeCloseTo(370);
    expect(w.winRate).toBe(1);
    expect(w.bestSetup).toBe("VWAP");
    expect(w.dayStreak).toBe(3);
    const all = summarize(state(), "all", now);
    expect(all.trades).toBe(4);
    expect(all.redDays).toBe(1);
  });

  it("hides money P&L unless allowed, and ranks the board by week score", () => {
    const s = summarize(state(), "week", now);
    expect(JSON.stringify(statsEmbed("A", "week", s, false))).not.toContain("Net P&L");
    expect(JSON.stringify(statsEmbed("A", "week", s, true))).toContain("Net P&L");
    const board = leaderboardEmbed([
      { name: "Low", s: { ...s, weekScore: 40 }, showPnl: true },
      { name: "High", s: { ...s, weekScore: 90 }, showPnl: false },
    ]);
    expect(board.description.indexOf("High")).toBeLessThan(board.description.indexOf("Low"));
    expect(board.description.split("\n")[0]).not.toContain("$");
    expect(board.description.split("\n")[1]).toContain("$");
  });

  it("registers one /ledgr command with Discord-valid names", () => {
    expect(COMMANDS).toHaveLength(1);
    const names = [COMMANDS[0].name, ...COMMANDS[0].options.map((o) => o.name)];
    names.forEach((n) => expect(n).toMatch(/^[a-z_-]{1,32}$/));
    COMMANDS[0].options.forEach((o) => expect(o.description.length).toBeLessThanOrEqual(100));
  });
});
