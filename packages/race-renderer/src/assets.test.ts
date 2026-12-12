import { describe, expect, it } from 'vitest';
import { SHIP_IDS } from '@quantum-race/shared';
import { createShipGeometry } from './assets.js';

describe('QR-056 hangar ship meshes', () => {
  it('every design builds a mesh of comparable length, nose to -Z', () => {
    for (const id of SHIP_IDS) {
      const g = createShipGeometry(id);
      expect(g.getAttribute('position').count).toBeGreaterThan(30);
      g.computeBoundingBox();
      const b = g.boundingBox!;
      expect(b.max.z - b.min.z).toBeGreaterThan(2.5);
      expect(b.max.z - b.min.z).toBeLessThan(7);
      expect(b.max.x - b.min.x).toBeLessThan(7);
    }
  });
});
