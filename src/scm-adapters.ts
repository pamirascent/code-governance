import { z } from "zod";
import { isSafeRelativePath, redactMessage } from "./adapter-envelope.js";
import type { changedFindings } from "./pr-findings.js";

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const repo = z.string().refine(isSafeRelativePath);
const id = z.number().int().positive();
const gitlab = z.object({
  project: z.object({ path_with_namespace: repo }),
  object_attributes: z.object({ iid: id, last_commit: z.object({ id: sha }) }),
});
const side = z.object({ commit: z.object({ hash: sha }) });
const bitbucket = z.object({
  repository: z.object({ full_name: repo }),
  pullrequest: z.object({ id, source: side, destination: side }),
});
const commit = z.object({ commitId: sha });
const azure = z.object({
  resource: z.object({
    repository: z.object({ id: repo }),
    pullRequestId: id,
    lastMergeSourceCommit: commit,
    lastMergeTargetCommit: commit,
  }),
});
type Report = Pick<
  ReturnType<typeof changedFindings>,
  "annotations" | "unchangedCount"
>;
interface Target {
  repository: string;
  number: number;
  head: string;
  base: string;
  start: string;
}
interface ScmAdapter {
  normalize: (payload: unknown, diffRefs?: unknown) => Target;
  inline: (target: Target, path: string, line: number, body: string) => object;
}
const adapters = {
  gitlab: {
    normalize(payload, refs) {
      const { project, object_attributes: mr } = gitlab.parse(payload);
      // The webhook alone does not contain the three diff refs needed for a discussion.
      const diff = z
        .object({ base_sha: sha, start_sha: sha, head_sha: sha })
        .parse(refs);
      if (mr.last_commit.id !== diff.head_sha)
        throw new Error("Stale merge request");
      return {
        repository: project.path_with_namespace,
        number: mr.iid,
        head: diff.head_sha,
        base: diff.base_sha,
        start: diff.start_sha,
      };
    },
    inline: ({ base, head, start }, path, line, body) => ({
      body,
      position: {
        position_type: "text",
        base_sha: base,
        head_sha: head,
        start_sha: start,
        old_path: path,
        new_path: path,
        new_line: line,
      },
    }),
  },
  bitbucket: {
    normalize(payload) {
      const { repository, pullrequest: pr } = bitbucket.parse(payload);
      const base = pr.destination.commit.hash;
      return {
        repository: repository.full_name,
        number: pr.id,
        head: pr.source.commit.hash,
        base,
        start: base,
      };
    },
    inline: (_target, path, line, body) => ({
      content: { raw: body },
      inline: { path, to: line },
    }),
  },
  azure: {
    normalize(payload) {
      const { resource: pr } = azure.parse(payload);
      const base = pr.lastMergeTargetCommit.commitId;
      return {
        repository: pr.repository.id,
        number: pr.pullRequestId,
        head: pr.lastMergeSourceCommit.commitId,
        base,
        start: base,
      };
    },
    inline: (_target, path, line, body) => {
      const right = { line, offset: 1 };
      return {
        comments: [{ parentCommentId: 0, content: body, commentType: 1 }],
        status: 1,
        threadContext: {
          filePath: "/" + path,
          rightFileStart: right,
          rightFileEnd: right,
        },
      };
    },
  },
} satisfies Record<string, ScmAdapter>;

export function inlineQuality(
  provider: keyof typeof adapters,
  payload: unknown,
  scan: Report & { repository: string; head: string; base: string },
  diffRefs?: unknown,
) {
  if (!Object.hasOwn(adapters, provider)) throw new Error("Unsupported SCM");
  const adapter: ScmAdapter = adapters[provider];
  const target = adapter.normalize(payload, diffRefs);
  if (
    target.repository !== scan.repository ||
    target.head !== scan.head ||
    target.base !== scan.base
  )
    throw new Error("Stale quality report");
  const comments = scan.annotations.map(
    ({
      path,
      start_line: line,
      end_line,
      title,
      message,
      annotation_level,
    }) => {
      if (
        !isSafeRelativePath(path) ||
        !Number.isSafeInteger(line) ||
        line < 1 ||
        line !== end_line
      )
        throw new Error("Invalid annotation");
      return adapter.inline(
        target,
        path,
        line,
        redactMessage(annotation_level + " [" + title + "] " + message),
      );
    },
  );
  return { provider, target, unchangedCount: scan.unchangedCount, comments };
}
