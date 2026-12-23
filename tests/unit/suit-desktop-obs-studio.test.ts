import { describe, expect, it } from 'vitest';
import enLocale from '../../apps/suit-desktop/src/locales/en.json';
import esLocale from '../../apps/suit-desktop/src/locales/es.json';
import {
  ALERT_PREVIEW_KINDS,
  BANNER_BOUNDS,
  clearVisibleAlertPreviewQueue,
  createAlertPreviewItem,
  createAlertPreviewQueue,
  createDefaultBannerConfig,
  dismissAlertPreviewState,
  enqueueAlertPreviewState,
  validateBannerDraft,
} from '../../apps/suit-desktop/src/components/obsStudioModels';

describe('SQP-024 OBS Banner Designer & Twitch Alerts Preview Studio models', () => {
  it('builds localized banner defaults from ES/EN locale catalogs and validates/sanitizes input', () => {
    const esDefault = createDefaultBannerConfig(esLocale.obsStudio.banner.defaults);
    const enDefault = createDefaultBannerConfig(enLocale.obsStudio.banner.defaults);
    expect(esDefault.tag).toBe('SORTEO MENSUAL');
    expect(enDefault.tag).toBe('MONTHLY GIVEAWAY');
    expect(enDefault.title).not.toBe(esDefault.title);

    expect(validateBannerDraft(esDefault)).toEqual({
      ok: true,
      config: esDefault,
    });
    expect(validateBannerDraft(enDefault)).toEqual({
      ok: true,
      config: enDefault,
    });

    const sanitized = validateBannerDraft({
      tag: '  EVENTO\nESPECIAL  ',
      title: 'Gran\tCarrera\r\nEstelar',
      subtitle: '  Participa   con !unirse  ',
      cta: '!unirse',
      tone: 'amber',
      visible: true,
    });
    expect(sanitized).toEqual({
      ok: true,
      config: {
        tag: 'EVENTO ESPECIAL',
        title: 'Gran Carrera Estelar',
        subtitle: 'Participa con !unirse',
        cta: '!unirse',
        tone: 'amber',
        visible: true,
      },
    });

    expect(validateBannerDraft({ ...esDefault, title: '   ' })).toMatchObject({
      ok: false,
      field: 'title',
      reason: 'required',
    });

    expect(
      validateBannerDraft({
        ...esDefault,
        tag: 'X'.repeat(BANNER_BOUNDS.tagMaxLen + 1),
      }),
    ).toMatchObject({ ok: false, field: 'tag', reason: 'tooLong' });

    expect(
      validateBannerDraft({
        ...esDefault,
        subtitle: 'S'.repeat(BANNER_BOUNDS.subtitleMaxLen + 1),
      }),
    ).toMatchObject({ ok: false, field: 'subtitle', reason: 'tooLong' });
  });

  it('deduplicates replayed alert IDs while visible, after dismissal, after clear, and after capacity eviction', () => {
    expect(ALERT_PREVIEW_KINDS).toEqual(['follow', 'sub', 'resub', 'gift_sub', 'bits', 'raid']);

    const a1 = createAlertPreviewItem('follow', 1);
    const a1Dup = createAlertPreviewItem('follow', 1);
    const a2 = createAlertPreviewItem('bits', 2);
    const a3 = createAlertPreviewItem('raid', 3);
    const a4 = createAlertPreviewItem('gift_sub', 4);

    // Visible queue cap = 3, bounded seenIds cap = 4
    let state = createAlertPreviewQueue([], 3, 4);
    state = enqueueAlertPreviewState(state, a1, 3, 4);
    // Replay while visible -> ignored
    state = enqueueAlertPreviewState(state, a1Dup, 3, 4);
    expect(state.items).toHaveLength(1);

    state = enqueueAlertPreviewState(state, a2, 3, 4);
    state = enqueueAlertPreviewState(state, a3, 3, 4);
    // Evicts a1 from visible items (cap 3), but a1 stays in seenIds (cap 4)
    state = enqueueAlertPreviewState(state, a4, 3, 4);
    expect(state.items.map((i) => i.id)).toEqual([a4.id, a3.id, a2.id]);
    expect(state.seenIds).toEqual([a1.id, a2.id, a3.id, a4.id]);

    // Replay of capacity-evicted a1 -> still rejected
    const afterEvictedReplay = enqueueAlertPreviewState(state, a1, 3, 4);
    expect(afterEvictedReplay.items.map((i) => i.id)).toEqual([a4.id, a3.id, a2.id]);

    // Dismiss a3 and replay a3 -> still rejected
    const afterDismiss = dismissAlertPreviewState(state, a3.id);
    expect(afterDismiss.items.map((i) => i.id)).toEqual([a4.id, a2.id]);
    const afterDismissedReplay = enqueueAlertPreviewState(afterDismiss, a3, 3, 4);
    expect(afterDismissedReplay.items.map((i) => i.id)).toEqual([a4.id, a2.id]);

    // Clear visible queue keeps seenIds intact so cleared alerts cannot replay
    const cleared = clearVisibleAlertPreviewQueue(afterDismiss);
    expect(cleared.items).toEqual([]);
    expect(enqueueAlertPreviewState(cleared, a4, 3, 4).items).toEqual([]);

    // Adding a 5th distinct ID enforces the bounded seenIds cap (4)
    const a5 = createAlertPreviewItem('sub', 5);
    const afterBounded = enqueueAlertPreviewState(cleared, a5, 3, 4);
    expect(afterBounded.seenIds).toHaveLength(4);
    expect(afterBounded.seenIds).toEqual([a2.id, a3.id, a4.id, a5.id]);
  });

  it('still rejects replays of a visible alert even after seenIds history rollover', () => {
    const alertA = createAlertPreviewItem('follow', 1);
    let state = createAlertPreviewQueue([alertA], 2, 3);

    // Enqueue and immediately dismiss 3 other alerts so alertA rolls out of seenIds (cap 3)
    // while remaining visible in items.
    for (let seq = 2; seq <= 4; seq += 1) {
      const other = createAlertPreviewItem('bits', seq);
      state = enqueueAlertPreviewState(state, other, 2, 3);
      state = dismissAlertPreviewState(state, other.id);
    }

    expect(state.items.map((i) => i.id)).toEqual([alertA.id]);
    expect(state.seenIds).not.toContain(alertA.id);

    // Replaying alertA while still visible must NOT produce a second visible copy.
    const replayed = enqueueAlertPreviewState(state, alertA, 2, 3);
    expect(replayed.items.map((i) => i.id)).toEqual([alertA.id]);
  });
});
