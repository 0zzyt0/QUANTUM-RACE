/**
 * QUANTUM RACE relational schema (SQLite).
 *
 * Conventions:
 * - Timestamps: INTEGER milliseconds since epoch, UTC.
 * - Amounts: INTEGER only (QP and tickets are whole numbers; multipliers in basis points).
 * - Viewers are identified by their permanent Twitch user id, never by username.
 * - Ledgers are append-only: rows in *_transactions are never updated or deleted.
 *   Cached balances are updated in the same DB transaction and can be reconciled.
 * - `event_id` columns are UNIQUE and make every write idempotent (dedup of Twitch,
 *   quiz and integration events).
 *
 * Phase 1 tables only. Later phases add their own migrations (draws, races, prizes…).
 */
import { sql } from 'drizzle-orm';
import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
  check,
  primaryKey,
} from 'drizzle-orm/sqlite-core';

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    twitchUserId: text('twitch_user_id').notNull(),
    login: text('login').notNull(),
    displayName: text('display_name').notNull(),
    isFollower: integer('is_follower', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    /** Set when a GDPR deletion anonymised the row (audit records are kept). */
    anonymizedAt: integer('anonymized_at'),
  },
  (t) => [
    uniqueIndex('users_twitch_user_id_uq').on(t.twitchUserId),
    index('users_login_idx').on(t.login),
  ],
);

export const subscriptionStatus = sqliteTable('subscription_status', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id),
  /** 'tier1' | 'tier2' | 'tier3' | null when not subscribed. */
  tier: text('tier'),
  isGift: integer('is_gift', { mode: 'boolean' }).notNull().default(false),
  updatedAt: integer('updated_at').notNull(),
});

export const giftSubscriptionEvents = sqliteTable(
  'gift_subscription_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    eventId: text('event_id').notNull(),
    /** null for anonymous gifts — we never try to identify anonymous gifters. */
    gifterUserId: integer('gifter_user_id').references(() => users.id),
    isAnonymous: integer('is_anonymous', { mode: 'boolean' }).notNull(),
    tier: text('tier').notNull(),
    quantity: integer('quantity').notNull(),
    loyaltyQpAwarded: integer('loyalty_qp_awarded').notNull(),
    ruleVersion: integer('rule_version').notNull(),
    receivedAt: integer('received_at').notNull(),
  },
  (t) => [
    uniqueIndex('gift_sub_events_event_id_uq').on(t.eventId),
    check('gift_sub_quantity_positive', sql`${t.quantity} > 0`),
  ],
);

export const presenceIntervals = sqliteTable(
  'presence_intervals',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    eventId: text('event_id').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    /** Category at the time of the interval (loyalty rate lookup). */
    category: text('category').notNull(),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at').notNull(),
    minutes: integer('minutes').notNull(),
    /** 'chatters_snapshot' | 'check_in' | 'chat_activity' | 'demo' */
    method: text('method').notNull(),
  },
  (t) => [
    uniqueIndex('presence_intervals_event_id_uq').on(t.eventId),
    index('presence_intervals_user_idx').on(t.userId, t.endedAt),
    check('presence_minutes_positive', sql`${t.minutes} > 0`),
  ],
);

export const rewardRules = sqliteTable('reward_rules', {
  version: integer('version').primaryKey(),
  /** Full EconomyConfig JSON, validated with Zod on read. */
  configJson: text('config_json').notNull(),
  createdAt: integer('created_at').notNull(),
  createdBy: text('created_by').notNull(),
});

export const quantumTransactions = sqliteTable(
  'quantum_transactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    eventId: text('event_id').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    /** 'giveaway' | 'loyalty' — the two balances are never mixed. */
    kind: text('kind').notNull(),
    /** Signed integer: positive = credit, negative = debit. */
    amount: integer('amount').notNull(),
    source: text('source').notNull(),
    ruleVersion: integer('rule_version').notNull(),
    reason: text('reason'),
    actor: text('actor').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('quantum_tx_event_id_uq').on(t.eventId),
    index('quantum_tx_user_idx').on(t.userId, t.kind, t.createdAt),
    check('quantum_tx_kind', sql`${t.kind} IN ('giveaway','loyalty')`),
    check('quantum_tx_amount_nonzero', sql`${t.amount} <> 0`),
  ],
);

export const quantumBalances = sqliteTable(
  'quantum_balances',
  {
    userId: integer('user_id')
      .primaryKey()
      .references(() => users.id),
    giveawayQp: integer('giveaway_qp').notNull().default(0),
    loyaltyQp: integer('loyalty_qp').notNull().default(0),
    lifetimeGiveawayQp: integer('lifetime_giveaway_qp').notNull().default(0),
    lifetimeLoyaltyQp: integer('lifetime_loyalty_qp').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    check('quantum_bal_giveaway_nonneg', sql`${t.giveawayQp} >= 0`),
    check('quantum_bal_loyalty_nonneg', sql`${t.loyaltyQp} >= 0`),
  ],
);

export const giveawaySeasons = sqliteTable(
  'giveaway_seasons',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    state: text('state').notNull(),
    opensAt: integer('opens_at').notNull(),
    closesAt: integer('closes_at').notNull(),
    drawAt: integer('draw_at').notNull(),
    timezone: text('timezone').notNull(),
    prizeSummary: text('prize_summary'),
    rulesText: text('rules_text'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    lockedAt: integer('locked_at'),
  },
  (t) => [
    index('giveaway_seasons_state_idx').on(t.state),
    check('season_window', sql`${t.closesAt} > ${t.opensAt} AND ${t.drawAt} >= ${t.closesAt}`),
  ],
);

export const ticketTransactions = sqliteTable(
  'ticket_transactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    eventId: text('event_id').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    seasonId: integer('season_id')
      .notNull()
      .references(() => giveawaySeasons.id),
    amount: integer('amount').notNull(),
    source: text('source').notNull(),
    /** Link to the QP debit(s) or quiz session that produced the tickets. */
    reference: text('reference'),
    reason: text('reason'),
    actor: text('actor').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ticket_tx_event_id_uq').on(t.eventId),
    index('ticket_tx_season_user_idx').on(t.seasonId, t.userId),
    check('ticket_tx_amount_nonzero', sql`${t.amount} <> 0`),
  ],
);

export const ticketBalances = sqliteTable(
  'ticket_balances',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    seasonId: integer('season_id')
      .notNull()
      .references(() => giveawaySeasons.id),
    tickets: integer('tickets').notNull().default(0),
    /** Tickets bought with loyalty QP (capped separately). */
    loyaltyBonusTickets: integer('loyalty_bonus_tickets').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.seasonId] }),
    index('ticket_bal_season_idx').on(t.seasonId),
    check('ticket_bal_nonneg', sql`${t.tickets} >= 0 AND ${t.loyaltyBonusTickets} >= 0`),
  ],
);

/** QR-065: independent wallet ledger. Not used by legacy earning routes yet. */
export const ticketWalletTransactions = sqliteTable(
  'ticket_wallet_transactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    eventId: text('event_id').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    amount: integer('amount').notNull(),
    source: text('source').notNull(),
    reference: text('reference'),
    actor: text('actor').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('wallet_tx_event_uq').on(t.eventId),
    index('wallet_tx_user_idx').on(t.userId),
    check('wallet_tx_amount_nonzero', sql`${t.amount} <> 0`),
  ],
);

export const quizSessions = sqliteTable(
  'quiz_sessions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** External/session identifier — UNIQUE so a quiz can only be rewarded once. */
    quizId: text('quiz_id').notNull(),
    eventId: text('event_id').notNull(),
    seasonId: integer('season_id')
      .notNull()
      .references(() => giveawaySeasons.id),
    completedAt: integer('completed_at').notNull(),
    rewardedAt: integer('rewarded_at').notNull(),
    ruleVersion: integer('rule_version').notNull(),
  },
  (t) => [
    uniqueIndex('quiz_sessions_quiz_id_uq').on(t.quizId),
    uniqueIndex('quiz_sessions_event_id_uq').on(t.eventId),
  ],
);

/** Standalone quiz payout receipts; historical season-linked rewards remain intact. */
export const quizWalletRewards = sqliteTable(
  'quiz_wallet_rewards',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    quizId: text('quiz_id').notNull(),
    eventId: text('event_id').notNull(),
    completedAt: integer('completed_at').notNull(),
    rewardedAt: integer('rewarded_at').notNull(),
    ruleVersion: integer('rule_version').notNull(),
    resultsJson: text('results_json').notNull(),
  },
  (t) => [
    uniqueIndex('quiz_wallet_rewards_quiz_id_uq').on(t.quizId),
    uniqueIndex('quiz_wallet_rewards_event_id_uq').on(t.eventId),
    check('quiz_wallet_rewards_json_valid', sql`json_valid(${t.resultsJson})`),
  ],
);

export const quizResults = sqliteTable(
  'quiz_results',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    quizSessionId: integer('quiz_session_id')
      .notNull()
      .references(() => quizSessions.id),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    position: integer('position').notNull(),
    score: integer('score').notNull(),
    ticketsAwarded: integer('tickets_awarded').notNull(),
  },
  (t) => [
    uniqueIndex('quiz_results_session_position_uq').on(t.quizSessionId, t.position),
    uniqueIndex('quiz_results_session_user_uq').on(t.quizSessionId, t.userId),
  ],
);

/**
 * QR-028: the owner's question bank, imported locally (the repository is public:
 * real banks with answers are never committed). One row per question id; a
 * re-import replaces a question's content and keeps its id, so the history of
 * used questions survives. Questions removed from a newer bank stay (inactive)
 * so old sessions can always be replayed.
 */
export const quizQuestions = sqliteTable(
  'quiz_questions',
  {
    id: text('id').primaryKey(),
    difficulty: text('difficulty').notNull(),
    category: text('category').notNull(),
    /** Full validated question JSON (questionSchema). */
    questionJson: text('question_json').notNull(),
    /** SHA-256 of `question_json`, to tell content changes between imports. */
    contentHash: text('content_hash').notNull(),
    active: integer('active').notNull(),
    bankTitle: text('bank_title').notNull(),
    bankVersion: text('bank_version').notNull(),
    importedAt: integer('imported_at').notNull(),
  },
  (t) => [
    index('quiz_questions_active_idx').on(t.active, t.difficulty),
    check('quiz_q_active', sql`${t.active} IN (0, 1)`),
  ],
);

/**
 * QR-028: one live STAR CITIZEN QUIZ! game. The engine is a pure state machine;
 * a session is its seed + rules + the exact question pool it started with +
 * the append-only list of what happened (quiz_live_events). Replaying them
 * rebuilds the game exactly after a crash or restart.
 */
export const quizLiveSessions = sqliteTable(
  'quiz_live_sessions',
  {
    id: text('id').primaryKey(),
    mode: text('mode').notNull(),
    seed: integer('seed').notNull(),
    rulesJson: text('rules_json').notNull(),
    /** Every question the game may pick from, frozen at the start. Local only. */
    poolJson: text('pool_json').notNull(),
    status: text('status').notNull(),
    /** Giveaway season that receives the podium tickets (null = none open). */
    seasonId: integer('season_id').references(() => giveawaySeasons.id),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    finishedAt: integer('finished_at'),
    /** `quiz_sessions.id` once the podium was rewarded. */
    rewardSessionId: integer('reward_session_id').references(() => quizSessions.id),
    /** Question cycle (QR-028 review Q3): a new cycle starts when every active question was played. */
    cycle: integer('cycle').notNull().default(1),
  },
  (t) => [
    index('quiz_live_status_idx').on(t.status),
    check(
      'quiz_live_status',
      sql`${t.status} IN ('lobby', 'running', 'finished', 'rewarded', 'abandoned')`,
    ),
    check('quiz_live_mode', sql`${t.mode} IN ('production', 'demo')`),
  ],
);

export const quizLiveEvents = sqliteTable(
  'quiz_live_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id')
      .notNull()
      .references(() => quizLiveSessions.id),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    payloadJson: text('payload_json').notNull(),
    at: integer('at').notNull(),
  },
  (t) => [
    uniqueIndex('quiz_live_events_seq_uq').on(t.sessionId, t.seq),
    check(
      'quiz_live_event_type',
      sql`${t.type} IN ('join', 'question', 'answer', 'close', 'void', 'finish', 'abandon')`,
    ),
  ],
);

/** QR-028: which questions were already played, so sessions avoid repeats. */
export const quizQuestionUsage = sqliteTable(
  'quiz_question_usage',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    questionId: text('question_id')
      .notNull()
      .references(() => quizQuestions.id),
    sessionId: text('session_id')
      .notNull()
      .references(() => quizLiveSessions.id),
    usedAt: integer('used_at').notNull(),
  },
  (t) => [uniqueIndex('quiz_usage_session_question_uq').on(t.sessionId, t.questionId)],
);

export const applicationSettings = sqliteTable('application_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/**
 * Durable receipt of every Twitch EventSub notification (QR-036). Written in the
 * SAME transaction as the event's economic effect (or its explicit non-effect),
 * so a redelivered or replayed message id can never pay twice, also across
 * restarts. Append-only (triggers in migration 0007).
 */
export const twitchEventReceipts = sqliteTable('twitch_event_receipts', {
  /** EventSub metadata.message_id. */
  messageId: text('message_id').primaryKey(),
  eventType: text('event_type').notNull(),
  /** Twitch user id the event is about (null for stream events / anonymous gifts). */
  twitchUserId: text('twitch_user_id'),
  /** applied | paused | ignored | demo — what this receipt decided. */
  outcome: text('outcome').notNull(),
  sentAt: integer('sent_at').notNull(),
  receivedAt: integer('received_at').notNull(),
});

/**
 * QR-056: the ship each viewer chose for the hangar (cosmetic only: never a
 * balance, ticket or chance). One row per viewer; the latest choice wins.
 */
export const shipPreferences = sqliteTable(
  'ship_preferences',
  {
    userId: integer('user_id')
      .primaryKey()
      .references(() => users.id),
    shipId: text('ship_id').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    check(
      'ship_preferences_ship',
      sql`${t.shipId} IN ('falcon','lance','manta','hammer','wasp','raven','trident','mule')`,
    ),
    index('ship_preferences_ship_idx').on(t.shipId),
  ],
);

/**
 * QR-053: history of subscription events for the "Recompensas de Sub" page —
 * new subs, resubs, gift bundles (purchaser, or anonymous), subs received as a
 * gift and ends. One row per Twitch message (or demo simulation), written in
 * the same transaction as the reward. Loyalty QP only; never tickets.
 * Append-only (triggers in migration 0020).
 */
export const subscriptionEvents = sqliteTable(
  'subscription_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    eventId: text('event_id').notNull(),
    /** null only for anonymous gifts (never identified). */
    userId: integer('user_id').references(() => users.id),
    kind: text('kind').notNull(),
    tier: text('tier'),
    /** Gift bundles: number of subs gifted. */
    quantity: integer('quantity'),
    /** Resubs: total months subscribed. */
    months: integer('months'),
    anonymous: integer('anonymous', { mode: 'boolean' }).notNull().default(false),
    loyaltyQp: integer('loyalty_qp').notNull(),
    /** applied | paused (QP switch off) | demo. */
    outcome: text('outcome').notNull(),
    at: integer('at').notNull(),
  },
  (t) => [
    uniqueIndex('subscription_events_event_uq').on(t.eventId),
    index('subscription_events_at_idx').on(t.at),
    check(
      'subscription_events_kind',
      sql`${t.kind} IN ('sub', 'resub', 'gift', 'gift_received', 'end')`,
    ),
    check('subscription_events_outcome', sql`${t.outcome} IN ('applied', 'paused', 'demo')`),
  ],
);

/**
 * QR-009: delivery of the prize of an official draw, one row per season,
 * created when the winner is revealed. Private: never published. Never store
 * redemption codes here (the note is free text for the owner's own tracking).
 */
/**
 * Review A1: one row per prize action, keyed by the operation id the owner's
 * click produced. A retry with the same id returns the recorded outcome and
 * changes nothing. Append-only (triggers).
 */
export const prizeOperations = sqliteTable('prize_operations', {
  opId: text('op_id').primaryKey(),
  claimId: integer('claim_id').notNull(),
  action: text('action').notNull(),
  rank: integer('rank').notNull(),
  revisionAfter: integer('revision_after').notNull(),
  at: integer('at').notNull(),
  /** QR-046 review: SHA-256 of the canonical action payload; a retry must match it. */
  intentSha256: text('intent_sha256'),
});

export const prizeClaims = sqliteTable('prize_claims', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  seasonId: integer('season_id')
    .notNull()
    .unique()
    .references(() => giveawaySeasons.id),
  drawId: text('draw_id').notNull().unique(),
  winnerUserId: integer('winner_user_id')
    .notNull()
    .references(() => users.id),
  /** Prize as announced (season prize summary at reveal). */
  prize: text('prize'),
  /**
   * pending | contacted | delivered | forfeited. «forfeited» = nobody in the
   * chain claimed it (a new draw is due, ADR-0016).
   */
  status: text('status').notNull(),
  /**
   * QR-ALT-V1 chain fixed at the reveal: JSON array of
   * {rank, userId, name} (1 = winner, 2–3 = reserves). Immutable.
   */
  candidatesJson: text('candidates_json').notNull().default('[]'),
  /** Whose turn it is (1 = winner). Only moves forward by one. */
  currentRank: integer('current_rank').notNull().default(1),
  /** Review A1: bumped by every change; actions must name the revision they saw. */
  revision: integer('revision').notNull().default(0),
  /** Review A2: when the current person's turn started (null on claims before 0013). */
  turnStartedAt: integer('turn_started_at'),
  /** QR-048 (owner 2026-12-08): the current person accepted the prize (stops their clock). */
  claimedAt: integer('claimed_at'),
  claimDeadlineAt: integer('claim_deadline_at').notNull(),
  contactedAt: integer('contacted_at'),
  closedAt: integer('closed_at'),
  note: text('note'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/**
 * QR-009 owner policy (2026-12-07): every contact with a candidate of the
 * prize chain is recorded with its date/time and medium. Append-only; private.
 */
export const prizeContacts = sqliteTable('prize_contacts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  claimId: integer('claim_id')
    .notNull()
    .references(() => prizeClaims.id),
  /** Rank in the chain at the time of contact (1 = winner). */
  rank: integer('rank').notNull(),
  /** twitch_whisper | discord | email | other */
  medium: text('medium').notNull(),
  contactedAt: integer('contacted_at').notNull(),
  createdAt: integer('created_at').notNull(),
});

/** Hash-chained audit log: tamper-EVIDENT, not tamper-proof (see SECURITY.md). */
export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    action: text('action').notNull(),
    actor: text('actor').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    payloadJson: text('payload_json').notNull(),
    createdAt: integer('created_at').notNull(),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
  },
  (t) => [
    uniqueIndex('audit_logs_hash_uq').on(t.hash),
    index('audit_logs_action_idx').on(t.action),
  ],
);

// ---------------------------------------------------------------------------
// Fair draw (ADR-0005 v1, QR-005). All rows are immutable once written (triggers).
// ---------------------------------------------------------------------------

/** Precommitment published BEFORE the entry cutoff. The seed is stored sealed (OS keychain). */
export const giveawayCommitments = sqliteTable(
  'giveaway_commitments',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => giveawaySeasons.id),
    drawId: text('draw_id').notNull(),
    /** SHA-256(raw 32-byte seed), lowercase hex. */
    commitment: text('commitment').notNull(),
    /** Seed sealed by the platform vault (Electron safeStorage); never plaintext. */
    seedSealed: text('seed_sealed').notNull(),
    cutoffUnixMs: integer('cutoff_unix_ms').notNull(),
    scheduledDrawUnixMs: integer('scheduled_draw_unix_ms').notNull(),
    chainHash: text('chain_hash').notNull(),
    /** Decimal string (uint64). */
    targetRound: text('target_round').notNull(),
    manifestJson: text('manifest_json').notNull(),
    manifestHash: text('manifest_hash').notNull(),
    environment: text('environment').notNull(),
    createdAt: integer('created_at').notNull(),
    actor: text('actor').notNull(),
  },
  (t) => [
    uniqueIndex('giveaway_commitments_season_uq').on(t.seasonId),
    uniqueIndex('giveaway_commitments_draw_uq').on(t.drawId),
  ],
);

/** Canonical eligibility snapshot captured in the same transaction as the entry lock. */
export const giveawaySnapshots = sqliteTable(
  'giveaway_snapshots',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => giveawaySeasons.id),
    drawId: text('draw_id').notNull(),
    snapshotText: text('snapshot_text').notNull(),
    snapshotHash: text('snapshot_hash').notNull(),
    totalTickets: text('total_tickets').notNull(),
    participantCount: integer('participant_count').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('giveaway_snapshots_season_uq').on(t.seasonId),
    uniqueIndex('giveaway_snapshots_draw_uq').on(t.drawId),
  ],
);

/** Snapshot rows: public Twitch login + weight, and the private link to our user id. */
export const giveawaySnapshotEntries = sqliteTable(
  'giveaway_snapshot_entries',
  {
    drawId: text('draw_id').notNull(),
    /** Twitch login at lock time (the public participant name). */
    name: text('name').notNull(),
    weight: integer('weight').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    primaryKey({ columns: [t.drawId, t.name] }),
    uniqueIndex('giveaway_snapshot_entries_user_uq').on(t.drawId, t.userId),
  ],
);

/** Public records the owner confirmed (manifest, snapshot, result). */
export const giveawayPublications = sqliteTable(
  'giveaway_publications',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    drawId: text('draw_id').notNull(),
    kind: text('kind').notNull(),
    url: text('url').notNull(),
    recordedAt: integer('recorded_at').notNull(),
    actor: text('actor').notNull(),
    /** QR-045: public-repository evidence (commit, SHA-256, provider times), JSON. */
    evidenceJson: text('evidence_json'),
  },
  (t) => [uniqueIndex('giveaway_publications_kind_uq').on(t.drawId, t.kind)],
);

/**
 * QR-045 review H2: the one public-repository destination of a draw, pinned
 * BEFORE the first external publication attempt. Append-only (triggers).
 */
export const giveawayPublicationDestinations = sqliteTable('giveaway_publication_destinations', {
  drawId: text('draw_id').primaryKey(),
  repoId: integer('repo_id').notNull(),
  fullName: text('full_name').notNull(),
  branch: text('branch').notNull(),
  pinnedAt: integer('pinned_at').notNull(),
  actor: text('actor').notNull(),
});

/** The single official outcome of a draw. Written once, before any graphics run. */
export const giveawayDraws = sqliteTable(
  'giveaway_draws',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    seasonId: integer('season_id')
      .notNull()
      .references(() => giveawaySeasons.id),
    drawId: text('draw_id').notNull(),
    round: text('round').notNull(),
    randomness: text('randomness').notNull(),
    signature: text('signature').notNull(),
    counter: text('counter').notNull(),
    selectedIndex: text('selected_index').notNull(),
    winnerName: text('winner_name').notNull(),
    winnerUserId: integer('winner_user_id')
      .notNull()
      .references(() => users.id),
    envelopeJson: text('envelope_json').notNull(),
    finalizedAt: integer('finalized_at').notNull(),
  },
  (t) => [
    uniqueIndex('giveaway_draws_season_uq').on(t.seasonId),
    uniqueIndex('giveaway_draws_draw_uq').on(t.drawId),
  ],
);
