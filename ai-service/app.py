"""One Health Hub AI service.

Combines the two old Python services into one:
  * PredictMed medical Q&A (RAG)      -> /api/healthcare/answer, /api/healthcare/stream
  * Health democratization simplifier -> /api/medical/simplify (+ legacy /simplify)

Why it is faster than before:
  * Retrieval is local BM25 (sub-millisecond) instead of a Hugging Face API call per question.
  * The simplifier makes ONE LLM call instead of running BioLinkBERT twice per medical term,
    and no longer loads torch/transformers (~2 GB) at startup.
  * Answers stream token-by-token, so text appears in well under a second.
  * Repeated questions are served from an in-memory cache.
"""
import json
import os
import threading
from collections import OrderedDict

from dotenv import load_dotenv

load_dotenv()

from flask import Flask, Response, jsonify, request, stream_with_context  # noqa: E402
from flask_cors import CORS  # noqa: E402

import llm  # noqa: E402
from retriever import get_retriever  # noqa: E402

app = Flask(__name__)
origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "*").split(",") if o.strip()]
CORS(app, origins=origins, expose_headers=["X-Sources"])

retriever = get_retriever()  # built once at startup (~10 ms)

DISCLAIMER = ("\n\n⚠️ Remember: This information is for educational purposes only. "
              "Please consult a healthcare professional for medical advice.")

SYSTEM_PROMPT = """You are PredictMed, the medical information assistant of One Health Hub.
Rules:
- Only answer questions about medicine, health, diseases, symptoms, or healthcare. For anything else reply exactly: "I can only provide information about medical and health-related topics. Please ask me about health, diseases, symptoms, or medical conditions."
- Use the medical context when it is relevant; otherwise rely on well-established medical knowledge.
- Be clear and concise. For a condition, use short sections: Overview, Common Symptoms, Diagnosis, Possible Complications, Treatment. Skip sections that don't apply.
- Use plain language a non-specialist understands. Keep the whole answer under about 300 words.
- If symptoms sound like an emergency (e.g. chest pain, stroke signs, trouble breathing), tell the user to seek emergency care immediately.
- Never claim to diagnose the user. Do not add a disclaimer; the app adds one."""

SIMPLIFY_PROMPT = """You turn medical text into plain language for patients.
Return a JSON object with exactly these keys:
  "simplified_text": the full text rewritten in simple, everyday English (keep all the facts),
  "explanations": a list of {"term": <medical term from the text>, "explanation": <one short plain-English sentence>} for each medical term in the text (max 10).
If the text contains no medical content, return the text unchanged and an empty list."""


class LRUCache:
    def __init__(self, size=256):
        self.size, self.data, self.lock = size, OrderedDict(), threading.Lock()

    def get(self, key):
        with self.lock:
            if key in self.data:
                self.data.move_to_end(key)
                return self.data[key]
        return None

    def set(self, key, value):
        with self.lock:
            self.data[key] = value
            self.data.move_to_end(key)
            while len(self.data) > self.size:
                self.data.popitem(last=False)


answer_cache = LRUCache(int(os.getenv("CACHE_SIZE", "256")))
simplify_cache = LRUCache(int(os.getenv("CACHE_SIZE", "256")))


def _norm(text):
    return " ".join(text.lower().split())


def _read_question():
    data = request.get_json(silent=True) or {}
    q = (data.get("question") or data.get("message") or "").strip()
    if not q:
        return None, (jsonify({"answer": "Error: 'question' field is required", "sources": []}), 400)
    if len(q) < 5:
        return None, (jsonify({"answer": "⚠️ Please enter a more detailed question.", "sources": []}), 200)
    if len(q) > 2000:
        q = q[:2000]
    return q, None


def _build_messages(question):
    hits = retriever.search(question, k=3)
    context = "\n\n---\n\n".join(h["text"] for h in hits) or "No matching entries in the database."
    sources = [f"Medical Database - {h['name']}" for h in hits]
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": f"Medical context:\n{context}\n\nQuestion: {question}"},
    ]
    return messages, sources


@app.get("/")
@app.get("/test")
@app.get("/health")
def health():
    return jsonify({"status": "healthy", "service": "one-health-hub-ai", "model": llm.MODEL,
                    "diseases_indexed": len(retriever.docs)})


@app.post("/api/healthcare/answer")
def health_answer():
    """Non-streaming answer (kept for compatibility)."""
    question, err = _read_question()
    if err:
        return err
    key = _norm(question)
    cached = answer_cache.get(key)
    if cached:
        return jsonify(cached)
    messages, sources = _build_messages(question)
    try:
        answer = llm.complete(messages).strip()
    except Exception as e:  # noqa: BLE001
        return jsonify({"answer": f"❌ Error: {e}", "sources": []}), 502
    result = {"answer": answer + DISCLAIMER, "sources": sources}
    answer_cache.set(key, result)
    return jsonify(result)


@app.post("/api/healthcare/stream")
def health_stream():
    """Streams the answer as plain text chunks. Sources are in the X-Sources header."""
    question, err = _read_question()
    if err:
        return err
    key = _norm(question)
    cached = answer_cache.get(key)
    headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}

    if cached:
        headers["X-Sources"] = json.dumps(cached["sources"])
        return Response(cached["answer"], mimetype="text/plain", headers=headers)

    messages, sources = _build_messages(question)
    headers["X-Sources"] = json.dumps(sources)

    def generate():
        parts = []
        try:
            for chunk in llm.stream(messages):
                parts.append(chunk)
                yield chunk
        except Exception as e:  # noqa: BLE001
            yield f"\n\n❌ Error: {e}"
            return
        yield DISCLAIMER
        answer_cache.set(key, {"answer": "".join(parts).strip() + DISCLAIMER, "sources": sources})

    return Response(stream_with_context(generate()), mimetype="text/plain", headers=headers)


@app.route("/api/medical/simplify", methods=["POST"])
@app.route("/simplify", methods=["POST"])
def simplify():
    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()
    if not text:
        return jsonify({"error": "Please enter some text"}), 400
    text = text[:4000]
    key = _norm(text)
    cached = simplify_cache.get(key)
    if cached:
        return jsonify(cached)
    try:
        raw = llm.complete(
            [{"role": "system", "content": SIMPLIFY_PROMPT}, {"role": "user", "content": text}],
            json_mode=True, max_tokens=1200)
        parsed = json.loads(raw)
    except Exception as e:  # noqa: BLE001
        return jsonify({"error": f"Simplifier failed: {e}"}), 502
    simplified = str(parsed.get("simplified_text") or text)
    explanations = [
        {"term": str(x.get("term", "")), "explanation": str(x.get("explanation", ""))}
        for x in (parsed.get("explanations") or []) if isinstance(x, dict) and x.get("term")
    ]
    result = {"answer": simplified, "simplified_text": simplified, "explanations": explanations}
    simplify_cache.set(key, result)
    return jsonify(result)


if __name__ == "__main__":
    port = int(os.getenv("PORT", "5010"))
    print(f"🏥 One Health Hub AI service on http://localhost:{port} (model: {llm.MODEL})")
    app.run(host="0.0.0.0", port=port, debug=False, threaded=True)
