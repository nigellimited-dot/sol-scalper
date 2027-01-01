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
});
