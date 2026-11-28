import { D } from "@/lib/finance";
import { Badge } from "@/components/ui/primitives";

/** Seuil d'alerte de hausse de prix (en %). */
export const PRICE_ALERT_PCT = 5;

export const isPriceAlert = (pct: string | null) => pct !== null && new D(pct).gte(PRICE_ALERT_PCT);

export function ChangeBadge({ pct }: { pct: string | null }) {
  if (pct === null) return <span className="text-xs text-muted">—</span>;
  const d = new D(pct);
  const label = `${d.gt(0) ? "+" : ""}${pct.replace(".", ",")} %`;
  if (d.gte(PRICE_ALERT_PCT)) return <Badge tone="danger" title={`Hausse d'au moins ${PRICE_ALERT_PCT} %`}>{label}</Badge>;
  if (d.gt(0)) return <Badge tone="warning">{label}</Badge>;
  if (d.lt(0)) return <Badge tone="success">{label}</Badge>;
  return <Badge tone="neutral">{label}</Badge>;
}
