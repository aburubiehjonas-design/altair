/**
 * AltairPDF : retrouver la table des objets d'un PDF dont la fin manque ou est abîmée. Depuis PDF 1.5, cette table (qui
 * porte aussi le chiffrement) est un objet comme un autre, souvent intact ; seul le renvoi final vers elle est perdu, et
 * le qpdf du serveur (11.3) renonce alors. Règle pure : rend des copies terminées par un renvoi correct, à essayer.
 */
const LOOK_BACK = 2000;

/** Position des objets « table », de la fin vers le début : la dernière (mises à jour), puis la première (PDF linéarisé). */
function tableOffsets(text: string): number[] {
  const at = (mark: number) => {
    if (mark < 0) return -1;
    const from = Math.max(0, mark - LOOK_BACK);
    const head = [...text.slice(from, mark).matchAll(/\b\d{1,10} \d{1,5} obj\b/g)].at(-1);
    return head ? from + head.index : -1;
  };
  const found = [at(text.lastIndexOf("/XRef")), at(text.indexOf("/XRef"))].filter((n) => n >= 0);
  return [...new Set(found)];
}

export function withFoundTable(bytes: Uint8Array): Buffer[] {
  const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return tableOffsets(source.toString("latin1")).map((offset) =>
    Buffer.concat([source, Buffer.from(`\nstartxref\n${offset}\n%%EOF\n`)]),
  );
}
