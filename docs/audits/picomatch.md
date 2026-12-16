# Picomatch recheck · 16 December 2026 · RRDPLAT-463

GitHub [withdrew GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf) on 18 November 2026 because it was not a security issue. The registry lists no release above 4.0.7 (`npm view picomatch versions --json`). No fix or override is warranted for this advisory.

All six main snapshots use pnpm. `npm audit --json` returned ENOLOCK, so we ran `pnpm audit --json --registry=https://registry.npmjs.org` on each unchanged lockfile. Counts include unrelated advisories. All six resolve picomatch 2.3.2 via micromatch and 4.0.7 via fdir.

| buildproveship repository      | Main SHA     | Low | Moderate | High | Critical | Picomatch findings |
| ------------------------------ | ------------ | --: | -------: | ---: | -------: | -----------------: |
| buildproveship                 | 244a1a6cbfe9 |   0 |        0 |    0 |        0 |                  0 |
| frontend-ui                    | 840b6876782f |   2 |        8 |   21 |        0 |                  0 |
| test-management                | 20bbfe630aeb |   2 |        8 |    0 |        0 |                  0 |
| universal-playwright-framework | 19e9f64af88e |   1 |        3 |    1 |        0 |                  0 |
| universal-api-framework        | c6f6040aabaa |   2 |        4 |    0 |        0 |                  0 |
| universal-appium-framework     | 3aa3db553ed0 |   1 |        8 |    2 |        0 |                  0 |

UAF-18 correction for this snapshot — the API framework reports KaTeX, minimatch and glob findings. No high picomatch finding appears. No dependency changes.
