/** Montant en centimes entiers affiché en euros (« 1 234,50 € »), sans flottant (cf. CLAUDE.md). Repris de savings.ts (v0.605). */
export function formatEuros(cents: number, opts: { decimals?: boolean } = {}): string {
  const neg = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const euros = Math.trunc(abs / 100);
  const rest = abs % 100;
  const grouped = String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const dec = opts.decimals ?? rest !== 0;
  return `${neg ? "−" : ""}${grouped}${dec ? "," + String(rest).padStart(2, "0") : ""} €`;
}
