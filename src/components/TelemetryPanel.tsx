import type { TelemetryEvent } from '../lib/telemetry';

function exportTelemetry(events: TelemetryEvent[]) {
  const blob = new Blob([JSON.stringify({
    exportedAt: new Date().toISOString(),
    storage: 'local-browser',
    events,
  }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `sol-scalper-telemetry-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

export function TelemetryPanel({ events }: { events: TelemetryEvent[] }) {
  const fills = events.filter((event) => event.kind === 'paper.fill').length;
  const feedErrors = events.filter((event) => event.kind === 'feed.error').length;
  const riskEvents = events.filter((event) => event.kind === 'risk.trigger' || event.kind === 'risk.daily-limit').length;
  const latest = [...events].reverse().slice(0, 8);

  return (
    <section className="panel wide telemetry-panel">
      <div className="panel-head">
        <div>
          <h2>Paper telemetry</h2>
          <p className="muted small">Local browser event log · last {events.length} of 5,000 events · no remote upload</p>
        </div>
        <button className="btn ghost" disabled={events.length === 0} onClick={() => exportTelemetry(events)}>
          Export JSON
        </button>
      </div>
      <div className="telemetry-stats">
        <div><span>Events retained</span><strong>{events.length}</strong></div>
        <div><span>Paper fills</span><strong>{fills}</strong></div>
        <div><span>Feed errors</span><strong>{feedErrors}</strong></div>
        <div><span>Risk events</span><strong>{riskEvents}</strong></div>
      </div>
      {latest.length === 0 ? (
        <p className="muted small">Telemetry starts when the DEX feed returns a quote or a session action occurs.</p>
      ) : (
        <div className="telemetry-log">
          {latest.map((event) => (
            <div className="telemetry-row" key={event.id}>
              <time>{new Date(event.at).toLocaleTimeString([], { hour12: false })}</time>
              <span className="telemetry-kind">{event.kind}</span>
              <span className="telemetry-message">{event.message}</span>
            </div>
          ))}
        </div>
      )}
      <p className="muted small telemetry-note">Telemetry records feed samples, failures, paper fills, risk triggers, configuration changes and replay results. It never records wallet secrets or sends data to a server.</p>
    </section>
  );
}
