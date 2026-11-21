import { cn } from "@/lib/utils";

/**
 * Who wrote a post, with their role in this class — or "Anonymous student".
 *
 * `name` and `role` arrive already blanked by the database for an anonymous
 * post; this only decides how to draw that. "You" is shown to the author of
 * their own post (anonymous or not), so they can tell which one is theirs.
 */

const ROLE_LABEL: Record<string, string> = {
  instructor: "Instructor",
  admin: "Admin",
  student: "Student",
};

const ROLE_STYLE: Record<string, string> = {
  instructor: "bg-primary text-primary-foreground",
  admin: "bg-gold/25 text-foreground",
  student: "bg-secondary text-secondary-foreground",
};

export function AuthorLine({
  name,
  role,
  anonymous,
  mine,
  when,
}: {
  name: string | null;
  role: string | null;
  anonymous: boolean;
  mine: boolean;
  when: string;
}) {
  const display = anonymous ? "Anonymous student" : (name ?? "Former member");

  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <span className={cn("font-medium", anonymous ? "italic text-foreground/70" : "text-foreground")}>
        {display}
      </span>
      {role && !anonymous ? (
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider",
            ROLE_STYLE[role] ?? ROLE_STYLE.student,
          )}
        >
          {ROLE_LABEL[role] ?? role}
        </span>
      ) : null}
      {mine ? (
        <span className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium">
          {anonymous ? "You (only you can see this)" : "You"}
        </span>
      ) : null}
      <span aria-hidden>·</span>
      <span>{when}</span>
    </p>
  );
}
