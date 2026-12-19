// Content negotiation for AI agents (Accept: text/markdown -> /llms.txt) and absolute OG image URLs.
// Study files are read strictly in the visitor's local browser tab and never touch this Worker.

const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' data: blob:; img-src 'self' blob: data:; style-src 'self'; worker-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
const CONTENT_SIGNAL = "ai-train=yes, search=yes, ai-input=yes";
const ALTERNATE_LINK = '</llms.txt>; rel="alternate"; type="text/markdown"';
const SECURITY_HEADERS = [
  ["Content-Security-Policy", CSP],
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "no-referrer"],
  ["Permissions-Policy", "camera=(), microphone=(), geolocation=()"],
];

function parseAccept(acceptHeader) {
  if (!acceptHeader || typeof acceptHeader !== "string") return [];
  const items = [];
  const parts = acceptHeader.split(",");
  for (let index = 0; index < parts.length; index++) {
    const segments = parts[index].split(";").map(s => s.trim()).filter(Boolean);
    if (!segments.length) continue;
    const mediaType = segments[0].toLowerCase();
    if (!mediaType.includes("/")) continue;
    let q = 1;
    for (let i = 1; i < segments.length; i++) {
      const eq = segments[i].indexOf("=");
      if (eq === -1) continue;
      const key = segments[i].slice(0, eq).trim().toLowerCase();
      if (key === "q") {
        const parsed = Number(segments[i].slice(eq + 1).trim());
        q = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0;
      }
    }
    items.push({mediaType, q, index});
  }
  return items;
}

function bestMatch(items, target) {
  let best = null;
  for (const item of items) {
    if (item.mediaType !== target) continue;
    if (!best || item.q > best.q) best = item;
  }
  return best;
}

export function prefersMarkdown(acceptHeader) {
  const items = parseAccept(acceptHeader);
  const md = bestMatch(items, "text/markdown");
  if (!md || md.q <= 0) return false;

  const explicitHtml = bestMatch(items, "text/html");
  if (explicitHtml) {
    if (md.q > explicitHtml.q) return true;
    if (md.q < explicitHtml.q) return false;
    return md.index < explicitHtml.index;
  }

  const wildcard = bestMatch(items, "text/*") ?? bestMatch(items, "*/*");
  const fallbackHtmlQ = wildcard ? wildcard.q : 0;
  return md.q >= fallbackHtmlQ;
}

export function estimateMarkdownTokens(markdown) {
  if (!markdown) return 0;
  const bytes = new TextEncoder().encode(markdown).byteLength;
  return Math.max(1, Math.ceil(bytes / 4));
}

export function rewriteOgMeta(html, origin) {
  if (!html || !origin) return html;
  const cleanOrigin = origin.replace(/\/+$/, "");
  return html.replaceAll('content="/og-image.png"', `content="${cleanOrigin}/og-image.png"`);
}

function appendVaryAccept(headers) {
  const existing = headers.get("Vary");
  if (!existing) {
    headers.set("Vary", "Accept");
    return;
  }
  const tokens = existing.split(",").map(v => v.trim().toLowerCase());
  if (!tokens.includes("accept")) headers.set("Vary", `${existing}, Accept`);
}

function applySecurityHeaders(headers) {
  for (const [name, value] of SECURITY_HEADERS) {
    if (!headers.has(name)) headers.set(name, value);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isEntryRoute = url.pathname === "/" || url.pathname === "/index.html";
    const isReadMethod = request.method === "GET" || request.method === "HEAD";

    if (!isEntryRoute || !isReadMethod) {
      return env.ASSETS.fetch(request);
    }

    if (prefersMarkdown(request.headers.get("Accept"))) {
      const mdUrl = new URL("/llms.txt", url);
      const mdResponse = await env.ASSETS.fetch(new Request(mdUrl, {method: "GET"}));
      if (!mdResponse.ok) return mdResponse;

      const markdown = await mdResponse.text();
      const headers = new Headers();
      headers.set("Content-Type", "text/markdown; charset=utf-8");
      headers.set("Vary", "Accept");
      headers.set("Content-Signal", CONTENT_SIGNAL);
      headers.set("x-markdown-tokens", String(estimateMarkdownTokens(markdown)));
      headers.set("Link", ALTERNATE_LINK);
      applySecurityHeaders(headers);

      return new Response(request.method === "HEAD" ? null : markdown, {
        status: 200,
        headers,
      });
    }

    const htmlResponse = await env.ASSETS.fetch(new Request(url, {method: "GET", headers: request.headers}));
    const headers = new Headers(htmlResponse.headers);
    appendVaryAccept(headers);
    headers.set("Link", ALTERNATE_LINK);
    applySecurityHeaders(headers);

    if (!htmlResponse.ok) {
      return new Response(request.method === "HEAD" ? null : htmlResponse.body, {
        status: htmlResponse.status,
        headers,
      });
    }

    const html = rewriteOgMeta(await htmlResponse.text(), url.origin);
    headers.delete("Content-Length");
    return new Response(request.method === "HEAD" ? null : html, {
      status: htmlResponse.status,
      headers,
    });
  },
};
