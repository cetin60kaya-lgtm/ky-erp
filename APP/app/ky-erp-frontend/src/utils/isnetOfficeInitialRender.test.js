import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("İşNet Belge Aktarımı renders before any scope or XML transport state exists", async (t) => {
  const server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL("../../", import.meta.url)),
    plugins: [react()],
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: "custom",
  });
  t.after(() => server.close());
  const { default: OfficeWorkspace } = await server.ssrLoadModule(
    "/src/pages/modules/muhasebe/IsnetOfficeReadWorkspace.jsx",
  );
  const html = renderToStaticMarkup(createElement(OfficeWorkspace, { slug: "synthetic" }));
  assert.match(html, /Belge Aktarım Merkezi/);
  assert.match(html, /Belge bağlantısı okunuyor/);
  assert.match(html, /Aktarım ayrıntıları/);
  assert.doesNotMatch(html, /e-Belge Drive arşivini doğrula/);
  assert.doesNotMatch(html, /XML doğrulama isteğinin kaydı bekleniyor/);
});
