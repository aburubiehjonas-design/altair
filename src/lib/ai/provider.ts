/**
 * Appel au modèle Claude (API Anthropic) derrière une petite couche ALTAIR : un seul point d'entrée, un transport simulé
 * pour les tests (ALTAIR_AI_TRANSPORT=mock), coût estimé au tarif public. Aucune donnée n'est envoyée sans clé configurée.
 */
import Anthropic from "@anthropic-ai/sdk";
import { toDecimal } from "@/lib/finance";

export const AI_MODEL = "claude-opus-5-5";
/** Tarif public lu le 28/11/2026 (dollars par million de jetons) : entrée, sortie, lecture et écriture du cache. */
export const AI_PRICE = { input: "4", output: "20", cacheRead: "0.2", cacheWrite: "5" } as const;

export type AiMessage = Anthropic.Beta.BetaMessage;
export type AiParam = Anthropic.Beta.BetaMessageParam;
export type AiTool = Anthropic.Beta.BetaTool;

export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly code: "auth" | "rate" | "network" | "refusal" | "other",
  ) {
    super(message);
  }
}

const mock = () => process.env.ALTAIR_AI_TRANSPORT === "mock";

/** Coût estimé d'une réponse, en dollars (chaîne décimale). */
export function costUsd(u: {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}): string {
  const m = toDecimal("1000000");
  return toDecimal(u.input_tokens)
    .mul(AI_PRICE.input)
    .add(toDecimal(u.output_tokens).mul(AI_PRICE.output))
    .add(toDecimal(u.cache_read_input_tokens ?? 0).mul(AI_PRICE.cacheRead))
    .add(toDecimal(u.cache_creation_input_tokens ?? 0).mul(AI_PRICE.cacheWrite))
    .div(m)
    .toDecimalPlaces(6)
    .toFixed(6);
}

function explain(e: unknown): AiProviderError {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
    return new AiProviderError("Clé refusée par Anthropic : vérifiez-la ou créez-en une nouvelle.", "auth");
  if (e instanceof Anthropic.RateLimitError)
    return new AiProviderError("Trop de demandes en même temps : réessayez dans une minute.", "rate");
  if (e instanceof Anthropic.APIConnectionError)
    return new AiProviderError("Impossible de joindre le service d'IA depuis ALTAIR pour l'instant.", "network");
  if (e instanceof Anthropic.APIError)
    return new AiProviderError(`Le service d'IA a répondu par une erreur (${e.status ?? "?"}).`, "other");
  return new AiProviderError("Erreur inconnue du service d'IA.", "other");
}

/** Vérifie la clé sans rien facturer (lecture de la fiche du modèle). */
export async function checkKey(apiKey: string): Promise<void> {
  if (mock()) {
    if (apiKey.includes("refuse"))
      throw new AiProviderError("Clé refusée par Anthropic : vérifiez-la ou créez-en une nouvelle.", "auth");
    return;
  }
  try {
    await new Anthropic({ apiKey, maxRetries: 1, timeout: 20_000 }).models.retrieve(AI_MODEL);
  } catch (e) {
    throw explain(e);
  }
}

/** Une étape de conversation (le modèle répond ou demande un outil). */
export async function complete(
  apiKey: string,
  req: { system: Anthropic.Beta.BetaTextBlockParam[]; tools: AiTool[]; messages: AiParam[] },
): Promise<AiMessage> {
  if (mock()) return mockComplete(req.messages);
  try {
    return await new Anthropic({ apiKey, maxRetries: 2, timeout: 180_000 }).beta.messages.create({
      model: AI_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system: req.system,
      tools: req.tools,
      messages: req.messages,
    });
  } catch (e) {
    throw explain(e);
  }
}

/** Transport simulé : demande l'outil « alertes », puis résume le résultat. */
function mockComplete(messages: AiParam[]): AiMessage {
  const last = messages[messages.length - 1]!;
  const blocks = Array.isArray(last.content) ? last.content : [];
  const result = blocks.find((b) => b.type === "tool_result") as Anthropic.Beta.BetaToolResultBlockParam | undefined;
  const usage = { input_tokens: 1200, output_tokens: 150, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const base = {
    id: `msg_mock_${Date.now()}`,
    type: "message",
    role: "assistant",
    model: AI_MODEL,
    stop_sequence: null,
    stop_details: null,
    container: null,
    context_management: null,
    usage,
  } as unknown as AiMessage;
  if (!result)
    return {
      ...base,
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "toolu_mock_1", name: "alertes", input: { etablissement: "tous" } }],
    } as unknown as AiMessage;
  const text = typeof result.content === "string" ? result.content : JSON.stringify(result.content);
  return {
    ...base,
    stop_reason: "end_turn",
    content: [
      { type: "text", text: `Réponse simulée d'après l'outil alertes : ${text.slice(0, 160)}`, citations: null },
    ],
  } as unknown as AiMessage;
}

/* ───────── Lecture d'un bon de livraison (photo ou PDF) ───────── */

export interface DeliveryNoteRead {
  supplierName: string | null;
  number: string | null;
  date: string | null;
  lines: {
    label: string;
    reference: string | null;
    quantity: string | null;
    unit: string | null;
    unitPriceHt: string | null;
    lineHt: string | null;
  }[];
}
export type DeliveryNoteMime = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";

const NOTE_TOOL: AiTool = {
  name: "bon_de_livraison",
  description: "Enregistre le contenu lu sur le bon de livraison, exactement tel qu'il est écrit.",
  input_schema: {
    type: "object",
    properties: {
      fournisseur: { type: ["string", "null"] },
      numero: { type: ["string", "null"], description: "Numéro du bon de livraison" },
      date: { type: ["string", "null"], description: "Date du bon au format AAAA-MM-JJ" },
      lignes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            libelle: { type: "string" },
            reference: { type: ["string", "null"] },
            quantite: {
              type: ["string", "null"],
              description: "Quantité livrée telle qu'écrite (ex. 12,5) ; null si illisible",
            },
            unite: { type: ["string", "null"], description: "kg, g, L, pièce, colis… tel qu'écrit" },
            prix_unitaire_ht: { type: ["string", "null"] },
            montant_ht: { type: ["string", "null"] },
          },
          required: ["libelle", "quantite"],
        },
      },
    },
    required: ["lignes"],
  },
};

const NOTE_PROMPT =
  "Lis ce bon de livraison de fournisseur de restaurant. Recopie chaque ligne de produit livré : libellé, référence, quantité livrée, unité, prix unitaire HT et montant HT, " +
  "exactement comme écrits (pas de calcul, pas de correction). Une valeur illisible ou absente vaut null. Ignore les totaux, la TVA, les consignes et les frais de port. Réponds uniquement en appelant l'outil bon_de_livraison, sans texte autour.";

const decStr = (v: unknown) => {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v)
    .replace(/[\s €]/g, "")
    .replace(",", ".");
  return /^-?\d{1,13}(\.\d{1,6})?$/.test(s) ? s : null;
};
const txt = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** Convertit la réponse de l'outil en lignes vérifiées (nombres décimaux en chaîne, jamais en flottant). */
export function parseDeliveryNote(input: unknown): DeliveryNoteRead {
  const o = (input ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(o.lignes) ? o.lignes : [];
  const date = txt(o.date, 10);
  return {
    supplierName: txt(o.fournisseur, 150),
    number: txt(o.numero, 60),
    date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    lines: rows.slice(0, 200).flatMap((r) => {
      const x = (r ?? {}) as Record<string, unknown>;
      const label = txt(x.libelle, 300);
      return label
        ? [
            {
              label,
              reference: txt(x.reference, 60),
              quantity: decStr(x.quantite),
              unit: txt(x.unite, 30),
              unitPriceHt: decStr(x.prix_unitaire_ht),
              lineHt: decStr(x.montant_ht),
            },
          ]
        : [];
    }),
  };
}

/**
 * Lit un bon de livraison avec le modèle (image ou PDF). Transport simulé : le contenu JSON placé après le marqueur
 * « ALTAIR-BL: » dans le fichier est renvoyé tel quel (tests et e2e), sinon un bon vide.
 */
export async function readDeliveryNote(
  apiKey: string,
  file: { bytes: Uint8Array; mime: DeliveryNoteMime },
): Promise<{ note: DeliveryNoteRead; costUsd: string }> {
  if (mock()) {
    const s = Buffer.from(file.bytes).toString("latin1");
    const i = s.indexOf("ALTAIR-BL:");
    let input: unknown = { lignes: [] };
    if (i >= 0)
      try {
        input = JSON.parse(Buffer.from(s.slice(i + 10), "latin1").toString("utf8"));
      } catch {
        throw new AiProviderError("Lecture simulée : contenu illisible.", "other");
      }
    return { note: parseDeliveryNote(input), costUsd: costUsd({ input_tokens: 1500, output_tokens: 300 }) };
  }
  const data = Buffer.from(file.bytes).toString("base64");
  const block: Anthropic.Beta.BetaContentBlockParam =
    file.mime === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
      : { type: "image", source: { type: "base64", media_type: file.mime, data } };
  let r: AiMessage;
  try {
    r = await new Anthropic({ apiKey, maxRetries: 2, timeout: 120_000 }).beta.messages.create({
      model: AI_MODEL,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      tools: [NOTE_TOOL],
      // claude-opus-5-5 refuse un outil imposé (400, audit IA-01) : choix libre, la consigne demande l'outil.
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: [block, { type: "text", text: NOTE_PROMPT }] }],
    });
  } catch (e) {
    throw explain(e);
  }
  const cost = costUsd(r.usage);
  if (r.stop_reason === "refusal")
    throw new AiProviderError("Le service d'IA a refusé de lire ce document.", "refusal");
  const call = r.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
  if (!call)
    throw new AiProviderError("Le bon de livraison n'a pas pu être lu : reprenez une photo plus nette.", "other");
  return { note: parseDeliveryNote(call.input), costUsd: cost };
}

/* ───────── Actualités Google : suggestion de texte (v0.133) ───────── */

export interface GooglePostAiInput {
  establishment: string;
  city: string | null;
  source: string;
  facts: string[];
  language: string;
  ctaLabel: string | null;
  forbiddenWords: string[];
  recentSummaries: string[];
}

const POST_TOOL: AiTool = {
  name: "actualite_google",
  description: "Enregistre le texte proposé pour l'actualité Google de l'établissement.",
  input_schema: {
    type: "object",
    properties: {
      texte: {
        type: "string",
        description: "Texte de l'actualité, 1 500 caractères au plus (idéalement 300 à 700), sans hashtag ni lien.",
      },
      raison: { type: "string", description: "Une phrase : pourquoi ce texte, à partir de quels faits." },
    },
    required: ["texte", "raison"],
  },
};

const POST_SYSTEM =
  "Tu rédiges les actualités Google (Google Business Profile) d'un restaurant. Règles : n'utilise QUE les faits fournis, " +
  "n'invente aucun prix, aucune date, aucun plat, aucune promotion ; aucun nom de client ; aucun lien ni numéro de téléphone (le bouton d'action est géré à part) ; " +
  "pas de hashtag ; ton chaleureux et professionnel ; 1 500 caractères au plus ; n'emploie aucun des mots interdits donnés ; " +
  "ne reprends pas les tournures des dernières actualités. Réponds uniquement en appelant l'outil actualite_google, sans texte autour.";

/** Texte d'une actualité Google proposé par le modèle à partir des faits réunis par ALTAIR. Transport simulé : texte déterministe. */
export async function suggestGooglePost(
  apiKey: string,
  input: GooglePostAiInput,
): Promise<{ suggestion: unknown; costUsd: string }> {
  if (mock()) {
    const all = input.facts.join(" ");
    if (all.includes("IA-ERREUR")) throw new AiProviderError("Erreur simulée du service d'IA.", "other");
    if (all.includes("IA-INVALIDE"))
      return { suggestion: { texte: "" }, costUsd: costUsd({ input_tokens: 800, output_tokens: 20 }) };
    return {
      suggestion: {
        texte:
          `Bonne nouvelle chez ${input.establishment} ! ${input.facts.join(". ")}. Au plaisir de vous accueillir.`.slice(
            0,
            1500,
          ),
        raison: `Simulation : ${input.facts[0] ?? input.source}.`,
      },
      costUsd: costUsd({ input_tokens: 900, output_tokens: 250 }),
    };
  }
  const user = [
    `Établissement : ${input.establishment}${input.city ? ` (${input.city})` : ""}`,
    `Langue : ${input.language}`,
    `Source : ${input.source}`,
    `Faits :\n- ${input.facts.join("\n- ")}`,
    input.ctaLabel ? `Bouton d'action affiché sous le texte : « ${input.ctaLabel} »` : "Aucun bouton d'action.",
    input.forbiddenWords.length ? `Mots interdits : ${input.forbiddenWords.join(", ")}` : "Aucun mot interdit.",
    input.recentSummaries.length
      ? `Dernières actualités (à ne pas répéter) :\n- ${input.recentSummaries.map((s) => s.slice(0, 200)).join("\n- ")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  let r: AiMessage;
  try {
    r = await new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 }).beta.messages.create({
      model: AI_MODEL,
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: POST_SYSTEM }],
      tools: [POST_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: user }],
    });
  } catch (e) {
    throw explain(e);
  }
  const cost = costUsd(r.usage);
  if (r.stop_reason === "refusal")
    throw new AiProviderError("Le service d'IA a refusé de proposer un texte.", "refusal");
  const call = r.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
  return { suggestion: call?.input ?? null, costUsd: cost };
}
