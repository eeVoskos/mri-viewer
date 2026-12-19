import test from "node:test";
import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {readFile} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import worker, {prefersMarkdown, estimateMarkdownTokens, rewriteOgMeta} from "../worker/index.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("prefersMarkdown parses Accept quality values accurately", () => {
  assert.equal(prefersMarkdown(null), false);
  assert.equal(prefersMarkdown(""), false);
  assert.equal(prefersMarkdown("*/*"), false);
  assert.equal(prefersMarkdown("text/*"), false);
  assert.equal(prefersMarkdown("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"), false);

  assert.equal(prefersMarkdown("text/markdown"), true);
  assert.equal(prefersMarkdown("text/markdown, */*;q=0.8"), true);
  assert.equal(prefersMarkdown("text/markdown, */*"), true);
  assert.equal(prefersMarkdown("text/markdown, text/html"), true);
  assert.equal(prefersMarkdown("text/html;q=0.7, text/markdown;q=0.9"), true);
  assert.equal(prefersMarkdown("text/markdown; charset=utf-8; q=0.85, text/html; q=0.5"), true);

  assert.equal(prefersMarkdown("text/html, text/markdown"), false);
  assert.equal(prefersMarkdown("text/html, text/markdown;q=0.9"), false);
  assert.equal(prefersMarkdown("text/markdown;q=0.4, text/html;q=0.8"), false);
  assert.equal(prefersMarkdown("text/markdown;q=0"), false);
  assert.equal(prefersMarkdown("text/markdown;q=invalid"), false);
  assert.equal(prefersMarkdown("text/*;q=0.9, text/markdown;q=0.5"), false);
});

test("estimateMarkdownTokens returns sensible token estimates", () => {
  assert.equal(estimateMarkdownTokens(""), 0);
  assert.equal(estimateMarkdownTokens("abcd"), 1);
  assert.equal(estimateMarkdownTokens("abcdefgh1"), 3);
});

test("rewriteOgMeta rewrites relative OG and Twitter image paths to absolute URLs", () => {
  const sample = '<meta property="og:image" content="/og-image.png"><meta name="twitter:image" content="/og-image.png">';
  const rewritten = rewriteOgMeta(sample, "https://preview.mri-viewer.workers.dev/");
  assert.equal(
    rewritten,
    '<meta property="og:image" content="https://preview.mri-viewer.workers.dev/og-image.png"><meta name="twitter:image" content="https://preview.mri-viewer.workers.dev/og-image.png">',
  );
});

test("worker serves llms.txt with Markdown-for-Agents headers on GET and HEAD", async () => {
  const indexHtml = await readFile(path.join(root, "app", "index.html"), "utf8");
  const llmsTxt = await readFile(path.join(root, "app", "llms.txt"), "utf8");

  const env = {
    ASSETS: {
      async fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/llms.txt") {
          return new Response(llmsTxt, {status: 200, headers: {"Content-Type": "text/plain; charset=utf-8"}});
        }
        if (u.pathname === "/" || u.pathname === "/index.html") {
          return new Response(indexHtml, {status: 200, headers: {"Content-Type": "text/html; charset=utf-8"}});
        }
        return new Response("Not found", {status: 404});
      },
    },
  };

  const getRes = await worker.fetch(
    new Request("https://mri.example.com/", {headers: {Accept: "text/markdown, text/html;q=0.8"}}),
    env,
  );
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get("Content-Type"), "text/markdown; charset=utf-8");
  assert.equal(getRes.headers.get("Vary"), "Accept");
  assert.equal(getRes.headers.get("Content-Signal"), "ai-train=yes, search=yes, ai-input=yes");
  assert.equal(getRes.headers.get("Link"), '</llms.txt>; rel="alternate"; type="text/markdown"');
  assert.equal(getRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(getRes.headers.get("Referrer-Policy"), "no-referrer");
  assert.ok(Number(getRes.headers.get("x-markdown-tokens")) > 100);
  const body = await getRes.text();
  assert.equal(body, llmsTxt);

  const headRes = await worker.fetch(
    new Request("https://mri.example.com/", {method: "HEAD", headers: {Accept: "text/markdown"}}),
    env,
  );
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("x-markdown-tokens"), getRes.headers.get("x-markdown-tokens"));
  assert.equal(await headRes.text(), "");

  const htmlRes = await worker.fetch(
    new Request("https://mri.example.com/", {headers: {Accept: "text/html,application/xhtml+xml,*/*;q=0.8"}}),
    env,
  );
  assert.equal(htmlRes.status, 200);
  assert.equal(htmlRes.headers.get("Vary"), "Accept");
  assert.equal(htmlRes.headers.get("Link"), '</llms.txt>; rel="alternate"; type="text/markdown"');
  const html = await htmlRes.text();
  assert.match(html, /property="og:image" content="https:\/\/mri\.example\.com\/og-image\.png"/);
  assert.match(html, /name="twitter:image" content="https:\/\/mri\.example\.com\/og-image\.png"/);
});

test("HTML pages preserve strict CSP compliance, shell IDs, and brand assets", async () => {
  for (const page of ["index.html", "viewer.html", "review.html"]) {
    const html = await readFile(path.join(root, "app", page), "utf8");
    assert.doesNotMatch(html, /<style[\s>]/i, `${page} must not have inline <style>`);
    assert.doesNotMatch(html, /\sstyle\s*=/i, `${page} must not have inline style="" attributes`);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${page} must not have inline <script>`);
    assert.match(html, /<img src="assets\/logo\.svg" alt="" class="brand-logo" width="32" height="32">/);
    assert.doesNotMatch(html, /brand-icon/);
  }

  const indexHtml = await readFile(path.join(root, "app", "index.html"), "utf8");
  for (const id of ["openScreen", "openFolder", "folderInput", "openProgress", "openStatus", "workspace"]) {
    assert.match(indexHtml, new RegExp(`id="${id}"`), `index.html missing #${id}`);
  }

  const robots = await readFile(path.join(root, "app", "robots.txt"), "utf8");
  assert.match(robots, /Content-Signal:\s*ai-train=yes,\s*search=yes,\s*ai-input=yes/);
  assert.match(robots, /\/llms\.txt/);
});

test("shell.js DOM lookups exist in index.html and internal tooling files are absent", async () => {
  const [shellJs, indexHtml] = await Promise.all([
    readFile(path.join(root, "app", "shell.js"), "utf8"),
    readFile(path.join(root, "app", "index.html"), "utf8"),
  ]);

  const referencedIds = new Set();
  for (const match of shellJs.matchAll(/(?:\$|getElementById)\(\s*["']([^"']+)["']\s*\)/g)) {
    referencedIds.add(match[1]);
  }

  for (const expectedId of ["openProgress", "openStatus", "openFolder", "folderInput", "openScreen", "workspace"]) {
    assert.ok(referencedIds.has(expectedId), `expected app/shell.js to reference #${expectedId}`);
  }

  for (const id of referencedIds) {
    assert.match(indexHtml, new RegExp(`\\bid=["']${id}["']`), `app/index.html missing #${id} referenced in app/shell.js`);
  }

  for (const internalFile of ["CLAUDE.md", "PRODUCT.md"]) {
    assert.equal(existsSync(path.join(root, internalFile)), false, `${internalFile} must not exist in repo root`);
  }
});
