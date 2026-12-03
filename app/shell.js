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

worker.onmessage = ({data}) => {
  if (data.type === "response") {
    const resolve = pending.get(data.id); pending.delete(data.id);
    resolve(new Response(data.body, {status: data.status, headers: data.headers}));
  } else if (data.type === "progress") {
    status(`Reading files… ${data.done.toLocaleString()} of ${data.total.toLocaleString()} · ${data.images.toLocaleString()} DICOM images found`);
  } else if (data.type === "opened") {
    $("openScreen").hidden = true;
    $("workspace").hidden = false;
    $("workspace").src = "viewer.html";
  } else if (data.type === "error") {
    status(data.message, true);
    $("openFolder").disabled = false;
  }
};
worker.onerror = () => status("The viewer engine could not start. Reload the page and try again.", true);

// DICOMDIR is an index of the study, not an image, and hidden files are OS metadata.
const wanted = path => { const name = path.split("/").pop(); return !name.startsWith(".") && name.toUpperCase() !== "DICOMDIR"; };

function openEntries(entries) {
  entries = entries.filter(e => wanted(e.path));
  if (!entries.length) { status("That folder has no files. Choose the folder that contains your study.", true); return; }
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
    if (error.name !== "AbortError") status(`Could not read that folder: ${error.message}`, true);
  }
});
$("folderInput").addEventListener("change", () => {
  openEntries([...$("folderInput").files].map(file => ({file, path: file.webkitRelativePath || file.name})));
});
