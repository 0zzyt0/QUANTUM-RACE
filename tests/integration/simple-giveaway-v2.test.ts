/**
 * QR-043 (owner spec v2): scheduled opening, manual close, OBS display modes,
 * saved designs, presets, history, calendar and the public JSON list.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activateProductionWallet,
  previewWalletTransition,
} from '../../apps/desktop/src/main/wallet-transition.js';
import { DEFAULT_ALIASES } from '@quantum-race/chat-commands';
import { describe, expect, it } from 'vitest';
import {
  DEMO_REF,
  getChatPublications,
  getCommitment,
  getOfficialResult,
  roundReleaseUnixMs,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import {
  getSeason,
  redeemTickets,
  recordWalletMovement,
  moveWalletParticipation,
} from '@quantum-race/ticket-engine';
import { recordQp, upsertViewer } from '@quantum-race/quantum-economy';
import { getActiveConfig, setSetting, type Db } from '@quantum-race/database';
import {
  BANNER_PRESETS,
  DEFAULT_BANNER_TEMPLATE,
  applyBannerPreset,
  bannerTemplateSchema,
} from '@quantum-race/shared';
import {
  autopilotStep,
  archiveCancelledGiveaway,
  cancelScheduled,
  isGiveawayLaunchPaused,
  latestSimpleSeasonId,
  setGiveawayLaunchPaused,
  bannerInput,
  bannerSchedule,
  busyGiveaway,
  calendar,
  chancePct,
  closeEntries,
  deleteTemplate,
  getSimple,
  history,
  listTemplates,
  openSimpleGiveaway,
  prizeSummary,
  roster,
  rosterJson,
  saveTemplate,
  updateBanner,
  type AutopilotDeps,
} from '../../apps/desktop/src/main/simple-giveaway';
import { memoryDb } from '../helpers/db.js';

const ROUND = 5_000_000n;
const RELEASE = Number(roundReleaseUnixMs(ROUND));
const DRAW = RELEASE - 1;
const CUTOFF = DRAW - 3_600_000;
const NOW = CUTOFF - 10 * 86_400_000;
const LATER = NOW + 2 * 86_400_000;

const vault: SeedVault = {
  seal: (s) => `test:${s.toString('hex')}`,
  unseal: (x) => Buffer.from(x.slice(5), 'hex'),
};
const PRIZE = { name: 'Aurora MR', description: 'Starter', value: '45 USD', instructions: '' };

function open(db: Db, opensAt = NOW) {
  return openSimpleGiveaway(
    db,
    vault,
    {
      name: 'Sorteo',
      prize: PRIZE,
      opensAt,
      cutoffAt: CUTOFF,
      drawAt: DRAW,
      template: {},
      image: null,
    },
    NOW,
  );
}

function entries(db: Db, seasonId: number, tickets: number[], at: number) {
  const config = getActiveConfig(db, at);
  tickets.forEach((n, i) => {
    const v = upsertViewer(
      db,
      {
        twitchUserId: String(500 + i),
        login: `pilot${i}`,
        displayName: `Pilot${i}`,
        isFollower: false,
      },
      at,
    );
    recordQp(db, {
      eventId: `q${i}`,
      userId: v.id,
      kind: 'giveaway',
      amount: n * 1000,
      source: 'demo',
      ruleVersion: 1,
      actor: 't',
      at,
    });
    redeemTickets(db, config, {
      eventId: `r${i}`,
      userId: v.id,
      seasonId,
      count: n,
      actor: 'chat',
      at,
    });
  });
}

const deps = (db: Db, clock: { t: number }): AutopilotDeps => ({
  run: async (work) => work(db),
  chatScope: () => null,
  publish: async () => ({ ok: false, reason: 'no_bot' }),
  vault,
  now: () => clock.t,
});

describe('QR-043 v2 — scheduled opening and closing entries', () => {
  it('a scheduled giveaway waits as DRAFT, blocks another, and opens itself at its time', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db, LATER);
    expect(getSeason(db, s.id).state).toBe('DRAFT');
    expect(getCommitment(db, s.id)).toBeNull();
    expect(busyGiveaway(db)?.id).toBe(s.id);
    expect(() => open(db)).toThrow(/already running/);
    expect(bannerInput(db, NOW)).toMatchObject({ phase: 'scheduled', opensAt: LATER });
    const clock = { t: LATER - 1 };
    await autopilotStep(deps(db, clock));
    expect(getSeason(db, s.id).state).toBe('DRAFT');
    clock.t = LATER + 10;
    await autopilotStep(deps(db, clock));
    expect(getSeason(db, s.id).state).toBe('OPEN');
    expect(getCommitment(db, s.id)).not.toBeNull();
    expect(getChatPublications(db, s.id)[0]).toMatchObject({ ref: DEMO_REF });
  });

  it('a scheduled opening missed entirely is reported, never opened after the cutoff', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db, LATER);
    const r = await autopilotStep(deps(db, { t: CUTOFF + 1 }));
    expect(r.note).toBe('opening_missed');
    expect(getSeason(db, s.id).state).toBe('DRAFT');
  });

  it('«Cerrar participaciones» is refused before the published time, then freezes the list', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    entries(db, s.id, [3, 1], NOW + 1000);
    await autopilotStep(deps(db, { t: NOW + 2000 })); // demo publication of the commitment
    expect(() => closeEntries(db, s.id, CUTOFF - 1)).toThrow(/closing time has not arrived/);
    closeEntries(db, s.id, CUTOFF);
    expect(getSeason(db, s.id).state).toBe('ENTRIES_LOCKED');
    expect(roster(db, s.id, CUTOFF)).toMatchObject({
      frozen: true,
      participants: 2,
      totalDrawTickets: '4',
    });
    expect(() => closeEntries(db, s.id, CUTOFF + 1)).toThrow(/ENTRIES_LOCKED/);
  });

  it('production: closing by hand needs the commitment registered in chat', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2], NOW + 1000);
    expect(() => closeEntries(db, s.id, CUTOFF)).toThrow(/not published/);
    expect(getSeason(db, s.id).state).toBe('OPEN');
  });

  it('the prize text frozen in the season combines name, description and value', async () => {
    expect(prizeSummary(PRIZE)).toBe('Aurora MR — Starter (45 USD)');
    const { db } = await memoryDb('demo');
    const s = open(db);
    expect(getSeason(db, s.id).prizeSummary).toBe('Aurora MR — Starter (45 USD)');
    expect(bannerInput(db, NOW)).toMatchObject({
      prize: 'Aurora MR',
      description: 'Starter',
      value: '45 USD',
    });
  });
});

describe('QR-043 v2 — OBS display modes (presentation only)', () => {
  const base = { bannerVisible: true, shownAt: 1_000_000 };
  it('exposes only the two active wallet entry aliases to OBS', async () => {
    const { db } = await memoryDb('demo');
    open(db);
    expect(bannerInput(db, NOW)?.entryCommands).toEqual({
      reserve: 'participar',
      release: 'retirar',
    });
    setSetting(
      db,
      'chat_command_aliases_v1',
      { ...DEFAULT_ALIASES, reserve: ['entrar', 'reservar'], release: ['salir'] },
      NOW + 1,
    );
    expect(bannerInput(db, NOW + 1)?.entryCommands).toEqual({
      reserve: 'entrar',
      release: 'salir',
    });
    const legacy = await memoryDb('production');
    open(legacy.db);
    expect(bannerInput(legacy.db, NOW)?.entryCommands).toBeUndefined();
  });

  it('permanent, temporary and periodic', () => {
    const perm = {
      ...base,
      display: { mode: 'permanent' as const, seconds: 20, everyMinutes: 15 },
    };
    expect(bannerSchedule(perm, 9e9).showing).toBe(true);
    const temp = {
      ...base,
      display: { mode: 'temporary' as const, seconds: 20, everyMinutes: 15 },
    };
    expect(bannerSchedule(temp, 1_000_000 + 19_999)).toEqual({
      showing: true,
      nextChangeAt: 1_020_000,
    });
    expect(bannerSchedule(temp, 1_020_000).showing).toBe(false);
    const per = { ...base, display: { mode: 'periodic' as const, seconds: 20, everyMinutes: 15 } };
    expect(bannerSchedule(per, 1_000_000 + 10_000).showing).toBe(true);
    expect(bannerSchedule(per, 1_000_000 + 60_000)).toEqual({
      showing: false,
      nextChangeAt: 1_900_000,
    });
    expect(bannerSchedule(per, 1_900_000 + 5_000).showing).toBe(true);
    expect(bannerSchedule({ ...per, bannerVisible: false }, 1_000_000).showing).toBe(false);
  });

  it('display changes are stored, audited and drive the OBS visibility', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    updateBanner(db, s.id, { display: { mode: 'temporary', seconds: 30 } }, NOW + 5);
    expect(getSimple(db, s.id)?.display).toEqual({
      mode: 'temporary',
      seconds: 30,
      everyMinutes: 15,
    });
    expect(bannerInput(db, NOW + 10)?.visible).toBe(true);
    expect(bannerInput(db, NOW + 31_000)?.visible).toBe(false);
    updateBanner(db, s.id, { visible: true }, NOW + 60_000); // «Mostrar» again
    expect(bannerInput(db, NOW + 61_000)?.visible).toBe(true);
  });
});

describe('QR-043 v2 — designs', () => {
  it('v1 templates still parse; every preset is valid; presets keep the headline', () => {
    const v1 = { ...DEFAULT_BANNER_TEMPLATE, showTotals: true, headline: 'Mi sorteo' };
    expect(bannerTemplateSchema.parse({ layout: 'clean', headline: 'x' })).toMatchObject({
      layout: 'clean',
      font: 'orbitron',
      showLogo: true,
    });
    for (const p of BANNER_PRESETS) {
      const t = applyBannerPreset(v1, p);
      expect(bannerTemplateSchema.parse(t)).toEqual(t);
      expect(t.headline).toBe('Mi sorteo');
    }
    expect(() => bannerTemplateSchema.parse({ customFont: 'x";background:url(evil)' })).toThrow();
    expect(() => bannerTemplateSchema.parse({ textColor: 'red' })).toThrow();
    expect(() => bannerTemplateSchema.parse({ unknown: 1 })).toThrow();
  });

  it('saved designs: save, overwrite, duplicate, delete; bad entries are skipped', async () => {
    const { db } = await memoryDb('demo');
    let list = saveTemplate(
      db,
      { name: 'Oro', template: applyBannerPreset(DEFAULT_BANNER_TEMPLATE, 'gold') },
      NOW,
    );
    expect(list).toHaveLength(1);
    const id = list[0]!.id;
    list = saveTemplate(
      db,
      { id, name: 'Oro', template: { ...list[0]!.template, titleSize: 90 } },
      NOW + 1,
    );
    expect(list).toHaveLength(1);
    expect(list[0]!.template.titleSize).toBe(90);
    list = saveTemplate(db, { name: 'Oro (2)', template: list[0]!.template }, NOW + 2);
    expect(list.map((x) => x.name)).toEqual(['Oro', 'Oro (2)']);
    expect(() =>
      saveTemplate(
        db,
        { id: '00000000-0000-4000-8000-000000000000', name: 'x', template: {} },
        NOW,
      ),
    ).toThrow(/not found/);
    list = deleteTemplate(db, id, NOW + 3);
    expect(list.map((x) => x.name)).toEqual(['Oro (2)']);
    setSetting(
      db,
      'giveaway.templates',
      [...list, { id: 'bad', name: 'bad', template: { textColor: 'red' }, savedAt: 0 }],
      NOW,
    );
    expect(listTemplates(db)).toHaveLength(1);
  });
});

describe('QR-043 v2 — lists, history and calendar', () => {
  it('public JSON list: integer-exact chances that sum to ~100 %, one-ticket holders included', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    entries(db, s.id, [32, 26, 18, 12, 8, 3, 1], NOW + 1000);
    const r = roster(db, s.id, NOW + 2000);
    const j = rosterJson(db, r);
    expect(j.totalDrawTickets).toBe('100');
    expect(j.rows.map((x) => x.chance)).toEqual([
      '32.00',
      '26.00',
      '18.00',
      '12.00',
      '8.00',
      '3.00',
      '1.00',
    ]);
    expect(JSON.stringify(j)).not.toMatch(/userId|twitchUserId|"5\d\d"|qp/i);
    expect(chancePct(1, '3')).toBe('33.33');
    expect(chancePct(0, '0')).toBe('0.00');
  });

  it('history and calendar list giveaways with their dates; nothing is copied into a new one', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    entries(db, s.id, [5], NOW + 1000);
    const h = history(db, NOW + 2000);
    expect(h[0]).toMatchObject({
      seasonId: s.id,
      prize: 'Aurora MR',
      phase: 'open',
      participants: 1,
      totalTickets: '5',
      winner: null,
    });
    const ev = calendar(db, NOW - 1, DRAW + 1);
    expect(ev.map((e) => e.kind)).toEqual(['opening', 'cutoff', 'draw']);
    expect(calendar(db, DRAW + 10, DRAW + 20)).toEqual([]);
  });
});

describe('QR-043 review fixes (S2, S4, S5, S6)', () => {
  it('S4: opening is atomic — a failed commitment leaves no season, metadata or carry-over', async () => {
    const { db } = await memoryDb('demo');
    const broken: SeedVault = {
      seal: () => {
        throw new Error('vault down');
      },
      unseal: () => Buffer.alloc(0),
    };
    expect(() =>
      openSimpleGiveaway(
        db,
        broken,
        {
          name: 'X',
          prize: PRIZE,
          opensAt: NOW,
          cutoffAt: CUTOFF,
          drawAt: DRAW,
          template: {},
          image: null,
        },
        NOW,
      ),
    ).toThrow(/vault down/);
    const n = (
      db.$client.prepare('SELECT COUNT(*) AS n FROM giveaway_seasons').get() as { n: number }
    ).n;
    expect(n).toBe(0);
    expect(busyGiveaway(db)).toBeNull();
    expect(open(db).state).toBe('OPEN'); // and a clean retry works
  });

  it('S5: official draws require the permanent wallet and DEMO rehearsals remain available', async () => {
    const { assertOfficialDrawAllowed, OFFICIAL_DRAWS_ENABLED, assertGiveawayTarget } =
      await import('../../apps/desktop/src/main/services');
    expect(OFFICIAL_DRAWS_ENABLED).toBe(true);
    const prod = await memoryDb('production');
    expect(() => assertOfficialDrawAllowed(prod.db, 1, { channelId: '42', at: 0 })).toThrow(
      /permanent wallet/,
    );
    expect(() =>
      assertGiveawayTarget(prod.db, 'giveaway.openSimple', { mode: 'production' }, NOW, '42'),
    ).toThrow('permanent wallet');
    const demo = await memoryDb('demo');
    expect(() => assertOfficialDrawAllowed(demo.db, 1, { channelId: null, at: 0 })).not.toThrow();
  });

  it('holds a legacy production draft without posting, permits cancellation and blocks replacement', async () => {
    const svc = await import('../../apps/desktop/src/main/services');
    const { db } = await memoryDb('production');
    const s = open(db, LATER);
    const target = { mode: 'production', seasonId: s.id, opensAt: LATER };
    for (const method of ['giveaway.reschedule', 'season.createMonthly', 'season.open']) {
      expect(() => svc.assertGiveawayTarget(db, method, target, NOW, null)).toThrow(
        'permanent wallet',
      );
    }
    let posted = false;
    await autopilotStep({
      ...deps(db, { t: LATER + 1 }),
      chatScope: () => 'scope',
      publish: async () => {
        posted = true;
        throw new Error('unexpected post');
      },
    });
    expect(posted).toBe(false);
    expect(getSeason(db, s.id).state).toBe('DRAFT');
    expect(getCommitment(db, s.id)).toBeNull();
    svc.assertGiveawayTarget(db, 'giveaway.cancelScheduled', target, LATER + 2, null);
    cancelScheduled(db, s.id, 'retire legacy draft', LATER + 2);
    expect(getSeason(db, s.id).state).toBe('CANCELLED');
  });

  it('S6: the frozen list keeps season tickets and the committed cap next to the draw weights', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    entries(db, s.id, [7, 2], NOW + 1000);
    await autopilotStep(deps(db, { t: NOW + 2000 }));
    closeEntries(db, s.id, CUTOFF);
    const r = roster(db, s.id, CUTOFF + 1);
    expect(r).toMatchObject({ frozen: true, cap: null, totalDrawTickets: '9' });
    expect(r.rows.map((x) => [x.login, x.tickets, x.drawTickets])).toEqual([
      ['pilot0', 7, 7],
      ['pilot1', 2, 2],
    ]);
  });

  it('S2: a production publication cannot predate its record nor reuse the other message', async () => {
    const {
      recordChatPublication,
      commitmentChatText,
      getCommitment: gc,
    } = await import('@quantum-race/giveaway-engine');
    const { db } = await memoryDb('production');
    const s = open(db);
    const c = gc(db, s.id)!;
    const text = commitmentChatText(c);
    expect(text).toContain(c.manifestHash);
    expect(() =>
      recordChatPublication(db, {
        seasonId: s.id,
        kind: 'chat_commitment',
        ref: 'twitch-chat:42:abcdef12',
        text,
        actor: 'system',
        at: c.createdAt - 1,
      }),
    ).toThrow(/before the published record/);
  });
});

describe('owner 2026-12-08: no «Transparencia» — failures surface on the panel', () => {
  it('a missed scheduled opening shows the cancel button and cancels without losing tickets', async () => {
    const svc = await import('../../apps/desktop/src/main/services');
    const { db } = await memoryDb('production');
    const s = open(db, LATER); // scheduled, never opened
    expect(svc.giveawayStatus(db, LATER - 1, s.id).failure).toBeNull();
    const late = CUTOFF - 1;
    expect(svc.giveawayStatus(db, late, s.id).failure).toBe('opening_missed');
    const st = svc.giveawayOps.cancelForFailure(db, vault, s.id, 'app closed', late);
    expect(st.season!.state).toBe('CANCELLED');
  });

  it('open past the cutoff without the chat commitment → public cancellation, seed revealed', async () => {
    const svc = await import('../../apps/desktop/src/main/services');
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2], NOW + 1000);
    expect(svc.giveawayStatus(db, CUTOFF - 1, s.id).failure).toBeNull();
    expect(svc.giveawayStatus(db, CUTOFF, s.id).failure).toBe('publication_missed');
    const st = svc.giveawayOps.cancelForFailure(db, vault, s.id, 'bot was down', CUTOFF + 1);
    expect(st.season!.state).toBe('CANCELLED');
    expect(st.lastCancellation).toMatchObject({ reason: 'publication_missed' });
  });

  it('both posts can be valid but cannot authorize a legacy production draw', async () => {
    const { assertChatRecord } = await import('@quantum-race/giveaway-engine');
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2], NOW + 1000);
    expect(() => assertChatRecord(db, s.id)).toThrow(/commitment and snapshot|both chat/);
    const clock = { t: NOW + 2000 };
    let n = 0;
    const d: AutopilotDeps = {
      ...deps(db, clock),
      chatScope: () => 'bot-scope',
      publish: async (_text, intent) =>
        intent.stillValid(db)
          ? { ok: true, ref: `twitch-chat:42:message-${++n}`, at: clock.t }
          : { ok: false, reason: 'stale' },
    };
    await autopilotStep(d);
    clock.t = CUTOFF + 1000;
    await autopilotStep(d);
    expect(getSeason(db, s.id).state).toBe('DRAW_COMMITTED');
    expect(assertChatRecord(db, s.id).commitment.ref).toBe('twitch-chat:42:message-1');
    const { assertOfficialDrawAllowed } = await import('../../apps/desktop/src/main/services');
    expect(() => assertOfficialDrawAllowed(db, s.id, { channelId: '42', at: RELEASE })).toThrow(
      'permanent wallet',
    );
  });

  it('QR-048 (J1): wrong channel, replayed message, altered text and clock rollback are refused', async () => {
    const { assertChatRecord } = await import('@quantum-race/giveaway-engine');
    const run = async (channels: [string, string]) => {
      const { db } = await memoryDb('production');
      const s = open(db);
      entries(db, s.id, [2], NOW + 1000);
      const clock = { t: NOW + 2000 };
      let n = 0;
      const d: AutopilotDeps = {
        ...deps(db, clock),
        chatScope: () => 'bot-scope',
        publish: async (_text, intent) =>
          intent.stillValid(db)
            ? { ok: true, ref: `twitch-chat:${channels[n]}:message-${++n}`, at: clock.t }
            : { ok: false, reason: 'stale' },
      };
      await autopilotStep(d);
      clock.t = CUTOFF + 1000;
      // The commitment step refuses mixed evidence (fail closed).
      await autopilotStep(d).catch(() => undefined);
      return { db, s };
    };
    // Two different channels: never one draw's evidence.
    const mixed = await run(['42', '43']);
    expect(() => assertChatRecord(mixed.db, mixed.s.id)).toThrow(/same channel/);
    expect(getSeason(mixed.db, mixed.s.id).state).toBe('ENTRIES_LOCKED');

    const { db, s } = await run(['42', '42']);
    expect(getSeason(db, s.id).state).toBe('DRAW_COMMITTED');
    // The connected broadcaster must be the channel the posts are in.
    expect(assertChatRecord(db, s.id, { channelId: '42', at: CUTOFF + 2000 }).snapshot.ref).toBe(
      'twitch-chat:42:message-2',
    );
    expect(() => assertChatRecord(db, s.id, { channelId: '99' })).toThrow(/broadcaster/);
    expect(() => assertChatRecord(db, s.id, { channelId: null })).toThrow(/broadcaster/);
    // Clock rollback: "now" before the recorded posts.
    expect(() => assertChatRecord(db, s.id, { at: CUTOFF })).toThrow(/clock is behind/);
    // A message id already used as another draw's evidence.
    db.$client
      .prepare(
        "INSERT INTO giveaway_publications (draw_id, kind, url, recorded_at, actor) VALUES ('qr-2023-01-s9', 'chat_commitment', 'twitch-chat:42:message-1', 1, 'system')",
      )
      .run();
    expect(() => assertChatRecord(db, s.id)).toThrow(/another draw/);
  });

  it('QR-048 (J1): a second, different text recorded for the same post is refused', async () => {
    const { assertChatRecord } = await import('@quantum-race/giveaway-engine');
    const { writeAudit } = await import('@quantum-race/database');
    const { db } = await memoryDb('production');
    const s = open(db);
    entries(db, s.id, [2], NOW + 1000);
    const clock = { t: NOW + 2000 };
    let n = 0;
    const d: AutopilotDeps = {
      ...deps(db, clock),
      chatScope: () => 'bot-scope',
      publish: async (_text, intent) =>
        intent.stillValid(db)
          ? { ok: true, ref: `twitch-chat:42:message-${++n}`, at: clock.t }
          : { ok: false, reason: 'stale' },
    };
    await autopilotStep(d);
    clock.t = CUTOFF + 1000;
    await autopilotStep(d);
    expect(assertChatRecord(db, s.id).commitment.ref).toBe('twitch-chat:42:message-1');
    const c = getCommitment(db, s.id)!;
    writeAudit(db, {
      action: 'draw.published_chat',
      actor: 'system',
      targetType: 'season',
      targetId: String(s.id),
      payload: { drawId: c.drawId, kind: 'chat_commitment', ref: 'x', text: 'other text' },
      at: CUTOFF + 3000,
    });
    expect(() => assertChatRecord(db, s.id)).toThrow(/posted text does not match/);
  });

  it('QR-051 (K1): the production gate re-checks channel and clock after the beacon fetch', async () => {
    const svc = await import('../../apps/desktop/src/main/services');
    const { default: beacons } = await import('../fixtures/quicknet-beacons.json');
    const real = beacons.rounds.find((r) => BigInt(r.round) === ROUND)!;
    const ready = async () => {
      const { db } = await memoryDb('production');
      const dir = mkdtempSync(join(tmpdir(), 'wallet-official-'));
      try {
        const p = previewWalletTransition(db, NOW - 2);
        if (p.state !== 'ready') throw new Error(p.state);
        await activateProductionWallet(db, dir, p.digest, () => NOW - 2);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      const s = open(db);
      [2, 1].forEach((count, i) => {
        const userId = upsertViewer(
          db,
          { twitchUserId: String(500 + i), login: 'pilot' + i, displayName: 'Pilot' + i },
          NOW,
        ).id;
        const base = { userId, actor: 'owner', at: NOW + 1000 };
        recordWalletMovement(db, {
          ...base,
          eventId: 'credit-' + i,
          amount: count,
          source: 'admin_adjustment',
        });
        moveWalletParticipation(db, {
          ...base,
          eventId: 'reserve-' + i,
          seasonId: s.id,
          count,
          direction: 'reserve',
        });
      });
      const clock = { t: NOW + 2000 };
      let n = 0;
      const d: AutopilotDeps = {
        ...deps(db, clock),
        chatScope: () => 'bot-scope',
        publish: async (_text, intent) =>
          intent.stillValid(db)
            ? { ok: true, ref: `twitch-chat:42:message-${++n}`, at: clock.t }
            : { ok: false, reason: 'stale' },
      };
      await autopilotStep(d);
      clock.t = CUTOFF + 1000;
      await autopilotStep(d);
      expect(getSeason(db, s.id).state).toBe('DRAW_COMMITTED');
      return { db, id: s.id };
    };
    const fetchThen = (during: () => void) => async () => {
      during();
      return {
        ok: true,
        json: async () => ({
          round: real.round,
          randomness: real.randomness,
          signature: real.signature,
        }),
      };
    };
    const AFTER_RELEASE = RELEASE + 5_000;
    // 1. No connected broadcaster means no network request.
    {
      const { db, id } = await ready();
      let attempted = false;
      await expect(
        svc.giveawayOps.finalize(
          db,
          vault,
          id,
          () => AFTER_RELEASE,
          () => null,
          fetchThen(() => {
            attempted = true;
          }),
        ),
      ).rejects.toThrow('missing broadcaster');
      expect(attempted).toBe(false);
      expect(getOfficialResult(db, id)).toBeNull();
    }
    // 2. Broadcaster disconnected (or another channel) while the beacon was fetched.
    {
      const { db, id } = await ready();
      let channel: string | null = '42';
      await expect(
        svc.giveawayOps.finalize(
          db,
          vault,
          id,
          () => AFTER_RELEASE,
          () => channel,
          fetchThen(() => (channel = '99')),
        ),
      ).rejects.toThrow(/broadcaster/);
      expect(getSeason(db, id).state).toBe('DRAW_COMMITTED'); // nothing stored
    }
    // 3. The PC clock went back behind the posts during the fetch.
    {
      const { db, id } = await ready();
      const clock = { t: AFTER_RELEASE };
      await expect(
        svc.giveawayOps.finalize(
          db,
          vault,
          id,
          () => clock.t,
          () => '42',
          fetchThen(() => (clock.t = CUTOFF)),
        ),
      ).rejects.toThrow(/clock is behind/);
      expect(getSeason(db, id).state).toBe('DRAW_COMMITTED');
    }
    // A replacement connection may still have the very same channel ID.
    const { pinDrawChannel } = await import('../../apps/desktop/src/main/draw-guards');
    for (const change of ['session', 'database']) {
      const { db, id } = await ready();
      let database: object = db;
      let scope = '42#1';
      const pin = () => pinDrawChannel(() => ({ database, scope, channel: '42' }));
      await expect(
        svc.giveawayOps.finalize(
          db,
          vault,
          id,
          () => AFTER_RELEASE,
          pin(),
          fetchThen(() => {
            if (change === 'session') scope = '42#2';
            else database = {};
          }),
        ),
      ).rejects.toThrow('draw connection changed');
      expect(getSeason(db, id).state).toBe('DRAW_COMMITTED');
      expect(getOfficialResult(db, id)).toBeNull();
      // Only a new request with the current authorization may retry this round.
      database = db;
      const retry = await svc.giveawayOps.finalize(
        db,
        vault,
        id,
        () => AFTER_RELEASE,
        pin(),
        fetchThen(() => undefined),
      );
      expect(retry.result).not.toBeNull();
    }
    // 4. Positive control: same channel, sane clock → finalized once.
    {
      const { db, id } = await ready();
      const st = await svc.giveawayOps.finalize(
        db,
        vault,
        id,
        () => AFTER_RELEASE,
        () => '42',
        fetchThen(() => undefined),
      );
      expect(st.result).not.toBeNull();
      expect(getSeason(db, id).state).toBe('DRAW_FINALIZED');
    }
  });

  it('S3: a message prepared for one draw is never sent once that draw is no longer current', async () => {
    const { db } = await memoryDb('production');
    const s = open(db);
    const clock = { t: NOW + 2000 };
    const sent: string[] = [];
    await autopilotStep({
      ...deps(db, clock),
      chatScope: () => 'bot-scope',
      publish: async (text, intent) => {
        // The owner cancels between preparation and dispatch.
        db.$client
          .prepare("UPDATE giveaway_seasons SET state = 'CANCELLED' WHERE id = ?")
          .run(s.id);
        if (!intent.stillValid(db)) return { ok: false, reason: 'stale' };
        sent.push(text);
        return { ok: true, ref: 'twitch-chat:42:message-1', at: clock.t };
      },
    });
    expect(sent).toEqual([]);
    expect(getChatPublications(db, s.id)).toEqual([]);
  });
});

describe('QR-065 administrative controls', () => {
  it('persists launch pause and resume without changing the published entry window', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db);
    setGiveawayLaunchPaused(db, s.id, true, 'maintenance', NOW + 1);
    setGiveawayLaunchPaused(db, s.id, true, 'repeat request', NOW + 2);
    expect(isGiveawayLaunchPaused(db, s.id)).toBe(true);
    expect(getSeason(db, s.id)).toMatchObject({ state: 'OPEN', closesAt: CUTOFF });
    setGiveawayLaunchPaused(db, s.id, false, 'maintenance complete', NOW + 3);
    expect(isGiveawayLaunchPaused(db, s.id)).toBe(false);
  });

  it('archives only cancelled giveaways, keeping the underlying season', async () => {
    const { db } = await memoryDb('demo');
    const s = open(db, LATER);
    expect(() => archiveCancelledGiveaway(db, s.id, 'cleanup', NOW + 1)).toThrow();
    cancelScheduled(db, s.id, 'cancel scheduled', NOW + 2);
    archiveCancelledGiveaway(db, s.id, 'cleanup', NOW + 3);
    archiveCancelledGiveaway(db, s.id, 'repeat cleanup', NOW + 4);
    expect(latestSimpleSeasonId(db)).toBeNull();
    expect(history(db, NOW + 5)).toEqual([]);
    expect(getSeason(db, s.id).state).toBe('CANCELLED');
  });
});
