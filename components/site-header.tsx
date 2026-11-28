"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { LogOut, Menu, UserRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { signOut } from "@/app/auth/actions";
import { cn } from "@/lib/utils";

const baseLinks = [
  { href: "/", label: "Home" },
  { href: "/about", label: "About" },
  { href: "/courses", label: "Courses" },
];

export function SiteHeader({
  signedIn,
  isAdmin = false,
  isTeacher = false,
}: {
  signedIn: boolean;
  isAdmin?: boolean;
  isTeacher?: boolean;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  // Admin and Gradebook are separate on purpose — Sh Badawy is both, and they
  // are different jobs.
  const links = [
    ...baseLinks,
    ...(signedIn ? [{ href: "/portal", label: "Portal" }] : []),
    // Admins can grade any class, so this must match the /gradebook guard —
    // teacher OR admin, not teacher alone.
    ...(isTeacher || isAdmin ? [{ href: "/gradebook", label: "Gradebook" }] : []),
    ...(isTeacher || isAdmin ? [{ href: "/messages", label: "Messages" }] : []),
    ...(isAdmin ? [{ href: "/admin", label: "Admin" }] : []),
  ];

  // Exact match for the home link, prefix match for everything else, so
  // /courses/sciences-of-the-quran still highlights "Courses".
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5 sm:h-24">
        <Link href="/" className="flex items-center gap-3" onClick={() => setOpen(false)}>
          {/* The real artwork at last — 1774x887, arrived 8 Nov, replacing both
              the 64px thumbnail and the typeset stand-in that stood in for it.
              Generated onto the site cream by scripts/build-icons.mjs; see the
              comment there for why it is recoloured rather than made
              transparent.

              Shipped at 320px wide, twice what the header renders, so a retina
              screen gets one device pixel per image pixel. width/height below
              are the file's real dimensions: the browser derives the rendered
              height from them, and a mismatch stretches the mark. */}
          <Image
            src="/logo-wordmark.png"
            alt="MAS Tarbiya Institute"
            width={320}
            height={130}
            priority
            className="h-auto w-[110px] sm:w-[150px]"
          />
        </Link>

        <nav className="hidden items-center gap-8 md:flex">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={cn(
                "text-sm font-medium transition-colors hover:text-primary",
                isActive(link.href)
                  ? "border-b-2 border-gold pb-1 text-primary"
                  : "text-foreground/75",
              )}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-3 md:flex">
          {signedIn ? (
            <>
              <Button asChild variant="outline" size="sm">
                <Link href="/portal">
                  <UserRound className="mr-1.5 h-4 w-4" />
                  Account
                </Link>
              </Button>
              <form action={signOut}>
                <Button type="submit" variant="ghost" size="sm" aria-label="Sign out">
                  <LogOut className="h-4 w-4" />
                </Button>
              </form>
            </>
          ) : (
            <Button asChild size="sm" className="bg-primary hover:bg-primary-deep">
              <Link href="/auth">Login</Link>
            </Button>
          )}
        </div>

        <button
          className="md:hidden"
          aria-label="Toggle menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </div>

      {open ? (
        <div className="border-t border-border bg-background px-5 pb-5 pt-3 md:hidden">
          <nav className="flex flex-col gap-3">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="py-1 text-base font-medium text-foreground/80"
              >
                {link.label}
              </Link>
            ))}
            {signedIn ? (
              <form action={signOut}>
                <Button type="submit" variant="outline" className="w-full">
                  Sign out
                </Button>
              </form>
            ) : (
              <Button asChild className="bg-primary hover:bg-primary-deep">
                <Link href="/auth" onClick={() => setOpen(false)}>
                  Login
                </Link>
              </Button>
            )}
          </nav>
        </div>
      ) : null}
    </header>
  );
}
