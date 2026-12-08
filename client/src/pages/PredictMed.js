import React, { useState, useRef, useEffect } from "react";
import { Send, MessageCircle, Loader } from "lucide-react";
import { AI_URL } from "../config";

function PredictMed() {
  const [input, setInput] = useState("");
  const [chatHistory, setChatHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef(null);

  // Auto-scroll to bottom when chat history updates
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [chatHistory]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const question = input.trim();
    if (!question || loading) return;

    const now = new Date().toISOString();
    setChatHistory((prev) => [
      ...prev,
      { type: "user", text: question, timestamp: now },
      { type: "bot", text: "", timestamp: now, streaming: true },
    ]);
    setInput("");
    setLoading(true);

    // Update the last (bot) message in place as chunks arrive.
    const updateBot = (fn) =>
      setChatHistory((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = fn(copy[copy.length - 1]);
        return copy;
      });

    try {
      const response = await fetch(`${AI_URL}/api/healthcare/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });

      if (!response.ok) {
        let msg = `HTTP error! status: ${response.status}`;
        try {
          const data = await response.json();
          if (data.answer) msg = data.answer;
        } catch { /* ignore */ }
        throw new Error(msg);
      }

      // Short questions etc. come back as JSON, answers come back as a text stream.
      if ((response.headers.get("content-type") || "").includes("application/json")) {
        const data = await response.json();
        updateBot((m) => ({ ...m, text: data.answer, streaming: false }));
      } else {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let text = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          text += decoder.decode(value, { stream: true });
          const snapshot = text;
          updateBot((m) => ({ ...m, text: snapshot }));
        }
        updateBot((m) => ({ ...m, streaming: false, timestamp: new Date().toISOString() }));
      }
    } catch (error) {
      console.error("Chat error:", error);
      updateBot((m) => ({
        ...m,
        streaming: false,
        text: `Error: ${
          error.message === "Failed to fetch"
            ? "Could not reach the AI service. If it was idle it may be waking up — try again in a few seconds."
            : error.message
        }`,
      }));
    }

    setLoading(false);
  };

  // Format timestamp to readable time
  const formatTime = (timestamp) => {
    const date = new Date(timestamp);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="flex flex-col h-screen max-h-screen bg-gray-50 text-gray-800">
      {/* Header */}
      <div className="bg-white p-4 shadow-md">
        <div className="max-w-4xl mx-auto">
          <h2 className="text-2xl font-bold text-gray-800 flex items-center">
            <MessageCircle className="mr-2 text-blue-600" />
            Medical Q&A Assistant
          </h2>
          <p className="text-blue-600 mt-2">
            Ask medical questions and get expert explanations
          </p>
        </div>
      </div>

      {/* Chat Container - using flex-1 for proper height calculation without scrollbar */}
      <div className="flex-1 overflow-hidden p-4 max-w-4xl mx-auto w-full">
        <div className="h-full overflow-y-auto" style={{ paddingRight: "5px" }}>
          {chatHistory.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-gray-500">
              <MessageCircle size={48} className="mb-4 text-blue-500 opacity-70" />
              <p className="text-lg">Ask a medical question to get started</p>
              <p className="text-sm mt-2">Example: "What is hypertension and how is it treated?"</p>
            </div>
          ) : (
            <div className="space-y-4">
              {chatHistory.map((msg, index) => (
                <div 
                  key={index} 
                  className={`flex ${msg.type === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div 
                    className={`p-3 rounded-lg max-w-[80%] ${
                      msg.type === "user" 
                        ? "bg-blue-600 text-white" 
                        : msg.text.startsWith("Error:") 
                          ? "bg-red-600 text-white" 
                          : "bg-gray-200 text-gray-800"
                    }`}
                  >
                    <div className="whitespace-pre-wrap">
                      {msg.text || (msg.streaming && <Loader className="animate-spin" size={16} />)}
                    </div>
                    <div className={`text-xs mt-1 ${msg.type === "user" ? "text-blue-200" : "text-gray-500"}`}>
                      {formatTime(msg.timestamp)}
                    </div>
                  </div>
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>
      </div>

      {/* Input Form */}
      <div className="p-4 bg-white border-t border-gray-200">
        <form onSubmit={handleSubmit} className="max-w-4xl mx-auto flex">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type your medical question..."
            className="flex-1 p-3 rounded-l-lg bg-gray-100 text-gray-800 placeholder-gray-500 outline-none focus:ring-2 focus:ring-blue-500"
            disabled={loading}
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="bg-blue-600 hover:bg-blue-700 text-white p-3 rounded-r-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {loading ? (
              <Loader className="animate-spin" size={20} />
            ) : (
              <Send size={20} />
            )}
          </button>
        </form>
      </div>
    </div>
  );
}

export default PredictMed;