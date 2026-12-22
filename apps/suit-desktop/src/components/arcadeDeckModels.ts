export type ArcadeDeckRoute = 'race' | 'coin' | 'quiz' | 'mining' | 'datahack';
export type ArcadeDeckMode = 'live' | 'rehearsal';
export type ArcadeDeckTone = 'violet' | 'amber' | 'cyan' | 'emerald';

export interface ArcadeDeckCardSpec {
  route: ArcadeDeckRoute;
  code: string;
  mode: ArcadeDeckMode;
  tone: ArcadeDeckTone;
  commands: readonly string[];
  titleKey: string;
  descKey: string;
}

/**
 * Authoritative quick-launch mission deck for SUIT Home (`SQP-042`).
 * Distinguishes live Rust-wired consoles (`race`, `coin`, `quiz`) from
 * rehearsal-only consoles (`mining`, `datahack`) so operators never confuse
 * preview surfaces with live payout engines.
 */
export const ARCADE_DECK_CARDS: readonly ArcadeDeckCardSpec[] = [
  {
    route: 'race',
    code: 'RACE-3D',
    mode: 'live',
    tone: 'violet',
    commands: ['!unirse', '!turbo'],
    titleKey: 'nav.race',
    descKey: 'home.deck.raceDesc',
  },
  {
    route: 'coin',
    code: 'COIN-3D',
    mode: 'live',
    tone: 'amber',
    commands: ['!cara', '!cruz'],
    titleKey: 'nav.coin',
    descKey: 'home.deck.coinDesc',
  },
  {
    route: 'quiz',
    code: 'QUIZ-SC',
    mode: 'live',
    tone: 'cyan',
    commands: ['!unirse', '!A', '!B', '!C', '!D'],
    titleKey: 'nav.quiz',
    descKey: 'home.deck.quizDesc',
  },
  {
    route: 'mining',
    code: 'MINE-06',
    mode: 'rehearsal',
    tone: 'emerald',
    commands: ['!unirse', '!1…!6'],
    titleKey: 'nav.mining',
    descKey: 'home.deck.miningDesc',
  },
  {
    route: 'datahack',
    code: 'HACK-01',
    mode: 'rehearsal',
    tone: 'violet',
    commands: ['!unirse', '!hack', '!letra'],
    titleKey: 'nav.datahack',
    descKey: 'home.deck.datahackDesc',
  },
] as const;

export interface ArcadeCardStatus {
  badge: 'online' | 'standby' | 'info';
  labelKey: string;
  pulse: boolean;
}

/** Derives card readiness strictly from engine wiring (`live` vs `rehearsal`) and Twitch stream state. */
export function deriveArcadeCardStatus(
  card: Pick<ArcadeDeckCardSpec, 'mode'>,
  streamLive: boolean,
): ArcadeCardStatus {
  if (card.mode === 'rehearsal') {
    return { badge: 'info', labelKey: 'home.deck.modeRehearsal', pulse: false };
  }
  if (streamLive) {
    return { badge: 'online', labelKey: 'home.deck.modeLiveReady', pulse: true };
  }
  return { badge: 'standby', labelKey: 'home.deck.modeLiveWait', pulse: false };
}
