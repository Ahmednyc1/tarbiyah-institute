import { AuthorLine } from "@/components/discussion/author-line";
import { MoreReplies, PostControls, ReplyComposer } from "@/components/discussion/post-forms";
import { LinkedText } from "@/components/linked-text";
import { postedAt } from "@/lib/discussion";
import { cn } from "@/lib/utils";

/**
 * A question's replies as a tree: replies to the question at the top, and
 * replies to replies indented beneath what they answer, to any depth.
 *
 * Two concessions to a phone screen, both borrowed from Reddit:
 *
 *   - Indentation stops after MAX_INDENT levels. Deeper replies still nest
 *     in the data, but line up under their ancestor and say "replying to …"
 *     instead of stepping further right, where the text would be a sliver.
 *   - A list of more than SHOW_FIRST replies under one post shows the first
 *     few and folds the rest behind "Show N more replies".
 */

const MAX_INDENT = 4;
const SHOW_FIRST = 3;

export type ReplyRow = {
  id: string;
  parent_id: string | null;
  body: string;
  is_anonymous: boolean;
  is_deleted: boolean;
  created_at: string;
  author_name: string | null;
  author_role: string | null;
  is_mine: boolean;
};

type Node = ReplyRow & { children: Node[] };

type Context = {
  classId: string;
  questionId: string;
  moderates: boolean;
};

/** Flat rows (oldest first) into a forest. An orphan is treated as top-level. */
export function buildTree(rows: ReplyRow[]): Node[] {
  const byId = new Map<string, Node>();
  for (const r of rows) byId.set(r.id, { ...r, children: [] });
  const roots: Node[] = [];
  for (const node of byId.values()) {
    const parent = node.parent_id ? byId.get(node.parent_id) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

/** How to name somebody being replied to. */
function whoIs(node: Node): string {
  if (node.is_deleted) return "a deleted reply";
  if (node.is_anonymous) return "Anonymous student";
  return node.author_name ?? "a former member";
}

function ReplyList({
  nodes,
  depth,
  parent,
  ctx,
}: {
  nodes: Node[];
  depth: number;
  parent: Node | null;
  ctx: Context;
}) {
  const first = nodes.slice(0, SHOW_FIRST);
  const rest = nodes.slice(SHOW_FIRST);
  const render = (n: Node) => <Reply key={n.id} node={n} depth={depth} parent={parent} ctx={ctx} />;

  return (
    <>
      {first.map(render)}
      {rest.length > 0 ? <MoreReplies count={rest.length}>{rest.map(render)}</MoreReplies> : null}
    </>
  );
}

function Reply({
  node,
  depth,
  parent,
  ctx,
}: {
  node: Node;
  depth: number;
  parent: Node | null;
  ctx: Context;
}) {
  const fromTeacher = node.author_role === "teacher";
  // Past the indentation limit the thread no longer shows who answers whom
  // by position, so it says so in words.
  const flattened = depth > MAX_INDENT && parent !== null;
  const childrenIndented = depth < MAX_INDENT;

  return (
    <div id={`answer-${node.id}`} className="scroll-mt-24 pt-4">
      <div
        className={cn(
          "rounded-md",
          fromTeacher && !node.is_deleted ? "-mx-2 bg-primary/5 px-2 py-1" : "",
        )}
      >
        {node.is_deleted ? (
          <p className="text-sm italic text-muted-foreground">This reply was deleted.</p>
        ) : (
          <>
            <AuthorLine
              name={node.author_name}
              role={node.author_role}
              anonymous={node.is_anonymous}
              mine={node.is_mine}
              when={postedAt(node.created_at)}
            />
            {flattened ? (
              <p className="mt-1 text-xs text-muted-foreground">
                replying to <span className="font-medium">{whoIs(parent)}</span>
              </p>
            ) : null}
            <p className="mt-2 whitespace-pre-line leading-relaxed text-foreground/90">
              <LinkedText text={node.body} />
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <ReplyComposer
                classId={ctx.classId}
                questionId={ctx.questionId}
                parentId={node.id}
                replyingTo={whoIs(node)}
                canBeAnonymous={!ctx.moderates}
              />
              <PostControls
                inline
                kind="answer"
                classId={ctx.classId}
                questionId={ctx.questionId}
                answerId={node.id}
                body={node.body}
                canEdit={node.is_mine}
                canDelete={node.is_mine || ctx.moderates}
              />
            </div>
          </>
        )}
      </div>

      {node.children.length > 0 ? (
        <div className={childrenIndented ? "ml-2 border-l-2 border-border pl-4 sm:ml-3 sm:pl-5" : ""}>
          <ReplyList nodes={node.children} depth={depth + 1} parent={node} ctx={ctx} />
        </div>
      ) : null}
    </div>
  );
}

/** Every top-level reply as its own card, with its whole thread inside. */
export function ReplyTree({ rows, ctx }: { rows: ReplyRow[]; ctx: Context }) {
  const roots = buildTree(rows);

  return (
    <ul className="mt-4 space-y-3">
      {roots.map((root) => (
        <li
          key={root.id}
          className={cn(
            "rounded-lg border bg-card px-5 pb-5 shadow-card",
            root.author_role === "teacher" && !root.is_deleted
              ? "border-l-4 border-primary/50"
              : "border-border",
          )}
        >
          <Reply node={root} depth={1} parent={null} ctx={ctx} />
        </li>
      ))}
    </ul>
  );
}
