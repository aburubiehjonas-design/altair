"""Fabrique `data/aide-mots.bin` : la proximité de sens des mots français, pour la recherche de l'aide (ADR-450).

À lancer à la main, seulement pour changer de source ou de taille. Le fichier produit est commité.
Source : vecteurs « Explosion fastText (OSCAR Common Crawl + Wikipedia) », licence CC0, tirés de fr_core_news_md 3.8.0
(https://github.com/explosion/spacy-models/releases). Les mots y sont rangés du plus courant au plus rare : ce rang choisit
les mots gardés et leur poids (loi de Zipf).

  python3 -m venv /tmp/v && /tmp/v/bin/pip install numpy msgpack
  /tmp/v/bin/python scripts/aide-vecteurs.py <dossier vocab du modèle> data/aide-mots.bin

Format (petit-boutiste) : u32 mots, u32 lignes, u32 dimensions, u32 octets du texte ; mots séparés par des retours à la
ligne ; bourrage à 4 octets ; u16 ligne de chaque mot ; u8 poids de chaque mot ; i8 lignes × dimensions.
"""

import json
import re
import struct
import sys
import unicodedata

import msgpack
import numpy as np

DIMS = 100
MAX_RANK = 110_000
MASK = 2**64 - 1
MUL = 0xC6A4A7935BD1E995


def spacy_hash(text: str) -> int:
    """MurmurHash64A, graine 1 : la clé des mots dans spaCy."""
    data = text.encode()
    h = (1 ^ (len(data) * MUL)) & MASK
    whole = len(data) // 8
    for i in range(whole):
        k = int.from_bytes(data[8 * i : 8 * i + 8], "little") * MUL & MASK
        k = (k ^ (k >> 47)) * MUL & MASK
        h = (h ^ k) * MUL & MASK
    rest = data[8 * whole :]
    if rest:
        h = (h ^ int.from_bytes(rest, "little")) * MUL & MASK
    h = (h ^ (h >> 47)) * MUL & MASK
    return h ^ (h >> 47)


def search_key(word: str) -> str:
    """Comme `searchKey` (src/lib/search/pages.ts) pour un seul mot."""
    plain = unicodedata.normalize("NFD", word.lower().replace("œ", "oe").replace("æ", "ae"))
    plain = "".join(c for c in plain if unicodedata.category(c) != "Mn")
    return re.sub(r"s$|(u)x$", lambda m: m.group(1) or "", plain) if len(plain) > 3 else plain


def main(vocab: str, out: str) -> None:
    vectors = np.load(f"{vocab}/vectors")
    with open(f"{vocab}/key2row", "rb") as f:
        rows = msgpack.unpackb(f.read(), strict_map_key=False)
    with open(f"{vocab}/strings.json") as f:
        strings = json.load(f)
    by_hash = {spacy_hash(w): w for w in strings}
    best: dict[str, tuple[int, float]] = {}
    for rank, (key_hash, row) in enumerate(rows.items(), start=1):
        if rank > MAX_RANK:
            break
        word = by_hash.get(key_hash, "")
        if re.fullmatch(r"[a-zà-ÿœæ]{2,24}", word):
            best.setdefault(search_key(word), (row, 0.1 / rank))
    unit = vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-9)
    _, _, axes = np.linalg.svd(unit - unit.mean(0), full_matrices=False)
    small = unit @ axes[:DIMS].T
    small /= np.maximum(np.linalg.norm(small, axis=1, keepdims=True), 1e-9)
    words = sorted(best)
    used = sorted({best[w][0] for w in words})
    index = {row: i for i, row in enumerate(used)}
    # Les nombres sont petits : chaque ligne utilise toute l'échelle, seule sa direction compte.
    table = small[used]
    table = np.round(table / np.abs(table).max(axis=1, keepdims=True) * 127).astype(np.int8)
    text = "\n".join(words).encode()
    text += b"\n" * (-len(text) % 4)
    weights = bytes(max(1, round(255 * 1e-3 / (1e-3 + best[w][1]))) for w in words)
    with open(out, "wb") as f:
        f.write(struct.pack("<4I", len(words), len(used), DIMS, len(text)))
        f.write(text)
        f.write(np.array([index[best[w][0]] for w in words], dtype="<u2").tobytes())
        f.write(weights)
        f.write(table.tobytes())
    print(len(words), "mots,", len(used), "lignes")


main(sys.argv[1], sys.argv[2])
