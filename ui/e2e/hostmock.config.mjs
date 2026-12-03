import { defineConfig } from "vite";
export default defineConfig({
  root: new URL("..", import.meta.url).pathname,
  // Lib builds leave process.env.NODE_ENV in place; the mock pulls in Vue, which reads it, so the page saw no window.orca.
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: { outDir: process.env.HOSTMOCK_OUT, emptyOutDir: true, minify: false, lib: { entry: "e2e/hostmock.entry.ts", formats: ["iife"], name: "opcHostMock", fileName: () => "hostmock.js" } },
});
