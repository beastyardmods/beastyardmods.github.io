import Link from "next/link";
export default function NotFound() {
  return (
    <div className="empty">
      <h1>Page unavailable</h1>
      <p>The link may have changed or the item may be private.</p>
      <Link className="button primary" href="/browse">
        Browse the catalog
      </Link>
    </div>
  );
}
