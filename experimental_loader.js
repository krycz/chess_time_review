// Opt-in loader for the experimental client-side Game Analysis module.
// Disabled by default: when unchecked, zero experimental JS/CSS/WASM/ONNX assets are fetched.

(function () {
  "use strict";

  const STORAGE_KEY = "chesstime_experimental_analysis";
  const STYLE_ATTR = "data-experimental-analysis-style";
  const SCRIPT_ATTR = "data-experimental-analysis-script";
  const CSS_HREF = "experimental/game_analysis.css";
  const JS_SRC = "experimental/game_analysis.js";

  let scriptLoadPromise = null;

  function readEnabled() {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === "1";
    } catch (_err) {
      return false;
    }
  }

  function writeEnabled(enabled) {
    try {
      window.localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
    } catch (_err) {
      /* ignore storage restrictions (e.g. private browsing) */
    }
  }

  function ensureStylesheet() {
    if (document.querySelector(`link[${STYLE_ATTR}]`)) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = CSS_HREF;
    link.setAttribute(STYLE_ATTR, "true");
    document.head.appendChild(link);
  }

  function removeStylesheet() {
    const oldLink = document.querySelector(`link[${STYLE_ATTR}]`);
    if (oldLink && oldLink.parentNode) {
      oldLink.parentNode.removeChild(oldLink);
    }
  }

  function loadModuleScript() {
    if (window.ChessTimeExperimentalAnalysis) {
      return Promise.resolve(window.ChessTimeExperimentalAnalysis);
    }
    if (scriptLoadPromise) return scriptLoadPromise;

    scriptLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = JS_SRC;
      script.async = true;
      script.setAttribute(SCRIPT_ATTR, "true");
      script.addEventListener("load", () => {
        const mod = window.ChessTimeExperimentalAnalysis;
        if (mod && typeof mod.mount === "function") {
          resolve(mod);
        } else {
          scriptLoadPromise = null;
          if (script.parentNode) script.parentNode.removeChild(script);
          reject(new Error("Experimental analysis module did not initialize."));
        }
      }, { once: true });
      script.addEventListener("error", () => {
        scriptLoadPromise = null;
        if (script.parentNode) script.parentNode.removeChild(script);
        reject(new Error("Failed to load experimental analysis module."));
      }, { once: true });
      document.body.appendChild(script);
    });
    return scriptLoadPromise;
  }

  async function enableAnalysis(checkboxEl) {
    ensureStylesheet();
    try {
      const mod = await loadModuleScript();
      if (!checkboxEl.checked) return;
      if (mod && typeof mod.mount === "function") {
        mod.mount({ events: window.__chessTimeLastEvents || {} });
      }
    } catch (_err) {
      removeStylesheet();
      writeEnabled(false);
      checkboxEl.checked = false;
    }
  }

  function disableAnalysis() {
    if (window.ChessTimeExperimentalAnalysis && typeof window.ChessTimeExperimentalAnalysis.unmount === "function") {
      try {
        window.ChessTimeExperimentalAnalysis.unmount();
      } catch (_err) {
        /* ignore cleanup errors */
      }
    }
    removeStylesheet();
  }

  function init() {
    const toolbar = document.querySelector(".board-toolbar");
    if (!toolbar) return;

    const label = document.createElement("label");
    label.className = "filter-toggle";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = readEnabled();

    const text = document.createElement("span");
    text.textContent = "Analysis (beta)";

    label.appendChild(checkbox);
    label.appendChild(text);
    toolbar.appendChild(label);

    checkbox.addEventListener("change", () => {
      const enabled = Boolean(checkbox.checked);
      writeEnabled(enabled);
      if (enabled) {
        enableAnalysis(checkbox);
      } else {
        disableAnalysis();
      }
    });

    if (checkbox.checked) {
      enableAnalysis(checkbox);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
