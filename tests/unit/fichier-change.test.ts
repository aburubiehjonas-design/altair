import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { MESSAGE_COUPURE, MESSAGE_MUET, envoiSansCoupure, fichierChange, sansCoupure } from "@/lib/web/coupure-reseau";

vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/equipe/fiche-actions", () => ({ generateDocumentAction: vi.fn() }));
import { modelesAffiches } from "@/app/(app)/equipe/[id]/document-form";

/** Fichier corrigé sur le disque après son choix : Chrome refuse d'en lire un octet. */
const corrige = () => {
  const f = new File(["a;b"], "tarif.csv");
  f.slice = () =>
    ({ arrayBuffer: () => Promise.reject(new DOMException("changé", "NotReadableError")) }) as unknown as Blob;
  return f;
};
/** FormData recopie les fichiers : on garde l'objet tel quel, comme le fait le navigateur avec un fichier du disque. */
const envoi = (f: File) => {
  const fd = new FormData();
  fd.set("note", "x");
  fd.set("file", f);
  fd.values = () => ["x", f][Symbol.iterator]() as ReturnType<FormData["values"]>;
  return fd;
};
const coupure = () => Promise.reject(new TypeError("Failed to fetch"));
const A_RECHOISIR = /^« tarif\.csv » a été modifié ou déplacé .* choisissez-le de nouveau\.$/;
const idle = { status: "idle", message: null as string | null };

describe("fichier modifié après son choix (C12-288)", () => {
  it("ne dit rien d'un fichier lisible, d'un champ vide ou d'un texte", async () => {
    expect(await fichierChange(["x", new File([], ""), new File(["a"], "a.csv")])).toBeNull();
    expect(await fichierChange(["x", corrige()])).toMatch(A_RECHOISIR);
  });
  it("formulaire : demande de rechoisir le fichier au lieu d'accuser le réseau", async () => {
    expect((await sansCoupure<typeof idle>(coupure)(idle, envoi(corrige()))).message).toMatch(A_RECHOISIR);
    expect((await sansCoupure<typeof idle>(coupure)(idle, envoi(new File(["a"], "a.csv")))).message).toBe(
      MESSAGE_COUPURE,
    );
  });
  it("import : même message, et une vraie coupure ou un redémarrage gardent le leur", async () => {
    const siCoupure = { status: "error" as const, message: MESSAGE_COUPURE };
    const sain = envoi(new File(["a"], "a.csv"));
    const r = await envoiSansCoupure(coupure(), siCoupure, envoi(corrige()));
    expect(r.status).toBe("error");
    expect(r.message).toMatch(A_RECHOISIR);
    expect(await envoiSansCoupure(coupure(), siCoupure, sain)).toEqual(siCoupure);
    const muet = Promise.reject(new Error("An unexpected response was received from the server."));
    expect((await envoiSansCoupure(muet, siCoupure, sain)).message).toBe(MESSAGE_MUET);
  });
});

describe("même fichier rechoisi après correction (C12-289)", () => {
  // Le navigateur n'envoie aucun événement si le champ porte déjà ce fichier : vu dans Chromium le 27/12/2026.
  it("import de fiches : le champ est vidé après chaque lecture", () => {
    expect(readFileSync("src/app/(app)/menus/importer/recipe-import.tsx", "utf8")).toContain('e.target.value = "";');
  });
  it("tarifs : le champ reçoit une copie, jamais le fichier du disque", () => {
    const code = readFileSync("src/app/(app)/fournisseurs/[id]/tarifs/price-drop.tsx", "utf8");
    expect(code).toContain("new File([raw], raw.name");
    expect(code.match(/requestSubmit\(\)/g)).toHaveLength(1);
  });
});

describe("Générer un document (C12-291)", () => {
  const models = [
    { value: "contrat~1", label: "Contrat de travail", detail: "CDI" },
    { value: "acompte~", label: "Demande d'acompte", detail: "" },
  ];
  it("le modèle choisi reste dans la liste, donc dans l'envoi, quelle que soit la recherche", () => {
    expect(modelesAffiches(models, "zzz", "contrat~1").map((m) => m.value)).toEqual(["contrat~1"]);
    expect(modelesAffiches(models, "acompte", "contrat~1")).toHaveLength(2);
    expect(modelesAffiches(models, "zzz", "")).toEqual([]);
  });
});
