"use strict";
// Owns the opened folder and the engine worker. The viewer pages load in an iframe and reach the
// engine through window.mri.fetch, so switching pages never re-reads or re-processes the study.
const $ = id => document.getElementById(id);
const worker = new Worker("engine/worker.js");
const pending = new Map();
let nextId = 0;

window.mri = {
  fetch(url) {
    const id = ++nextId;
    return new Promise(resolve => { pending.set(id, resolve); worker.postMessage({type: "request", id, url}); });
  },
};

function status(text, error = false) { $("openStatus").textContent = text; $("openStatus").classList.toggle("error", error); }

function resetProgress() {
  const progress = $("openProgress");
  if (progress) {
    progress.hidden = true;
    progress.value = 0;
  }
}

worker.onmessage = ({data}) => {
  if (data.type === "response") {
    const resolve = pending.get(data.id); pending.delete(data.id);
    resolve(new Response(data.body, {status: data.status, headers: data.headers}));
  } else if (data.type === "progress") {
    const progress = $("openProgress");
    if (progress) {
      progress.hidden = false;
      progress.value = data.total > 0 ? data.done / data.total : 0;
    }
    // "Nothing uploaded" is true by construction: files go to a local worker, and the CSP allows no other origin.
    status(`Reading files… ${data.done.toLocaleString()} of ${data.total.toLocaleString()} · ${data.images.toLocaleString()} images found · nothing uploaded`);
  } else if (data.type === "opened") {
    resetProgress();
    $("openScreen").hidden = true;
    $("workspace").hidden = false;
    $("workspace").src = "viewer.html";
  } else if (data.type === "error") {
    resetProgress();
    status(data.message, true);
    $("openFolder").disabled = false;
  }
};
// Keep the tab title in step with the page shown in the workspace.
$("workspace").addEventListener("load", () => { document.title = $("workspace").contentDocument?.title || document.title; });
worker.onerror = () => {
  resetProgress();
  $("openFolder").disabled = false;
  status("The viewer engine could not start. Reload the page and try again.", true);
};

// DICOMDIR is an index of the study, not an image, and hidden files are OS metadata.
const wanted = path => { const name = path.split("/").pop(); return !name.startsWith(".") && name.toUpperCase() !== "DICOMDIR"; };

function openEntries(entries) {
  entries = entries.filter(e => wanted(e.path));
  if (!entries.length) { resetProgress(); status("That folder has no files. Choose the folder that contains your study.", true); return; }
  resetProgress();
  $("openFolder").disabled = true;
  status(`Reading ${entries.length.toLocaleString()} files…`);
  worker.postMessage({type: "open", entries});
}

async function collect(directory, prefix, out) {
  for await (const [name, handle] of directory.entries()) {
    if (handle.kind === "file") out.push({file: await handle.getFile(), path: prefix + name});
    else if (!name.startsWith(".")) await collect(handle, `${prefix}${name}/`, out);
  }
  return out;
}

$("openFolder").addEventListener("click", async () => {
  // The directory picker asks to *view* files; the <input> fallback's browser prompt says "upload" though nothing is sent.
  if (!("showDirectoryPicker" in window)) { $("folderInput").click(); return; }
  try {
    const directory = await window.showDirectoryPicker({mode: "read"});
    status("Listing files…");
    openEntries(await collect(directory, "", []));
  } catch (error) {
    if (error.name === "AbortError") return;
    resetProgress();
    status(error.name === "NotAllowedError" ? "The browser was not allowed to read that folder. Choose it again and allow access."
      : "That folder could not be read. Check that it is still connected, then try again or choose another folder.", true);
  }
});
$("folderInput").addEventListener("change", () => {
  openEntries([...$("folderInput").files].map(file => ({file, path: file.webkitRelativePath || file.name})));
});
