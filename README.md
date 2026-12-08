# 🏥 One Health Hub

🔗 **Live demo:** https://one-health-hub.onrender.com  
_(Free hosting: the first load after a period of inactivity can take up to a minute while the services wake up.)_

One Health Hub is a full-stack healthcare web application built during the **Advaya hackathon 2025** at BGSCET College, Bengaluru. It aims to improve healthcare accessibility, empower individuals to manage their health, and promote health democratization through smart technology.

## 🌟 Features

- 📁 **Medical Data Storage**  
  Securely store and access your medical records anytime.

- 💊 **Pill Tracking**  
  Set reminders and keep track of your medication schedules.

- 🌐 **Health Democratization Tools**  
  Access essential health information and resources with ease.

- 🤖 **Predictive Chatbot**  
  Get assistance for basic health-related queries through an AI-powered chatbot.

## 🚀 Tech Stack

- **Frontend**: React.js, Tailwind CSS  
- **Backend**: Node.js, Express.js  
- **Database**: MongoDB  
- **Authentication**: JWT (JSON Web Tokens)  
- **AI**: Flask service with BM25 retrieval over a medical knowledge base + Groq LLM (streaming)

## 🛠️ Installation & Deployment

See **[DEPLOY.md](DEPLOY.md)** for the API keys you need, local setup, and one-click deployment to Render.

```bash
cp server/.env.example server/.env && cp ai-service/.env.example ai-service/.env   # fill in keys
npm install && npm install --prefix client && pip install -r ai-service/requirements.txt
npm run dev
```

## 📁 Structure

- `client/` – React + Vite + Tailwind frontend
- `server/` – Node/Express API (MongoDB, JWT, Cloudinary); serves the built frontend and proxies `/ai`
- `ai-service/` – Python Flask AI service: PredictMed RAG chatbot (BM25 + Groq, streaming) and medical text simplifier
