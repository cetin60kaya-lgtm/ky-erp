import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const runtime = readFileSync(new URL("./utils/installCanonicalDialogSizing.js", import.meta.url), "utf8");
const service = readFileSync(new URL("./services/dialogLayoutApi.js", import.meta.url), "utf8");
const css = readFileSync(new URL("./styles/canonical-dialog-resize.css", import.meta.url), "utf8");
const main = readFileSync(new URL("./main.jsx", import.meta.url), "utf8");

test("all dialogs use one colored corner-arrow resize runtime", () => {
  assert.match(main, /canonical-dialog-resize\.css/);
  assert.match(main, /installCanonicalDialogSizing/);
  assert.match(runtime, /ky-modal-resize-handle/);
  assert.match(runtime, /pointerdown/);
  assert.match(runtime, /pointermove/);
  assert.match(runtime, /M8 16 16 8/);
  assert.match(runtime, /MIN_WIDTH = 420/);
  assert.match(runtime, /MIN_HEIGHT = 280/);
  assert.match(css, /right:\s*5px !important/);
  assert.match(css, /bottom:\s*5px !important/);
  assert.match(css, /color:\s*#7c93b3 !important/);
  assert.match(css, /color:\s*#f59e0b !important/);
  assert.match(css, /cursor:\s*nwse-resize !important/);
  assert.match(css, /touch-action:\s*none !important/);
});

test("every popup keeps an independent server-shared size across computers", () => {
  assert.match(service, /\/ui\/dialog-layouts\//);
  assert.doesNotMatch(service, /localStorage|sessionStorage/);
  assert.doesNotMatch(runtime, /localStorage|sessionStorage/);
  assert.match(runtime, /explicitDialogKey/);
  assert.match(runtime, /dataset\.modalSizeKey/);
  assert.match(runtime, /muhasebe\.cari-hareket/);
  assert.doesNotMatch(runtime, /if \(\/gop-dialog\/\.test\(className\)\) return "gunluk-operasyon\.personel-karti"/);
});

test("desktop dialog sizes never override responsive mode or native inline sizes", () => {
  const values = new Map([["width", ["75%", ""]]]);
  const element = {
    isConnected: true,
    closest: () => null,
    style: {
      getPropertyValue: name => values.get(name)?.[0] || "",
      getPropertyPriority: name => values.get(name)?.[1] || "",
      setProperty: (name, value, priority) => values.set(name, [value, priority]),
      removeProperty: name => values.delete(name),
    },
  };
  const document = {
    documentElement: { dataset: { kyLayoutMode: "pc" } },
    querySelectorAll: () => [element],
  };
  const window = { innerWidth: 1200, innerHeight: 900, matchMedia: () => ({ matches: false }) };
  const code = runtime.replace(/^import [^\r\n]*\r?\n/, "").replace(/export function /g, "function ");
  const { applySize, clampOpenDialogs } = runInNewContext(code + "\n({applySize, clampOpenDialogs})", { document, window });
  applySize(element, { width: 900, height: 700 });
  assert.equal(values.get("width")[0], "900px");
  assert.equal(values.get("height")[0], "700px");
  document.documentElement.dataset.kyLayoutMode = "phone";
  clampOpenDialogs();
  assert.equal(values.get("width")[0], "75%");
  assert.equal(values.has("height"), false);
  window.innerWidth = 390;
  window.innerHeight = 420;
  clampOpenDialogs();
  assert.equal(values.get("width")[0], "75%");
  document.documentElement.dataset.kyLayoutMode = "tablet";
  applySize(element, { width: 900, height: 700 });
  assert.equal(values.get("width")[0], "75%");
  document.documentElement.dataset.kyLayoutMode = "pc";
  window.innerWidth = 1200;
  window.innerHeight = 900;
  clampOpenDialogs();
  assert.equal(values.get("width")[0], "900px");
  assert.equal(values.get("height")[0], "700px");
});

test("responsive dialogs cannot persist accidental pointer cancellation or mobile sizing", () => {
  assert.match(runtime, /event\.button !== 0 \|\| responsiveDialog\(element\)/);
  assert.match(runtime, /endEvent\.type !== "pointerup" \|\| responsiveDialog\(element\)/);
  assert.match(runtime, /attributeFilter: \["data-ky-layout-mode", "data-layout-mode"\]/);
  assert.match(css, /html\[data-ky-layout-mode="phone"\] \[data-ky-resizable-dialog="true"\]/);
  assert.match(css, /html\[data-ky-layout-mode="tablet"\] \.shell-v3 \.ky-modal-resize-handle/);
});
