import { describe, expect, it } from 'vitest';
import {
  ALERT_PREVIEW_KINDS,
  BANNER_BOUNDS,
  DEFAULT_BANNER_CONFIG,
  createAlertPreviewItem,
  dismissAlertPreview,
  enqueueAlertPreview,
  validateBannerDraft,
} from '../../apps/suit-desktop/src/components/obsStudioModels';

describe('SQP-023 OBS Banner Designer & Twitch Alerts Preview Studio models', () => {
  it('validates banner fields, strips control chars, and enforces length/required bounds', () => {
    expect(validateBannerDraft(DEFAULT_BANNER_CONFIG)).toEqual({
      ok: true,
      config: DEFAULT_BANNER_CONFIG,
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

    expect(validateBannerDraft({ ...DEFAULT_BANNER_CONFIG, title: '   ' })).toMatchObject({
      ok: false,
      field: 'title',
      reason: 'required',
    });

    expect(
      validateBannerDraft({
        ...DEFAULT_BANNER_CONFIG,
        tag: 'X'.repeat(BANNER_BOUNDS.tagMaxLen + 1),
      }),
    ).toMatchObject({ ok: false, field: 'tag', reason: 'tooLong' });

    expect(
      validateBannerDraft({
        ...DEFAULT_BANNER_CONFIG,
        subtitle: 'S'.repeat(BANNER_BOUNDS.subtitleMaxLen + 1),
      }),
    ).toMatchObject({ ok: false, field: 'subtitle', reason: 'tooLong' });
  });

  it('generates deterministic alerts, deduplicates by event ID, and caps/dismisses queue cleanly', () => {
    expect(ALERT_PREVIEW_KINDS).toEqual(['follow', 'sub', 'gift_sub', 'bits', 'raid']);

    const a1 = createAlertPreviewItem('follow', 1);
    const a1Dup = createAlertPreviewItem('follow', 1);
    const a2 = createAlertPreviewItem('bits', 2);
    const a3 = createAlertPreviewItem('raid', 3);
    const a4 = createAlertPreviewItem('gift_sub', 4);

    let queue = enqueueAlertPreview([], a1, 3);
    queue = enqueueAlertPreview(queue, a1Dup, 3);
    expect(queue).toHaveLength(1);

    queue = enqueueAlertPreview(queue, a2, 3);
    queue = enqueueAlertPreview(queue, a3, 3);
    queue = enqueueAlertPreview(queue, a4, 3);
    expect(queue.map((i) => i.id)).toEqual([a4.id, a3.id, a2.id]);

    const afterDismiss = dismissAlertPreview(queue, a3.id);
    expect(afterDismiss.map((i) => i.id)).toEqual([a4.id, a2.id]);
  });
});
