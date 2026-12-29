import { nomCherche } from "../../pointeuse/staff-search";
import "@/components/ui/phone-cards.css";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EmptyState } from "@/components/ui/primitives";
import { canReadPayroll } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { AVerifier } from "./fin-controle";
import { lireFinDeMois } from "./fin-donnees";
import { MoisEtEtat, MoisPret } from "./fin-entete";
import { Envoi, Verrou } from "./fin-envoi";
import { Envois, ModifieDepuis } from "./fin-historique";
import { Variables } from "./fin-variables";

export const metadata: Metadata = { title: "RH · Fin de mois" };

const fr = (d: string) => d.split("-").reverse().join("/");

/**
 * RH › Fin de mois (v0.390) : tout ce que la comptable reçoit pour faire les bulletins, au même endroit. Contrôle avant
 * l'envoi, variables par salarié, fichiers, envoi enregistré en version et corrections faites depuis. Rien n'est bloqué.
 */
export default async function RhMonthClosePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage();
  if (!canReadPayroll(s.ctx)) redirect("/acces-refuse?permission=clock.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const m = await lireFinDeMois(s, est, sp.mois);
  const { v } = m;
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="fin"
      title="Fin de mois"
      description="Ce que la comptable reçoit pour faire les bulletins."
    >
      <MoisEtEtat m={m} />
      {m.ready && m.toSend && <MoisPret m={m} />}
      <p className="mb-4 text-xs text-muted">
        Heures et majorations : semaines du lundi {fr(v.extras.from)} au dimanche {fr(v.extras.to)}. Absences : du 1er
        au dernier jour du mois, avec leurs dates.
        {v.extras.hourBank ? " Bande d'heures activée." : ""}
      </p>

      <AVerifier m={m} />
      <Variables m={m} cherche={nomCherche(sp.q)} />
      <Verrou m={m} />
      <Envoi m={m} />
      {m.last && <ModifieDepuis m={m} />}
      {v.versions.length > 0 && <Envois m={m} />}
    </RhShell>
  );
}
