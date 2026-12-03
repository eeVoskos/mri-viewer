"use strict";
// Pages run inside the shell (index.html). Their /api/* requests are answered by the shell's
// engine worker from the opened folder; they never reach the network.
if (window.parent === window || !window.parent.mri) location.replace("./");
else {
  const networkFetch = window.fetch.bind(window);
  window.fetch = (url, init) => String(url).startsWith("/api/") ? window.parent.mri.fetch(String(url)) : networkFetch(url, init);
}
async function apiObjectUrl(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Request failed");
  return URL.createObjectURL(await response.blob());
}
