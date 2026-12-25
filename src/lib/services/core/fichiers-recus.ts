/**
 * Entrée des fichiers envoyés à ALTAIR (audit 360° chantier 13, tour 50) : tout fichier de formulaire passe par
 * `octetsRecus` ; un fichier reçu en morceaux ou par e-mail, par `estInfecte` une fois entier. Le test `antivirus` refuse
 * une lecture directe dans un écran.
 */
import { db } from "@/lib/db/pool";
import { currentTenant } from "@/lib/db/tenant";
import { REFUS_VIRUS, analyser } from "@/lib/files/antivirus";
import { noteRefusal } from "@/lib/actions/refusal";
import { writeAudit } from "@/lib/services/core/audit";

/** Vrai si l'antivirus y trouve un virus. Le journal garde le nom du virus, jamais celui du fichier (il peut nommer une personne). */
export async function estInfecte(bytes: Uint8Array, userId: string | null = null): Promise<boolean> {
  const v = await analyser(bytes);
  if (typeof v !== "object") return false;
  await consigner(v.virus, bytes.byteLength, userId);
  return true;
}

async function consigner(virus: string, octets: number, userId: string | null) {
  console.warn(`[antivirus] fichier refusé : ${virus}`);
  const organizationId = currentTenant();
  if (organizationId)
    await writeAudit(db, {
      organizationId,
      userId,
      action: "file.infected",
      entityType: "organization",
      entityId: organizationId,
      after: { virus, octets },
    });
}

async function personneConnectee(): Promise<string | null> {
  try {
    // Importé ici : la session n'existe que dans une requête, et ce fichier sert aussi aux tâches de fond.
    const { currentSession } = await import("@/lib/auth/session");
    return (await currentSession())?.user.id ?? null;
  } catch {
    return null; // hors d'une requête
  }
}

/** Ce que reçoit l'écran à la place d'un fichier infecté : ni photo, ni PDF, ni tableau, donc refusé par tous les contrôles. */
const REMPLACANT = new TextEncoder().encode("Fichier retiré par l'antivirus");

/**
 * Contenu d'un fichier de formulaire. Infecté, il n'atteint jamais le reste du code : un texte sans valeur prend sa place, le
 * contrôle de format habituel le refuse, et le bas de l'écran dit pourquoi.
 */
export async function octetsRecus(file: Blob): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Seulement antivirus allumé : la personne connectée est notée au journal, avec le virus trouvé.
  const verdict = await analyser(bytes);
  if (typeof verdict !== "object") return bytes;
  await consigner(verdict.virus, bytes.byteLength, await personneConnectee());
  await noteRefusal(REFUS_VIRUS);
  return REMPLACANT.slice();
}
