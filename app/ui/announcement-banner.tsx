"use client";

import Link from "next/link";
import { useState } from "react";
import { announcementCookie } from "@/lib/model";

export function AnnouncementBanner({ id, title }: { id: string; title: string }) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <aside className="announcement" aria-label="Latest announcement">
      <div className="frame announcement-inner">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 10v4h3l10 5V5L7 10H4Zm4 4 1.5 6h3L11 16m9-7v6" />
        </svg>
        <Link href={"/announcements/" + id}>{title}</Link>
        <button
          type="button"
          onClick={() => {
            document.cookie =
              announcementCookie + "=" + id + "; Path=/; Max-Age=31536000; SameSite=Lax";
            setDismissed(true);
          }}
        >
          Dismiss
        </button>
      </div>
    </aside>
  );
}
