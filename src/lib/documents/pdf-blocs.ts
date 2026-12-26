/** Ce qu'un document PDF peut contenir (voir `pdf.ts`). */
export type Block =
  | { kind: "title"; text: string }
  | { kind: "subtitle"; text: string }
  /** `keep` : hauteur (en points) à garder sur la même page que le titre. */
  | { kind: "heading"; text: string; keep?: number }
  | { kind: "para"; text: string; bold?: boolean; align?: "left" | "right" | "center"; size?: number }
  | { kind: "list"; items: string[] }
  | { kind: "space"; size?: number }
  /** Image PNG facultative sous chaque colonne (signature tracée à l'écran, v0.101). */
  | {
      kind: "signatures";
      left: string[];
      right: string[];
      leftImage?: Uint8Array | null;
      rightImage?: Uint8Array | null;
      /** v0.272 : date et heure sous la signature apposée. */ leftCaption?: string;
      rightCaption?: string;
      /** v0.286 : tampon de la société à côté de la signature de l'employeur, et décalages choisis à l'écran (points). */
      leftStamp?: { bytes: Uint8Array; mime: string } | null;
      rightStamp?: { bytes: Uint8Array; mime: string } | null;
      leftOffset?: Offset;
      rightOffset?: Offset;
      leftStampOffset?: Offset;
      rightStampOffset?: Offset;
    }
  /** QR code PNG centré, à scanner sur une table. */
  | { kind: "qr"; png: Uint8Array; side: number }
  /** Photos JPEG, deux par ligne, jamais coupées entre deux pages. */
  | { kind: "photos"; jpegs: Uint8Array[] }
  /** Cachet de vérification (v0.172) : QR code PNG à gauche, lignes de texte à droite, dans un cadre. */
  | { kind: "seal"; qr: Uint8Array; lines: string[] }
  /** Tableau : largeurs relatives, cellules sur plusieurs lignes, en-tête répété après un saut de page. */
  | {
      kind: "table";
      columns: { label: string; width: number; align?: "left" | "right" }[];
      rows: string[][];
      size?: number;
    };

export type Offset = { dx: number; dy: number };
export interface PdfMeta {
  title: string;
  author: string;
  subject?: string;
  footer?: string;
  /** v0.286 : paraphes en bas à droite de chaque page (contrats et avenants), ex. « J.D. · L.M. ». */
  initials?: string;
}

export type Bloc<K extends Block["kind"]> = Extract<Block, { kind: K }>;
