// Shared lint-staged config: format staged files only with cached Prettier so pre-commit stays under 3 s.
// A repo's own root config enables normal closest-config discovery; without it the hook uses this explicit fallback.
const PRETTIER =
  "prettier --cache --cache-location .cache/prettier/.prettiercache --cache-strategy content --write";

export default {
  "*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}": PRETTIER,
  "*.{json,jsonc,md,yml,yaml,css,html}": PRETTIER,
};
