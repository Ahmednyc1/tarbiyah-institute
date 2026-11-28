import "server-only";
import { splitLinks } from "@/lib/links";

/**
 * A message a teacher or admin wrote on the Messages page.
 *
 * The page writes only the subject and the body. Each copy is personalised
 * with the student's first name and signed with the sender's, so a note to
 * 106 people still reads like it was written to one.
 *
 * Same constraints as every template here: tables, inline styles, nothing
 * external, and a real plain-text alternative.
 */

export type StaffMessageContext = {
  firstName: string | null;
  subject: string;
  body: string;
  senderName: string;
  /** True for "Send me a test first" — marked so it is never mistaken for the real one. */
  test?: boolean;
};

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function bodyHtml(body: string): string {
  return splitLinks(body)
    .map((p) =>
      p.kind === "text"
        ? esc(p.text).replace(/\n/g, "<br />")
        : `<a href="${esc(p.href)}" style="color:#1d4a33;text-decoration:underline;">${esc(p.label)}</a>`,
    )
    .join("");
}

function bodyText(body: string): string {
  return splitLinks(body)
    .map((p) => (p.kind === "text" ? p.text : p.named ? `${p.label}: ${p.href}` : p.href))
    .join("");
}

export function staffMessage(ctx: StaffMessageContext): {
  subject: string;
  html: string;
  text: string;
} {
  const name = ctx.firstName?.trim() && ctx.firstName.trim().toLowerCase() !== "pending"
    ? ctx.firstName.trim()
    : null;
  const greeting = name ? `Assalamu alaikum ${name},` : "Assalamu alaikum,";
  const subject = ctx.test ? `[Test] ${ctx.subject}` : ctx.subject;

  const testBanner = ctx.test
    ? `<tr><td style="padding:12px 32px;background:#fdf3d8;border-bottom:1px solid #eadfba;color:#6b5418;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:13px;border-radius:10px 10px 0 0;">Test copy — only you received this. Each student's copy greets them by their own first name.</td></tr>`
    : "";

  const html = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f4ef;margin:0;padding:24px 0;">
  <tr>
    <td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #dddcd2;border-radius:10px;">
        ${testBanner}
        <tr>
          <td style="padding:32px 32px 0 32px;">
            <p style="margin:0 0 6px 0;color:#1d4a33;font-size:11px;font-weight:600;letter-spacing:1.6px;text-transform:uppercase;">MAS Tarbiya Institute</p>
            <h1 style="margin:0;color:#1a211d;font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:600;line-height:1.25;">${esc(ctx.subject)}</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px 0 32px;color:#1a211d;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.65;">
            <p style="margin:0 0 14px 0;">${esc(greeting)}</p>
            <p style="margin:0 0 18px 0;">${bodyHtml(ctx.body.trim())}</p>
            <p style="margin:0;">&mdash; ${esc(ctx.senderName)}<br /><span style="color:#5b635b;">MAS Tarbiya Institute</span></p>
          </td>
        </tr>
        <tr>
          <td style="padding:26px 32px 32px 32px;">
            <hr style="border:none;border-top:1px solid #dddcd2;margin:0 0 16px 0;" />
            <p style="margin:0;color:#5b635b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:13px;line-height:1.55;">
              You are receiving this because you are a student at MAS Tarbiya Institute. Reply to this message and it reaches the institute.
            </p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`.trim();

  const text = [
    ...(ctx.test ? ["[Test copy — only you received this.]", ""] : []),
    greeting,
    ``,
    bodyText(ctx.body.trim()),
    ``,
    `— ${ctx.senderName}`,
    `MAS Tarbiya Institute`,
    ``,
    `You are receiving this because you are a student at MAS Tarbiya Institute.`,
    `Reply to this message and it reaches the institute.`,
  ].join("\n");

  return { subject, html, text };
}
