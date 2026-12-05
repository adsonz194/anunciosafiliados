const form = document.querySelector("#ad-form");
const result = document.querySelector("#result");
const emptyState = document.querySelector(".empty-state");
const resultContent = document.querySelector(".result-content");
const generateButton = form.querySelector("button[type=submit]");
const agentStatus = document.querySelector("#agent-status");
let current = null;

async function updateAgentStatus() {
  try {
    const response = await fetch("/api/agent-status", { cache: "no-store" });
    const { connected } = await response.json();
    agentStatus.classList.toggle("offline", !connected);
    agentStatus.textContent = connected
      ? "● IA local conectada e pronta para gerar anúncios"
      : "● IA local desconectada — abra o agente no computador onde está o Ollama";
  } catch {
    agentStatus.classList.add("offline");
    agentStatus.textContent = "● Não foi possível verificar a IA local agora";
  }
}

updateAgentStatus();
setInterval(updateAgentStatus, 15000);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setLoading(true, "Enviando para a IA local...");
  try {
    const response = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Não foi possível criar o pedido.");
    const completed = await waitForJob(payload.id, payload.token);
    current = { ...completed.result, affiliateLink: form.elements.affiliateLink.value };
    showText(completed.result.ad, completed.result.offer);
    result.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (error) {
    showError(error.message);
  } finally {
    setLoading(false);
    updateAgentStatus();
  }
});

async function waitForJob(id, token) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 150000) {
    const response = await fetch(`/api/jobs/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`, { cache: "no-store" });
    const job = await response.json();
    if (!response.ok) throw new Error(job.error || "O pedido não foi encontrado.");
    if (job.status === "complete") return job;
    if (job.status === "error") throw new Error(job.error || "Não foi possível gerar o anúncio.");
    setLoading(true, job.message || "Gerando anúncio...");
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  throw new Error("A geração está demorando mais que o normal. Tente novamente.");
}

function setLoading(active, label = "Gerar anúncio") {
  generateButton.disabled = active;
  generateButton.querySelector("span").textContent = active ? label : "Gerar anúncio";
}

function showText(ad, offer) {
  result.classList.remove("empty");
  emptyState.hidden = true;
  resultContent.hidden = false;
  document.querySelector("#formatted-copy").textContent = ad.formattedCopy;
  const status = document.querySelector("#offer-status");
  status.classList.toggle("warning", !offer.extracted);
  status.textContent = offer.extracted
    ? `✓ Dados públicos consultados${offer.productName ? `: ${offer.productName}` : ""}`
    : "! A página não liberou dados: preço, desconto e código foram omitidos";
}

function showError(message) {
  result.classList.remove("empty");
  emptyState.hidden = false;
  resultContent.hidden = true;
  emptyState.innerHTML = `<span class="spark">!</span><h2>Não foi possível consultar agora</h2><p>${escapeHtml(message)}</p><p>Tente usar a URL completa da oferta.</p>`;
  result.scrollIntoView({ behavior: "smooth", block: "center" });
}

function escapeHtml(text) {
  const el = document.createElement("div");
  el.textContent = text;
  return el.innerHTML;
}

document.querySelector("#copy-button").addEventListener("click", async () => {
  if (!current) return;
  await navigator.clipboard.writeText(current.ad.formattedCopy);
  const button = document.querySelector("#copy-button");
  button.textContent = "Copiado!";
  setTimeout(() => { button.textContent = "Copiar legenda"; }, 1800);
});

document.querySelector("#share-button").addEventListener("click", () => {
  if (!current) return;
  const text = encodeURIComponent(current.ad.formattedCopy);
  window.open(`https://wa.me/?text=${text}`, "_blank", "noopener,noreferrer");
});

document.querySelector("#new-button").addEventListener("click", () => form.requestSubmit());
