import { extname } from "node:path";
import { z } from "zod";
import { isEnvelopeId, isSafeRelativePath } from "./adapter-envelope.js";
import { validFiles } from "./scanner-adapter.js";
import { indexSymbols, parserProfile } from "./symbol-index.js";

const languages = new Map(
  Object.entries({
    ".ts": "typescript",
    ".js": "javascript",
    ".java": "java",
    ".kt": "kotlin",
    ".py": "python",
    ".sh": "bash",
  }),
);
const name = z.string().regex(/^[\w-][\w.-]{0,99}$/);
const ref = z.object({
  tenant: name,
  org: name,
  repository: name,
  branch: z.string().min(1).max(255).refine(isSafeRelativePath),
  commit: z.string().regex(/^[a-f0-9]{40}$/),
});
type Ref = z.infer<typeof ref>;
export interface Snapshot extends Ref {
  files: Record<string, string>;
  complete: boolean;
}
interface Selection {
  org: string;
  repository: string;
  branch: string;
  sharedPackage?: boolean;
}
export interface ReusePolicy {
  tenant: string;
  audience: "internal" | "customer";
  org: string;
  allow: readonly Selection[];
  exclude?: readonly string[];
  expiresAt: number;
  /** Trusted authority checks current grant, exact revision, deletion and viewer access. */
  authorized: (location: Readonly<Ref>) => boolean;
}
type Location = Ref & {
  path: string;
  line: number;
  end: number;
  sharedPackage: boolean;
};
interface Group {
  language: string;
  locations: Location[];
  exact: Set<string>;
}
const decision = z.strictObject({
  outcome: z.enum(["accepted", "dismissed", "deferred"]),
  reason: z.string().trim().min(1).max(300),
});
function deny(): never {
  throw new Error("Reuse evidence unavailable");
}
function selected(p: ReusePolicy, r: Ref) {
  if (
    !isEnvelopeId(p.tenant) ||
    p.tenant !== r.tenant ||
    !name.safeParse(p.org).success ||
    !(
      p.audience === "internal" ||
      (z.literal("customer").safeParse(p.audience).success && p.org === r.org)
    ) ||
    !Number.isSafeInteger(p.expiresAt) ||
    p.expiresAt <= Date.now()
  )
    deny();
  const grants = p.allow.filter(
    (a) =>
      a.org === r.org && a.repository === r.repository && a.branch === r.branch,
  );
  if (
    grants.length !== 1 ||
    !z.literal(true).safeParse(p.authorized(r)).success
  )
    deny();
  return grants[0];
}

/** One in-memory evaluation per authority and viewer. Rescan replaces the entire snapshot atomically. */
export function reuseSession(policy: ReusePolicy) {
  const tenant = policy.tenant,
    org = policy.org,
    audience = policy.audience;
  const groups = new Map<string, Group>();
  const reviews = new Map<string, z.infer<typeof decision>>();
  let refs: Readonly<Ref>[] = [];
  let excluded = 0;
  let generation = 0;
  const profiles = new Map<string, ReturnType<typeof parserProfile>>();
  let selection = "";

  function clear() {
    profiles.clear();
    groups.clear();
    refs = [];
    excluded = 0;
  }
  function purge() {
    clear();
    reviews.clear();
    selection = "";
  }
  function check() {
    if (
      !refs.length ||
      tenant !== policy.tenant ||
      org !== policy.org ||
      audience !== policy.audience
    )
      deny();
    for (const r of refs) selected(policy, r);
  }
  function guarded<T>(action: () => T) {
    try {
      return action();
    } catch {
      purge();
      return deny();
    }
  }
  function read() {
    return guarded(() => {
      check();
      const matches = [...groups.entries()].map(([key, g], index) => ({
        index,
        language: g.language,
        method: g.exact.size === 1 ? "exact-tokens" : "renamed-identifiers",
        opportunity: g.locations.some((l) => l.sharedPackage)
          ? "existing-package"
          : "proposed-extraction",
        locations: g.locations,
        review: reviews.get(key),
      }));
      return structuredClone({
        status: "completed",
        parser: "ast-grep",
        versions: Object.fromEntries(profiles),
        profile: "symbols-v1",
        generation,
        refs,
        excluded,
        matches,
      });
    });
  }
  function scan(snapshots: readonly Snapshot[], signal?: AbortSignal) {
    return guarded(() => {
      clear();
      generation++;
      if (signal?.aborted || snapshots.length < 2 || snapshots.length > 20)
        deny();
      refs = snapshots.map((s) => Object.freeze(ref.parse(s)));
      check();
      const keyOf = (r: Ref) => r.org + "/" + r.repository;
      if (new Set(refs.map(keyOf)).size !== refs.length) deny();
      const currentSelection = JSON.stringify(
        refs.map((r) => [keyOf(r), r.branch]).sort(),
      );
      if (selection !== currentSelection) reviews.clear();
      selection = currentSelection;
      let budget = 8000000;
      for (const [i, snapshot] of snapshots.entries()) {
        const r = refs[i];
        const sharedPackage = selected(policy, r).sharedPackage === true;
        if (
          !z.literal(true).safeParse(snapshot.complete).success ||
          !validFiles(snapshot.files)
        )
          deny();
        for (const path of Object.keys(snapshot.files).sort()) {
          const source = snapshot.files[path];
          budget -= Buffer.byteLength(source);
          if (signal?.aborted || budget < 0) deny();
          if (
            /(^|\/)(vendor|dist|node_modules|generated|build)(\/|$)|\.(generated|min)\./.test(
              path,
            ) ||
            policy.exclude?.includes(path)
          ) {
            excluded++;
            continue;
          }
          const language = languages.get(extname(path));
          if (!language) {
            excluded++;
            continue;
          }
          profiles.set(language, parserProfile(language));
          for (const symbol of indexSymbols(language, source)) {
            if (symbol.size < 12) {
              excluded++;
              continue;
            }
            const key = language + ":" + symbol.shape;
            const group: Group = groups.get(key) ?? {
              language,
              locations: [],
              exact: new Set(),
            };
            group.locations.push({
              ...r,
              path,
              line: symbol.line,
              end: symbol.end,
              sharedPackage,
            });
            group.exact.add(symbol.exact);
            groups.set(key, group);
          }
        }
      }
      if (signal?.aborted) deny();
      for (const [key, g] of groups) {
        if (new Set(g.locations.map(keyOf)).size < 2) groups.delete(key);
        else
          g.locations.sort(
            (a, b) =>
              keyOf(a).localeCompare(keyOf(b), "en") ||
              a.path.localeCompare(b.path, "en") ||
              a.line - b.line,
          );
      }
      for (const key of reviews.keys())
        if (!groups.has(key)) reviews.delete(key);
      return read();
    });
  }
  function review(
    scanGeneration: number,
    index: number,
    feedback: z.infer<typeof decision>,
  ) {
    return guarded(() => {
      check();
      const key = [...groups.keys()][index];
      if (generation !== scanGeneration || !Number.isSafeInteger(index) || !key)
        deny();
      reviews.set(key, decision.parse(feedback));
      return read();
    });
  }
  return { scan, read, review, purge };
}
