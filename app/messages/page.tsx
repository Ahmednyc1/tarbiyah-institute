import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MessageComposer } from "@/components/messages/composer";
import { getViewer } from "@/lib/account";
import { postedAt } from "@/lib/discussion";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Messages" };

export default async function MessagesPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/auth?next=/messages");
  // Staff only. The database refuses everyone else regardless; this just
  // keeps the page from existing for them.
  if (!viewer.isAdmin && !viewer.teacherId) notFound();

  const supabase = await createClient();

  // The classes this person may message: every running class for an admin,
  // their own for a teacher.
  let classQuery = supabase
    .from("classes")
    .select("id, term, section, status, courses ( title )")
    .in("status", ["open", "in_progress", "completed", "draft"])
    .order("start_date", { ascending: false, nullsFirst: false });
  if (!viewer.isAdmin) classQuery = classQuery.eq("teacher_id", viewer.teacherId ?? "");
  const { data: classRows } = await classQuery;

  const classes = (classRows ?? []).map((c) => ({
    id: c.id,
    label: `${c.courses?.title ?? "Class"} — ${c.term}${c.section ? ` · ${c.section}` : ""}${c.status === "draft" ? " (draft)" : ""}`,
  }));

  // Sessions that have happened, newest first, for "absent for session N".
  const today = new Date().toISOString().slice(0, 10);
  const { data: sessionRows } = classes.length
    ? await supabase
        .from("class_sessions")
        .select("id, class_id, session_number, meets_on, title, is_cancelled")
        .in("class_id", classes.map((c) => c.id))
        .lte("meets_on", today)
        .eq("is_cancelled", false)
        .order("meets_on", { ascending: false })
    : { data: [] };

  const sessions = (sessionRows ?? []).map((s) => ({
    id: s.id,
    classId: s.class_id,
    label: `Session ${s.session_number} — ${new Date(`${s.meets_on}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}${s.title ? ` · ${s.title}` : ""}`,
  }));

  const { data: history } = await supabase.rpc("recent_messages", { p_limit: 30 });

  return (
    <div className="mx-auto max-w-4xl px-5 py-16">
      <p className="eyebrow">Staff</p>
      <div className="gold-rule mt-3" />
      <h1 className="mt-5 font-display text-5xl text-primary">Messages</h1>
      <p className="mt-3 text-muted-foreground">
        Email students by class, by who missed a session, by who still owes, or one by one. Replies come
        back to the institute inbox.
      </p>

      <div className="mt-8">
        {classes.length === 0 && !viewer.isAdmin ? (
          <p className="rounded-lg border border-dashed border-border p-8 text-center text-muted-foreground">
            You don&rsquo;t teach any classes yet, so there is nobody to message.
          </p>
        ) : (
          <MessageComposer classes={classes} sessions={sessions} isAdmin={viewer.isAdmin} />
        )}
      </div>

      <h2 className="mt-14 font-display text-3xl text-primary">Sent</h2>
      {!history?.length ? (
        <p className="mt-4 text-muted-foreground">Nothing sent from here yet.</p>
      ) : (
        <ul className="mt-5 space-y-3">
          {history.map((m) => (
            <li key={m.id} className="rounded-lg border border-border bg-card p-4 shadow-card">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium text-foreground">{m.subject}</span>
                <span className="text-xs text-muted-foreground">{postedAt(m.created_at)}</span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {m.audience_label} · by {m.sender_name ?? "a former member"}
              </p>
              <p className="mt-1 text-sm">
                {m.finished_at === null ? (
                  <span className="text-muted-foreground">Sending… ({m.recipient_count} people)</span>
                ) : m.failed_count === 0 ? (
                  <span className="text-primary">Delivered to all {m.sent_count}</span>
                ) : (
                  <span className="text-destructive">
                    {m.sent_count} of {m.recipient_count} delivered · {m.failed_count} failed
                  </span>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
