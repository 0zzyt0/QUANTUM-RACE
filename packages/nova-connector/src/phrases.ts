import { formatChance } from '@quantum-race/race-engine';
import { NOVA_MAX_TEXT } from './bridge.js';

/** Race moments NOVA can comment on. */
export const COMMENT_EVENTS = [
  'briefing',
  'countdown',
  'launch',
  'quantum_boost',
  'asteroid_collision',
  'shield_damage',
  'engine_failure',
  'overtake',
  'ship_eliminated',
  'storm_critical',
  'finalists',
  'final_jump',
  'impossible_jump',
  'winner_revealed',
] as const;
export type CommentEvent = (typeof COMMENT_EVENTS)[number];

export const PERSONALITIES = [
  'epic',
  'military',
  'sports',
  'humor',
  'professional',
  'custom',
] as const;
export type Personality = (typeof PERSONALITIES)[number];
export type Lang = 'es' | 'en';

type Table = Record<CommentEvent, readonly string[]>;

/*
 * Placeholders: {name} pilot's public Twitch display name, {n} count,
 * {tickets} tickets, {total} total tickets, {chance} original winning chance.
 * Every phrase is original text written for QUANTUM RACE.
 */
const ES: Record<Exclude<Personality, 'custom'>, Table> = {
  epic: {
    briefing: [
      'Atención, pilotos. Actividad solar extrema detectada. Todas las naves deben evacuar el sector.',
    ],
    countdown: ['Motores al máximo. Tres… dos… uno…'],
    launch: ['¡{n} naves rompen la formación y huyen de la tormenta!'],
    quantum_boost: [
      '¡{name} enciende su impulso cuántico y rasga el vacío!',
      '¡Destello cuántico! {name} acelera hacia lo desconocido.',
    ],
    asteroid_collision: ['¡{name} roza un asteroide entre una lluvia de chispas!'],
    shield_damage: ['Los escudos de {name} parpadean bajo el castigo.'],
    engine_failure: ['¡Fallo de motor en la nave de {name}! Lucha por no quedarse atrás.'],
    overtake: [
      '¡{name} se pone en cabeza de la flota!',
      '¡Giro inesperado! {name} toma el liderato.',
    ],
    ship_eliminated: ['La tormenta alcanza a {name}. Su nave se apaga entre las llamas.'],
    storm_critical: ['La radiación es crítica. Solo quedan {n} naves en pie.'],
    finalists: ['¡Quedan {n} finalistas! El portal cuántico está a la vista.'],
    final_jump: ['Las últimas naves cargan el salto cuántico final…'],
    impossible_jump: [
      '¡Increíble! ¡El salto cuántico imposible! Con un solo ticket, lo ha conseguido.',
    ],
    winner_revealed: [
      '¡Salto cuántico confirmado! {name} escapa de la tormenta con {tickets} de {total} tickets. ¡Enhorabuena!',
    ],
  },
  military: {
    briefing: ['Alerta roja. Tormenta solar de clase extrema. Protocolo de evacuación activado.'],
    countdown: ['Secuencia de despegue. Tres. Dos. Uno.'],
    launch: ['Despegue confirmado. {n} unidades en movimiento.'],
    quantum_boost: [
      '{name} activa propulsión cuántica. Velocidad en aumento.',
      'Impulso detectado en la unidad de {name}.',
    ],
    asteroid_collision: ['Impacto de asteroide en la unidad de {name}.'],
    shield_damage: ['Escudos de {name} comprometidos.'],
    engine_failure: ['Avería de motor en la unidad de {name}. Mantener la posición.'],
    overtake: ['Cambio en cabeza. {name} lidera la columna.'],
    ship_eliminated: ['Perdemos la señal de {name}. Unidad fuera de combate.'],
    storm_critical: ['Radiación crítica. {n} unidades operativas.'],
    finalists: ['{n} unidades a distancia del portal. Preparen el salto.'],
    final_jump: ['Salto cuántico final autorizado.'],
    impossible_jump: ['Confirmado: victoria con un único ticket. Resultado excepcional.'],
    winner_revealed: [
      'Salto confirmado. Vencedor: {name}, {tickets} de {total} tickets. Misión cumplida.',
    ],
  },
  sports: {
    briefing: ['¡Bienvenidos a la gran carrera de la tormenta solar! ¡Esto empieza!'],
    countdown: ['¡Tres, dos, uno…!'],
    launch: ['¡Y salen! ¡{n} naves en pista!'],
    quantum_boost: ['¡Qué arrancada de {name}! ¡Impulso cuántico!', '¡{name} mete la directa!'],
    asteroid_collision: ['¡Uy! ¡{name} se come un asteroide!'],
    shield_damage: ['¡Tocado {name}! Los escudos sufren.'],
    engine_failure: ['¡Problemas para {name}! ¡El motor no responde!'],
    overtake: ['¡Adelantamiento! ¡{name} se pone primero!', '¡{name} manda en la carrera!'],
    ship_eliminated: ['¡Se acabó para {name}! ¡Fuera de carrera!'],
    storm_critical: ['¡La tormenta aprieta! ¡Quedan {n}!'],
    finalists: ['¡Recta final! ¡{n} naves se juegan la victoria!'],
    final_jump: ['¡Llegan al portal! ¡Atención!'],
    impossible_jump: ['¡No me lo puedo creer! ¡Con un solo ticket! ¡Histórico!'],
    winner_revealed: [
      '¡Y gana {name}! ¡{tickets} de {total} tickets y una probabilidad del {chance}! ¡Enhorabuena!',
    ],
  },
  humor: {
    briefing: [
      'Pilotos, el sol se ha levantado con muy mal humor. Recomendamos salir corriendo. Ya.',
    ],
    countdown: ['Tres, dos, uno… y que nadie se deje el café en la estación.'],
    launch: ['{n} naves despegan a la vez. El control de tráfico ha dimitido.'],
    quantum_boost: [
      '{name} pisa el acelerador cuántico. El seguro no cubre esto.',
      '¡{name} activa el turbo! Alguien ha leído el manual.',
    ],
    asteroid_collision: ['{name} saluda a un asteroide. El asteroide no devuelve el saludo.'],
    shield_damage: ['Los escudos de {name} piden vacaciones.'],
    engine_failure: ['El motor de {name} ha decidido tomarse un descanso. Mal momento.'],
    overtake: ['{name} se pone primero. Que no se acostumbre.'],
    ship_eliminated: ['{name} abandona la carrera de forma bastante explosiva.'],
    storm_critical: ['La tormenta está a tope. Quedan {n} valientes, o despistados.'],
    finalists: ['Quedan {n}. El portal ya se ve, y está abierto, de momento.'],
    final_jump: ['Momento de la verdad. Abrochad los cinturones, si es que hay.'],
    impossible_jump: ['¡Un ticket! ¡Uno solo! Las matemáticas están llorando de alegría.'],
    winner_revealed: [
      '¡Gana {name}! {tickets} de {total} tickets. Que alguien le dé una medalla, o una ducha.',
    ],
  },
  professional: {
    briefing: [
      'Comienza la carrera del sorteo mensual. Las naves deben escapar de la tormenta solar.',
    ],
    countdown: ['Cuenta atrás: tres, dos, uno.'],
    launch: ['Salida. Participan {n} naves.'],
    quantum_boost: ['{name} utiliza un impulso cuántico.'],
    asteroid_collision: ['{name} sufre un impacto de asteroide.'],
    shield_damage: ['{name} pierde parte de sus escudos.'],
    engine_failure: ['{name} tiene un fallo de motor temporal.'],
    overtake: ['{name} pasa a liderar la carrera.'],
    ship_eliminated: ['{name} queda fuera de la carrera.'],
    storm_critical: ['La tormenta alcanza su nivel crítico. Quedan {n} naves.'],
    finalists: ['Quedan {n} finalistas.'],
    final_jump: ['Comienza el salto cuántico final.'],
    impossible_jump: ['El ganador participaba con un solo ticket.'],
    winner_revealed: [
      'El ganador es {name}, con {tickets} de {total} tickets: una probabilidad del {chance}.',
    ],
  },
};

const EN: Record<Exclude<Personality, 'custom'>, Table> = {
  epic: {
    briefing: [
      'Attention, pilots. Extreme solar activity detected. All ships must evacuate the sector.',
    ],
    countdown: ['Engines to maximum. Three… two… one…'],
    launch: ['{n} ships break formation and flee the storm!'],
    quantum_boost: [
      '{name} ignites a Quantum Boost and tears through the void!',
      'Quantum flare! {name} surges into the unknown.',
    ],
    asteroid_collision: ['{name} scrapes an asteroid in a shower of sparks!'],
    shield_damage: ["{name}'s shields flicker under the strain."],
    engine_failure: ["Engine failure on {name}'s ship! Fighting not to fall behind."],
    overtake: ['{name} takes the lead of the fleet!', 'A twist! {name} storms to the front.'],
    ship_eliminated: ['The storm catches {name}. Their ship goes dark in the flames.'],
    storm_critical: ['Radiation is critical. Only {n} ships remain.'],
    finalists: ['{n} finalists left! The Quantum Gate is in sight.'],
    final_jump: ['The last ships charge the final Quantum Jump…'],
    impossible_jump: [
      'Unbelievable! The Impossible Quantum Jump! With a single ticket, they did it.',
    ],
    winner_revealed: [
      'Quantum jump confirmed! {name} escapes the storm with {tickets} of {total} tickets. Congratulations!',
    ],
  },
  military: {
    briefing: ['Red alert. Extreme-class solar storm. Evacuation protocol active.'],
    countdown: ['Launch sequence. Three. Two. One.'],
    launch: ['Launch confirmed. {n} units moving.'],
    quantum_boost: ['{name} engaging quantum drive. Speed increasing.'],
    asteroid_collision: ["Asteroid impact on {name}'s unit."],
    shield_damage: ["{name}'s shields compromised."],
    engine_failure: ["Engine fault on {name}'s unit. Hold position."],
    overtake: ['Lead change. {name} heads the column.'],
    ship_eliminated: ['Signal lost from {name}. Unit down.'],
    storm_critical: ['Critical radiation. {n} units operational.'],
    finalists: ['{n} units in range of the gate. Prepare to jump.'],
    final_jump: ['Final Quantum Jump authorised.'],
    impossible_jump: ['Confirmed: victory with a single ticket. Exceptional result.'],
    winner_revealed: [
      'Jump confirmed. Victor: {name}, {tickets} of {total} tickets. Mission complete.',
    ],
  },
  sports: {
    briefing: ['Welcome to the great solar storm race! Here we go!'],
    countdown: ['Three, two, one…!'],
    launch: ["And they're off! {n} ships on track!"],
    quantum_boost: ['What a burst from {name}! Quantum Boost!', '{name} hits top gear!'],
    asteroid_collision: ['Ouch! {name} eats an asteroid!'],
    shield_damage: ['{name} takes a hit! Shields are suffering.'],
    engine_failure: ['Trouble for {name}! The engine is not responding!'],
    overtake: ['Overtake! {name} goes first!', '{name} rules the race!'],
    ship_eliminated: ["That's it for {name}! Out of the race!"],
    storm_critical: ['The storm closes in! {n} left!'],
    finalists: ['Final stretch! {n} ships fighting for the win!'],
    final_jump: ['Here comes the gate! Watch this!'],
    impossible_jump: ["I can't believe it! A single ticket! Historic!"],
    winner_revealed: [
      'And {name} wins it! {tickets} of {total} tickets, a {chance} chance! Congratulations!',
    ],
  },
  humor: {
    briefing: ['Pilots, the sun woke up in a terrible mood. We suggest running. Now.'],
    countdown: ['Three, two, one… and nobody leave their coffee on the station.'],
    launch: ['{n} ships launch at once. Traffic control has resigned.'],
    quantum_boost: [
      "{name} floors the quantum pedal. Insurance doesn't cover this.",
      '{name} hits the turbo! Someone read the manual.',
    ],
    asteroid_collision: ["{name} waves at an asteroid. The asteroid doesn't wave back."],
    shield_damage: ["{name}'s shields are asking for a holiday."],
    engine_failure: ["{name}'s engine decided to take a break. Bad timing."],
    overtake: ["{name} takes the lead. Don't get used to it."],
    ship_eliminated: ['{name} leaves the race in a rather explosive way.'],
    storm_critical: ['The storm is maxed out. {n} brave, or confused, pilots remain.'],
    finalists: ['{n} left. The gate is in sight, and open, for now.'],
    final_jump: ['Moment of truth. Fasten your seatbelts, if there are any.'],
    impossible_jump: ['One ticket! Just one! Maths is crying tears of joy.'],
    winner_revealed: [
      '{name} wins! {tickets} of {total} tickets. Someone give them a medal, or a shower.',
    ],
  },
  professional: {
    briefing: ['The monthly giveaway race begins. The ships must escape the solar storm.'],
    countdown: ['Countdown: three, two, one.'],
    launch: ['Start. {n} ships are taking part.'],
    quantum_boost: ['{name} uses a Quantum Boost.'],
    asteroid_collision: ['{name} is hit by an asteroid.'],
    shield_damage: ['{name} loses part of their shields.'],
    engine_failure: ['{name} has a temporary engine failure.'],
    overtake: ['{name} takes the lead.'],
    ship_eliminated: ['{name} is out of the race.'],
    storm_critical: ['The storm reaches its critical level. {n} ships remain.'],
    finalists: ['{n} finalists remain.'],
    final_jump: ['The final Quantum Jump begins.'],
    impossible_jump: ['The winner entered with a single ticket.'],
    winner_revealed: [
      'The winner is {name}, with {tickets} of {total} tickets: a {chance} chance.',
    ],
  },
};

// Matching control characters is the purpose: they are stripped from spoken names.
const INVISIBLE = new RegExp(
  // eslint-disable-next-line no-control-regex
  '[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2066-\\u2069\\ufeff]',
  'g',
);

/**
 * A participant name as plain spoken text: no control or invisible/bidi
 * characters, no braces (so it can never form a placeholder), at most 25
 * characters (Twitch's limit). Names are data, never instructions.
 */
export function speakableName(name: unknown): string {
  if (typeof name !== 'string') return '';
  return name
    .replace(INVISIBLE, ' ')
    .replace(/[{}<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 25);
}

/** Custom phrases are owner-written; the same cleaning keeps them speakable. */
export function cleanPhrase(text: string): string {
  return text.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}

export interface PhraseValues {
  name?: string;
  n?: number;
  tickets?: number;
  total?: number;
}

/** Fill placeholders in ONE pass, so values can never introduce new placeholders. */
export function fill(template: string, v: PhraseValues, lang: Lang): string {
  const chance =
    v.tickets !== undefined && v.total
      ? formatChance(v.tickets, v.total, lang === 'en' ? 'en-GB' : 'es-ES')
      : '';
  const map: Record<string, string> = {
    name: speakableName(v.name ?? ''),
    n: v.n === undefined ? '' : String(v.n),
    tickets: v.tickets === undefined ? '' : String(v.tickets),
    total: v.total === undefined ? '' : String(v.total),
    chance,
  };
  return template
    .replace(/\{(name|n|tickets|total|chance)\}/g, (_, k: string) => map[k] ?? '')
    .slice(0, NOVA_MAX_TEXT);
}

/** Pick a phrase deterministically from the event id (replays sound the same). */
export function phraseFor(
  event: CommentEvent,
  lang: Lang,
  personality: Personality,
  seed: string,
  custom: Partial<Record<CommentEvent, string>> = {},
): string {
  if (personality === 'custom') {
    const own = custom[event];
    if (own && cleanPhrase(own)) return cleanPhrase(own);
  }
  const base = personality === 'custom' ? 'professional' : personality;
  const list = (lang === 'en' ? EN : ES)[base][event];
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return list[h % list.length] as string;
}
