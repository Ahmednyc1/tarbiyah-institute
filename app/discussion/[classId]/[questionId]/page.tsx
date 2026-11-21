import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { AuthorLine } from "@/components/discussion/author-line";
import { AnswerForm, PostControls } from "@/components/discussion/post-forms";
import { LinkedText } from "@/components/linked-text";
import { getViewer } from "@/lib/account";
import { getDiscussionClass, postedAt } from "@/lib/discussion";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Discussion" };

export default async function QuestionThreadPage({
  params,
}: PageProps<"/discussion/[classId]/[questionId]">) {
  const { classId, questionId } = await params;

  const viewer = await getViewer();
  if (!viewer) redirect(`/auth?next=/discussion/${classId}/${questionId}`);

  const cls = await getDiscussionClass(classId, viewer);
  if (!cls) notFound();

  const supabase = await createClient();
  const { data: rows, error } = await supabase.rpc("question_thread", {
    p_question_id: questionId,
  });
  if (error || !rows?.length) notFound();

  const question = rows.find((r) => r.kind === "question");
  // A question from another class reached through this class's URL.
  if (!question || question.class_id !== classId) notFound();
  const answers = rows.filter((r) => r.kind === "answer");

  return (
    <div className="mx-auto max-w-3xl px-5 py-16">
      <Link
        href={`/discussion/${classId}`}
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="h-4 w-4" />
        {cls.courseTitle} discussion
      </Link>

      {/* The question */}
      <article className="mt-6 rounded-lg border border-border bg-card p-6 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="font-display text-3xl text-primary">{question.title}</h1>
          {question.is_answered ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Answered
            </span>
          ) : null}
        </div>
        <div className="mt-2">
          <AuthorLine
            name={question.author_name}
            role={question.author_role}
            anonymous={question.is_anonymous}
            mine={question.is_mine}
            when={postedAt(question.created_at)}
          />
        </div>
        <p className="mt-4 whitespace-pre-line leading-relaxed text-foreground/90">
          <LinkedText text={question.body} />
        </p>
        <PostControls
          kind="question"
          classId={classId}
          questionId={questionId}
          title={question.title ?? ""}
          body={question.body}
          canEdit={question.is_mine}
          canDelete={question.is_mine || cls.moderates}
          answered={Boolean(question.is_answered)}
          canMarkAnswered={question.is_mine || cls.moderates}
        />
      </article>

      {/* Answers */}
      <h2 className="mt-10 font-display text-2xl text-primary">
        {answers.length === 0
          ? "No answers yet"
          : `${answers.length} ${answers.length === 1 ? "answer" : "answers"}`}
      </h2>

      <ul className="mt-4 space-y-3">
        {answers.map((a) => {
          const fromInstructor = a.author_role === "instructor";
          return (
            <li
              key={a.id}
              id={`answer-${a.id}`}
              className={cn(
                "scroll-mt-24 rounded-lg border bg-card p-5 shadow-card",
                // The Sheikh's answers stand out: that is usually what people came for.
                fromInstructor ? "border-primary/50 border-l-4" : "border-border",
              )}
            >
              <AuthorLine
                name={a.author_name}
                role={a.author_role}
                anonymous={a.is_anonymous}
                mine={a.is_mine}
                when={postedAt(a.created_at)}
              />
              <p className="mt-3 whitespace-pre-line leading-relaxed text-foreground/90">
                <LinkedText text={a.body} />
              </p>
              <PostControls
                kind="answer"
                classId={classId}
                questionId={questionId}
                answerId={a.id}
                body={a.body}
                canEdit={a.is_mine}
                canDelete={a.is_mine || cls.moderates}
              />
            </li>
          );
        })}
      </ul>

      <div className="mt-8">
        <AnswerForm classId={classId} questionId={questionId} canBeAnonymous={!cls.moderates} />
      </div>
    </div>
  );
}
