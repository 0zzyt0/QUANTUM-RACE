/**
 * QR-043: giveaway announcement banner — read-only broadcaster.
 *
 * The desktop publishes the sanitized public state of the current giveaway
 * (name, prize, dates, optional totals, cosmetic template, managed image id).
 * Clients get it on connect and on every change. The only file this hub can
 * hand out is the managed image of the CURRENT state, resolved by the desktop
 * from its own asset store; any other name is refused.
 */
import { randomUUID } from 'node:crypto';
import {
  BANNER_IMAGE_ID_RE,
  DEFAULT_BANNER_TEMPLATE,
  type BannerPublicState,
} from '@quantum-race/shared';

export type BannerInput = Omit<
  BannerPublicState,
  'type' | 'scope' | 'v' | 'serverNow' | 'epoch' | 'seq' | 'imagePath' | 'logoPath'
> & { imageId: string | null; logoId: string | null };

type Listener = (state: BannerPublicState) => void;

const HIDDEN: BannerInput = {
  visible: false,
  mode: null,
  phase: null,
  name: '',
  prize: '',
  description: '',
  value: '',
  instructions: '',
  timezone: 'Europe/Madrid',
  opensAt: null,
  cutoffAt: null,
  drawAt: null,
  participants: null,
  totalTickets: null,
  imageId: null,
  logoId: null,
  template: DEFAULT_BANNER_TEMPLATE,
};

export class BannerHub {
  private input: BannerInput = HIDDEN;
  private seq = 0;
  private last = '';
  private readonly epoch = randomUUID();
  private readonly listeners = new Set<Listener>();

  /**
   * @param resolveImage absolute path of a managed image for the open database
   *   (or null). Called only with a name that matches BANNER_IMAGE_ID_RE.
   */
  constructor(
    private resolveImage: (imageId: string) => string | null = () => null,
    private readonly now: () => number = Date.now,
  ) {}

  setResolver(resolve: (imageId: string) => string | null): void {
    this.resolveImage = resolve;
  }

  /** Publish the banner (null hides it, e.g. no giveaway or the database closed). */
  update(input: BannerInput | null): void {
    const next = input ?? HIDDEN;
    for (const id of [next.imageId, next.logoId]) {
      if (id !== null && !BANNER_IMAGE_ID_RE.test(id)) throw new Error('invalid banner image id');
    }
    const key = JSON.stringify(next);
    if (key === this.last) return;
    this.last = key;
    this.input = next;
    this.seq += 1;
    const state = this.current();
    for (const l of [...this.listeners]) {
      try {
        l(state);
      } catch {
        /* a failing client never blocks the others */
      }
    }
  }

  current(): BannerPublicState {
    const { imageId, logoId, ...rest } = this.input;
    return {
      type: 'banner',
      scope: 'banner',
      v: 1,
      serverNow: this.now(),
      epoch: this.epoch,
      seq: this.seq,
      ...rest,
      imagePath: imageId ? `/overlay-asset/${imageId}` : null,
      logoPath: logoId ? `/overlay-asset/${logoId}` : null,
    };
  }

  /** Path of `name` if it is the image or logo of the current banner; else null. */
  imageFile(name: string): string | null {
    if (!BANNER_IMAGE_ID_RE.test(name)) return null;
    if (name !== this.input.imageId && name !== this.input.logoId) return null;
    return this.resolveImage(name);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    try {
      listener(this.current());
    } catch {
      /* isolated */
    }
    return () => this.listeners.delete(listener);
  }

  clientCount(): number {
    return this.listeners.size;
  }
}
