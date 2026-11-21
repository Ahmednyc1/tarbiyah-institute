import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, CheckCircle2, MessageSquare } from "lucide-react";
import { AuthorLine } from "@/components/discussion/author-line";
import { AskQuestionForm } from "@/components/discussion/post-forms";
import { getViewer } from "@/lib/account";
import { getDiscussionClass, postedAt } from "@/lib/discussion";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Discussion" };

export default async function DiscussionBoardPage({ params }: PageProps<"/discussion/[classId]">) {
  const { classId } = await params;

  const viewer = await getViewer();
  if (!viewer) redirect(`/auth?next=/discussion/${classId}`);

  const cls = await getDiscussionClass(classId, viewer);
  if (!cls) notFound();

  // The database refuses anybody not in the class; a refusal and a missing
  // class look the same from outside.
  const supabase = await createClient();
  const { data: questions, error } = await supabase.rpc("class_questions", {
    p_class_id: classId,
  });
  if (error || !questions) notFound();

  return (
    <div className="mx-auto max-w-4xl px-5 py-16">
      <Link
        href={cls.backHref}
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="h-4 w-4" />
        {cls.backLabel}
      </Link>

      <p className="eyebrow mt-6">{cls.courseCode} · Discussion</p>
      <div className="gold-rule mt-3" />
      <h1 className="mt-5 font-display text-5xl text-primary">{cls.courseTitle}</h1>
      <p className="mt-3 text-muted-foreground">
        Ask about anything from class. Classmates can answer too
        {cls.teacherName ? <>, and {cls.teacherName} is told about every new question</> : null}.
      </p>

      <div className="mt-8">
        <AskQuestionForm classId={classId} canBeAnonymous={!cls.moderates} />
      </div>

      {questions.length === 0 ? (
        <div className="mt-10 rounded-lg border border-dashed border-border p-10 text-center text-muted-foreground">
          No questions yet. Be the first to ask.
        </div>
      ) : (
        <ul className="mt-10 space-y-3">
          {questions.map((q) => (
            <li key={q.id}>
              <Link
                href={`/discussion/${classId}/${q.id}`}
                className="block rounded-lg border border-border bg-card p-5 shadow-card transition-colors hover:border-primary/40"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h2 className="font-display text-xl text-primary">{q.title}</h2>
                  <div className="flex shrink-0 items-center gap-3 text-sm text-muted-foreground">
                    {q.is_answered ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Answered
                      </span>
                    ) : null}
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="h-4 w-4" />
                      {q.answer_count}
                    </span>
                  </div>
                </div>
                <p className="mt-2 line-clamp-2 text-sm text-foreground/75">{q.body}</p>
                <div className="mt-3">
                  <AuthorLine
                    name={q.author_name}
                    role={q.author_role}
                    anonymous={q.is_anonymous}
                    mine={q.is_mine}
                    when={postedAt(q.created_at)}
                  />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
