import { build } from "esbuild";
import path from "node:path";

// These stand-ins run only in the browser fixture. Node tests exercise the real APIs.
const browserModules = {
  url: `export const fileURLToPath = value => new URL(value).pathname;`,
  path: `export default {
    join: (...parts) => parts.join("/"),
    resolve: value => value,
    isAbsolute: value => value.startsWith("/"),
  };`,
  crypto: `
    export const createHash = () => ({
      data: "",
      update(value) {
        this.data = typeof value === "string" ? value : Array.from(value).join(",");
        return this;
      },
      digest() {
        let hash = 2166136261;
        for (const character of this.data) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
        return (hash >>> 0).toString(16).padStart(8, "0").repeat(8);
      },
    });
    export const randomBytes = length => ({toString: () => "a".repeat(length * 2)});
  `,
};

export function buildWorkbenchFixture() {
  return build({
    entryPoints: ["tests/fixtures/wechat-workbench.ts"],
    bundle: true,
    platform: "browser",
    format: "esm",
    write: false,
    external: ["electron"],
    plugins: [{
      name: "workbench-fixture",
      setup(builder) {
        builder.onResolve({ filter: /^obsidian$/ }, () => ({path: path.resolve("tests/fixtures/wechat-obsidian.ts")}));
        builder.onResolve({ filter: /^(crypto|path|url)$/ }, args => ({path: args.path, namespace: "fixture"}));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({contents: browserModules[args.path]}));
      },
    }],
  });
}
