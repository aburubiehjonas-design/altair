import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { CustomerError } from "@/lib/services/reservations/customers-commun";
import { customerTags, getCustomer } from "@/lib/services/reservations/customers";
import { possibleDuplicates } from "@/lib/services/reservations/customers-doublons";
import { reservationsOpen } from "@/lib/reservations/links";
import { viewOf } from "@/lib/modules/packs";
import { todayParis } from "@/lib/web/scope";
import { Alert } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";
import { customerLeads, leadsToErase } from "@/lib/services/marketing/lead-clients";
import { customerLoyalty } from "@/lib/services/marketing/loyalty";
import { RowHistory } from "@/components/ui/row-history";
import { pluriel } from "@/lib/format/pluriel";
import { fmt } from "./commun";
import { Coordonnees, Entete } from "./entete";
import { Groupes } from "./groupes";
import { Historique } from "./historique";
import { Fidelite } from "./fidelite";
import { Consentements } from "./consentements";
import { Doublons, Effacement } from "./doublons";

export const metadata: Metadata = { title: "Fiche client" };

export default async function CustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("customers.view");
  // Réservations hors des packs (masquées) : ni bouton ni lien vers une page fermée (MKT-04, v0.541).
  const resOpen = reservationsOpen(viewOf(s.org));
  const { id } = await params;
  const sp = await searchParams;
  const today = todayParis();
  let g;
  try {
    g = await getCustomer(s.ctx, id, today);
  } catch (e) {
    if (e instanceof CustomerError) notFound();
    throw e;
  }
  const c = g.customer,
    st = g.stats;
  const canManage = hasPermission(s.ctx, "customers.manage") && !c.anonymizedAt;
  const name = [c.firstName, c.lastName].filter(Boolean).join(" ");
  // Export RGPD complet : seulement avec un accès à toute l'organisation (K-137).
  const canPrivacyExport =
    hasPermission(s.ctx, "privacy.manage") &&
    hasPermission(s.ctx, "customers.manage") &&
    s.ctx.establishmentIds === null;
  const [dups, known, erased] = canManage
    ? await Promise.all([possibleDuplicates(s.ctx, c.id), customerTags(s.ctx), leadsToErase(s.ctx, c.id, today)])
    : [[], [], []];
  const loyalty = await customerLoyalty(s.ctx, c.id, today);
  const leads = hasPermission(s.ctx, "quotes.view") ? await customerLeads(s.ctx, c.id) : [];
  const tiles: [string, string][] = [
    ["Visites", String(st.visits)],
    ["Couverts servis", String(st.covers)],
    ["Non venues", String(st.noShows)],
    ["Annulations", String(st.cancelled)],
    ["Première visite", st.firstVisit ? fmt(st.firstVisit) : "—"],
    ["Dernière visite", st.lastVisit ? fmt(st.lastVisit) : "—"],
  ];
  return (
    <>
      <Entete
        c={c}
        name={name}
        canReserve={!c.anonymizedAt && resOpen && hasPermission(s.ctx, "reservations.manage")}
        canPrivacyExport={canPrivacyExport}
      />
      <RowHistory ctx={s.ctx} entityType="customer" entityId={id} className="-mt-3 mb-4" />
      {sp.ok === "1" && (
        <div className="mb-4">
          <Alert tone="success" title="Fiche créée." />
        </div>
      )}
      {c.allergies && (
        <div className="mb-4 flex items-start gap-2 rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm font-semibold text-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          Allergies : {c.allergies}
        </div>
      )}
      {st.next && (
        <div className="mb-4">
          <Alert
            tone="info"
            title={`Prochaine réservation : ${fmt(st.next.day, { weekday: "long", day: "numeric", month: "long" })} à ${st.next.time.replace(":", " h ")}, ${pluriel(st.next.covers, "couvert")}.`}
          />
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {tiles.map(([k, v]) => (
          <div key={k} className="min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-xs">
            <p className="text-xs font-medium text-muted">{k}</p>
            <p className="num mt-1.5 text-xl font-bold leading-tight tracking-[-0.025em] text-fg">{v}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          <Coordonnees
            c={c}
            favouriteTable={st.favouriteTable}
            knownTags={known.map((t) => t.tag)}
            canManage={canManage}
          />
          {leads.length > 0 && <Groupes leads={leads} open={hasPermission(s.ctx, "reservations.view")} />}
          <Historique history={g.history} bookings={st.bookings} resOpen={resOpen} />
        </div>

        <div className="space-y-4">
          {loyalty.map((l) => (
            <Fidelite key={l.program.id} l={l} several={loyalty.length > 1} canManage={canManage} customerId={c.id} />
          ))}
          <Consentements c={c} canManage={canManage} />
          {canManage && dups.length > 0 && <Doublons customerId={c.id} dups={dups} />}
          {canManage && (
            <Effacement
              customerId={c.id}
              groups={erased}
              next={
                st.next &&
                `${fmt(st.next.day, { weekday: "long", day: "numeric", month: "long" })} à ${st.next.time.replace(":", " h ")}`
              }
            />
          )}
          <p className="text-xs text-muted">Fiche créée le {fmtDateTime(c.createdAt)}.</p>
        </div>
      </div>
    </>
  );
}
