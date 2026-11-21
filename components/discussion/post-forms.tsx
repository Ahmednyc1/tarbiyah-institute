"use client";

import { useActionState, useState } from "react";
import {
  answerQuestion,
  askQuestion,
  deleteAnswer,
  deleteQuestion,
  editAnswer,
  editQuestion,
  setAnswered,
  type PostState,
} from "@/app/discussion/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const textareaClass =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm leading-relaxed shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

const LINK_HINT = "Links become clickable. To show a name instead of the address, write [Notes](https://…)";

/** The checkbox, with what it actually means spelled out. */
function AnonymousToggle() {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" name="anonymous" className="mt-0.5 h-4 w-4 rounded border-input" />
      <span>
        Post anonymously
        <span className="block text-xs text-muted-foreground">
          Your name is never shown to anyone on the site — not classmates, not the Sheikh. Only
          you will see that it&rsquo;s yours.
        </span>
      </span>
    </label>
  );
}

function Message({ state }: { state: PostState }) {
  if (state?.error) return <span className="text-sm text-destructive">{state.error}</span>;
  if (state?.ok) return <span className="text-sm text-primary">{state.ok}</span>;
  return null;
}

export function AskQuestionForm({
  classId,
  canBeAnonymous,
}: {
  classId: string;
  canBeAnonymous: boolean;
}) {
  const [state, action, pending] = useActionState<PostState, FormData>(askQuestion, null);
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <Button onClick={() => setOpen(true)} className="bg-gold text-gold-foreground hover:bg-gold/90">
        Ask a question
      </Button>
    );
  }

  return (
    <form action={action} className="rounded-lg border border-gold/50 bg-card p-6 shadow-card">
      <input type="hidden" name="classId" value={classId} />
      <h2 className="font-display text-2xl text-primary">Ask a question</h2>

      <label className="mt-4 block space-y-1.5">
        <span className="text-xs uppercase tracking-wider text-muted-foreground">Title</span>
        <Input name="title" maxLength={200} required placeholder="What's your question, in a line?" />
      </label>

      <label className="mt-4 block space-y-1.5">
        <span className="text-xs uppercase tracking-wider text-muted-foreground">Details</span>
        <textarea name="body" rows={5} maxLength={5000} required className={textareaClass} />
        <span className="block text-xs text-muted-foreground">{LINK_HINT}</span>
      </label>

      {canBeAnonymous ? (
        <div className="mt-4">
          <AnonymousToggle />
        </div>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending} className="bg-primary hover:bg-primary-deep">
          {pending ? "Posting…" : "Post question"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
          Cancel
        </Button>
        <Message state={state} />
      </div>
    </form>
  );
}

export function AnswerForm({
  classId,
  questionId,
  canBeAnonymous,
}: {
  classId: string;
  questionId: string;
  canBeAnonymous: boolean;
}) {
  const [state, action, pending] = useActionState<PostState, FormData>(answerQuestion, null);

  return (
    <form action={action} className="rounded-lg border border-border bg-card p-6 shadow-card">
      <input type="hidden" name="classId" value={classId} />
      <input type="hidden" name="questionId" value={questionId} />
      <h2 className="font-display text-xl text-primary">Your answer</h2>
      <textarea name="body" rows={4} maxLength={5000} required className={`mt-3 ${textareaClass}`} />
      <span className="mt-1.5 block text-xs text-muted-foreground">{LINK_HINT}</span>

      {canBeAnonymous ? (
        <div className="mt-4">
          <AnonymousToggle />
        </div>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending} className="bg-primary hover:bg-primary-deep">
          {pending ? "Posting…" : "Post answer"}
        </Button>
        <Message state={state} />
      </div>
    </form>
  );
}

/**
 * Edit / Delete / Mark answered, for one post.
 *
 * The server decides who may actually do each; these props only decide which
 * buttons to draw.
 */
export function PostControls({
  kind,
  classId,
  questionId,
  answerId,
  title,
  body,
  canEdit,
  canDelete,
  answered,
  canMarkAnswered,
}: {
  kind: "question" | "answer";
  classId: string;
  questionId: string;
  answerId?: string;
  title?: string;
  body: string;
  canEdit: boolean;
  canDelete: boolean;
  answered?: boolean;
  canMarkAnswered?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState<PostState, FormData>(
    kind === "question" ? editQuestion : editAnswer,
    null,
  );

  if (editing) {
    return (
      <form action={action} className="mt-4 space-y-3 border-t border-border pt-4">
        <input type="hidden" name="classId" value={classId} />
        <input type="hidden" name="questionId" value={questionId} />
        {answerId ? <input type="hidden" name="answerId" value={answerId} /> : null}
        {kind === "question" ? (
          <Input name="title" defaultValue={title} maxLength={200} required />
        ) : null}
        <textarea name="body" rows={4} maxLength={5000} defaultValue={body} required className={textareaClass} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" disabled={pending} className="bg-primary hover:bg-primary-deep">
            {pending ? "Saving…" : "Save"}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Done
          </Button>
          <Message state={state} />
        </div>
      </form>
    );
  }

  if (!canEdit && !canDelete && !canMarkAnswered) return null;

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3">
      {canMarkAnswered ? (
        <form action={setAnswered}>
          <input type="hidden" name="classId" value={classId} />
          <input type="hidden" name="questionId" value={questionId} />
          <input type="hidden" name="answered" value={answered ? "false" : "true"} />
          <Button type="submit" size="sm" variant="outline">
            {answered ? "Mark as not answered" : "Mark as answered"}
          </Button>
        </form>
      ) : null}

      {canEdit ? (
        <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(true)}>
          Edit
        </Button>
      ) : null}

      {canDelete ? (
        <form
          action={kind === "question" ? deleteQuestion : deleteAnswer}
          onSubmit={(e) => {
            const what = kind === "question" ? "this question and all its answers" : "this answer";
            if (!window.confirm(`Delete ${what}? This can't be undone.`)) e.preventDefault();
          }}
        >
          <input type="hidden" name="classId" value={classId} />
          <input type="hidden" name="questionId" value={questionId} />
          {answerId ? <input type="hidden" name="answerId" value={answerId} /> : null}
          <Button type="submit" size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10">
            Delete
          </Button>
        </form>
      ) : null}
    </div>
  );
}
