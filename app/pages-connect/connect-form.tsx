"use client";

import { useEffect, useState, type FormEvent } from "react";
import { errorText, post } from "../ui/forms";

export function CancelConnect({ frontend }: { frontend: string }) {
  return (
    <a
      href={frontend}
      onClick={(event) => {
        if (window.opener) {
          event.preventDefault();
          window.close();
        }
      }}
    >
      Cancel and return to BEASTYARD
    </a>
  );
}

export function ConnectForm({
  fields,
  frontend,
}: {
  fields: { state: string; challenge: string; mode: "login" | "password" };
  frontend: string;
}) {
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setReady(true), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      if (fields.mode === "password" && !changed) {
        const { currentPassword, newPassword } = Object.fromEntries(new FormData(form));
        await post("/api/auth/change-password", {
          currentPassword,
          newPassword,
          revokeOtherSessions: true,
        });
        form.reset();
        setChanged(true);
      }
      const { href } = await post("/api/pages-authorize", fields);
      if (
        !href ||
        new URL(href).origin !== frontend ||
        new URL(href).pathname !== "/auth-return/"
      ) {
        throw new Error("BEASTYARD could not confirm the return address.");
      }
      window.location.replace(href);
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  }

  return (
    <form className="action-form" method="post" onSubmit={submit}>
      {fields.mode === "password" && !changed && (
        <>
          <label>
            Current password
            <input
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              maxLength={128}
              required
            />
          </label>
          <label>
            New password
            <input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />
          </label>
          <p className="small muted">
            Use at least 12 characters. Other sessions will be signed out.
          </p>
        </>
      )}
      {changed && (
        <p className="form-success" role="status">
          Password changed.
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button className="button primary" disabled={!ready || busy}>
        {busy
          ? "Working…"
          : fields.mode === "password" && !changed
            ? "Change password and return"
            : "Continue to BEASTYARD"}
      </button>
    </form>
  );
}
