import { cn } from "@/lib/utils";

/**
 * Who wrote a post, with their role in this class — or "Anonymous student".
 * Roles shown: Teacher and Student only.
 *
 * `name` and `role` arrive already blanked by the database for an anonymous
 * post; this only decides how to draw that. "You" is shown to the author of
 * their own post (anonymous or not), so they can tell which one is theirs.
 */

// Only two labels. An admin who neither teaches nor takes the class gets
// none — the database returns no role for them (28 Nov 2026).
const ROLE_LABEL: Record<string, string> = {
  teacher: "Teacher",
  student: "Student",
};

const ROLE_STYLE: Record<string, string> = {
  teacher: "bg-primary text-primary-foreground",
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
      {role && ROLE_LABEL[role] && !anonymous ? (
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider",
            ROLE_STYLE[role] ?? ROLE_STYLE.student,
          )}
        >
          {ROLE_LABEL[role]}
        </span>
      ) : null}
      {mine ? (
        <span className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium">
          {anonymous ? "You (only you can see this)" : "You"}
        </span>
      ) : null}
      {/* One piece, so on a narrow screen the dot wraps with the date instead
          of being left dangling at the end of the line above. */}
      <span className="whitespace-nowrap">
        <span aria-hidden>· </span>
        {when}
      </span>
    </p>
  );
}
