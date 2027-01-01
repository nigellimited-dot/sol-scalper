export type TelemetryKind =
  | 'feed.quote'
  | 'feed.tick'
  | 'feed.error'
  | 'paper.fill'
  | 'risk.trigger'
  | 'risk.daily-limit'
  | 'strategy.config'
  | 'session.pause'
  | 'session.resume'
  | 'session.reset'
  | 'replay.completed'
  | 'replay.failed';

export interface TelemetryEvent {
  id: string;
  at: string;
  kind: TelemetryKind;
  message: string;
  metadata?: Record<string, string | number | boolean | null>;
}

const STORAGE_KEY = 'sol-scalper.telemetry.v1';
const MAX_EVENTS = 5000;

export function appendTelemetry(events: TelemetryEvent[], event: TelemetryEvent, maxEvents = MAX_EVENTS): TelemetryEvent[] {
  return [...events, event].slice(-Math.max(1, maxEvents));
}

export function readTelemetry(): TelemetryEvent[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is TelemetryEvent =>
      Boolean(item && typeof item === 'object'
        && typeof item.id === 'string'
        && typeof item.at === 'string'
        && typeof item.kind === 'string'
        && typeof item.message === 'string'),
    ).slice(-MAX_EVENTS);
  } catch {
    return [];
  }
}

export function recordTelemetry(kind: TelemetryKind, message: string, metadata?: TelemetryEvent['metadata']): TelemetryEvent[] {
  const event: TelemetryEvent = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at: new Date().toISOString(),
    kind,
    message,
    ...(metadata ? { metadata } : {}),
  };
  const next = appendTelemetry(readTelemetry(), event);
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Telemetry is best-effort; storage failures must never affect paper trading.
  }
  return next;
}
