import { D, fmtThreshold, isPriceRise } from "@/lib/finance";
import { Badge } from "@/components/ui/primitives";

/**
 * Variation de prix colorée. Rouge au-delà du seuil de hausse réglé (FIN-PURCH-004, comparaison stricte) : le seuil est
 * toujours passé par la page (réglage de l'organisation ou de l'établissement), jamais codé en dur.
 */
export function ChangeBadge({ pct, thresholdPct }: { pct: string | null; thresholdPct: string }) {
  if (pct === null) return <span className="text-xs text-muted">—</span>;
  const d = new D(pct);
  const label = `${d.gt(0) ? "+" : d.lt(0) ? "−" : ""}${d.abs().toString().replace(".", ",")} %`;
  if (isPriceRise(d, thresholdPct))
    return (
      <Badge tone="danger" title={`Hausse de plus de ${fmtThreshold(thresholdPct)} %`}>
        {label}
      </Badge>
    );
  if (d.gt(0)) return <Badge tone="warning">{label}</Badge>;
  if (d.lt(0)) return <Badge tone="success">{label}</Badge>;
  return <Badge tone="neutral">{label}</Badge>;
}
