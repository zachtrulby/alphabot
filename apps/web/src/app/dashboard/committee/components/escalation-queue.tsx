"use client";

export type QueueItem = {
  id: string;
  kind: "hr" | "trading";
  title: string;
  subtitle: string;
  status: string;
  createdAt: string;
};

export function EscalationQueue(props: {
  items: QueueItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (props.items.length === 0) {
    return (
      <div className="cm-queue-empty muted">
        No open cases. Propose from the performance board or open a trading eval.
      </div>
    );
  }

  return (
    <ul className="cm-queue" role="listbox" aria-label="Committee queues">
      {props.items.map((item) => {
        const active = item.id === props.selectedId;
        return (
          <li key={item.id}>
            <button
              type="button"
              role="option"
              aria-selected={active}
              className={`cm-queue-item${active ? " is-active" : ""}`}
              onClick={() => props.onSelect(item.id)}
            >
              <span className={`cm-badge cm-badge--${item.kind}`}>
                {item.kind === "hr" ? "HR" : "Trade"}
              </span>
              <span className="cm-queue-title">{item.title}</span>
              <span className="cm-queue-sub muted">{item.subtitle}</span>
              <span className="cm-queue-meta muted">
                {item.status} · {new Date(item.createdAt).toLocaleString()}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
