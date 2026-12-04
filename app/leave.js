"use strict";
// Same confirmation as the viewer: leaving closes the study, and nothing is saved.
const leaveDialog = document.getElementById("leaveDialog");
document.getElementById("openAnother")?.addEventListener("click", event => { event.preventDefault(); leaveDialog.showModal(); });
document.getElementById("stayButton")?.addEventListener("click", () => leaveDialog.close());
document.getElementById("helpButton")?.addEventListener("click", () => document.getElementById("methodsButton")?.click());
