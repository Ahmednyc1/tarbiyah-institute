import "server-only";
import type { Viewer } from "@/lib/account";
import { createClient } from "@/lib/supabase/server";

/**
 * The class a discussion board belongs to, and what the viewer may do there.
 *
 * Who may read and post is decided in the database (app.can_join_discussion)
 * — this only shapes the page: whether to show the anonymous checkbox,
 * whether "Delete" appears on other people's posts, and where "back" goes.
 * Hiding a button is never the protection; the functions refuse regardless.
 */
export type DiscussionClass = {
  id: string;
  courseCode: string;
  courseTitle: string;
  term: string;
  teacherName: string | null;
  /** Teaches this class, or administers the institute. */
  moderates: boolean;
  /** Where "back" goes: the gradebook for staff, the portal for students. */
  backHref: string;
  backLabel: string;
};

export type DiscussionRole = "instructor" | "admin" | "student";

export async function getDiscussionClass(
  classId: string,
  viewer: Viewer,
): Promise<DiscussionClass | null> {
  const supabase = await createClient();
  const { data: cls } = await supabase
    .from("classes")
    .select("id, term, teacher_id, courses ( code, title ), teacher_directory ( full_name )")
    .eq("id", classId)
    .maybeSingle();

  if (!cls) return null;

  const teaches = Boolean(viewer.teacherId) && cls.teacher_id === viewer.teacherId;
  const moderates = viewer.isAdmin || teaches;

  return {
    id: cls.id,
    courseCode: cls.courses?.code ?? "",
    courseTitle: cls.courses?.title ?? "Discussion",
    term: cls.term,
    teacherName: cls.teacher_directory?.full_name ?? null,
    moderates,
    backHref: moderates ? `/gradebook/${classId}` : "/portal",
    backLabel: moderates ? "Gradebook" : "Your courses",
  };
}

/** "Nov 21, 3:04 PM", in the institute's time zone. */
export function postedAt(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
