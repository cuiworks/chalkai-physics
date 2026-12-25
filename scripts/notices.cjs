const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

const root = path.resolve(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(...parts), "utf8").trim();
const noticeFile = /^(licen[cs]e|copying|notice|copyright|ofl|thirdpartynotices)([_.-].*)?$/i;

function gsapHeaders(dir) {
  return ["gsap-core.js", "CSSPlugin.js"].map(file => {
    const header = read(dir, file).match(/\/\*![\s\S]*?\*\//)?.[0];
    if (!header?.includes("gsap.com/standard-license")) throw new Error("请核对 GSAP 许可 " + file);
    return header + "\n";
  }).join("");
}

// Next strips license comments when minifying. Restore the original notices in
// the animation chunks only, before webpack calculates the final content hashes.
function preserveGsapNotices(compiler) {
  const { Compilation, sources } = compiler.webpack;
  const name = "PreserveGsapNotices";
  const headers = gsapHeaders(path.join(root, "packages/board-engine/node_modules/gsap"));
  compiler.hooks.thisCompilation.tap(name, compilation => {
    compilation.hooks.processAssets.tap({ name, stage: Compilation.PROCESS_ASSETS_STAGE_SUMMARIZE }, () => {
      for (const { name, source } of compilation.getAssets()) {
        if (!name.endsWith(".js")) continue;
        const js = source.source().toString();
        if (js.includes("gsap.com") && !js.includes(headers)) {
          compilation.updateAsset(name, new sources.ConcatSource(headers, source));
        }
      }
    });
  });
}

// A handful of packages refer to a license in metadata or the upstream project
// rather than publishing a standalone file. Review these when upgrading them.
function embeddedNotice(dir, pkg) {
  const web = path.join(root, "apps/web/node_modules");
  switch (pkg.name) {
    case "gsap": return gsapHeaders(dir);
    case "seedrandom": return read(dir, "README.md").split("LICENSE (MIT)").at(-1).trim();
    case "mj-context-menu": return read(root, "LICENSE");
    case "@next/env": return read(web, "next/license.md");
    case "client-only": return read(web, "react/LICENSE");
    case "javascript-natural-sort":
    case "abstract-logging":
    case "tr46": {
      if (pkg.license !== "MIT" || !pkg.author) break;
      const mit = read(web, "react/LICENSE");
      return "Author (package.json): " + pkg.author + "\n\n" + mit.slice(mit.indexOf("Permission is hereby granted"));
    }
  }
  throw new Error("未找到许可文本，请核对 " + pkg.name + "@" + pkg.version);
}

function collectNotices() {
  const seen = new Set();
  const notices = new Map();
  function visit(directory) {
    const dir = fs.realpathSync(directory);
    if (seen.has(dir)) return;
    seen.add(dir);
    const pkg = JSON.parse(read(dir, "package.json"));
    const id = pkg.name + "@" + pkg.version;
    if (!pkg.name.startsWith("@chalkai-physics/")) {
      const files = fs.readdirSync(dir, { withFileTypes: true })
        .filter(f => f.isFile() && noticeFile.test(f.name)).map(f => f.name).sort();
      const text = files.map(file => read(dir, file)).join("\n\n") || embeddedNotice(dir, pkg);
      notices.set(id, [pkg.license, text].join("\n\n"));
      if (pkg.name === "next") {
        const compiled = path.join(dir, "dist/compiled");
        for (const file of fs.readdirSync(compiled, { recursive: true })) {
          if (noticeFile.test(path.basename(file)) && fs.statSync(path.join(compiled, file)).isFile()) {
            notices.set(id + "/dist/compiled/" + file.split(path.sep).join("/"), read(compiled, file));
          }
        }
      }
    }
    // Resolve from each importer, including pnpm's nested versions and packages
    // that hide package.json behind an exports map. Skip build tools and types.
    const requireFrom = createRequire(path.join(dir, "package.json"));
    for (const dep of Object.keys(pkg.dependencies || {})) {
      if (dep === "esbuild" || dep === "undici-types" || dep.startsWith("@types/")) continue;
      const modules = requireFrom.resolve.paths(dep + "/package.json")
        .find(base => fs.existsSync(path.join(base, dep, "package.json")));
      if (!modules) throw new Error("找不到依赖 " + id + " -> " + dep);
      visit(path.join(modules, dep));
    }
  }
  visit(path.join(root, "apps/web"));
  visit(path.join(root, "apps/server"));
  visit(path.join(root, "apps/web/node_modules/tailwindcss"));
  return [...notices.keys()].sort().map(id => "=== " + id + " ===\n\n" + notices.get(id) + "\n").join("\n");
}

module.exports = { collectNotices, preserveGsapNotices };
