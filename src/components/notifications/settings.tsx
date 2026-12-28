import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { getPreferences } from "@/lib/services/core/notification-preferences";
import { topicShown } from "@/lib/notify/catalog";
import { moduleVisible, type ModuleView } from "@/lib/modules/packs";
import { DevicesCard, MailAlerts, SmsCard } from "./settings-parties";
import { TopicTable } from "./settings-topics";

/**
 * Réglages des notifications, partagés par ALTAIR et « Mon espace » (audit 360°, chantier 16). Une ligne par sujet : au
 * téléphone, les cases sont sous le sujet, avec leur nom ; avant la v0.901, un tableau de 4 colonnes cachait E-mail et
 * Téléphone hors de l'écran.
 */
export async function NotificationSettings({
  ctx,
  view,
  only,
}: {
  ctx: AccessContext;
  view: ModuleView;
  /** Sujets utiles à cette personne (compte « Mon planning » seul) ; tous sinon. */
  only?: readonly string[];
}) {
  const p = await getPreferences(ctx);
  // RG-06 (audit Réglages, 16/12/2026) : sujets des modules ouverts seulement ; SMS caché tant qu'aucun envoi réel n'existe.
  const topics = p.categories.filter(
    (c) =>
      topicShown(
        c,
        (slug) => moduleVisible(slug, view),
        (perm) => hasPermission(ctx, perm),
      ) &&
      (!only || only.includes(c.code)),
  );
  return (
    <>
      <p className="text-sm text-muted" data-pref-autosave>
        Pas de bouton à cliquer : chaque case est enregistrée dès que vous la touchez.
      </p>
      <MailAlerts p={p} profile={only ? "/mon-planning/compte" : "/profil"} />
      {/* Avant la liste : au téléphone, activer et essayer l'appareil était tout en bas, après quatre écrans. */}
      <DevicesCard p={p} employee={!!only} view={view} />
      <TopicTable topics={topics} sms={p.sms.real} />
      {p.sms.real && <SmsCard provider={p.sms.provider} phone={p.phone} />}
    </>
  );
}
