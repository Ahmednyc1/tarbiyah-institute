import "server-only";
import { sendEmail } from "@/lib/email";
import { questionPosted } from "@/lib/emails/question-posted";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Tell the class's teacher that a question was asked.
 *
 * NEVER THROWS — it runs after the question is saved, and a mail problem
 * must not make a student think their question was lost and post it twice.
 *
 * The lookup uses the service key because it reads the teacher's address,
 * which the student who asked is (rightly) unable to read. The database
 * function behind it returns no asker name for an anonymous question.
 */
export async function notifyTeacherOfQuestion(questionId: string): Promise<boolean> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .rpc("question_notification_context", { p_question_id: questionId })
      .maybeSingle();

    if (error || !data) {
      console.error(`[question] no notification context for ${questionId}: ${error?.message}`);
      return false;
    }

    const { subject, html, text } = questionPosted({
      teacherFirstName: data.teacher_first_name,
      courseCode: data.course_code,
      courseTitle: data.course_title,
      title: data.title,
      body: data.body,
      askerName: data.asker_name,
      classId: data.class_id,
      questionId,
    });

    const { ok } = await sendEmail({
      kind: "question_posted",
      to: data.teacher_email,
      subject,
      html,
      text,
      personId: data.teacher_person_id,
      classId: data.class_id,
      contextId: questionId,
      // A double-submitted form must not email the Sheikh twice.
      idempotencyKey: `question:${questionId}`,
    });
    return ok;
  } catch (cause) {
    console.error(`[question] notifying the teacher about ${questionId} failed`, cause);
    return false;
  }
}
