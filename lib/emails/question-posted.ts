import "server-only";
import { splitLinks } from "@/lib/links";

/**
 * "A student asked a question" — to the class's teacher, one per question.
 *
 * The Sheikh asked for this on purpose: the email is the reminder. So it
 * carries the whole question, not just a nudge, and a button straight to the
 * thread where he can answer.
 *
 * An anonymous question says "An anonymous student". The asker's name is
 * never passed in for one (see question_notification_context), so this email
 * cannot be where anonymity leaks.
 *
 * Same constraints as every template here: tables, inline styles, nothing
 * external, and a real plain-text alternative.
 */

export type QuestionEmailContext = {
  teacherFirstName: string | null;
  courseCode: string;
  courseTitle: string;
  title: string;
  body: string;
  /** null when the question was asked anonymously. */
  askerName: string | null;
  classId: string;
  questionId: string;
};

const SITE = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The question body as HTML: links drawn as links, line breaks kept. */
function bodyHtml(body: string): string {
  return splitLinks(body)
    .map((p) =>
      p.kind === "text"
        ? esc(p.text).replace(/\n/g, "<br />")
        : `<a href="${esc(p.href)}" style="color:#1d4a33;text-decoration:underline;">${esc(p.label)}</a>`,
    )
    .join("");
}

export function questionPosted(ctx: QuestionEmailContext): {
  subject: string;
  html: string;
  text: string;
} {
  const who = ctx.askerName ?? "An anonymous student";
  const greeting = ctx.teacherFirstName?.trim() || "Sheikh";
  const shortTitle = ctx.title.length > 80 ? `${ctx.title.slice(0, 77)}…` : ctx.title;
  const subject = `New question — ${ctx.courseTitle}: ${shortTitle}`;
  const link = `${SITE}/discussion/${ctx.classId}/${ctx.questionId}`;

  const html = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f4ef;margin:0;padding:24px 0;">
  <tr>
    <td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dddcd2;border-radius:10px;">
        <tr>
          <td style="padding:32px 32px 8px 32px;">
            <p style="margin:0 0 6px 0;color:#1d4a33;font-size:11px;font-weight:600;letter-spacing:1.6px;text-transform:uppercase;">${esc(ctx.courseCode)} &middot; Discussion</p>
            <h1 style="margin:0;color:#1a211d;font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:600;line-height:1.25;">${esc(ctx.title)}</h1>
            <p style="margin:6px 0 0 0;color:#8d948d;font-size:13px;">Asked by ${esc(who)}</p>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px 0 32px;color:#1a211d;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;">
            <p style="margin:0 0 14px 0;">Assalamu alaikum ${esc(greeting)},</p>
            <p style="margin:0 0 14px 0;">A new question was posted on the ${esc(ctx.courseTitle)} discussion board:</p>
            <div style="margin:0 0 20px 0;padding:14px 16px;background:#f5f4ef;border-left:3px solid #1d4a33;border-radius:4px;color:#1a211d;font-size:15px;line-height:1.6;">${bodyHtml(ctx.body)}</div>
            <table role="presentation" cellpadding="0" cellspacing="0"><tr>
              <td style="background:#1d4a33;border-radius:7px;">
                <a href="${link}" style="display:inline-block;padding:11px 22px;color:#ffffff;font-size:15px;font-weight:500;text-decoration:none;">Answer on the board</a>
              </td>
            </tr></table>
          </td>
        </tr>
        <tr>
          <td style="padding:26px 32px 32px 32px;">
            <hr style="border:none;border-top:1px solid #dddcd2;margin:0 0 16px 0;" />
            <p style="margin:0;color:#5b635b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:13px;line-height:1.55;">
              You are receiving this because you teach ${esc(ctx.courseTitle)}. Answer on the board so the whole class benefits — replying to this email reaches the institute, not the student.
            </p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`.trim();

  const text = [
    `Assalamu alaikum ${greeting},`,
    ``,
    `A new question was posted on the ${ctx.courseTitle} discussion board.`,
    ``,
    `${ctx.title}`,
    `Asked by ${who}`,
    ``,
    splitLinks(ctx.body)
      .map((p) => (p.kind === "text" ? p.text : p.named ? `${p.label}: ${p.href}` : p.href))
      .join(""),
    ``,
    `Answer on the board: ${link}`,
    ``,
    `You are receiving this because you teach ${ctx.courseTitle}.`,
    `Replying to this email reaches the institute, not the student.`,
  ].join("\n");

  return { subject, html, text };
}
