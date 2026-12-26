/** Vérification d'un document financier : dates et devises. */
import { DATE_RE, validDate, type Lu } from "./finance-check-commun";

/** Dates réelles, échéance après l'émission. */
export function verifierDates(lu: Lu) {
  const { rows, findings } = lu;
  const dates: { iso: string; line: number }[] = [];
  rows.forEach((row, i) => {
    for (const m of row.matchAll(DATE_RE)) {
      const d = Number(m[1]),
        mo = Number(m[2]),
        y = Number(m[3]);
      if (!validDate(d, mo, y))
        findings.push({
          kind: "date",
          status: "a_verifier",
          line: i + 1,
          source: row.trim(),
          message: `« ${m[0]} » n'est pas une date réelle`,
        });
      else
        dates.push({
          iso: `${y < 100 ? 2000 + y : y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
          line: i + 1,
        });
    }
  });
  const dueRow = rows.findIndex((r) => /[ée]ch[ée]ance|[àa]\s+payer\s+avant|due\s+date/i.test(r));
  const issued = rows.findIndex((r) => /date\s+(de\s+)?(facture|[ée]mission)|factur[ée]\s+le|invoice\s+date/i.test(r));
  if (dueRow >= 0 && issued >= 0) {
    const dDue = dates.find((d) => d.line === dueRow + 1),
      dIss = dates.find((d) => d.line === issued + 1);
    if (dDue && dIss && dDue.iso < dIss.iso)
      findings.push({
        kind: "date",
        status: "incoherent",
        line: dueRow + 1,
        source: rows[dueRow]!.trim(),
        message: "L'échéance est avant la date d'émission",
      });
  }
}

/** Une seule devise ; rend celles du document. */
export function verifierDevises(lu: Lu, text: string): string[] {
  const { findings } = lu;
  const currencies = [
    ...new Set(
      (text.match(/€|\bEUR\b|\$|\bUSD\b|£|\bGBP\b|\bCHF\b/g) ?? []).map((c) =>
        c === "€" || c === "EUR" ? "EUR" : c === "$" || c === "USD" ? "USD" : c === "£" || c === "GBP" ? "GBP" : c,
      ),
    ),
  ];
  if (currencies.length > 1)
    findings.push({
      kind: "devise",
      status: "a_verifier",
      line: null,
      source: currencies.join(", "),
      message: "Plusieurs devises dans le même document",
    });
  return currencies;
}
