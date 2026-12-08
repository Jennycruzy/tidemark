import { describe, expect, it } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import {
  ATA_PROGRAM, DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM, JUPITER_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM,
  assembleRoute, buildRoute, decodeRoute, packRoute, redeemToUsdc, vaultAccounts, type JupiterSwap,
} from "../src/route.ts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const sell = fixture("jupiter-sell.json");
const buy = fixture("jupiter-buy.json");
const VAULT: string = sell.user;
const PINNED = [SYSTEM_PROGRAM, TOKEN_PROGRAM, JUPITER_PROGRAM, DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM];
const PAYER = "9s9wVKWUxsawPPEHwKaTuK7SKnfLSrxDRyVdRshuwwsi";
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

describe("packRoute", () => {
  it("packs indexes, flags and lengths the way Phoenix reads them", () => {
    const A = "6ur7v6AXNpnHeEb6xuk7PyezvZ1i5GrgYyWZkNCpzbRz";
    const route = packRoute(VAULT, [
      { programId: SYSTEM_PROGRAM, accounts: [{ pubkey: VAULT, isSigner: true, isWritable: true }, { pubkey: A, isSigner: false, isWritable: true }], data: Uint8Array.of(2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0) },
      { programId: TOKEN_PROGRAM, accounts: [{ pubkey: A, isSigner: false, isWritable: false }], data: Uint8Array.of(17) },
    ]);
    // count 2; ix0: program 0, 12 bytes of data, 2 metas (index 1 signer+writable = 0b111, index 2 writable = 0b1001);
    // ix1: program 3, 1 byte, 1 meta (index 2 read-only = 0b1000)
    expect(hex(route.bytes)).toBe(
      "02000000" + "00" + "0c000000" + "020000000100000000000000" + "02000000" + "07" + "09" +
      "03" + "01000000" + "11" + "01000000" + "08",
    );
    expect(route.accounts.map((a) => a.pubkey)).toEqual([SYSTEM_PROGRAM, VAULT, A, TOKEN_PROGRAM]);
    // The flags of a repeated account are unioned; nothing is a signer in the transaction.
    expect(route.accounts.map((a) => a.isWritable)).toEqual([false, true, true, false]);
    expect(route.accounts.every((a) => !a.isSigner)).toBe(true);
  });

  it("refuses any signer but the vault", () => {
    expect(() =>
      packRoute(VAULT, [{ programId: SYSTEM_PROGRAM, accounts: [{ pubkey: PAYER, isSigner: true, isWritable: true }], data: new Uint8Array() }]),
    ).toThrow(/may sign/);
  });

  it("refuses a route with more accounts than Phoenix indexes", () => {
    const accounts = Array.from({ length: 65 }, (_, i) => ({ pubkey: `k${i}`, isSigner: false, isWritable: false }));
    expect(() => packRoute(VAULT, [{ programId: "p", accounts, data: new Uint8Array() }])).toThrow(/too many/);
  });
});

describe("a real mainnet route", () => {
  const real = fixture("phoenix-mainnet-swaps.json").swaps;
  const venueStart = (s: { accounts: string[]; venueHex: string }) => {
    // The venue accounts are the tail of the instruction; the route indexes them from zero.
    const bytes = Buffer.from(s.venueHex, "hex");
    const probe = decodeRoute(bytes, Array.from({ length: 64 }, (_, i) => ({ pubkey: String(i) })));
    const max = Math.max(...probe.flatMap((i) => [Number(i.programId), ...i.metas.map((m) => Number(m.pubkey))]));
    return s.accounts.length - (max + 1);
  };

  it("is read back by decodeRoute as the instructions Phoenix's own sale runs", () => {
    const s = real.find((x: { dir: number }) => x.dir === 0);
    const start = venueStart(s);
    const venue = s.accounts.slice(start).map((pubkey: string) => ({ pubkey }));
    const ixs = decodeRoute(Buffer.from(s.venueHex, "hex"), venue);
    expect(ixs.map((i) => i.programId.slice(0, 5))).toEqual(["AToke", "11111", "Token", "Prtuq", "T1TAN", "Token", "Prtuq"]);
    // Only the swap's signer signs.
    const signers = new Set(ixs.flatMap((i) => i.metas.filter((m) => m.isSigner).map((m) => m.pubkey)));
    expect(signers.size).toBe(1);
    // Packing the decoded instructions again gives back the same bytes and accounts.
    const [signer] = [...signers];
    const again = packRoute(signer, ixs.map((i) => ({ programId: i.programId, accounts: i.metas, data: i.data })));
    expect(hex(again.bytes)).toBe(s.venueHex);
    expect(again.accounts.map((a) => a.pubkey)).toEqual(venue.map((v: { pubkey: string }) => v.pubkey));
  });

  it("deposits through the same instruction our sale ends with", () => {
    const s = real.find((x: { dir: number }) => x.dir === 0);
    const start = venueStart(s);
    const venue = s.accounts.slice(start).map((pubkey: string) => ({ pubkey }));
    const last = decodeRoute(Buffer.from(s.venueHex, "hex"), venue).at(-1)!;
    const ours = assembleRoute({ direction: "sell", amount: 1_000_000n, vault: VAULT, pinned: PINNED, payer: PAYER }, sell.instructions, sell.quote);
    const ourLast = decodeRoute(ours.bytes, ours.accounts).at(-1)!;
    expect(ourLast.programId).toBe(last.programId);
    expect(hex(ourLast.data)).toBe(hex(last.data));
    expect(ourLast.metas.map((m) => [m.isSigner, m.isWritable])).toEqual(last.metas.map((m) => [m.isSigner, m.isWritable]));
    // Same shared accounts: Ember state, mints, Ember vault, programs.
    const strip = (xs: { pubkey: string }[]) => xs.map((m) => m.pubkey).filter((_, i) => i !== 0 && i !== 4 && i !== 5);
    expect(strip(ourLast.metas)).toEqual(strip(last.metas));
  });

  it("withdraws through Ember with the same layout our purchase begins with", () => {
    const s = real.find((x: { dir: number }) => x.dir === 1);
    const venue = s.accounts.slice(venueStart(s)).map((pubkey: string) => ({ pubkey }));
    const ixs = decodeRoute(Buffer.from(s.venueHex, "hex"), venue);
    const ember = ixs.find((i) => i.programId === EMBER_PROGRAM)!;
    const ours = assembleRoute({ direction: "buy", amount: 123n, vault: VAULT, pinned: PINNED, payer: PAYER }, buy.instructions, buy.quote);
    const first = decodeRoute(ours.bytes, ours.accounts)[0];
    expect(first.programId).toBe(EMBER_PROGRAM);
    expect(hex(first.data.slice(0, 9))).toBe(hex(ember.data.slice(0, 9)));
    expect(first.data.length).toBe(ember.data.length);
    expect(first.metas.map((m) => [m.isSigner, m.isWritable])).toEqual(ember.metas.map((m) => [m.isSigner, m.isWritable]));
  });
});

describe("assembleRoute on captured Jupiter responses", () => {
  it("builds a sale: wrap, swap, deposit all through Ember", () => {
    const r = assembleRoute({ direction: "sell", amount: 2_000_000_000n, vault: VAULT, pinned: PINNED, payer: PAYER }, sell.instructions, sell.quote);
    const ixs = decodeRoute(r.bytes, r.accounts);
    expect(ixs.map((i) => i.programId)).toEqual([SYSTEM_PROGRAM, TOKEN_PROGRAM, JUPITER_PROGRAM, DEPOSIT_ALL_PROGRAM]);
    const a = vaultAccounts(VAULT);
    expect(ixs[0].metas.map((m) => m.pubkey)).toEqual([VAULT, a.wsol]);
    expect(Buffer.from(ixs[0].data).readBigUInt64LE(4)).toBe(2_000_000_000n);
    expect(ixs[2].data.length).toBe(Buffer.from(sell.instructions.swapInstruction.data, "base64").length);
    expect(ixs[3].metas[5].pubkey).toBe(a.quote); // the USDC lands in the vault's quote account
    for (const ix of ixs) for (const m of ix.metas) if (m.isSigner) expect(m.pubkey).toBe(VAULT);
    expect(r.programs.sort()).toEqual([...PINNED].filter((p) => p !== EMBER_PROGRAM).sort().concat().sort());
    expect(r.setup).toHaveLength(2);
    expect(r.setup.every((s) => s.programId === ATA_PROGRAM && s.accounts[0].pubkey === PAYER)).toBe(true);
  });

  it("builds a purchase: Ember to USDC, swap, close the wrapped SOL into the vault", () => {
    const r = assembleRoute({ direction: "buy", amount: 100_000_000n, vault: VAULT, pinned: PINNED, payer: PAYER }, buy.instructions, buy.quote);
    const ixs = decodeRoute(r.bytes, r.accounts);
    expect(ixs.map((i) => i.programId)).toEqual([EMBER_PROGRAM, JUPITER_PROGRAM, TOKEN_PROGRAM]);
    expect(Buffer.from(ixs[0].data).readBigUInt64LE(9)).toBe(100_000_000n);
    const close = ixs[2];
    expect(close.data).toEqual(Uint8Array.of(9));
    expect(close.metas.map((m) => m.pubkey)).toEqual([vaultAccounts(VAULT).wsol, VAULT, VAULT]);
    expect(close.metas[2].isSigner).toBe(true);
  });

  it("refuses a route that calls a program the config does not pin", () => {
    expect(() =>
      assembleRoute({ direction: "sell", amount: 1n, vault: VAULT, pinned: [SYSTEM_PROGRAM, TOKEN_PROGRAM], payer: PAYER }, sell.instructions, sell.quote),
    ).toThrow(/does not pin/);
  });

  it("refuses a swap instruction that wants another signer", () => {
    const bad: JupiterSwap = JSON.parse(JSON.stringify(sell.instructions));
    bad.swapInstruction.accounts[1].pubkey = PAYER;
    bad.swapInstruction.accounts[1].isSigner = true;
    expect(() => assembleRoute({ direction: "sell", amount: 1n, vault: VAULT, pinned: PINNED, payer: PAYER }, bad, sell.quote)).toThrow(/may sign/);
  });
});

describe("buildRoute", () => {
  it("asks the aggregator for the amount, a single hop and the vault as user", async () => {
    const calls: { url: string; body?: unknown }[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : undefined });
      const json = url.includes("/quote") ? sell.quote : sell.instructions;
      return { ok: true, status: 200, json: async () => json } as Response;
    }) as unknown as typeof fetch;
    const r = await buildRoute({ direction: "sell", amount: 2_000_000_000n, vault: VAULT, payer: PAYER, pinned: PINNED, fetchFn });
    expect(calls[0].url).toContain("onlyDirectRoutes=true");
    expect(calls[0].url).toContain("amount=2000000000");
    expect(calls[1].body).toMatchObject({ userPublicKey: VAULT, wrapAndUnwrapSol: false });
    expect(r.quote.outAmount).toBe(sell.quote.outAmount);
  });

  it("refuses a quote for a different amount", async () => {
    const fetchFn = (async () => ({ ok: true, status: 200, json: async () => sell.quote }) as Response) as unknown as typeof fetch;
    await expect(buildRoute({ direction: "sell", amount: 5n, vault: VAULT, payer: PAYER, pinned: PINNED, fetchFn })).rejects.toThrow(/amount/);
  });
});

describe("redeemToUsdc", () => {
  const real = fixture("ember-withdraw-mainnet.json");

  it("builds the Ember withdraw a mainnet holder sent, byte for byte", () => {
    const ixs = redeemToUsdc(real.holder, BigInt(real.amount));
    const ember = ixs.at(-1)!;
    expect(ember.programId).toBe(EMBER_PROGRAM);
    expect(hex(ember.data)).toBe(real.data);
    expect(ember.accounts.map((m) => m.pubkey)).toEqual(real.accounts);
    expect(ember.accounts.map((m) => m.isWritable)).toEqual(real.writable);
    expect(ember.accounts.map((m) => m.isSigner)).toEqual(real.signer);
  });

  it("creates the owner's USDC account first, paid by the owner", () => {
    const [usdc, phusd] = redeemToUsdc(real.holder);
    expect(usdc.programId).toBe(ATA_PROGRAM);
    expect(usdc.accounts[0]).toMatchObject({ pubkey: real.holder, isSigner: true });
    expect(usdc.accounts[1].pubkey).toBe(real.accounts[4]);
    expect(phusd.accounts[1].pubkey).toBe(real.accounts[5]);
  });

  it("redeems the whole balance when no amount is given", () => {
    expect(hex(redeemToUsdc(real.holder).at(-1)!.data)).toBe("b712469c946da12200");
  });
});

describe("every packed route satisfies the program's step whitelist", () => {
  const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
  const CASH_MINT = "CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH";
  const { ata } = { ata: (owner: string, mint: string, program: string) => PublicKey.findProgramAddressSync([new PublicKey(owner).toBytes(), new PublicKey(program).toBytes(), new PublicKey(mint).toBytes()], new PublicKey(ATA_PROGRAM))[0].toBase58() };

  for (const [direction, f] of [["sell", sell], ["buy", buy]] as const) {
    it(`${direction}: System steps are plain transfers, Token steps are SyncNative or CloseAccount to the vault`, () => {
      const built = assembleRoute({ direction, amount: 1_000_000n, vault: VAULT, payer: PAYER, pinned: PINNED }, f.instructions, f.quote);
      const steps = decodeRoute(built.bytes, built.accounts);
      for (const s of steps) {
        if (s.programId === SYSTEM_PROGRAM) {
          expect(s.data.length).toBe(12);
          expect(new DataView(s.data.buffer, s.data.byteOffset).getUint32(0, true)).toBe(2);
        } else if (s.programId === TOKEN_PROGRAM) {
          if (s.data[0] === 17) {
            expect(Array.from(s.data)).toEqual([17]);
            expect(s.metas.length).toBe(1);
          } else {
            expect(Array.from(s.data)).toEqual([9]);
            expect(s.metas.length).toBe(3);
            expect(s.metas[1].pubkey).toBe(VAULT);
            expect(s.metas[2].pubkey).toBe(VAULT);
          }
        }
      }
      const keys = built.accounts.map((a) => a.pubkey);
      expect(keys).not.toContain(ata(VAULT, CASH_MINT, TOKEN_2022));
      expect(keys).not.toContain(TOKEN_2022);
      expect(keys).not.toContain(CASH_MINT);
    });

    it(`${direction}: the vault's token accounts are created by top-level instructions, outside the route`, () => {
      const built = assembleRoute({ direction, amount: 1_000_000n, vault: VAULT, payer: PAYER, pinned: PINNED }, f.instructions, f.quote);
      expect(built.setup.every((s) => s.programId === ATA_PROGRAM)).toBe(true);
      expect(built.setup.length).toBe(2);
      expect(decodeRoute(built.bytes, built.accounts).some((s) => s.programId === ATA_PROGRAM)).toBe(false);
      expect(built.programs).not.toContain(ATA_PROGRAM);
    });
  }
});
