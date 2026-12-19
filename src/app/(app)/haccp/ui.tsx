import { FRESHNESS_LABEL, type Freshness } from "@/lib/haccp/rules";

/** Composants propres au HACCP. Les composants communs sont dans src/components/ui (ARC-09, v0.620). */
const FRESH_CLASS: Record<Freshness, string> = {
  ok: "bg-success/12 text-success",
  late: "bg-warning/12 text-warning",
  overdue: "bg-danger/12 text-danger",
  missing: "bg-surface-3 text-muted",
};
export function FreshBadge({ f }: { f: Freshness }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold leading-4 ${FRESH_CLASS[f]}`}
    >
      {FRESHNESS_LABEL[f]}
    </span>
  );
}
