import { describe, it, expect } from 'vitest';
import { describeStatus } from '../src/whatsapp.js';

describe('describeStatus', () => {
  it('describe un fallo con su código de Meta', () => {
    expect(describeStatus({
      id: 'wamid.X', status: 'failed', recipient_id: '593998788635',
      errors: [{ code: 131047, title: 'Re-engagement message' }],
    })).toBe('[whatsapp] estado failed wamid.X → 593998788635 (131047 Re-engagement message)');
  });

  it('describe una entrega sin errores', () => {
    expect(describeStatus({ id: 'wamid.Y', status: 'delivered', recipient_id: '593' }))
      .toBe('[whatsapp] estado delivered wamid.Y → 593');
  });

  it('ignora lo que no es un estado', () => {
    expect(describeStatus({})).toBe('');
    expect(describeStatus(null)).toBe('');
  });
});
