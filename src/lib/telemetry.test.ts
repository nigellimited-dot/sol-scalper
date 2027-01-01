import { describe, expect, it } from 'vitest';
import { appendTelemetry, type TelemetryEvent } from './telemetry';

const event = (id: string): TelemetryEvent => ({
  id,
  at: '2027-01-01T00:00:00.000Z',
  kind: 'feed.quote',
  message: 'quote received',
});

describe('local telemetry retention', () => {
  it('keeps events in order and caps the buffer at the configured limit', () => {
    const result = appendTelemetry([event('a'), event('b')], event('c'), 2);
    expect(result.map((item) => item.id)).toEqual(['b', 'c']);
  });

  it('retains the new event when the previous buffer is empty', () => {
    expect(appendTelemetry([], event('first'))).toEqual([event('first')]);
  });

  it('retains up to 5,000 events by default for tick-level paper analysis', () => {
    const history = Array.from({ length: 5_001 }, (_, index) => event(String(index)));
    const result = appendTelemetry(history, event('newest'));
    expect(result).toHaveLength(5_000);
    expect(result[0].id).toBe('2');
    expect(result[result.length - 1]?.id).toBe('newest');
  });
});
