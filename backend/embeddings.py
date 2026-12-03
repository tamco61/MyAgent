"""Local text embeddings abstraction (FastEmbed ONNX, Ollama, deterministic offline hash)."""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any

import httpx
import numpy as np

TOKEN_RE = re.compile(r"[A-Za-zА-Яа-яЁё0-9_]{2,}", re.UNICODE)
HASH_DIM = 384


def _normalize_vec(vec: np.ndarray) -> np.ndarray:
    norm = float(np.linalg.norm(vec))
    if norm <= 1e-12:
        return vec.astype(np.float32)
    return (vec / norm).astype(np.float32)


def _hash_embed(text: str, dim: int = HASH_DIM) -> np.ndarray:
    """Deterministic multilingual word + char-ngram hashed embedding (offline fallback)."""
    vec = np.zeros(dim, dtype=np.float32)
    tokens = TOKEN_RE.findall(text.lower())
    if not tokens:
        return vec
    for tok in tokens:
        # Word feature + character 3/4-grams for Russian/English morphology resilience
        features = [f"w:{tok}"]
        if len(tok) >= 4:
            for i in range(len(tok) - 2):
                features.append(f"c3:{tok[i : i + 3]}")
        for feat in features:
            digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
            h = int.from_bytes(digest[:4], "little")
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[h % dim] += sign * (1.2 if feat.startswith("w:") else 0.45)
    return _normalize_vec(vec)


class LocalEmbedder:
    """Embedding abstraction supporting FastEmbed (ONNX), Ollama, and deterministic offline hash."""

    def __init__(
        self,
        provider: str = "auto",
        model_name: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
    ) -> None:
        self.requested_provider = provider
        self.model_name = model_name
        self.active_backend: str = "hash"
        self.signature: str = f"hash:v1:{HASH_DIM}"
        self._fastembed_model: Any = None
        self._initialized = False

    def _ensure_init(self) -> None:
        if self._initialized:
            return
        self._initialized = True
        if self.requested_provider == "hash":
            self.active_backend = "hash"
            self.signature = f"hash:v1:{HASH_DIM}"
            return

        if self.requested_provider == "ollama":
            self.active_backend = "ollama"
            self.signature = f"ollama:{self.model_name}"
            return

        if self.requested_provider in ("auto", "fastembed"):
            cache_dir = str(Path.home() / ".cache" / "fastembed")
            try:
                from fastembed import TextEmbedding

                try:
                    self._fastembed_model = TextEmbedding(
                        model_name=self.model_name,
                        cache_dir=cache_dir,
                        local_files_only=True,
                    )
                except Exception:
                    # Only attempt network download when huggingface.co responds quickly
                    with httpx.Client(timeout=1.5) as probe_client:
                        probe_client.head("https://huggingface.co")
                    self._fastembed_model = TextEmbedding(
                        model_name=self.model_name,
                        cache_dir=cache_dir,
                    )

                probe = list(self._fastembed_model.embed(["probe"]))
                dim = len(probe[0])
                self.active_backend = "fastembed"
                self.signature = f"fastembed:{self.model_name}:{dim}"
                return
            except Exception:
                # Fall back gracefully so offline/sandbox runs stay instantaneous
                self._fastembed_model = None

        self.active_backend = "hash"
        self.signature = f"hash:v1:{HASH_DIM}"

    def embed_texts(self, texts: list[str]) -> list[np.ndarray]:
        self._ensure_init()
        if not texts:
            return []
        if self.active_backend == "fastembed" and self._fastembed_model is not None:
            raw = list(self._fastembed_model.embed(texts))
            return [_normalize_vec(np.asarray(v, dtype=np.float32)) for v in raw]

        if self.active_backend == "ollama":
            vectors: list[np.ndarray] = []
            try:
                with httpx.Client(timeout=20.0) as client:
                    for text in texts:
                        resp = client.post(
                            "http://localhost:11434/api/embeddings",
                            json={"model": self.model_name, "prompt": text},
                        )
                        resp.raise_for_status()
                        emb = resp.json()["embedding"]
                        vectors.append(_normalize_vec(np.asarray(emb, dtype=np.float32)))
                return vectors
            except Exception:
                # Fall back to hash embeddings if Ollama isn't serving
                return [_hash_embed(t) for t in texts]

        return [_hash_embed(t) for t in texts]

    def embed_query(self, query: str) -> np.ndarray:
        res = self.embed_texts([query])
        return res[0] if res else _hash_embed(query)
