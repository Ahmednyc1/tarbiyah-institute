"use server";

import { revalidatePath } from "next/cache";
import { getViewer } from "@/lib/account";
import { sendEmail } from "@/lib/email";
import { staffMessage } from "@/lib/emails/staff-message";
import { NOT_ALLOWED } from "@/lib/guard";
import { createClient } from "@/lib/supabase/server";

/**
 * The Messages page.
 *
 * Who may reach whom is decided in the database (message_audience): a
 * teacher only their own classes, an admin anybody. These actions ask it
 * for the preview, ask it AGAIN at send time — so the count somebody saw is
 * the list that is sent, under the same check — and refuse anybody who is
 * not staff before doing anything.
 */

export type Audience = "class" | "institute" | "absent" | "unpaid" | "missing_name" | "people";

export type AudienceInput = {
  audience: Audience;
  classId?: string | null;
  sessionId?: string | null;
  personIds?: string[];
};

export type Recipient = { id: string; name: string; email: string };

async function staff() {
  const viewer = await getViewer();
  return viewer && (viewer.isAdmin || viewer.teacherId) && viewer.personId ? viewer : null;
}

function rpcArgs(input: AudienceInput) {
  return {
    p_audience: input.audience,
    ...(input.classId ? { p_class_id: input.classId } : {}),
    ...(input.sessionId ? { p_session_id: input.sessionId } : {}),
    ...(input.personIds?.length ? { p_person_ids: input.personIds } : {}),
  };
}

/** Whether the choice is complete enough to ask the database about yet. */
function ready(input: AudienceInput): boolean {
  switch (input.audience) {
    case "class":
    case "unpaid":
      return Boolean(input.classId);
    case "absent":
      return Boolean(input.classId && input.sessionId);
    case "people":
      return Boolean(input.personIds?.length);
    default:
      return true;
  }
}

async function resolve(input: AudienceInput) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("message_audience", rpcArgs(input));
  if (error) return { error: error.message.includes("cannot") || error.message.includes("Only") ? NOT_ALLOWED : error.message };
  return {
    recipients: (data ?? []).map((r) => ({
      id: r.person_id,
      firstName: r.first_name,
      name: r.full_name ?? r.email,
      email: r.email,
    })),
  };
}

export async function previewAudience(
  input: AudienceInput,
): Promise<{ recipients?: Recipient[]; error?: string }> {
  if (!(await staff())) return { error: NOT_ALLOWED };
  if (!ready(input)) return { recipients: [] };
  const res = await resolve(input);
  if ("error" in res) return { error: res.error };
  return { recipients: res.recipients.map(({ id, name, email }) => ({ id, name, email })) };
}

export async function searchPeople(
  query: string,
): Promise<{ id: string; name: string; email: string; detail: string | null }[]> {
  if (!(await staff())) return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc("message_people_search", { p_query: query });
  return (data ?? []).map((r) => ({
    id: r.person_id,
    name: r.full_name ?? r.email,
    email: r.email,
    detail: r.detail,
  }));
}

/** "Sciences of the Quran — absent for session 3", frozen into the history. */
async function describe(input: AudienceInput, count: number, firstName?: string): Promise<string> {
  const supabase = await createClient();
  let course = "";
  if (input.classId) {
    const { data } = await supabase
      .from("classes")
      .select("term, courses ( title )")
      .eq("id", input.classId)
      .maybeSingle();
    course = data?.courses?.title ?? "A class";
  }

  switch (input.audience) {
    case "class":
      return `${course} — whole class`;
    case "institute":
      return "Whole institute";
    case "unpaid":
      return `${course} — not paid in full`;
    case "missing_name":
      return input.classId ? `${course} — missing a last name` : "Whole institute — missing a last name";
    case "absent": {
      const { data: s } = await supabase
        .from("class_sessions")
        .select("session_number, title")
        .eq("id", input.sessionId ?? "")
        .maybeSingle();
      return `${course} — absent for session ${s?.session_number ?? "?"}${s?.title ? ` (${s.title})` : ""}`;
    }
    case "people":
      return count === 1 && firstName ? firstName : `${count} chosen people`;
  }
}

export type SendResult = { ok?: string; error?: string; sent?: number; failed?: number };

export async function sendMessage(
  input: AudienceInput & {
    subject: string;
    body: string;
    mode: "test" | "send";
    /** One per composed message, so a double click cannot send twice. */
    sendKey: string;
  },
): Promise<SendResult> {
  const viewer = await staff();
  if (!viewer) return { error: NOT_ALLOWED };

  const subject = input.subject.trim();
  const body = input.body.trim();
  if (!subject) return { error: "Add a subject." };
  if (subject.length > 200) return { error: "Keep the subject under 200 characters." };
  if (!body) return { error: "Write the message." };
  if (body.length > 10000) return { error: "Keep the message under 10,000 characters." };

  // ---- A test goes to the sender alone -----------------------------------
  if (input.mode === "test") {
    if (!viewer.email) return { error: "Your account has no email address to send a test to." };
    const email = staffMessage({
      firstName: viewer.firstName || null,
      subject,
      body,
      senderName: viewer.displayName,
      test: true,
    });
    const { ok } = await sendEmail({
      kind: "staff_message",
      to: viewer.email,
      ...email,
      personId: viewer.personId,
    });
    return ok
      ? { ok: `Test sent to ${viewer.email}.` }
      : { error: "The test didn't send — check the email log in Admin." };
  }

  // ---- The real thing -------------------------------------------------------
  if (!ready(input)) return { error: "Choose who it goes to." };
  const res = await resolve(input);
  if ("error" in res) return { error: res.error };
  const recipients = res.recipients;
  if (recipients.length === 0) return { error: "Nobody matches — there is nobody to send to." };

  const label = await describe(input, recipients.length, recipients[0]?.name);
  const supabase = await createClient();
  const { data: messageId, error: startError } = await supabase.rpc("start_message", {
    p_audience: input.audience,
    ...(input.classId ? { p_class_id: input.classId } : {}),
    ...(input.sessionId ? { p_session_id: input.sessionId } : {}),
    p_audience_label: label,
    p_subject: subject,
    p_body: body,
    p_recipient_count: recipients.length,
  });
  if (startError || !messageId) return { error: NOT_ALLOWED };

  let sent = 0;
  for (const r of recipients) {
    const email = staffMessage({ firstName: r.firstName, subject, body, senderName: viewer.displayName });
    const { ok } = await sendEmail({
      kind: "staff_message",
      to: r.email,
      ...email,
      personId: r.id,
      classId: input.classId ?? null,
      contextId: messageId,
      idempotencyKey: `message:${input.sendKey}:${r.id}`,
    });
    if (ok) sent += 1;
  }
  const failed = recipients.length - sent;

  await supabase.rpc("finish_message", { p_message_id: messageId, p_sent: sent, p_failed: failed });
  revalidatePath("/messages");

  return failed === 0
    ? { ok: `Sent to all ${sent} ${sent === 1 ? "person" : "people"}.`, sent, failed }
    : { ok: `Sent to ${sent} of ${recipients.length}. ${failed} didn't go through — see the email log.`, sent, failed };
}
