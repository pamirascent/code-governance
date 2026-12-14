/** @typedef {{number:number, state:string, body?:string|null, user?:{login:string}, pull_request?:unknown}} Issue */

/** Only manage our own marked issues, preferring the oldest open issue.
 * @param {Issue[][]} pages
 * @param {string} marker
 */
function issuePlan(pages, marker) {
  const issues = pages
    .flat()
    .filter(
      (issue) =>
        !issue.pull_request &&
        issue.user?.login === "github-actions[bot]" &&
        issue.body?.startsWith(marker + "\n"),
    )
    .sort((a, b) => a.number - b.number);
  const open = issues.filter((issue) => issue.state === "open");
  return {
    primary: open[0]?.number ?? issues[0]?.number ?? null,
    duplicates: open.slice(1).map((issue) => issue.number),
  };
}

async function main() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 8_000_000) throw new Error("Issue list exceeds budget");
    chunks.push(chunk);
  }
  const marker = process.argv.at(2);
  if (!marker) throw new Error("Missing issue marker");
  process.stdout.write(
    JSON.stringify(
      issuePlan(JSON.parse(Buffer.concat(chunks).toString()), marker),
    ),
  );
}
main().catch(() => {
  process.stderr.write(
    "Cannot select approval issue. Check the marked issue list.\n",
  );
  process.exitCode = 1;
});
