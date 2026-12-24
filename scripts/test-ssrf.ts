import assert from "node:assert/strict";
import { assertPublicHttpUrl } from "../src/util.js";

const blocked = ["http://127.0.0.1/", "http://localhost./", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/", "http://169.254.169.254/", "http://100.64.0.1/", "http://x.localhost/", "ftp://example.com/"];
for (const u of blocked) assert.throws(() => assertPublicHttpUrl(u), undefined, `deveria bloquear ${u}`);
for (const u of ["https://example.com/a.png", "http://8.8.8.8/"]) assert.doesNotThrow(() => assertPublicHttpUrl(u), `deveria permitir ${u}`);
console.log(`✅ SSRF: ${blocked.length} bloqueios e 2 permissões ok`);
