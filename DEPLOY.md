# Deploying One Health Hub (free tier, ~20 minutes)

The site runs as **two services**:

| Service | What it does | Host |
|---|---|---|
| `one-health-hub` (Node) | Website (built React app) + REST API (auth, records, pills) + `/ai` proxy | Render (free) |
| `one-health-hub-ai` (Python) | PredictMed chatbot + medical text simplifier | Render (free) |

Plus three free external accounts: **MongoDB Atlas**, **Cloudinary**, **Groq**.

## 1. Keys you need (all free)

| Variable | Where to get it | Used by |
|---|---|---|
| `GROQ_API_KEY` | https://console.groq.com/keys → *Create API Key* | AI service |
| `MONGODB_URI` | https://cloud.mongodb.com → create free **M0** cluster → *Database Access*: add a user → *Network Access*: add `0.0.0.0/0` → *Connect → Drivers* → copy the `mongodb+srv://...` string, put your password in, and add a db name (`/onehealthhub`) before the `?` | Node |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | https://console.cloudinary.com → *Dashboard* (all three shown there) | Node (report uploads) |
| `JWT_SECRET` | Any long random string. Render generates it for you. Locally: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` | Node |
| `AI_SERVICE_URL` | The URL Render gives the AI service, e.g. `https://one-health-hub-ai.onrender.com` | Node |

The old Hugging Face key (`HF_API_KEY`) is **no longer needed**.

## 2. Deploy on Render

1. Push this folder to your GitHub repo (replace the old contents).
2. Go to https://dashboard.render.com → **New + → Blueprint** → pick the repo. Render reads `render.yaml` and creates both services.
3. Paste the values it asks for (leave `AI_SERVICE_URL` as a placeholder for now) → **Apply**.
4. When `one-health-hub-ai` is live, copy its URL, open `one-health-hub` → **Environment** → set `AI_SERVICE_URL` to it → Save (it redeploys).
5. Open the `one-health-hub` URL — that is your live website.

Free Render services sleep after ~15 minutes idle; the first request after that takes ~30–60 s. A free uptime pinger (e.g. UptimeRobot hitting `/api/healthcare/health` and the AI `/health` every 10 min) keeps them awake.

## 3. Run locally

```bash
cp server/.env.example server/.env          # fill in the values
cp ai-service/.env.example ai-service/.env  # add GROQ_API_KEY
npm install && npm install --prefix client
pip install -r ai-service/requirements.txt
npm run dev      # Node :5000, React :5173, AI :5010
```
Open http://localhost:5173.

## What changed for speed (AI)

* **Model**: the old `llama3-70b-8192` was shut down by Groq (so the chatbot no longer worked). Now uses `openai/gpt-oss-20b`, Groq's fastest production model, with low reasoning effort. Override with `GROQ_MODEL`.
* **Streaming**: answers appear word-by-word instead of after the whole reply is generated.
* **Retrieval**: FAISS + Hugging Face API embeddings (a network call per question) → local BM25 search, ~0.1 ms.
* **Simplifier**: BioLinkBERT + torch (~2 GB, two model passes per term) → one Groq call returning JSON. Starts instantly and fits on free hosting.
* **No LangChain**, pooled keep-alive HTTPS connection, shorter prompt with a ~300-word answer target, and an in-memory cache for repeated questions.
* Both Python services merged into one (`ai-service/`).
