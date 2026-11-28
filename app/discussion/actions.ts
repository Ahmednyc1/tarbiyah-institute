"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/account";
import { notifyTeacherOfQuestion } from "@/lib/emails/notify-question";
import { NOT_ALLOWED, denied } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";

/**
 * Discussion board actions.
 *
 * Every one of these calls a SECURITY DEFINER function that decides, inside
 * the database, whether this person may do this to this post — enrolment,
 * authorship, moderation and anonymity are all enforced there. The checks
 * here only turn a refusal into a sentence and stop an anonymous caller
 * early; they are not what protects anything.
 */

export type PostState = { error?: string; ok?: string } | null;

const TITLE_MIN = 3;
const TITLE_MAX = 200;
const BODY_MAX = 5000;

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

function checkTitle(title: string): string | null {
  if (title.length < TITLE_MIN) return "Give your question a short title.";
  if (title.length > TITLE_MAX) return `Keep the title under ${TITLE_MAX} characters.`;
  return null;
}

function checkBody(body: string, what: "question" | "answer"): string | null {
  if (!body) return what === "question" ? "Write out your question." : "Write your answer.";
  if (body.length > BODY_MAX) return `Keep it under ${BODY_MAX.toLocaleString()} characters.`;
  return null;
}

/** A refusal from the database, as a sentence a person can act on. */
function refusal(message: string | undefined): string {
  if (!message) return "That didn't save. Please try again.";
  if (/no longer exists/i.test(message)) return "That reply was deleted, so it can't be answered.";
  if (/not in that class|no such question|only edit|cannot/i.test(message)) return NOT_ALLOWED;
  return "That didn't save. Please try again.";
}

function refresh(classId: string, questionId?: string) {
  revalidatePath(`/discussion/${classId}`);
  if (questionId) revalidatePath(`/discussion/${classId}/${questionId}`);
}

export async function askQuestion(_prev: PostState, formData: FormData): Promise<PostState> {
  const viewer = await getViewer();
  if (!viewer?.personId) return { error: NOT_ALLOWED };

  const classId = text(formData, "classId");
  const title = text(formData, "title");
  const body = text(formData, "body");
  const anonymous = formData.get("anonymous") === "on";

  const problem = checkTitle(title) ?? checkBody(body, "question");
  if (problem) return { error: problem };

  const supabase = await createClient();
  const { data: questionId, error } = await supabase.rpc("post_question", {
    p_class_id: classId,
    p_title: title,
    p_body: body,
    p_anonymous: anonymous,
  });

  if (error || !questionId) return { error: refusal(error?.message) };

  refresh(classId);

  // The Sheikh asked to be told about every question. After the save, and
  // unable to undo it: notifyTeacherOfQuestion never throws. Not sent when
  // the teacher asks in their own class — they know.
  const { data: cls } = await supabase
    .from("classes")
    .select("teacher_id")
    .eq("id", classId)
    .maybeSingle();
  if (!cls || cls.teacher_id !== viewer.teacherId) {
    await notifyTeacherOfQuestion(questionId);
  }

  redirect(`/discussion/${classId}/${questionId}`);
}

export async function answerQuestion(_prev: PostState, formData: FormData): Promise<PostState> {
  const viewer = await getViewer();
  if (!viewer?.personId) return { error: NOT_ALLOWED };

  const classId = text(formData, "classId");
  const questionId = text(formData, "questionId");
  const body = text(formData, "body");
  const anonymous = formData.get("anonymous") === "on";
  // Empty for an answer to the question itself; otherwise the reply being answered.
  const parentId = text(formData, "parentId") || null;

  const problem = checkBody(body, "answer");
  if (problem) return { error: problem };

  const supabase = await createClient();
  const { data: answerId, error } = await supabase.rpc("post_answer", {
    p_question_id: questionId,
    p_body: body,
    p_anonymous: anonymous,
    ...(parentId ? { p_parent_id: parentId } : {}),
  });

  if (error || !answerId) return { error: refusal(error?.message) };

  refresh(classId, questionId);
  // Back to the thread, scrolled to the new answer. A fresh render also
  // empties the form.
  redirect(`/discussion/${classId}/${questionId}#answer-${answerId}`);
}

export async function editQuestion(_prev: PostState, formData: FormData): Promise<PostState> {
  const viewer = await getViewer();
  if (!viewer?.personId) return { error: NOT_ALLOWED };

  const classId = text(formData, "classId");
  const questionId = text(formData, "questionId");
  const title = text(formData, "title");
  const body = text(formData, "body");

  const problem = checkTitle(title) ?? checkBody(body, "question");
  if (problem) return { error: problem };

  const supabase = await createClient();
  const { error } = await supabase.rpc("edit_question", {
    p_question_id: questionId,
    p_title: title,
    p_body: body,
  });
  if (error) return { error: refusal(error.message) };

  refresh(classId, questionId);
  return { ok: "Saved." };
}

export async function editAnswer(_prev: PostState, formData: FormData): Promise<PostState> {
  const viewer = await getViewer();
  if (!viewer?.personId) return { error: NOT_ALLOWED };

  const classId = text(formData, "classId");
  const questionId = text(formData, "questionId");
  const answerId = text(formData, "answerId");
  const body = text(formData, "body");

  const problem = checkBody(body, "answer");
  if (problem) return { error: problem };

  const supabase = await createClient();
  const { error } = await supabase.rpc("edit_answer", { p_answer_id: answerId, p_body: body });
  if (error) return { error: refusal(error.message) };

  refresh(classId, questionId);
  return { ok: "Saved." };
}

export async function deleteQuestion(formData: FormData) {
  const viewer = await getViewer();
  if (!viewer?.personId) denied();

  const classId = text(formData, "classId");
  const questionId = text(formData, "questionId");

  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_question", { p_question_id: questionId });
  if (error) denied();

  refresh(classId, questionId);
  redirect(`/discussion/${classId}`);
}

export async function deleteAnswer(formData: FormData) {
  const viewer = await getViewer();
  if (!viewer?.personId) denied();

  const classId = text(formData, "classId");
  const questionId = text(formData, "questionId");
  const answerId = text(formData, "answerId");

  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_answer", { p_answer_id: answerId });
  if (error) denied();

  refresh(classId, questionId);
}

export async function setAnswered(formData: FormData) {
  const viewer = await getViewer();
  if (!viewer?.personId) denied();

  const classId = text(formData, "classId");
  const questionId = text(formData, "questionId");
  const answered = formData.get("answered") === "true";

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_question_answered", {
    p_question_id: questionId,
    p_answered: answered,
  });
  if (error) denied();

  refresh(classId, questionId);
}
