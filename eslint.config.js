// This repo lints itself with the config it publishes.
import { defineConfig } from "eslint/config";
import { buildproveship } from "./eslint.js";

export default defineConfig(
  buildproveship({
    tsconfigRootDir: import.meta.dirname,
    project: ["tsconfig.scanner.json"],
  }),
  // Fixtures hold deliberate violations for the tests.
  {
    ignores: [
      "test/fixtures/**",
      "types/**",
      "dist/**",
      ".fixtures/**",
      "tests/kotlinsamples/**",
      "tests/swiftsamples/**",
      "tests/python-samples/**",
    ],
  },
);
