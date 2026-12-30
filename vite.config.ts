import { defineConfig } from "vite";
import { experimentPath, experiments } from "./src/experiments.ts";

export default defineConfig({
  appType: "mpa",
  base: "./",
  build: {
    rolldownOptions: {
      input: ["index.html", ...experiments.map(({ slug }) => `${experimentPath(slug)}index.html`)],
      output: {
        codeSplitting: {
          groups: [{ name: "three-core", test: /\/three\/build\/three\.core\.js$/ }],
        },
      },
    },
  },
});
