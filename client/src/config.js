// Central place for backend URLs.
// - VITE_API_URL: Node/Express API. Leave empty when the API serves the frontend (same origin).
// - VITE_AI_URL:  Python AI service (PredictMed chatbot + text simplifier).
//   Defaults to '/ai', which the Node server (and the Vite dev server) proxy to the AI service.
export const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const AI_URL = (import.meta.env.VITE_AI_URL || '/ai').replace(/\/$/, '');
