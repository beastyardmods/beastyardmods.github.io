import ReactMarkdown from "react-markdown";
import type { ReactNode } from "react";
import { trustLabels } from "@/lib/model";

export const number = (n: number) => new Intl.NumberFormat("en").format(n);
export const downloadCount = (n: number) => number(n) + " " + (n === 1 ? "download" : "downloads");

export function DownloadStat({ count }: { count: number }) {
  return (
    <span className="package-stat download-stat">
      <span className="action-glyph glyph-download" aria-hidden="true" />
      <span aria-hidden="true">{number(count)}</span>
      <span className="sr-only">{downloadCount(count)}</span>
    </span>
  );
}

export function RatingStat({ rating, reviewCount }: { rating: number; reviewCount: number }) {
  const score = rating.toFixed(1);
  const reviews = number(reviewCount) + " " + (reviewCount === 1 ? "review" : "reviews");
  return (
    <span className="package-stat rating-stat">
      <span className="action-glyph" aria-hidden="true">
        ★
      </span>
      <span aria-hidden="true">
        {score} / 5 ({reviews})
      </span>
      <span className="sr-only">
        Rated {score} out of 5 ({reviews})
      </span>
    </span>
  );
}
export function Markdown({ children }: { children: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        skipHtml
        components={{
          img: ({ alt }) => (alt ? <span>{alt}</span> : null),
          a: ({ href, children }) => (
            <a href={href} rel="ugc nofollow noopener">
              {children}
            </a>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

export function WarningIcon() {
  return (
    <svg
      aria-hidden="true"
      width="1em"
      height="1em"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 2 1.5 13.5h13L8 2Zm0 4.5v3m0 2v.01" />
    </svg>
  );
}

export function Status({ value }: { value: string }) {
  return (
    <span className={"status status-" + value}>
      {value === "verified" && (
        <svg
          aria-hidden="true"
          width="1em"
          height="1em"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m3.5 8 3 3 6-6" />
        </svg>
      )}
      {trustLabels[value] ?? value}
    </span>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children && <div>{children}</div>}
    </div>
  );
}
