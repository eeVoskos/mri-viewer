"use strict";
// Dialogs shared by the Analysis page: confirm before leaving, plain help, and the methods text.
const leaveDialog = document.getElementById("leaveDialog");
const helpDialog = document.getElementById("helpDialog");
document.getElementById("openAnother")?.addEventListener("click", event => { event.preventDefault(); leaveDialog.showModal(); });
document.getElementById("stayButton")?.addEventListener("click", () => leaveDialog.close());
document.getElementById("helpButton")?.addEventListener("click", () => helpDialog.showModal());
document.getElementById("closeHelp")?.addEventListener("click", () => helpDialog.close());
document.getElementById("helpMethods")?.addEventListener("click", () => { helpDialog.close(); document.getElementById("methodsButton")?.click(); });
document.getElementById("closeMethods2")?.addEventListener("click", () => document.getElementById("methodsDialog")?.close());
