"""Fast in-memory BM25 retriever over the disease dataset.

Replaces the old FAISS + Hugging Face Inference API embeddings, which needed a
network round-trip (and an HF key) for every question. The dataset is small
(~136 diseases), so BM25 runs in well under a millisecond and needs no keys,
no GPU and almost no RAM.
"""
import json
import math
import os
import re
from collections import Counter

STOPWORDS = set(
    "a an and are as at be by can do does for from how i in is it its me my of on or "
    "should that the their there these this to was what when where which who why will "
    "with you your have has having about tell explain please".split()
)
TOKEN_RE = re.compile(r"[a-z0-9]+")


def tokenize(text):
    return [t for t in TOKEN_RE.findall(text.lower()) if t not in STOPWORDS and len(t) > 1]


def _join(value):
    if isinstance(value, list):
        parts = []
        for v in value:
            if isinstance(v, dict):
                parts.append(" | ".join(f"{k}: {_join(x)}" for k, x in v.items()))
            else:
                parts.append(str(v))
        return ", ".join(parts)
    if isinstance(value, dict):
        return " | ".join(f"{k}: {_join(x)}" for k, x in value.items())
    return str(value)


def format_disease(d):
    parts = [f"Disease Name: {d.get('name', 'Unknown')}",
             f"Description: {d.get('description', '')}"]
    for key in ("symptoms", "diagnosis", "treatment", "complications", "types",
                "causative_organisms", "classification", "risk_factors",
                "prevention", "epidemiology", "morphological_changes"):
        if key in d:
            parts.append(f"{key.replace('_', ' ').title()}: {_join(d[key])}")
    return "\n".join(parts)


class BM25Retriever:
    def __init__(self, path, k1=1.5, b=0.75):
        with open(path, "r", encoding="utf-8") as f:
            diseases = json.load(f)["diseases"]
        self.docs, self.names, self.doc_tokens = [], [], []
        for d in diseases:
            name = d.get("name", "Unknown")
            text = format_disease(d)
            self.docs.append(text)
            self.names.append(name)
            # Weight the disease name 3x so "what is malaria" hits Malaria first.
            self.doc_tokens.append(tokenize(text) + tokenize(name) * 3)
        self.k1, self.b = k1, b
        self.tf = [Counter(toks) for toks in self.doc_tokens]
        self.dl = [len(toks) for toks in self.doc_tokens]
        self.avgdl = sum(self.dl) / max(len(self.dl), 1)
        df = Counter()
        for toks in self.doc_tokens:
            df.update(set(toks))
        n = len(self.docs)
        self.idf = {t: math.log(1 + (n - f + 0.5) / (f + 0.5)) for t, f in df.items()}

    def search(self, query, k=3, max_chars=1800):
        q = tokenize(query)
        if not q:
            return []
        scores = []
        for i, tf in enumerate(self.tf):
            s = 0.0
            norm = self.k1 * (1 - self.b + self.b * self.dl[i] / self.avgdl)
            for t in q:
                f = tf.get(t)
                if f:
                    s += self.idf[t] * f * (self.k1 + 1) / (f + norm)
            if s > 0:
                scores.append((s, i))
        scores.sort(reverse=True)
        return [{"name": self.names[i], "text": self.docs[i][:max_chars], "score": round(s, 2)}
                for s, i in scores[:k]]


_default = None


def get_retriever():
    global _default
    if _default is None:
        here = os.path.dirname(os.path.abspath(__file__))
        _default = BM25Retriever(os.path.join(here, "diseases_dataset.json"))
    return _default
