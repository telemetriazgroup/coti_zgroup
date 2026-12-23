import { createRequire } from 'module';
import { describe, it, expect } from 'vitest';

const require = createRequire(import.meta.url);
const { installHeaderUnitPrice } = require('../../server/lib/projectItemBundles.js');

describe('precio de cabecera INSTALL', () => {
  it('suma el principal y la dependencia, no solo la dependencia', () => {
    expect(installHeaderUnitPrice(11900, 1, 750)).toBe(12650);
  });

  it('reparte el total del conjunto por la cantidad del principal', () => {
    // 2 máquinas + 2 marcos
    expect(installHeaderUnitPrice(11900, 2, 1500)).toBe(12650);
  });

  it('conserva el precio del principal cuando la forma no trae dependencias', () => {
    expect(installHeaderUnitPrice(2300, 1, 0)).toBe(2300);
  });

  it('incluye dependencias con cantidad fraccionaria', () => {
    // PU-0002 LATERAL: 1590 + 0.9*290 + 290
    expect(installHeaderUnitPrice(1590, 1, 0.9 * 290 + 290)).toBe(2141);
  });
});
