// Bundle the CLI into one ESM file (dist/cinnamon.mjs) for Kaggle kernels and plain `node`.
import { build } from "esbuild";

await build({
  entryPoints: [new URL("../src/cli/main.ts", import.meta.url).pathname],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: new URL("../dist/cinnamon.mjs", import.meta.url).pathname,
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  logLevel: "info",
});
