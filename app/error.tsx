"use client";
export default function ErrorState({ reset }: { reset: () => void }) {
  return (
    <div className="empty">
      <h1>This page didn’t load</h1>
      <p>Try again in a moment.</p>
      <button type="button" className="button primary" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
