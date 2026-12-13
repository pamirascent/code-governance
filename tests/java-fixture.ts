import { access, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFakeExecutable } from "./fake-executable.js";
import { pmdPin } from "../src/scanner-pins.js";
import { scopeFromEnvironment } from "../src/quality-scan-run.js";
import { createHash } from "node:crypto";
export async function javaFixture() {
  const linux = { skip: process.platform !== "linux" };
  const scope = scopeFromEnvironment({}, "a".repeat(40));
  const dir = await mkdtemp(join(tmpdir(), "java-test-"));
  const marker = join(dir, "ran");
  const configFile = join(dir, "config.json");
  const argsFile = join(dir, "args.json");
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");

  // Synthetic source with a known violation: a public method without Javadoc,
  // an unused local and an empty catch block.
  const sample = `package app;

public class Sample {
  public int Unused(int a) {
    int unused = 5;
    try {
      return a;
    } catch (Exception e) {
    }
    return 0;
  }
}
`;
  const sampleFiles = { "src/main/java/app/Sample.java": sample };

  // The fake `java` records what it was asked to run, hashes the jar it was
  // handed, and prints the configured report. `@CWD@` stands for the workspace.
  const fakeBody = `const fs = require('node:fs');
const crypto = require('node:crypto');
const args = process.argv.slice(2);
fs.writeFileSync(${JSON.stringify(marker)}, 'ran');
const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(configFile)}, 'utf8'));
if (args[args.length - 1] === '--version') { console.log(cfg.version); process.exit(0); }
const jar = args.includes('-jar') ? args[args.indexOf('-jar') + 1] : undefined;
const jarSha = jar && fs.existsSync(jar) ? crypto.createHash('sha256').update(fs.readFileSync(jar)).digest('hex') : null;
fs.writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify({ args, cwd: process.cwd(), jarSha }));
console.log(cfg.out.split('@CWD@').join(process.cwd()));
process.exit(cfg.code);
`;
  const fakeJava = await writeFakeExecutable(dir, "fake-java", fakeBody);
  const jarText = "fake checkstyle jar bytes";
  const jar = join(dir, "checkstyle.jar");
  await writeFile(jar, jarText);
  const pmdDirectory = join(dir, "pmd");
  const pmdVersionLine = `PMD ${pmdPin.version} (30-Oct-2026) for Linux 6.1 running on Java 21`;

  const configure = (config: {
    out?: string;
    code?: number;
    version?: string;
  }) =>
    writeFile(
      configFile,
      JSON.stringify({ out: "", code: 0, version: "", ...config }),
    );
  const ran = () =>
    access(marker).then(
      () => true,
      () => false,
    );
  const reset = () => rm(marker, { force: true });

  return {
    linux,
    scope,
    dir,
    argsFile,
    sha,
    sample,
    sampleFiles,
    fakeJava,
    jarText,
    jar,
    pmdDirectory,
    pmdVersionLine,
    configure,
    ran,
    reset,
  };
}
