import { describe, expect, it } from 'vitest';
import {
  Cooldowns,
  DEFAULT_ALIASES,
  OutboundQueue,
  buildAliasIndex,
  parseCommand,
  validateCommandAliases,
  upgradeCommandAliases,
} from '@quantum-race/chat-commands';
import { chatText } from '@quantum-race/twitch-sdk';

describe('QR-012 chat command parsing', () => {
  it('understands only «!alias [n]» with ES/EN aliases', () => {
    expect(parseCommand('!reclamar 5')).toEqual({
      command: 'redeem',
      alias: 'reclamar',
      arg: 'count',
      count: 5,
    });
    expect(parseCommand('!CANJEAR')).toMatchObject({ command: 'redeem', count: null });
    expect(parseCommand('!redeem 3 Kappa')).toMatchObject({ command: 'redeem', count: 3 });
    expect(parseCommand('!cruz')).toMatchObject({ command: 'tails' });
    expect(parseCommand('!heads')).toMatchObject({ command: 'heads' });
    expect(parseCommand('hola !qp')).toBeNull(); // must start with the command
    expect(parseCommand('!unknown')).toBeNull();
    expect(parseCommand('!reclamar -5')).toMatchObject({ arg: 'invalid', count: null });
    expect(parseCommand('!reclamar 99999')).toMatchObject({ arg: 'count', count: 99999 }); // range is the caller's job
    expect(parseCommand('!reclamar 99999999')).toMatchObject({ arg: 'invalid' });
    expect(parseCommand('!reclamar 1.5')).toMatchObject({ arg: 'invalid', count: null });
    expect(parseCommand('!' + 'q'.repeat(600))).toBeNull();
  });

  it('refuses duplicated or invalid aliases', () => {
    expect(() => buildAliasIndex({ ...DEFAULT_ALIASES, qp: ['qp', 'tickets'] })).toThrow(/twice/);
    expect(() => buildAliasIndex({ ...DEFAULT_ALIASES, qp: ['q p'] })).toThrow(/invalid/);
  });

  it('validates custom aliases and reserves quiz answers', () => {
    const custom = validateCommandAliases({ ...DEFAULT_ALIASES, qp: ['!SALDO'] });
    expect(parseCommand('!saldo', buildAliasIndex(custom))?.command).toBe('qp');
    expect(parseCommand('!qp', buildAliasIndex(custom))).toBeNull();
    expect(() => validateCommandAliases({ ...DEFAULT_ALIASES, qp: ['a'] })).toThrow();
    expect(() => validateCommandAliases({ ...DEFAULT_ALIASES, qp: ['tickets'] })).toThrow();
  });

  it('upgrades legacy aliases without stealing custom commands', () => {
    const legacy = Object.fromEntries(
      Object.entries(DEFAULT_ALIASES).filter(([key]) => key !== 'raceJoin'),
    );
    const migrated = upgradeCommandAliases({ ...legacy, qp: ['carrera', 'race'] });
    expect(migrated.qp).toEqual(['carrera', 'race']);
    expect(migrated.raceJoin).toEqual(['quantumrace']);
    expect(parseCommand('!quantumrace', buildAliasIndex(migrated))?.command).toBe('raceJoin');
    expect(upgradeCommandAliases(legacy).raceJoin).toEqual(['carrera', 'race']);
    expect(parseCommand('!unirse')?.command).toBe('join');
    expect(parseCommand('!carrera')?.command).toBe('raceJoin');
  });

  it('cooldowns: per viewer for personal commands, shared for public ones, none for votes', () => {
    let now = 0;
    const c = new Cooldowns(() => now, 10_000, 30_000);
    expect(c.allow('1', 'qp')).toBe(true);
    expect(c.allow('1', 'qp')).toBe(false);
    expect(c.allow('2', 'qp')).toBe(true);
    expect(c.allow('1', 'ranking')).toBe(true);
    expect(c.allow('2', 'ranking')).toBe(false); // shared
    expect(c.allow('1', 'heads')).toBe(true);
    expect(c.allow('1', 'heads')).toBe(true);
    now = 10_000;
    expect(c.allow('1', 'qp')).toBe(true);
  });

  it('outbound queue stays under the Twitch rate and puts announcements first', () => {
    let now = 0;
    const q = new OutboundQueue(() => now, 3, 30_000, 4);
    for (let i = 0; i < 6; i++) q.push({ text: `r${i}`, priority: 'reply' }, 60_000);
    q.push({ text: 'A', priority: 'announce' }, 60_000);
    expect(q.length).toBe(4); // bounded: oldest replies dropped
    expect(q.next()?.text).toBe('A');
    q.next();
    q.next();
    expect(q.next()).toBeNull(); // 3 per window
    now = 30_001;
    expect(q.next()).not.toBeNull();
  });

  it('chat text is plain and bounded', () => {
    expect(chatText('hola\u0007 ‮mundo\n\n!')).toBe('hola mundo !');
    expect(chatText('x'.repeat(900))).toHaveLength(500);
  });
});

describe('QR-012 expired replies are dropped, not sent late', () => {
  it('drops a reply that waited longer than its lifetime', () => {
    let now = 0;
    const q = new OutboundQueue(() => now, 1, 30_000, 5);
    q.push({ text: 'a', priority: 'reply' }, 20_000);
    q.push({ text: 'b', priority: 'reply' }, 20_000);
    expect(q.next()?.text).toBe('a');
    now = 30_001;
    expect(q.next()).toBeNull();
    expect(q.dropped).toBe(1);
  });
});
