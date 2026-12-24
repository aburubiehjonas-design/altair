/**
 * Droit à l'effacement dans les conversations avec IA.LTAIR (audit 360°, C13-093) : une réponse enregistrée peut citer un client
 * qui a réservé ou un salarié. Quand cette personne est effacée, les échanges qui la nomment partent aussi, chez tous les
 * membres. Rien d'autre n'est perdu : chaque réponse se recalcule en reposant la question.
 * Un nom d'un seul mot (« Petit ») n'est cherché que là où une réponse écrit un nom, jamais dans une phrase ordinaire.
 */
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { contient } from "@/lib/db/contient";
import { schema, type DB } from "@/lib/db/pool";
import { sansAccent } from "@/lib/format/sans-accent";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const C = schema.aiConversations,
  M = schema.aiMessages;
const PAR_LOT = 50;

const mots = (v: string) => sansAccent(v).match(/[\p{L}\p{N}]+/gu) ?? [];
const suite = (xs: readonly string[]) => ` ${xs.join(" ")} `;

/** Un texte nomme-t-il cette personne ? « Jean Dupont », « Dupont Jean », ou « Dupont » seul dans une case de tableau. Règle pure. */
export function nommeDans(texte: string, nom: string): boolean {
  const n = mots(nom);
  if (!n.length) return false;
  if (n.length === 1) return texte.split(/\n| · |«|»/).some((x) => suite(mots(x)) === suite(n));
  const t = suite(mots(texte));
  return n.some((_, i) => t.includes(suite([...n.slice(i), ...n.slice(0, i)])));
}

/** Efface les échanges qui nomment ces personnes. À appeler dans la transaction de l'effacement, avec les noms d'avant. */
export async function oublierDansConversations(tx: Tx, org: string, noms: Iterable<string>): Promise<void> {
  const liste = [...new Set([...noms].map((n) => n.trim()))].filter((n) => mots(n).join("").length >= 2);
  for (let i = 0; i < liste.length; i += PAR_LOT) {
    const lot = liste.slice(i, i + PAR_LOT);
    const cles = [...new Set(lot.map((n) => mots(n).reduce((a, b) => (b.length > a.length ? b : a))))];
    const lus = await tx
      .select({ conversation: M.conversationId, content: M.content })
      .from(M)
      .where(and(eq(M.organizationId, org), or(...cles.map((c) => contient(M.content, `%${c}%`)))));
    const parConversation = new Map<string, Set<string>>();
    for (const m of lus)
      for (const nom of lot)
        if (nommeDans(m.content, nom))
          parConversation.set(m.conversation, (parConversation.get(m.conversation) ?? new Set()).add(nom));
    for (const [id, cites] of parConversation) await nettoyer(tx, org, id, [...cites]);
  }
}

/** Dans une conversation qui cite la personne, sa question (« la réservation de dupont ») part avec la réponse. */
async function nettoyer(tx: Tx, org: string, id: string, noms: string[]) {
  const ici = and(eq(M.organizationId, org), eq(M.conversationId, id));
  const messages = await tx
    .select({ id: M.id, role: M.role, content: M.content, tools: M.tools })
    .from(M)
    .where(ici)
    .orderBy(asc(M.createdAt));
  const seuls = noms.filter((n) => mots(n).length === 1).map((n) => suite(mots(n)));
  const cite = (texte: string) =>
    noms.some((n) => nommeDans(texte, n)) || seuls.some((n) => suite(mots(texte)).includes(n));
  const partis = new Set<string>();
  messages.forEach((m, i) => {
    // La réponse garde aussi la question d'avant (« et samedi ? ») : elle est relue avec le reste.
    if (!cite(m.content) && !cite(JSON.stringify(m.tools))) return;
    partis.add(m.id);
    const voisin = messages[m.role === "user" ? i + 1 : i - 1];
    if (voisin && voisin.role !== m.role) partis.add(voisin.id);
  });
  if (partis.size === messages.length) {
    await tx.delete(C).where(and(eq(C.organizationId, org), eq(C.id, id)));
    return;
  }
  await tx.delete(M).where(and(ici, inArray(M.id, [...partis])));
  const reste = messages.find((m) => !partis.has(m.id) && m.role === "user");
  // Le titre est la première question : celle qui reste prend sa place.
  if (partis.has(messages[0]!.id))
    await tx
      .update(C)
      .set({ title: reste?.content.slice(0, 80) ?? "Conversation" })
      .where(and(eq(C.organizationId, org), eq(C.id, id)));
}
