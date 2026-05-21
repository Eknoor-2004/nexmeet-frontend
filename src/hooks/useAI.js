import { useEffect, useRef, useState } from "react";

// 1. Define and Export in one line
export const useAI = () => {
  const wsRef = useRef(null);
  const [messages, setMessages] = useState([]);

  useEffect(() => {
    const ws = new WebSocket("ws://localhost:5000");
    wsRef.current = ws;

    ws.onopen = () => console.log("AI Connected ✅");

    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.type === "ai-response") {
          setMessages(prev => [...prev, { from: "AI", text: msg.text }]);
        }
      } catch (err) {
        console.error("WebSocket message error:", err);
      }
    };

    ws.onclose = () => console.log("AI Disconnected ❌");

    return () => ws.close();
  }, []);

  const sendToAI = (text) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(text);
      setMessages(prev => [...prev, { from: "You", text }]);
    }
  };

  return { messages, sendToAI };
};