import "server-only";
import { Resend } from "resend";
import { createAdminClient } from "@/lib/supabase/admin";
import { CONTACT_EMAIL, FROM_EMAIL } from "@/lib/institute";

/**
 * Every email the institute sends goes through here.
 *
 * THIS FUNCTION DOES NOT THROW. Not on a missing key, not on a Resend outage,
 * not on a malformed address, not if the log write fails. A receipt that
 * cannot be sent must never undo the payment it was describing, and a failed
 * notification must never stop a teacher publishing marks. The worst outcome
 * of an email problem is that an email is missing — never that the thing it
 * was about did not happen.
 *
 * It records the attempt either way. A row with status 'failed' and the
 * provider's own message is what lets somebody answer "why did Yusuf hear
 * nothing" without a Resend login.
 */

export type EmailKind =
  | "enrollment_confirmed"
  | "address_confirmation"
  | "grades_published"
  | "session_published"
  | "class_reminder"
  | "question_posted"
  | "staff_message";

/**
 * Who it comes from, and where a reply lands.
 *
 * Two different addresses on purpose. Mail is sent from the verified
 * subdomain, which nobody reads — keeping the institute's sending reputation
 * separate from the masjid's own Google Workspace mail. Replies go to a real
 * mailbox a person checks.
 *
 * Both are overridable by environment so a preview deployment can be pointed
 * somewhere harmless without editing code.
 */
const FROM = process.env.EMAIL_FROM ?? FROM_EMAIL;
// Replies land in the same inbox as enquiries from the website. They used
// to go somewhere else entirely, which nobody chose.
const REPLY_TO = process.env.EMAIL_REPLY_TO ?? CONTACT_EMAIL;

/**
 * Test sites send to one inbox, never to students.
 *
 * Vercel preview deployments run against the staging database, whose people
 * include made-up students and real staff. With EMAIL_REDIRECT_TO set (on
 * Preview only), every email goes to that one address instead, with the
 * intended recipient in the subject — so "email the whole class" can be tried
 * for real and read in one inbox.
 *
 * And the other way round: a preview with a Resend key but NO redirect
 * refuses to send at all. Somebody adding the key to Preview and forgetting
 * the redirect must not be able to reach a real person from a test site.
 * Production ignores the redirect entirely, so a stray value there cannot
 * swallow every receipt.
 */
const IS_PREVIEW = process.env.VERCEL_ENV === "preview";
const REDIRECT_TO =
  process.env.VERCEL_ENV === "production" ? undefined : process.env.EMAIL_REDIRECT_TO?.trim() || undefined;

/** Whether email is set up at all. Cheap, and safe to call anywhere. */
export function emailIsConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

/**
 * Staying under Resend's rate limit.
 *
 * Resend refuses more than 10 requests a second, and a class is sent to one
 * student at a time as fast as the loop runs. On 14 Nov that cost ten students
 * their class reminder, and on 15 Nov three missed "the notes are up" — each
 * logged as `rate_limit_exceeded`.
 *
 * Two layers. Sends from this server instance are spaced at least
 * SEND_GAP_MS apart, which keeps one class roster comfortably under the limit
 * on its own. And when Resend says "too many" anyway — two rosters at once,
 * the cron and a teacher together, another instance — the send waits and
 * tries again rather than giving up on that student.
 *
 * A quota refusal (daily or monthly) is NOT retried: waiting a second does
 * not help, and the log should say plainly what happened.
 */
const SEND_GAP_MS = 150; // ≈ 6–7 a second, under the 10/s limit with room to spare
const RATE_LIMIT_RETRIES = 3;
const RATE_LIMIT_WAIT_MS = 1100;

let nextSendAt = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wait for this instance's next free slot, and claim it. */
async function takeSendSlot() {
  const now = Date.now();
  const at = Math.max(now, nextSendAt);
  nextSendAt = at + SEND_GAP_MS;
  if (at > now) await sleep(at - now);
}

export type SendEmailInput = {
  kind: EmailKind;
  /** The recipient. A person with no address on file is a no-op, not an error. */
  to: string | null | undefined;
  subject: string;
  html: string;
  /** Plain-text alternative. Worth providing — some clients prefer it, and spam filters like it. */
  text?: string;
  personId?: string | null;
  classId?: string | null;
  /**
   * What the email was about — a session id, an assignment id. Recorded so
   * `alreadySent` can answer "has this gone out?" durably, which Resend's
   * idempotency key cannot: that is honoured for 24 hours, and a teacher who
   * republishes a week later would notify everybody a second time.
   */
  contextId?: string | null;
  /**
   * Resend refuses a second send carrying a key it has already seen. Pass one
   * wherever the caller might run twice — above all the Stripe webhook, which
   * is redelivered on any non-2xx and would otherwise send a second receipt.
   */
  idempotencyKey?: string;
  /** ISO 8601. Resend holds the message and sends it then, up to 30 days out. */
  scheduledAt?: string;
};

export async function sendEmail(input: SendEmailInput): Promise<{ ok: boolean; id?: string }> {
  const { kind, to, subject, html, text, personId, classId, contextId, idempotencyKey, scheduledAt } =
    input;

  if (!to) {
    // Nothing to send to and nothing useful to log against. Common and benign:
    // people added at the desk often have no address on file.
    console.warn(`[email] ${kind} skipped — no address for person ${personId ?? "(unknown)"}`);
    return { ok: false };
  }

  if (!emailIsConfigured()) {
    console.warn(`[email] ${kind} to ${to} skipped — RESEND_API_KEY is not set`);
    await record({ kind, to, subject, personId, classId, contextId, status: "failed", error: "not configured" });
    return { ok: false };
  }

  if (IS_PREVIEW && !REDIRECT_TO) {
    console.warn(`[email] ${kind} to ${to} refused — preview without EMAIL_REDIRECT_TO`);
    await record({ kind, to, subject, personId, classId, contextId, status: "failed", error: "preview without redirect" });
    return { ok: false };
  }

  // On a test site: deliver to the one test inbox, and say who it was for.
  const deliverTo = REDIRECT_TO ?? to;
  const deliverSubject = REDIRECT_TO ? `[Test → ${to}] ${subject}` : subject;

  let providerId: string | undefined;
  let failure: string | undefined;

  try {
    const resend = new Resend(process.env.RESEND_API_KEY);

    for (let attempt = 0; ; attempt++) {
      await takeSendSlot();

      // Resend returns errors in the result rather than throwing them; the
      // try/catch is for the layer below that — a network failure, a timeout.
      const { data, error } = await resend.emails.send(
        {
          from: FROM,
          to: deliverTo,
          replyTo: REPLY_TO,
          subject: deliverSubject,
          html,
          ...(text ? { text } : {}),
          ...(scheduledAt ? { scheduledAt } : {}),
        },
        // The same key on every attempt, so a retry of a send that actually
        // went through is refused by Resend rather than delivered twice.
        idempotencyKey ? { idempotencyKey } : undefined,
      );

      if (!error) {
        providerId = data?.id;
        failure = undefined;
        break;
      }

      failure = `${error.name}: ${error.message}`;
      if (error.name !== "rate_limit_exceeded" || attempt >= RATE_LIMIT_RETRIES) break;

      // Push this instance's whole queue back, not just this send: if Resend
      // is refusing, the next student in the loop would be refused too.
      nextSendAt = Math.max(nextSendAt, Date.now() + RATE_LIMIT_WAIT_MS);
    }
  } catch (cause) {
    failure = cause instanceof Error ? cause.message : String(cause);
  }

  if (failure) {
    console.error(`[email] ${kind} to ${to} failed — ${failure}`);
  }

  await record({
    kind,
    to,
    subject,
    personId,
    classId,
    contextId,
    providerId,
    status: failure ? "failed" : "sent",
    error: failure,
  });

  return { ok: !failure, id: providerId };
}

/**
 * Write the attempt down.
 *
 * Swallows its own errors for the same reason as the caller: a database hiccup
 * while logging must not turn a delivered email into a thrown exception in the
 * middle of a payment. If this fails, the console is the fallback record.
 */
async function record(row: {
  kind: EmailKind;
  to: string;
  subject: string;
  personId?: string | null;
  classId?: string | null;
  /**
   * What the email was about — a session id, an assignment id. Recorded so
   * `alreadySent` can answer "has this gone out?" durably, which Resend's
   * idempotency key cannot: that is honoured for 24 hours, and a teacher who
   * republishes a week later would notify everybody a second time.
   */
  contextId?: string | null;
  providerId?: string;
  status: "sent" | "failed";
  error?: string;
}) {
  try {
    const supabase = createAdminClient();
    const { error } = await supabase.from("emails").insert({
      kind: row.kind,
      to_address: row.to,
      subject: row.subject,
      person_id: row.personId ?? null,
      class_id: row.classId ?? null,
      context_id: row.contextId ?? null,
      provider_id: row.providerId ?? null,
      status: row.status,
      error: row.error ?? null,
    });
    if (error) console.error(`[email] could not log ${row.kind} to ${row.to}: ${error.message}`);
  } catch (cause) {
    console.error(`[email] could not log ${row.kind} to ${row.to}`, cause);
  }
}

/**
 * Has a message of this kind already gone out about this thing?
 *
 * Only successful sends count. A row marked `failed` is a record of an attempt
 * that nobody received, so it must not stop a later one from being made.
 *
 * On error it returns FALSE — "no, go ahead". A database hiccup should not
 * silently suppress a notification a class is waiting for; the worse of the
 * two failures is the email nobody gets.
 */
export async function alreadySent(kind: EmailKind, contextId: string): Promise<boolean> {
  try {
    const supabase = createAdminClient();
    const { count, error } = await supabase
      .from("emails")
      .select("id", { head: true, count: "exact" })
      .eq("kind", kind)
      .eq("context_id", contextId)
      .eq("status", "sent");

    if (error) {
      console.error(`[email] could not check ${kind} for ${contextId}: ${error.message}`);
      return false;
    }
    return (count ?? 0) > 0;
  } catch (cause) {
    console.error(`[email] could not check ${kind} for ${contextId}`, cause);
    return false;
  }
}

/**
 * Which people have already been told, about this particular thing.
 *
 * `alreadySent` asks whether a message went out at all, which suits a session:
 * one announcement, one class. A mark is per person. A teacher may publish an
 * assignment with half the roster marked, mark the rest on Tuesday, and
 * publish again — and the second wave must reach the people marked later
 * without reaching the first group twice.
 *
 * One query rather than one per recipient. Only successful sends count, for
 * the same reason as `alreadySent`: a failed attempt reached nobody.
 *
 * On error it returns an EMPTY set — "nobody has been told". The risk is a
 * duplicate; the alternative risk is silence, and a student who hears twice is
 * better served than one who never hears at all.
 */
export async function sentPersonIds(kind: EmailKind, contextId: string): Promise<Set<string>> {
  try {
    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from("emails")
      .select("person_id")
      .eq("kind", kind)
      .eq("context_id", contextId)
      .eq("status", "sent")
      .not("person_id", "is", null);

    if (error) {
      console.error(`[email] could not list ${kind} for ${contextId}: ${error.message}`);
      return new Set();
    }
    return new Set((data ?? []).map((r) => r.person_id as string));
  } catch (cause) {
    console.error(`[email] could not list ${kind} for ${contextId}`, cause);
    return new Set();
  }
}
