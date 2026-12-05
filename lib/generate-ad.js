import { extractOffer } from "./offer.js";

function cleanJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced ? fenced[1] : text;
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("A IA não retornou os dados no formato esperado.");
  return JSON.parse(source.slice(start, end + 1));
}

function normalizeAd(data, fallbackName) {
  const list = (value, max) => Array.isArray(value)
    ? value.map((item) => String(item).trim()).filter(Boolean).slice(0, max)
    : [];
  return {
    productName: String(data.productName || fallbackName || "Produto em destaque").slice(0, 70),
    headline: String(data.headline || "Uma escolha que vale a pena conhecer").slice(0, 90),
    description: String(data.description || "Confira todos os detalhes no link.").slice(0, 700),
    benefits: list(data.benefits, 4),
    cta: String(data.cta || "Confira no link").slice(0, 55),
    hashtags: list(data.hashtags, 8).map((tag) => tag.startsWith("#") ? tag : `#${tag.replace(/\s+/g, "")}`)
  };
}

function formatAffiliateCopy(ad, affiliateLink, offer) {
  const lines = [
    `✨ ${ad.headline.toUpperCase()}`,
    `🛍️ Oferta: ${offer.productName || ad.productName}`,
    ad.description,
    offer.discount ? `🔥 ${offer.discount}` : "",
    offer.price ? `💰 ${offer.price} (preço do anúncio consultado)` : "",
    offer.code ? `🔍 Código: ${offer.code}` : "",
    `🛒 Compre aqui: ${affiliateLink}`,
    "⚠️ Preço e estoque podem mudar. Consulte o anúncio!",
    ad.hashtags.join(" ")
  ];
  return lines.filter(Boolean).join("\n\n");
}

export async function generateAffiliateAd({ affiliateLink, audience = "", tone = "direto", ollamaUrl, ollamaModel }) {
  let offer = { extracted: false, productName: "", description: "", price: "", discount: "", code: "" };
  try {
    offer = await extractOffer(affiliateLink);
  } catch (error) {
    offer.error = error.message;
  }

  const knownName = offer.productName || "not provided";
  const prompt = `You are a careful Brazilian affiliate copywriter. Write an honest Portuguese (Brazil) "achadinho" social media caption from the verified public page data below. Never invent price, discount, delivery promises, product codes, ingredients, technical specifications, certification, availability, or claims. Only use numerical offer data in the verified data; if a fact is missing, omit it.\n\nTarget audience: ${audience || "not provided"}\nTone: ${tone}\nVerified public page data: ${JSON.stringify(offer)}\n\nReply ONLY with valid JSON, no markdown, using exactly this structure:\n{\n  "productName": "short product name",\n  "headline": "short exciting title, such as ACHADINHO IMPERDÍVEL!",\n  "description": "one or two short Portuguese sentences about verified product information; do not include price or discount",\n  "benefits": [],\n  "cta": "short action invitation",\n  "hashtags": ["#tag", "#tag"]\n}`;

  const aiResponse = await fetch(`${ollamaUrl.replace(/\/$/, "")}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: ollamaModel,
      stream: false,
      format: "json",
      think: false,
      messages: [{ role: "user", content: prompt }],
      options: { temperature: 0.65, num_predict: 320, num_ctx: 4096 }
    }),
    signal: AbortSignal.timeout(120000)
  });

  if (!aiResponse.ok) {
    const detail = await aiResponse.text();
    if (aiResponse.status === 404) throw new Error(`O modelo "${ollamaModel}" não foi encontrado. Execute: ollama pull ${ollamaModel}`);
    throw new Error(`Não foi possível usar o Ollama (${aiResponse.status}). ${detail.slice(0, 180)}`);
  }

  const body = await aiResponse.json();
  const ad = normalizeAd(cleanJson(body?.message?.content || ""), knownName);
  ad.formattedCopy = formatAffiliateCopy(ad, affiliateLink, offer);
  return { ad, offer };
}
