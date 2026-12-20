import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { myEmployee } from "@/lib/services/team/employee-space";
import { myTransport } from "@/lib/services/team/transport";
import { PASS_KINDS, monthLast, monthName } from "@/lib/team/transport";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { EmptyState, Input, Label, Select } from "@/components/ui/primitives";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { declareNoPassAction, submitMyPassAction } from "../actions";

export const metadata = { title: "Mon transport" };

const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const euros = (v: string) => `${v.replace(".", ",")} €`;
/** Sur iPhone, un champ date a une largeur minimale native : sans ceci, « Au » sort de l'écran. */
const dateField = "w-full min-w-0 appearance-none text-left [&::-webkit-date-and-time-value]:text-left";

/**
 * Mon espace › Mon transport (audit RH 20/12, maquette validée) : ce que l'employeur rembourse, ce qui manque, et le dépôt
 * du justificatif en photo ou PDF en quelques secondes. Rien n'est redemandé si un abonnement valable est déjà vérifié.
 */
export default async function MyTransport() {
  const s = await requirePage("self.view");
  const me = await myEmployee(s.ctx);
  if (!me)
    return (
      <EmptyState title="Votre compte n'est relié à aucune fiche salarié">
        Demandez à votre responsable d&apos;ouvrir votre accès depuis votre fiche.
      </EmptyState>
    );
  const today = todayParis();
  const month = today.slice(0, 7);
  const t = await myTransport(s.ctx, today);
  const ask = t.state.needsUpload || t.openRequest;
  const card = "mb-4 rounded-2xl border border-border bg-surface px-4 py-3 shadow-xs";
  return (
    <>
      <h1 className="mb-4 text-h3 font-bold tracking-[-0.02em] text-fg">Mon transport</h1>
      {ask && (
        <section
          className="mb-4 rounded-2xl border border-wait-gold bg-wait-soft-3 px-4 py-3 shadow-xs"
          data-transport-ask
        >
          <h2 className="text-body font-bold text-fg">
            {t.state.status === "expire_bientot"
              ? `Votre abonnement finit le ${t.state.coveredUntil ? fr(t.state.coveredUntil) : "bientôt"}`
              : `Justificatif à déposer pour ${monthName(t.openRequest?.month ?? month)}`}
          </h2>
          <p className="text-xs text-muted">Déposez-le pour garder le remboursement de 50 % sur votre paie.</p>
        </section>
      )}
      <section className={card} data-transport-upload>
        <h2 className="mb-2 text-body font-bold text-fg">Déposer un justificatif</h2>
        <ActionForm action={submitMyPassAction} submit="Envoyer" reset className="space-y-3">
          <div>
            <Label htmlFor="p-file" required>
              Photo ou PDF
            </Label>
            <PhoneFileInput id="p-file" name="file" hint="Carte, reçu ou attestation" />
          </div>
          <div>
            <Label htmlFor="p-kind" required>
              Abonnement
            </Label>
            <Select id="p-kind" name="kind" defaultValue="navigo_mois">
              {PASS_KINDS.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="p-amount">Prix payé (€)</Label>
            <Input id="p-amount" name="amount" inputMode="decimal" placeholder="90,80" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0">
              <Label htmlFor="p-start">Du</Label>
              <Input id="p-start" name="coverStart" type="date" defaultValue={`${month}-01`} className={dateField} />
            </div>
            <div className="min-w-0">
              <Label htmlFor="p-end">Au</Label>
              <Input id="p-end" name="coverEnd" type="date" defaultValue={monthLast(month)} className={dateField} />
            </div>
          </div>
          <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">
            Un PDF d&apos;Île-de-France Mobilités est lu tout seul (prix et dates). Navigo annuel : l&apos;attestation
            est dans votre espace Île-de-France Mobilités.
          </p>
        </ActionForm>
        {ask && (
          <ActionForm
            action={declareNoPassAction}
            hidden={{ month }}
            submit="Je n'ai plus d'abonnement"
            className="mt-2 space-y-0"
          />
        )}
      </section>
      <section className={card} data-transport-mine>
        <h2 className="text-body font-bold text-fg">Mes abonnements</h2>
        {!t.passes.length ? (
          <p className="py-2 text-sm text-muted">Aucun abonnement déposé.</p>
        ) : (
          <ul className="divide-y divide-border">
            {t.passes.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span>
                  <b className="block">{p.label}</b>
                  <span className="text-xs text-muted">
                    {fr(p.coverStart)} → {fr(p.coverEnd)}
                  </span>
                  {p.refusalReason && <span className="block text-xs text-danger">Refusé : {p.refusalReason}</span>}
                </span>
                <span
                  className={
                    p.review === "valide"
                      ? "font-semibold text-success"
                      : p.review === "refuse"
                        ? "font-semibold text-danger"
                        : "text-warning"
                  }
                >
                  {p.review === "valide" ? "Validé" : p.review === "refuse" ? "Refusé" : "En vérification"}
                </span>
              </li>
            ))}
          </ul>
        )}
        {t.perMonth !== "0.00" && (
          <p className="mt-2 text-sm">
            Remboursé ce mois-ci : <b>{euros(t.perMonth)}</b>
          </p>
        )}
      </section>
      <Link
        href="/mon-planning/documents"
        className="flex items-center justify-between rounded-2xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong"
      >
        Mes documents
        <span aria-hidden className="text-muted">
          ›
        </span>
      </Link>
    </>
  );
}
