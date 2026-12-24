/**
 * SQP-011 — Handcrafted 24x16 2.5D pixel-art sprite matrices for all 10 SUIT ships.
 *
 * Designed for dual use:
 * 1. Direct RGBA buffer upload (`shipSpriteToRgba`) for PixiJS v8 WebGL textures
 *    in Quantum Race 2.5D and SC Quiz! (SQP-012+).
 * 2. Crisp RLE pixel-grid SVG rendering (`<SuitShipPixelArt>`) for desktop Hangar
 *    cards and OBS browser-source previews with `shapeRendering="crispEdges"`.
 *
 * Palette tokens:
 *   '.' transparent      'O' dark hull outline    'H' hull mid-tone
 *   'L' top 2.5D light   'S' underside 2.5D shade 'A' ship accent
 *   'D' dark accent      'G' cockpit glass        'E' engine core
 *   'F' thruster flame   'T' turbo-only plasma extension
 */
import { getSuitShip, type SuitShipId, type SuitShipPalette } from './ships';

export const SHIP_SPRITE_WIDTH = 24;
export const SHIP_SPRITE_HEIGHT = 16;

export const VALID_SPRITE_TOKENS = new Set(['.', 'O', 'H', 'L', 'S', 'A', 'D', 'G', 'E', 'F', 'T']);

/** Every sprite is an exact 16-row x 24-column matrix facing right (+X). */
export const SHIP_SPRITE_MATRICES: Record<SuitShipId, readonly string[]> = {
  falcon: [
    '........................',
    '........OO..............',
    '.......OAAO.............',
    '.......OAAAO............',
    '........OAAAO...........',
    '....OO..OLLLLOO.........',
    '..TFEOOOHHHHGGGGOO......',
    '.TTFELLHHHHHHHHLLLOO....',
    '.TTFEHSSSSSSSSSSHHLOO...',
    '..TFEOOOHHHHHHSSOO......',
    '....OO..ODDDDOO.........',
    '........ODDDDO..........',
    '.......ODDDDO...........',
    '.......ODDO.............',
    '........OO..............',
    '........................',
  ],
  lance: [
    '........................',
    '........................',
    '.............OO.........',
    '............OAAO........',
    '....OO......OAAO........',
    '...OAAO....OLLLLOO......',
    '....OO..OOOHHHHGGGOOO...',
    'TTFFEOOLLLLHHHHHHHHLLLO.',
    'TTFFEOOHSSSSSSSSSSSHHLO.',
    '....OO..OOOHHHHSSSOOO...',
    '...ODDO....ODDDDOO......',
    '....OO......ODDO........',
    '............ODDO........',
    '.............OO.........',
    '........................',
    '........................',
  ],
  manta: [
    '........................',
    '......OOOO..............',
    '.....OAAAAOO............',
    '......OAAAAAOO..........',
    '.......OLLLLAAOO........',
    '....OO..OHHHHHAAOO......',
    '..TFEOOOOHHHGGGHHLOO....',
    '...FEOOOHHHHHHHLLLLOO...',
    '...FEOOOHSSSSSSHHHHOO...',
    '..TFEOOOOHHHSSSHHSOO....',
    '....OO..OHHHHHDDDOO.....',
    '.......OSSSSDDDOO.......',
    '......ODDDDDDOO.........',
    '.....ODDDDOO............',
    '......OOOO..............',
    '........................',
  ],
  hammer: [
    '........................',
    '........................',
    '......OOOOOOOOOOOOOOO...',
    '.....OAAAAAAAAAAAAAAAO..',
    '....OLLLLLLLLLLLLLLLO...',
    '..TFEOHHHHHHHHHHGGGGHO..',
    '..TFEOHHHHHHHHHGGGGHHO..',
    '.TTFEOLLLLHHHHHHHHHHHO..',
    '.TTFEOHSSSSSSSSSSHHHHO..',
    '..TFEOHHHHHHHHHSSSSHHO..',
    '..TFEOHHHHHHHHHHSSSSHO..',
    '....OSSSSSSSSSSSSSSSO...',
    '.....ODDDDDDDDDDDDDDDO..',
    '......OOOOOOOOOOOOOOO...',
    '........................',
    '........................',
  ],
  wasp: [
    '........................',
    '.........OO.............',
    '........OAAO............',
    '....OO..OAAAO...........',
    '...OAAO..OAAAO..........',
    '....OAAO.OLLLLOO........',
    '..TFEOOOHHHHGGGGOO......',
    '..TFEOLLHHHHHHHHLLOO....',
    '..TFEOHSSSSSSSSSHHOO....',
    '..TFEOOOHHHHSSSSOO......',
    '....ODDO.ODDDDOO........',
    '...ODDO..ODDDDO.........',
    '....OO..ODDDDO..........',
    '........ODDO............',
    '.........OO.............',
    '........................',
  ],
  raven: [
    '........................',
    '........................',
    '......OOOOOOOOOOOOOOO...',
    '.....OAAAAAAAAAAAAAAAO..',
    '....OSSSSSSSSSSSSSSSSO..',
    '..TFEOOHLLLLLLLLOO......',
    '..TFEOOOHHHHGGGGOO......',
    '....OOOHHHHHHHLLLO......',
    '....OOOHSSSSSSHHHO......',
    '..TFEOOOHHHHSSSSOO......',
    '..TFEOOHSSSSSSSSOO......',
    '....OSSSSSSSSSSSSSSSSO..',
    '.....ODDDDDDDDDDDDDDDO..',
    '......OOOOOOOOOOOOOOO...',
    '........................',
    '........................',
  ],
  trident: [
    '........................',
    '........................',
    '......OOOOOOOOOOOOOO....',
    '.....OAAAAAAAAAAAAAAO...',
    '......OOOHLLLLLOOOOO....',
    '..TFEOOOHHHHHHGGGOO.....',
    '..TFEOLLHHHHHHHHLLLOO...',
    '.TTFEOLLLLHHHHHHHHLLLO..',
    '.TTFEOHSSSSSSSSSSSHHLO..',
    '..TFEOHSSSSSSSSSHHSOO...',
    '..TFEOOOHHHHHHSSSOO.....',
    '......OOOHSSSSSOOOOO....',
    '.....ODDDDDDDDDDDDDDO...',
    '......OOOOOOOOOOOOOO....',
    '........................',
    '........................',
  ],
  mule: [
    '........................',
    '.....OOOOOOOOOO.........',
    '....OAAAAAAAAAAO........',
    '....OAAAAAAAAAAOOOOO....',
    '....OHHHHHHHHHHLLLLLO...',
    '..TFEOHHHHHHHHHHGGGGHO..',
    '..TFEOHHHHHHHHHGGGGHHOO.',
    '..TFEOLLLLHHHHHHHHHHHHO.',
    '..TFEOHSSSSSSSSSSHHHHHO.',
    '..TFEOHHHHHHHHHSSSSHHOO.',
    '..TFEOHHHHHHHHHHSSSSHO..',
    '....OHHHHHHHHHHSSSSSO...',
    '....ODDDDDDDDDDOOOOO....',
    '....ODDDDDDDDDDO........',
    '.....OOOOOOOOOO.........',
    '........................',
  ],
  comet: [
    '........................',
    '......OOO...............',
    '.....OAAAO..............',
    '......OAAAO.............',
    '.......OAAAO............',
    '..TTOO..OLLLLOO.........',
    '.TTFEOOOHHHHGGGGGOO.....',
    '..TFEOLLLLHHHHHHHHLLLO..',
    '..TFEOHSSSSSSSSSSSHHLO..',
    '.TTFEOOOHHHHSSSSSOO.....',
    '..TTOO..ODDDDOO.........',
    '.......ODDDDO...........',
    '......ODDDDO............',
    '.....ODDDDO.............',
    '......OOO...............',
    '........................',
  ],
  specter: [
    '........................',
    '........OO..............',
    '.......OAAO.............',
    '......OAAAAO............',
    '.....OAAALLLOO..........',
    '....OOAOHHHHLLOO........',
    '..TFEOEOHHHGGGLLOO......',
    '....OOOHHHHHHHLLLLOO....',
    '....OOOHSSSSSSHHHHOO....',
    '..TFEOEOHHHSSSHHSOO.....',
    '....OODOHHHHSSOO........',
    '.....ODDDSSSOO..........',
    '......ODDDDO............',
    '.......ODDO.............',
    '........OO..............',
    '........................',
  ],
};

function hexToRgba(hex: string, alpha = 255): readonly [number, number, number, number] {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [r, g, b, alpha];
}

function tokenHexForPalette(
  palette: SuitShipPalette,
  token: string,
  turbo: boolean,
): string | null {
  if (token === '.') return null;
  if (token === 'T' && !turbo) return null;
  switch (token) {
    case 'O':
      return '#07101d';
    case 'H':
      return '#9db2c8';
    case 'L':
      return '#edf6ff';
    case 'S':
      return '#3c4f66';
    case 'A':
      return palette.accent;
    case 'D':
      return palette.accentDark;
    case 'G':
      return '#7cf4ff';
    case 'E':
      return '#ffffff';
    case 'F':
      return turbo ? '#ffffff' : palette.engine;
    case 'T':
      return palette.engine;
    default:
      return null;
  }
}

function tokenHex(shipId: SuitShipId, token: string, turbo: boolean): string | null {
  return tokenHexForPalette(getSuitShip(shipId).palette, token, turbo);
}

export interface ShipSpriteRgba {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/**
 * Bake a ship's 24x16 sprite matrix into a flat RGBA byte buffer ready for
 * PixiJS v8 `BufferImageSource` / Canvas `ImageData` texture upload.
 */
export function shipSpriteToRgba(
  shipId: SuitShipId,
  options: { turbo?: boolean } = {},
): ShipSpriteRgba {
  const turbo = options.turbo ?? false;
  const rows = SHIP_SPRITE_MATRICES[shipId];
  const data = new Uint8ClampedArray(SHIP_SPRITE_WIDTH * SHIP_SPRITE_HEIGHT * 4);

  for (let y = 0; y < SHIP_SPRITE_HEIGHT; y++) {
    const row = rows[y] ?? '';
    for (let x = 0; x < SHIP_SPRITE_WIDTH; x++) {
      const token = row[x] ?? '.';
      const hex = tokenHex(shipId, token, turbo);
      if (!hex) continue;
      const [r, g, b, a] = hexToRgba(hex, token === 'T' ? 210 : 255);
      const idx = (y * SHIP_SPRITE_WIDTH + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = a;
    }
  }

  return { width: SHIP_SPRITE_WIDTH, height: SHIP_SPRITE_HEIGHT, data };
}

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

/** Run-length-merge horizontal pixel spans for any validated 24x16 matrix + palette. */
export function matrixToPixelRects(
  rows: readonly string[],
  palette: SuitShipPalette,
  options: { turbo?: boolean } = {},
): PixelRect[] {
  const turbo = options.turbo ?? false;
  const rects: PixelRect[] = [];

  for (let y = 0; y < SHIP_SPRITE_HEIGHT; y++) {
    const row = rows[y] ?? '';
    let x = 0;
    while (x < SHIP_SPRITE_WIDTH) {
      const color = tokenHexForPalette(palette, row[x] ?? '.', turbo);
      if (!color) {
        x++;
        continue;
      }
      let w = 1;
      while (
        x + w < SHIP_SPRITE_WIDTH &&
        tokenHexForPalette(palette, row[x + w] ?? '.', turbo) === color
      ) {
        w++;
      }
      rects.push({ x, y, w, h: 1, color });
      x += w;
    }
  }

  return rects;
}

/** Run-length-merge horizontal pixel spans for compact crisp SVG rendering. */
export function shipSpriteToPixelRects(
  shipId: SuitShipId,
  options: { turbo?: boolean } = {},
): PixelRect[] {
  return matrixToPixelRects(SHIP_SPRITE_MATRICES[shipId], getSuitShip(shipId).palette, options);
}

export interface SuitShipPixelArtProps {
  shipId: SuitShipId;
  /** Optional custom 24x16 matrix for data-driven catalog ships (`SQP-079`). */
  matrix?: readonly string[];
  /** Optional custom palette matching `matrix` (`SQP-079`). */
  palette?: SuitShipPalette;
  turbo?: boolean;
  /** Integer pixel scale multiplier (default 5 -> 120x80). */
  pixelScale?: number;
  /** Render a subtle 2.5D underside shadow silhouette offset by 1 sprite pixel. */
  depthShadow?: boolean;
  className?: string;
  label?: string;
}

/** Crisp 2.5D pixel-art ship rendered as RLE SVG pixels (`shapeRendering="crispEdges"`). */
export function SuitShipPixelArt({
  shipId,
  matrix,
  palette,
  turbo = false,
  pixelScale = 5,
  depthShadow = true,
  className = '',
  label,
}: SuitShipPixelArtProps) {
  const rects =
    matrix && matrix.length === SHIP_SPRITE_HEIGHT
      ? matrixToPixelRects(matrix, palette ?? getSuitShip(shipId).palette, { turbo })
      : shipSpriteToPixelRects(shipId, { turbo });
  const width = SHIP_SPRITE_WIDTH * pixelScale;
  const height = (SHIP_SPRITE_HEIGHT + (depthShadow ? 2 : 0)) * pixelScale;

  return (
    <svg
      viewBox={`0 0 ${SHIP_SPRITE_WIDTH} ${SHIP_SPRITE_HEIGHT + (depthShadow ? 2 : 0)}`}
      width={width}
      height={height}
      shapeRendering="crispEdges"
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {depthShadow && (
        <g transform="translate(0, 1.5)" opacity="0.34">
          {rects.map((r, i) => (
            <rect key={`s-${i}`} x={r.x} y={r.y} width={r.w} height={r.h} fill="#02060e" />
          ))}
        </g>
      )}
      <g>
        {rects.map((r, i) => (
          <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.color} />
        ))}
      </g>
    </svg>
  );
}
