import { oldDevice, type OldDevice } from "@/lib/pwa/appareil-ancien";

const WHAT: Record<OldDevice, string> = {
  android:
    "Ouvrez le Play Store, cherchez « Google Chrome » puis « Android System WebView », et touchez « Mettre à jour ». Fermez et rouvrez ensuite l'application.",
  ios: "Ouvrez Réglages, Général, Mise à jour logicielle, puis installez la mise à jour proposée.",
  navigateur: "Mettez votre navigateur à jour, puis rouvrez cette page.",
};

/** Couleurs et marges écrites sur place : sur ces téléphones, les feuilles de style d'ALTAIR ne sont pas lues. */
export function AppareilAncien({ ua }: { ua: string | null }) {
  const old = oldDevice(ua);
  if (!old) return null;
  return (
    <div
      role="status"
      data-appareil-ancien={old}
      style={{
        padding: "12px 16px",
        background: "#fff4e0",
        color: "#4a2c00",
        borderBottom: "1px solid #e0b060",
        font: "15px/1.45 system-ui, sans-serif",
      }}
    >
      <strong>Cette page s&apos;affiche mal : il manque une mise à jour.</strong> {WHAT[old]} Aucune mise à jour
      proposée ? Cet appareil est trop ancien : utilisez un autre téléphone ou un ordinateur.
    </div>
  );
}
