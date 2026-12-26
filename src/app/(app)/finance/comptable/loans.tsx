import { LienIci } from "@/components/ui/lien-ici";
import type { AccessContext } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { companyLoans } from "@/lib/services/finance/accounting-balance";
import { Alert, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { PhoneTable } from "@/components/ui/phone-table";

const eur = (v: string | null) =>
  v === null ? <span className="text-xs text-muted">Donnée manquante</span> : formatEUR(Money.of(v));
const fr = (iso: string) => iso.split("-").reverse().join("/");

/** Emprunts de la balance du comptable (C19-012) : capital remboursé, capital restant dû et intérêts de l'exercice. */
export async function LoansCard({
  ctx,
  establishmentIds,
  to,
  canBank,
}: {
  ctx: AccessContext;
  establishmentIds: string[];
  to: string;
  canBank: boolean;
}) {
  const companies = await companyLoans(ctx, establishmentIds, to);
  if (!companies.length) return null;
  return (
    <Card className="mt-6" data-section="loans">
      <CardTitle hint="Comptes d'emprunt (classe 16) et intérêts (661) de la balance Pennylane, depuis le début de l'exercice. Les échéances se saisissent dans Flux prévus : elles entrent alors dans la trésorerie.">
        Emprunts
      </CardTitle>
      <div className="space-y-6">
        {companies.map((c, i) => (
          <section key={`${c.name}-${i}`} aria-label={`Emprunts, ${c.name}`}>
            <p className="mb-2 text-sm font-medium">
              {c.name}
              <span className="ml-2 font-normal text-muted">
                du {fr(c.period.from)} au {fr(c.period.to)}
              </span>
            </p>
            {c.error ? (
              <Alert tone="warning" title={c.error} />
            ) : !c.summary?.loans.length ? (
              <p className="text-sm text-muted">Aucun compte d&apos;emprunt dans la balance de l&apos;exercice.</p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <PhoneTable className={tableClass}>
                    <thead>
                      <tr>
                        <th>Emprunt</th>
                        <th className="text-right">Capital remboursé</th>
                        <th className="text-right">Reste à rembourser</th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.summary.loans.map((l) => (
                        <tr key={l.number} data-loan={l.number}>
                          <td>
                            {l.label || "Emprunt"} <span className="text-xs text-muted">{l.number}</span>
                          </td>
                          <td className="num text-right">{eur(l.repaid)}</td>
                          <td className="num text-right">{eur(l.remaining)}</td>
                        </tr>
                      ))}
                      <tr className="font-semibold">
                        <td>Total</td>
                        <td className="num text-right">{eur(c.summary.repaid)}</td>
                        <td className="num text-right">{eur(c.summary.remaining)}</td>
                      </tr>
                    </tbody>
                  </PhoneTable>
                </div>
                <p className="mt-2 text-sm">Intérêts de l&apos;exercice : {eur(c.summary.interest)}</p>
                {c.summary.remaining === null && (
                  <p className="mt-1 text-sm text-muted">
                    Le reste à rembourser s&apos;affichera quand le comptable aura repris les soldes de l&apos;exercice
                    précédent.
                  </p>
                )}
              </>
            )}
            {c.assumedCalendarYear && (
              <p className="mt-1 text-xs text-muted">
                Mois de clôture non renseigné (Réglages › Mes restaurants) : exercice supposé du 1er janvier au 31
                décembre.
              </p>
            )}
          </section>
        ))}
      </div>
      {canBank && (
        <p className="mt-4 text-sm">
          <LienIci className="font-medium text-accent hover:underline" href="/banque/previsions">
            Voir ou ajouter les échéances
          </LienIci>
        </p>
      )}
    </Card>
  );
}
