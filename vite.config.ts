import { defineConfig } from "vite";
import { experimentPath, experiments } from "./src/experiments.ts";

export default defineConfig({
  appType: "mpa",
  base: "./",
  build: {
    rolldownOptions: {
      input: ["index.html", ...experiments.map(({ slug }) => `${experimentPath(slug)}index.html`)],
    },
  },
});
