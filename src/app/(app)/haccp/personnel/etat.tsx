import { CheckCircle2, CircleAlert } from "lucide-react";
import { frDate } from "@/lib/team/development";
import { Alert, Badge } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import type { personnelBoard as lireTableau } from "@/lib/services/haccp/haccp-personnel";

export type Tableau = Awaited<ReturnType<typeof lireTableau>>;

/** Ce que le contrôleur demande : une personne formée, les règles signées, les recyclages à prévoir. */
export function EtatDuPersonnel({ st, met }: { st: Tableau["status"]; met: boolean }) {
  return (
    <>
      <section
        aria-label="État du personnel"
        data-personnel-tone={st.tone}
        className={`flex items-start gap-4 rounded-2xl border p-4 shadow-xs ${st.tone === "danger" ? "border-danger/40 bg-danger/6" : st.tone === "warning" ? "border-warning/40 bg-warning/6" : "border-success/35 bg-success/6"}`}
      >
        {st.tone === "success" ? (
          <CheckCircle2 className="mt-0.5 h-7 w-7 shrink-0 text-success" aria-hidden />
        ) : (
          <CircleAlert
            className={`mt-0.5 h-7 w-7 shrink-0 ${st.tone === "danger" ? "text-danger" : "text-warning"}`}
            aria-hidden
          />
        )}
        <div className="min-w-0 space-y-1">
          {met ? (
            <>
              <p
                className="flex flex-wrap items-center gap-2 text-lg font-semibold leading-snug"
                data-obligation={st.proven > 0 ? "remplie" : "declaree"}
              >
                Formation hygiène{" "}
                {/* Audit ChatGPT OPS-05 : « remplie » seulement avec une attestation jointe, sinon « déclarée ». */}
                {st.proven > 0 ? (
                  <Badge tone="success">Obligation remplie</Badge>
                ) : (
                  <Badge tone="warning">Déclarée, attestation à joindre</Badge>
                )}
              </p>
              <p className="text-sm text-muted">
                1 personne formée suffit. {pluriel(st.trained, "formée")} sur {st.staff}.
              </p>
            </>
          ) : (
            <p className="text-lg font-semibold leading-snug" data-obligation="manquante">
              {st.staff === 0
                ? "Aucun salarié en poste dans cet établissement."
                : "Personne n'est formé à l'hygiène (1 personne minimum)."}
            </p>
          )}
          <p className="text-sm text-muted">
            Règles signées&nbsp;: {st.signed}/{st.staff}
            {st.withoutProof ? ` · ${pluriel(st.withoutProof, "attestation")} à photographier` : ""}
          </p>
        </div>
      </section>

      {st.renewals.length > 0 && (
        <Alert
          tone={st.renewals.some((r) => r.state === "rappel_depasse") ? "danger" : "warning"}
          title="Recyclage à prévoir"
        >
          {st.renewals
            .map(
              (r) =>
                `${r.name} : ${r.state === "rappel_depasse" ? "rappel dépassé depuis le" : "rappel le"} ${frDate(r.validUntil)}`,
            )
            .join(" · ")}
        </Alert>
      )}
    </>
  );
}
