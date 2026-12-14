import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  EmptyState,
  SegmentedControl,
  StatusBadge,
  SuitButton,
  SuitModal,
  SuitPanel,
  TelemetryStat,
  ViewTransition,
  computeBootProgress,
  formatMadridClock,
  formatTelemetryNumber,
} from './index';

describe('SQP-010 suit-ui telemetry helpers', () => {
  it('formats numbers per locale and falls back to an em-dash for non-finite values', () => {
    expect(formatTelemetryNumber(null, 'es')).toBe('—');
    expect(formatTelemetryNumber(undefined, 'en')).toBe('—');
    expect(formatTelemetryNumber(Number.NaN, 'es')).toBe('—');
    expect(formatTelemetryNumber(0, 'es')).toBe('0');
    expect(formatTelemetryNumber(63800, 'en')).toBe('63,800');
    expect(formatTelemetryNumber(63800, 'es')).toMatch(/63[.\s\u00a0]?800/);
  });

  it('formats Europe/Madrid local clock across winter (CET) and summer (CEST)', () => {
    // 2026-12-14T16:30:45Z -> 17:30:45 in Madrid (UTC+1)
    const winter = new Date('2026-12-14T16:30:45.000Z');
    expect(formatMadridClock(winter, 'es')).toBe('17:30:45');
    expect(formatMadridClock(winter, 'en')).toBe('17:30:45');

    // 2026-07-14T16:30:45Z -> 18:30:45 in Madrid (UTC+2)
    const summer = new Date('2026-07-14T16:30:45.000Z');
    expect(formatMadridClock(summer, 'es')).toBe('18:30:45');
  });

  it('computes deterministic boot progress without overshooting before ready', () => {
    expect(computeBootProgress(1, 3, 'opening')).toBe(30);
    expect(computeBootProgress(2, 3, 'opening')).toBe(60);
    expect(computeBootProgress(3, 3, 'opening')).toBe(90);
    expect(computeBootProgress(10, 3, 'opening')).toBe(90);
    expect(computeBootProgress(2, 3, 'ready')).toBe(100);
    expect(computeBootProgress(1, 3, 'error')).toBe(67);
    expect(computeBootProgress(0, 0, 'opening')).toBe(0);
  });
});

describe('SQP-010 suit-ui React primitives', () => {
  it('renders SuitPanel with subsystem code, tone and actions', () => {
    const html = renderToStaticMarkup(
      createElement(SuitPanel, {
        title: 'Economía global',
        code: 'ECON-02',
        tone: 'amber',
        actions: createElement(StatusBadge, {
          status: 'online',
          showLed: true,
          children: 'LIVE',
        }),
        children: createElement(TelemetryStat, {
          label: 'Quantum Credits',
          value: 12500,
          locale: 'en',
          unit: 'QC',
        }),
      }),
    );
    expect(html).toContain('suit-panel suit-tone-amber');
    expect(html).toContain('ECON-02');
    expect(html).toContain('Economía global');
    expect(html).toContain('12,500 QC');
    expect(html).toContain('suit-led-online');
  });

  it('renders SegmentedControl with proper radiogroup ARIA attributes', () => {
    const html = renderToStaticMarkup(
      createElement(SegmentedControl<'bottom' | 'left'>, {
        value: 'left',
        ariaLabel: 'Dock position',
        onChange: () => undefined,
        options: [
          { value: 'bottom', label: 'Bottom' },
          { value: 'left', label: 'Left' },
        ],
      }),
    );
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-checked="false"');
  });

  it('renders EmptyState, ViewTransition, SuitButton and open/closed SuitModal', () => {
    const closedModal = renderToStaticMarkup(
      createElement(SuitModal, {
        open: false,
        title: 'Confirm',
        onClose: () => undefined,
        children: 'Hidden',
      }),
    );
    expect(closedModal).toBe('');

    const openHtml = renderToStaticMarkup(
      createElement(ViewTransition, {
        viewKey: 'home',
        children: [
          createElement(EmptyState, {
            key: 'empty',
            title: 'Standby',
            description: 'Waiting for backend module',
            meta: 'SQP-010',
          }),
          createElement(SuitModal, {
            key: 'modal',
            open: true,
            title: 'Confirm action',
            code: 'SYS',
            onClose: () => undefined,
            footer: createElement(SuitButton, { variant: 'primary', children: 'Proceed' }),
            children: 'Ready',
          }),
        ],
      }),
    );
    expect(openHtml).toContain('suit-view-transition');
    expect(openHtml).toContain('suit-standby');
    expect(openHtml).toContain('role="dialog"');
    expect(openHtml).toContain('aria-modal="true"');
    expect(openHtml).toContain('suit-btn-primary');
  });
});
