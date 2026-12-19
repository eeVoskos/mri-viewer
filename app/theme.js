"use strict";
// Dark is the default. The choice is kept in localStorage and shared with the shell page that hosts the viewer iframe.
(() => {
  const KEY = "mri.theme";
  const get = () => { try { return localStorage.getItem(KEY) === "light" ? "light" : "dark"; } catch { return "dark"; } };
  const apply = theme => {
    document.documentElement.dataset.theme = theme;
    document.querySelector("meta[name=theme-color]")?.setAttribute("content", theme === "light" ? "#f3f6f6" : "#11171b");
    const button = document.getElementById("themeToggle");
    if (button) {
      button.setAttribute("aria-pressed", String(theme === "light"));
      button.setAttribute("aria-label", theme === "light" ? "Switch to dark theme" : "Switch to light theme");
      button.title = button.getAttribute("aria-label");
    }
  };
  apply(get());
  document.addEventListener("DOMContentLoaded", () => {
    apply(get());
    // A click on the dimmed area outside a dialog closes it.
    for (const dialog of document.querySelectorAll("dialog")) dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
    document.getElementById("themeToggle")?.addEventListener("click", () => {
      const next = get() === "light" ? "dark" : "light";
      try { localStorage.setItem(KEY, next); } catch {}
      apply(next);
      try { if (window.parent !== window) window.parent.document.documentElement.dataset.theme = next; } catch {}
    });
  });
})();
