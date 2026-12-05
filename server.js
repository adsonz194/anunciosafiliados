import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import { validUrl } from "./lib/offer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);
const agentSocketServer = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "0.0.0.0";
const agentToken = process.env.AGENT_TOKEN || "";
const siteUsername = process.env.SITE_USERNAME || "admin";
const sitePassword = process.env.SITE_PASSWORD || "";
const jobs = new Map();
const pendingJobIds = [];
const requestsByIp = new Map();
let agent = null;

app.use(express.json({ limit: "32kb" }));

function safeTokenMatch(received) {
  if (!agentToken || typeof received !== "string") return false;
  const expected = Buffer.from(agentToken);
  const supplied = Buffer.from(received);
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}

function safeValueMatch(expectedValue, receivedValue) {
  const expected = Buffer.from(expectedValue);
  const received = Buffer.from(receivedValue);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

function createJobToken() {
  return crypto.randomBytes(24).toString("base64url");
}

function publicJob(job) {
  return {
    id: job.id,
    status: job.status,
    message: job.message,
    result: job.result,
    error: job.error
  };
}

function send(socket, payload) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
}

function dispatchPendingJobs() {
  if (!agent?.authenticated || agent.socket.readyState !== WebSocket.OPEN) return;
  while (pendingJobIds.length) {
    const jobId = pendingJobIds.shift();
    const job = jobs.get(jobId);
    if (!job || job.status !== "queued") continue;
    job.status = "processing";
    job.message = "Seu computador está consultando a oferta e criando a legenda...";
    job.updatedAt = Date.now();
    send(agent.socket, { type: "job", job: { id: job.id, input: job.input } });
  }
}

function queueJob(input) {
  const id = crypto.randomUUID();
  const job = {
    id,
    clientToken: createJobToken(),
    input,
    status: "queued",
    message: agent?.authenticated ? "Preparando o pedido para o seu computador..." : "Aguardando o agente local ficar online...",
    result: null,
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  jobs.set(id, job);
  pendingJobIds.push(id);
  dispatchPendingJobs();
  return job;
}

app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true, agentConnected: Boolean(agent?.authenticated) });
});

app.use((req, res, next) => {
  if (!sitePassword) return next();
  const header = req.headers.authorization || "";
  const encoded = header.startsWith("Basic ") ? header.slice(6) : "";
  const supplied = Buffer.from(encoded, "base64").toString("utf8");
  const separator = supplied.indexOf(":");
  const username = separator >= 0 ? supplied.slice(0, separator) : "";
  const password = separator >= 0 ? supplied.slice(separator + 1) : "";
  if (safeValueMatch(siteUsername, username) && safeValueMatch(sitePassword, password)) return next();
  res.set("WWW-Authenticate", 'Basic realm="Anuncia AI", charset="UTF-8"');
  return res.status(401).send("Acesso protegido.");
});

app.use(express.static(path.join(__dirname, "public")));

app.get("/api/agent-status", (_req, res) => {
  res.json({ connected: Boolean(agent?.authenticated) });
});

app.post("/api/jobs", (req, res) => {
  const { affiliateLink, audience = "", tone = "direto" } = req.body || {};
  if (!validUrl(affiliateLink)) {
    return res.status(400).json({ error: "Informe um link de afiliado válido, começando com http:// ou https://." });
  }
  if (!agent?.authenticated) {
    return res.status(503).json({ error: "O agente local está offline. Deixe o agente aberto no computador onde o Ollama está instalado." });
  }
  const now = Date.now();
  const requester = req.ip || "unknown";
  const recentRequests = (requestsByIp.get(requester) || []).filter((at) => at > now - 10 * 60 * 1000);
  if (recentRequests.length >= 20) {
    return res.status(429).json({ error: "Muitos pedidos em pouco tempo. Aguarde alguns minutos antes de tentar novamente." });
  }
  recentRequests.push(now);
  requestsByIp.set(requester, recentRequests);
  const job = queueJob({
    affiliateLink: String(affiliateLink).trim(),
    audience: String(audience).trim().slice(0, 140),
    tone: ["direto", "elegante", "amigável", "urgente"].includes(tone) ? tone : "direto"
  });
  return res.status(202).json({ id: job.id, token: job.clientToken, status: job.status });
});

app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job || typeof req.query.token !== "string" || !safeValueMatch(job.clientToken, req.query.token)) {
    return res.status(404).json({ error: "Pedido não encontrado." });
  }
  return res.json(publicJob(job));
});

server.on("upgrade", (request, socket, head) => {
  const requestUrl = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
  if (requestUrl.pathname !== "/ws/agent") {
    socket.destroy();
    return;
  }
  agentSocketServer.handleUpgrade(request, socket, head, (websocket) => {
    agentSocketServer.emit("connection", websocket);
  });
});

agentSocketServer.on("connection", (socket) => {
  const connection = { socket, authenticated: false };
  const authenticationTimer = setTimeout(() => socket.close(1008, "Autenticação necessária"), 8000);

  socket.on("message", (raw) => {
    let message;
    try {
      message = JSON.parse(String(raw));
    } catch {
      socket.close(1003, "Mensagem inválida");
      return;
    }

    if (!connection.authenticated) {
      if (message.type !== "agent:hello" || !safeTokenMatch(message.token)) {
        socket.close(1008, "Não autorizado");
        return;
      }
      clearTimeout(authenticationTimer);
      if (agent?.socket !== socket) agent?.socket.close(1000, "Outro agente conectado");
      connection.authenticated = true;
      agent = connection;
      send(socket, { type: "agent:ready" });
      console.log("Agente local conectado.");
      dispatchPendingJobs();
      return;
    }

    const job = jobs.get(message.jobId);
    if (!job) return;
    if (message.type === "job:progress" && job.status === "processing") {
      job.message = String(message.message || "Gerando a legenda...").slice(0, 180);
      job.updatedAt = Date.now();
    }
    if (message.type === "job:complete" && job.status === "processing") {
      job.status = "complete";
      job.result = message.result;
      job.message = "Legenda pronta.";
      job.updatedAt = Date.now();
    }
    if (message.type === "job:error" && job.status === "processing") {
      job.status = "error";
      job.error = String(message.error || "Não foi possível gerar o anúncio.").slice(0, 400);
      job.message = "Não foi possível concluir este pedido.";
      job.updatedAt = Date.now();
    }
  });

  socket.on("close", () => {
    clearTimeout(authenticationTimer);
    if (agent?.socket !== socket) return;
    agent = null;
    for (const job of jobs.values()) {
      if (job.status === "processing") {
        job.status = "queued";
        job.message = "Conexão com o agente perdida; aguardando reconexão...";
        job.updatedAt = Date.now();
        pendingJobIds.push(job.id);
      }
    }
    console.log("Agente local desconectado.");
  });

  socket.on("error", () => {});
});

const cleanup = setInterval(() => {
  const expiresBefore = Date.now() - 30 * 60 * 1000;
  for (const [id, job] of jobs.entries()) {
    if (job.updatedAt < expiresBefore) jobs.delete(id);
  }
  for (const [ip, timestamps] of requestsByIp.entries()) {
    if (!timestamps.some((at) => at > Date.now() - 10 * 60 * 1000)) requestsByIp.delete(ip);
  }
}, 5 * 60 * 1000);
cleanup.unref();

server.listen(port, host, () => {
  console.log(`Anuncia AI disponível em http://localhost:${port}`);
  if (!agentToken) console.warn("AGENT_TOKEN não definido. Configure-o antes de usar em produção.");
});
