"""Verify LocalEmbedder 'auto' mode gracefully initializes and returns normalized vectors."""

import numpy as np

from backend.rag import LocalEmbedder


def test_local_embedder_auto_graceful_fallback() -> None:
    embedder = LocalEmbedder(provider="auto")
    vecs = embedder.embed_texts(["Робототехника и экономика цепочек поставок", "Robotics and tariffs"])
    assert len(vecs) == 2
    assert vecs[0].shape == vecs[1].shape
    assert np.isclose(np.linalg.norm(vecs[0]), 1.0, atol=1e-4)
