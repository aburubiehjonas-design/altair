import Link from "next/link";
import { Money, formatEUR } from "@/lib/finance";
import { Alert } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import type { EmployeeView } from "./view-data";

/** Messages après une création, une embauche rapide ou un avenant. */
export function FicheNotices({ v }: { v: EmployeeView }) {
  const { sp } = v;
  return (
    <>
      {sp.cree === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche salarié créée." />
        </div>
      )}
      {sp["embauche-rapide"] &&
        (() => {
          const k = sp["embauche-rapide"];
          const title = "Salarié embauché, contrat enregistré.";
          const text =
            k === "invite"
              ? "Son accès Mon planning lui est parti par e-mail : il complète lui-même sa fiche, vous serez prévenu pour vérifier."
              : k === "lien"
                ? "Aucune boîte d'envoi reliée : ouvrez l'onglet Accès pour copier son lien de connexion et le lui transmettre."
                : k === "compte"
                  ? "Il a déjà un compte ALTAIR : Mon planning est ajouté à ses accès."
                  : k === "acces-refuse"
                    ? "Son accès n'a pas pu être ouvert : faites-le depuis l'onglet Accès."
                    : "Sans e-mail : complétez sa fiche ici, ou ajoutez son e-mail pour qu'il la complète lui-même.";
          return (
            <div className="mb-4" data-quick-hired={k}>
              <Alert tone={k === "acces-refuse" ? "warning" : "success"} title={title}>
                {text} Pensez à la DPAE avant le premier jour.
              </Alert>
            </div>
          );
        })()}
      {sp.avenant &&
        (() => {
          const [weeks, delta, kind] = sp.avenant.split("~");
          const n = Number(weeks) || 0;
          return (
            <div className="mb-4" data-retro-impact>
              <Alert
                tone="warning"
                title={`Avenant rétroactif enregistré : il recalcule ${pluriel(n, "semaine")} déjà écoulée(s).`}
              >
                {delta && /^-?\d+(\.\d+)?$/.test(delta) ? (
                  <>
                    Masse salariale {kind === "charge" ? "chargée" : "brute"} estimée sur cette période :{" "}
                    <span className="num font-semibold">
                      {delta.startsWith("-") ? "" : "+"}
                      {formatEUR(Money.of(delta))}
                    </span>
                    . Le motif et cet effet sont inscrits au journal d&apos;audit.
                  </>
                ) : (
                  "Effet sur la masse salariale : Donnée manquante (heures ou taux non valorisables). Le motif est inscrit au journal d'audit."
                )}
              </Alert>
            </div>
          );
        })()}
      {sp.embauche && (
        <div className="mb-4" data-hired>
          <Alert
            tone="success"
            title={`Fiche salarié créée et parcours d'intégration démarré (${Number(sp.embauche) || 0} étapes).`}
          >
            Saisissez maintenant le contrat et la DPAE ; l&apos;intégration se suit dans{" "}
            <Link href="/equipe/integration" className="text-accent hover:underline">
              Équipe › Intégration
            </Link>
            .
          </Alert>
        </div>
      )}
    </>
  );
}
