import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The app's client code is shared with the scripts; both must use the one copy of web3.js kept here.
export default defineConfig({
  resolve: {
    alias: {
      "@solana/web3.js": fileURLToPath(new URL("./node_modules/@solana/web3.js", import.meta.url)),
      "@keeper": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
