"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Building2, CircleDollarSign, UserPen, UserPlus, Users, UserX, X } from "lucide-react";
import {
  previewAudience,
  searchPeople,
  sendMessage,
  type Audience,
  type Recipient,
  type SendResult,
} from "@/app/messages/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type ClassOption = { id: string; label: string };
export type SessionOption = { id: string; classId: string; label: string };

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const textareaClass =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm leading-relaxed shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

type Option = { value: Audience; label: string; hint: string; icon: typeof Users; adminOnly?: boolean };

const OPTIONS: Option[] = [
  { value: "class", label: "Whole class", hint: "Everyone enrolled", icon: Users },
  { value: "absent", label: "Absent students", hint: "For one session", icon: UserX },
  { value: "unpaid", label: "Not paid in full", hint: "Unpaid or partly paid", icon: CircleDollarSign },
  { value: "missing_name", label: "Missing a last name", hint: "Ask for their full name", icon: UserPen },
  { value: "people", label: "Specific people", hint: "One person or several", icon: UserPlus },
  { value: "institute", label: "Whole institute", hint: "Every current student", icon: Building2, adminOnly: true },
];

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;
}

export function MessageComposer({
  classes,
  sessions,
  isAdmin,
}: {
  classes: ClassOption[];
  sessions: SessionOption[];
  isAdmin: boolean;
}) {
  const [audience, setAudience] = useState<Audience>("class");
  const [classId, setClassId] = useState(classes[0]?.id ?? "");
  const [sessionId, setSessionId] = useState("");
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);

  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<{ id: string; name: string; email: string; detail: string | null }[]>([]);

  const [recipients, setRecipients] = useState<Recipient[] | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [showList, setShowList] = useState(false);

  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sendKey, setSendKey] = useState(newKey);
  const [result, setResult] = useState<SendResult | null>(null);
  const [pending, startTransition] = useTransition();

  const options = OPTIONS.filter((o) => !o.adminOnly || isAdmin);
  // "Missing a last name" may go institute-wide for an admin; everything
  // else that is class-based needs a class.
  const needsClass =
    audience === "class" || audience === "absent" || audience === "unpaid" ||
    (audience === "missing_name" && !isAdmin);
  const showClass = needsClass || (audience === "missing_name" && isAdmin);
  const classSessions = useMemo(() => sessions.filter((s) => s.classId === classId), [sessions, classId]);

  // The session choice always belongs to the chosen class: a session picked
  // for one class falls back to the newest of the next.
  const effectiveSession = classSessions.some((s) => s.id === sessionId)
    ? sessionId
    : (classSessions[0]?.id ?? "");

  // Ask the database who this reaches, whenever the choice changes.
  useEffect(() => {
    let cancelled = false;
    const input = {
      audience,
      classId: showClass && classId ? classId : null,
      sessionId: audience === "absent" ? effectiveSession || null : null,
      personIds: audience === "people" ? people.map((p) => p.id) : [],
    };
    const t = setTimeout(async () => {
      const res = await previewAudience(input);
      if (cancelled) return;
      setPreviewError(res.error ?? null);
      setRecipients(res.recipients ?? null);
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [audience, classId, effectiveSession, people, showClass]);

  // People search. Results only show while there is something to search for.
  const searching = audience === "people" && query.trim().length >= 2;
  const visibleMatches = searching ? matches : [];
  useEffect(() => {
    if (!searching) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      const found = await searchPeople(query);
      if (!cancelled) setMatches(found.filter((f) => !people.some((p) => p.id === f.id)));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, searching, people]);

  const count = recipients?.length ?? 0;

  function submit(mode: "test" | "send") {
    if (mode === "send" && !window.confirm(`Send "${subject.trim() || "this message"}" to ${count} ${count === 1 ? "person" : "people"}? This can't be undone.`)) {
      return;
    }
    setResult(null);
    startTransition(async () => {
      const res = await sendMessage({
        audience,
        classId: showClass && classId ? classId : null,
        sessionId: audience === "absent" ? effectiveSession || null : null,
        personIds: audience === "people" ? people.map((p) => p.id) : [],
        subject,
        body,
        mode,
        sendKey,
      });
      setResult(res);
      if (mode === "send" && res.ok) {
        setSubject("");
        setBody("");
        setPeople([]);
        setSendKey(newKey());
      }
    });
  }

  return (
    <div className="rounded-lg border border-border bg-card p-6 shadow-card">
      {/* 1. Who */}
      <h2 className="font-display text-2xl text-primary">Who is it for?</h2>
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        {options.map((o) => {
          const Icon = o.icon;
          const active = audience === o.value;
          return (
            <button
              key={o.value}
              type="button"
              onClick={() => setAudience(o.value)}
              className={cn(
                "flex items-start gap-2.5 rounded-md border p-3 text-left transition-colors",
                active ? "border-primary bg-primary/5" : "border-border hover:border-primary/40",
              )}
            >
              <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", active ? "text-primary" : "text-muted-foreground")} />
              <span>
                <span className="block text-sm font-medium">{o.label}</span>
                <span className="block text-xs text-muted-foreground">{o.hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {showClass ? (
          <label className="block space-y-1.5">
            <span className="text-xs uppercase tracking-wider text-muted-foreground">Class</span>
            <select value={classId} onChange={(e) => setClassId(e.target.value)} className={selectClass}>
              {audience === "missing_name" && isAdmin ? <option value="">Every class</option> : null}
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {audience === "absent" ? (
          <label className="block space-y-1.5">
            <span className="text-xs uppercase tracking-wider text-muted-foreground">Session</span>
            <select value={effectiveSession} onChange={(e) => setSessionId(e.target.value)} className={selectClass}>
              {classSessions.length === 0 ? <option value="">No sessions yet</option> : null}
              {classSessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {audience === "people" ? (
        <div className="mt-4">
          <span className="text-xs uppercase tracking-wider text-muted-foreground">People</span>
          {people.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {people.map((p) => (
                <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-sm">
                  {p.name}
                  <button
                    type="button"
                    aria-label={`Remove ${p.name}`}
                    onClick={() => setPeople(people.filter((x) => x.id !== p.id))}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <Input
            className="mt-2"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or email…"
          />
          {visibleMatches.length > 0 ? (
            <ul className="mt-1 max-h-60 overflow-auto rounded-md border border-border bg-background">
              {visibleMatches.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setPeople([...people, { id: m.id, name: m.name }]);
                      setQuery("");
                      setMatches([]);
                    }}
                    className="block w-full px-3 py-2 text-left text-sm hover:bg-secondary"
                  >
                    <span className="font-medium">{m.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {m.email}
                      {m.detail ? ` · ${m.detail}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {/* Who that is, before anything is written */}
      <div className="mt-5 rounded-md bg-secondary px-4 py-3 text-sm">
        {previewError ? (
          <span className="text-destructive">{previewError}</span>
        ) : recipients === null ? (
          <span className="text-muted-foreground">Working out who this reaches…</span>
        ) : (
          <>
            <span className="font-medium">
              This will go to {count} {count === 1 ? "person" : "people"}.
            </span>
            {count > 0 ? (
              <button
                type="button"
                onClick={() => setShowList(!showList)}
                className="ml-2 text-primary underline-offset-2 hover:underline"
              >
                {showList ? "Hide names" : "Show names"}
              </button>
            ) : null}
            {showList && count > 0 ? (
              <ul className="mt-2 max-h-48 columns-1 overflow-auto text-xs text-foreground/80 sm:columns-2">
                {recipients.map((r) => (
                  <li key={r.id}>
                    {r.name} <span className="text-muted-foreground">· {r.email}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </div>

      {/* 2. What */}
      <h2 className="mt-8 font-display text-2xl text-primary">The message</h2>
      <label className="mt-4 block space-y-1.5">
        <span className="text-xs uppercase tracking-wider text-muted-foreground">Subject</span>
        <Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} />
      </label>
      <label className="mt-4 block space-y-1.5">
        <span className="text-xs uppercase tracking-wider text-muted-foreground">Message</span>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={8} maxLength={10000} className={textareaClass} />
        <span className="block text-xs text-muted-foreground">
          Each email starts with &ldquo;Assalamu alaikum&rdquo; and their first name, and ends with your name —
          no need to write either. Links become clickable; to show a name instead of the address, write
          [Notes](https://…).
        </span>
      </label>

      {/* 3. Send */}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" disabled={pending} onClick={() => submit("test")}>
          Send me a test first
        </Button>
        <Button
          type="button"
          disabled={pending || count === 0 || !subject.trim() || !body.trim()}
          onClick={() => submit("send")}
          className="bg-primary hover:bg-primary-deep"
        >
          {pending ? "Sending…" : `Send to ${count} ${count === 1 ? "person" : "people"}`}
        </Button>
        {result?.error ? <span className="text-sm text-destructive">{result.error}</span> : null}
        {result?.ok ? <span className="text-sm text-primary">{result.ok}</span> : null}
      </div>
      {pending && count > 20 ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Large sends go out at a steady pace — about {Math.ceil(count / 6.5)} seconds for {count} people. Keep this page open.
        </p>
      ) : null}
    </div>
  );
}
