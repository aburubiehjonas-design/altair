import Link from "next/link";
import { EstablishmentSelect } from "./establishment-select";
import { FRESHNESS_LABEL, type Freshness } from "@/lib/haccp/rules";

export { fmtDateTime, fmtTime } from "@/lib/haccp/format";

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

/** Choix de l'établissement, affiché seulement s'il y en a plusieurs ; il s'applique dès qu'on le change (H-05). */
export function EstablishmentPicker({
  action,
  establishments,
  selected,
}: {
  action: string;
  establishments: { id: string; name: string }[];
  selected: string;
}) {
  if (establishments.length < 2) return null;
  return <EstablishmentSelect action={action} establishments={establishments} selected={selected} />;
}

export function BigLink({
  href,
  title,
  hint,
  icon,
}: {
  href: string;
  title: string;
  hint: string;
  icon: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="lift flex items-center gap-4 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs touch-manipulation"
    >
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">{icon}</span>
      <span className="min-w-0">
        <span className="block font-semibold text-fg">{title}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
    </Link>
  );
}
