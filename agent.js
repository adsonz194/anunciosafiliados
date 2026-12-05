import "dotenv/config";
import WebSocket from "ws";
import { generateAffiliateAd } from "./lib/generate-ad.js";

const serverUrl = process.env.AGENT_SERVER_URL || "";
const agentToken = process.env.AGENT_TOKEN || "";
const ollamaUrl = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const ollamaModel = process.env.OLLAMA_MODEL || "qwen3.5:4b";
let reconnectDelay = 1000;
let socket = null;
const jobs = [];
let working = false;

if (!serverUrl || !agentToken) {
  console.error("Configure AGENT_SERVER_URL e AGENT_TOKEN no arquivo .env antes de iniciar o agente.");
  process.exit(1);
}

function send(payload) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
}

async function processQueue() {
  if (working || !jobs.length) return;
  working = true;
  const job = jobs.shift();
  try {
    send({ type: "job:progress", jobId: job.id, message: "Consultando os dados públicos da oferta..." });
    const result = await generateAffiliateAd({ ...job.input, ollamaUrl, ollamaModel });
    send({ type: "job:complete", jobId: job.id, result });
  } catch (error) {
    const message = error.name === "TimeoutError"
      ? "A geração demorou demais. Tente novamente em alguns instantes."
      : error.message || "Não foi possível gerar o anúncio.";
    send({ type: "job:error", jobId: job.id, error: message });
  } finally {
    working = false;
    processQueue();
  }
}

function connect() {
  socket = new WebSocket(serverUrl, { handshakeTimeout: 15000 });
  socket.on("open", () => {
    reconnectDelay = 1000;
    send({ type: "agent:hello", token: agentToken });
  });
  socket.on("message", (raw) => {
    let message;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (message.type === "agent:ready") {
      console.log("Conectado ao site. O agente está pronto para gerar anúncios.");
    }
    if (message.type === "job" && message.job?.id && message.job?.input) {
      jobs.push(message.job);
      processQueue();
    }
  });
  socket.on("error", (error) => {
    const detail = error.code ? `${error.code}: ${error.message}` : error.message;
    console.log(`Erro ao conectar o agente: ${detail}`);
  });
  socket.on("close", (code, reason) => {
    const detail = reason?.length ? ` — ${String(reason)}` : "";
    console.log(`Conexão encerrada (${code})${detail}. Tentando novamente em ${Math.round(reconnectDelay / 1000)}s...`);
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 30000);
  });
}

connect();
