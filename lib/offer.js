import * as cheerio from "cheerio";
import { lookup } from "node:dns/promises";
import net from "node:net";

export function validUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol);
  } catch {
    return false;
  }
}

function isPrivateIp(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const [a, b] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127);
  }
  if (family !== 6) return true;
  const value = address.toLowerCase();
  const mappedIpv4 = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedIpv4) return isPrivateIp(mappedIpv4[1]);
  return value === "::" || value === "::1" || value.startsWith("fc")
    || value.startsWith("fd") || value.startsWith("fe80:");
}

async function assertPublicUrl(value) {
  const url = new URL(value);
  if (!validUrl(value) || url.username || url.password || ["localhost", "localhost.localdomain"].includes(url.hostname.toLowerCase())) {
    throw new Error("O link precisa apontar para uma página pública válida.");
  }
  if (net.isIP(url.hostname)) {
    if (isPrivateIp(url.hostname)) throw new Error("O link precisa apontar para uma página pública válida.");
    return url;
  }
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateIp(address))) {
    throw new Error("O link precisa apontar para uma página pública válida.");
  }
  return url;
}

function cleanText(value, max = 300) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function firstValue(...values) {
  return values.map((value) => cleanText(value)).find(Boolean) || "";
}

function findProduct(value) {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const product = findProduct(entry);
      if (product) return product;
    }
    return null;
  }
  const types = Array.isArray(value["@type"]) ? value["@type"] : [value["@type"]];
  if (types.some((type) => String(type).toLowerCase() === "product")) return value;
  for (const nested of Object.values(value)) {
    const product = findProduct(nested);
    if (product) return product;
  }
  return null;
}

function formatPrice(raw, currency = "BRL") {
  const number = String(raw || "").replace(/[^\d,.-]/g, "");
  const normalized = number.includes(",")
    ? number.replace(/\./g, "").replace(",", ".")
    : number.replace(/,/g, "");
  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount <= 0) return "";
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: currency.toUpperCase() }).format(amount);
  } catch {
    return amount.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
}

function extractPriceFromText(value) {
  const match = String(value || "").match(/R\$\s*(\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:,\d{2})?)/i);
  return match ? formatPrice(match[1], "BRL") : "";
}

function removePriceFromName(value) {
  return cleanText(value)
    .replace(/\s*[-–—|]?\s*R\$\s*\d{1,3}(?:\.\d{3})*(?:,\d{2})?\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function extractMeta($, ...selectors) {
  for (const selector of selectors) {
    const value = $(selector).first().attr("content") || $(selector).first().attr("value");
    if (cleanText(value)) return cleanText(value);
  }
  return "";
}

async function fetchPublicPage(initialUrl) {
  let current = await assertPublicUrl(initialUrl);
  for (let redirects = 0; redirects < 6; redirects += 1) {
    const response = await fetch(current, {
      redirect: "manual",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; AnunciaAI/1.0; +local-agent)",
        Accept: "text/html,application/xhtml+xml"
      },
      signal: AbortSignal.timeout(12000)
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw new Error("O link redirecionou sem informar um destino.");
      current = await assertPublicUrl(new URL(location, current).toString());
      continue;
    }
    if (!response.ok) throw new Error(`A página da oferta retornou ${response.status}.`);
    const contentLength = Number(response.headers.get("content-length") || 0);
    if (contentLength > 2_000_000) throw new Error("A página da oferta é grande demais para consulta.");
    return { html: (await response.text()).slice(0, 2_000_000), resolvedUrl: current.toString() };
  }
  throw new Error("O link possui redirecionamentos demais.");
}

async function extractMercadoLivreOffer(resolvedUrl, html) {
  const match = `${resolvedUrl}\n${html}`.match(/\b(MLB[- ]?\d{6,})\b/i);
  if (!match) return null;
  const itemId = match[1].replace(/[- ]/g, "").toUpperCase();
  try {
    const response = await fetch(`https://api.mercadolibre.com/items/${itemId}`, {
      headers: { "User-Agent": "AnunciaAI/1.0" },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return null;
    const item = await response.json();
    const price = formatPrice(item.price, item.currency_id || "BRL");
    const original = Number(item.original_price);
    const current = Number(item.price);
    const discount = Number.isFinite(original) && original > current && current > 0
      ? `${Math.round((1 - current / original) * 100)}% OFF`
      : "";
    return {
      productName: cleanText(item.title),
      description: cleanText(item.short_description?.content || ""),
      price,
      discount,
      code: item.id || itemId
    };
  } catch {
    return null;
  }
}

export async function extractOffer(initialUrl) {
  const { html, resolvedUrl } = await fetchPublicPage(initialUrl);
  const $ = cheerio.load(html);
  let product = null;
  $("script[type='application/ld+json']").each((_, element) => {
    if (product) return;
    try {
      product = findProduct(JSON.parse($(element).text()));
    } catch {
      // A página pode ter JSON-LD inválido; outras fontes ainda serão consultadas.
    }
  });
  const offer = Array.isArray(product?.offers) ? product.offers[0] : product?.offers || {};
  const mercadoLivreOffer = await extractMercadoLivreOffer(resolvedUrl, html);
  if (mercadoLivreOffer) return { ...mercadoLivreOffer, sourceUrl: resolvedUrl, extracted: true };

  const bodyText = cleanText($("body").text(), 250000);
  const discountMatch = bodyText.match(/(?:^|\s)(\d{1,2})\s*%\s*(?:OFF|de desconto)/i);
  const itempropPrice = $("[itemprop='price']").first().attr("content") || $("[itemprop='price']").first().attr("value");
  const rawPrice = firstValue(
    offer.price,
    offer.lowPrice,
    product?.price,
    extractMeta($, "meta[property='product:price:amount']", "meta[itemprop='price']"),
    itempropPrice
  );
  const currency = firstValue(offer.priceCurrency, extractMeta($, "meta[property='product:price:currency']"), "BRL");
  const rawName = firstValue(product?.name, extractMeta($, "meta[property='og:title']", "meta[name='twitter:title']"), $("title").text());
  const rawDescription = firstValue(product?.description, extractMeta($, "meta[name='description']", "meta[property='og:description']"));
  return {
    sourceUrl: resolvedUrl,
    productName: removePriceFromName(rawName),
    description: rawDescription,
    price: formatPrice(rawPrice, currency) || extractPriceFromText(`${rawName} ${rawDescription} ${bodyText}`),
    discount: discountMatch ? `${discountMatch[1]}% OFF` : "",
    code: firstValue(product?.sku, product?.mpn, product?.productID),
    extracted: true
  };
}
