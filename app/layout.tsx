import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { activeProfile, isStaff, viewer } from "@/lib/auth";
import { betaCookie, betaOn, betaUnlocked } from "@/lib/beta";
import { hasAppealActivity } from "@/lib/moderation";
import { announcementCookie } from "@/lib/model";
import { latestAnnouncement } from "@/lib/pages-catalog";
import { AnnouncementBanner } from "./ui/announcement-banner";
import { ThemeButton } from "./ui/forms";
import { Dropdown } from "./ui/overlays";
import "./style.css";

export const metadata: Metadata = {
  title: { default: "BEASTYARD | Gang Beasts mods & maps", template: "%s | BEASTYARD" },
  description:
    "An independent Gang Beasts modding community. Browse maps and mods, check compatibility, and publish your work.",
  icons: { icon: "/logo.svg" },
};

function AccountLink({ href, icon, children }: { href: string; icon: string; children: string }) {
  return (
    <Link href={href}>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={icon} />
      </svg>
      {children}
    </Link>
  );
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const theme = jar.get("by_theme")?.value === "light" ? "light" : "dark";
  // Someone who hasn't entered the beta password gets no menu, footer or announcement.
  if (!betaUnlocked(jar.get(betaCookie)?.value))
    return (
      <html lang="en" data-theme={theme}>
        <body>
          <main className="frame beta-door">
            <p className="wordmark">
              <img src="/logo.svg" alt="" width="46" height="46" />
              BEAST<span>YARD</span>
            </p>
            {children}
          </main>
        </body>
      </html>
    );
  const { session, profile } = await viewer();
  const myAppeals = profile && (await hasAppealActivity(profile.id));
  const news = await latestAnnouncement();
  return (
    <html lang="en" data-theme={theme}>
      <body>
        <a href="#content" className="skip-link">
          Skip to content
        </a>
        {betaOn() && (
          <aside className="beta-banner" aria-label="Closed beta">
            <p className="frame">
              <strong>Closed beta.</strong> Things may break.{" "}
              <Link href="/contact">Report a bug</Link>
            </p>
          </aside>
        )}
        <header className="site-header">
          <div className="frame header-inner">
            <Link href="/" className="wordmark" aria-label="BEASTYARD home">
              <img src="/logo.svg" alt="" width="46" height="46" />
              BEAST<span>YARD</span>
            </Link>
            <nav aria-label="Main navigation" className="top-nav">
              <Link href="/browse">Mods</Link>
              <Link href="/maps">Maps</Link>
              <Link href="/guides">Guides</Link>
            </nav>
            <div className="header-account">
              {session ? (
                <Dropdown className="account-menu" label={profile?.handle ?? "Your account"}>
                  <AccountLink
                    href="/studio"
                    icon="M14.7 6.3 18 3a5 5 0 0 0-6.4 6.4L4 17a2.1 2.1 0 0 0 3 3l7.6-7.6A5 5 0 0 0 21 6l-3.3 3.3z"
                  >
                    Creator studio
                  </AccountLink>
                  <AccountLink
                    href="/collections"
                    icon="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
                  >
                    Collections
                  </AccountLink>
                  <AccountLink
                    href="/notifications"
                    icon="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 8H4c0-2 2-3 2-8m4 11a2 2 0 0 0 4 0"
                  >
                    Notifications
                  </AccountLink>
                  {myAppeals && (
                    <AccountLink
                      href="/appeals"
                      icon="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Zm2 5h10M7 13h6"
                    >
                      My appeals
                    </AccountLink>
                  )}
                  {profile && isStaff(profile) && activeProfile(profile) && (
                    <AccountLink
                      href="/moderation"
                      icon="M12 3l8 3v5c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V6l8-3Zm-3 9 2 2 4-4"
                    >
                      Moderation
                    </AccountLink>
                  )}
                  <AccountLink
                    href="/settings"
                    icon="M4 6h10m4 0h2m-6-2v4M4 12h2m4 0h10M6 10v4M4 18h10m4 0h2m-6-2v4"
                  >
                    Settings
                  </AccountLink>
                </Dropdown>
              ) : (
                <Link className="button quiet" href="/login">
                  Sign in
                </Link>
              )}
            </div>
          </div>
        </header>
        {news && jar.get(announcementCookie)?.value !== news.id && (
          <AnnouncementBanner key={news.id} {...news} />
        )}
        <main id="content" className="frame main-frame">
          {children}
        </main>
        <footer className="site-footer">
          <div className="frame footer-inner">
            <div>
              <Link href="/" className="wordmark footer-mark">
                BEAST<span>YARD</span>
              </Link>
              <p>Independent Gang Beasts modding community.</p>
            </div>
            <nav aria-label="Footer">
              <Link href="/about">About</Link>
              <Link href="/contact">Contact</Link>
              <Link href="/rules">Rules</Link>
              <Link href="/privacy">Privacy</Link>
              <Link href="/ranking">Catalog ranking</Link>
              <Link href="/guides">Installation</Link>
              <a href="https://thunderstore.io/c/gang-beasts/">Thunderstore catalog</a>
            </nav>
            <ThemeButton initial={theme} />
          </div>
        </footer>
      </body>
    </html>
  );
}
