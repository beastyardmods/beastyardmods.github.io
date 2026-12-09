"use client";

import { type FormEvent, useState } from "react";
import { errorText, post } from "./forms";

export function BetaForm() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    setBusy(true);
    setError("");
    try {
      await post("/api/beta", { password });
      window.location.reload();
    } catch (problem) {
      setError(errorText(problem));
      setBusy(false);
    }
  }

  return (
    // method="post" keeps the password out of the address bar if the script hasn't loaded yet.
    <form className="form-stack beta-form" method="post" onSubmit={signIn}>
      <label>
        Tester password
        <input type="password" name="password" autoComplete="current-password" required />
      </label>
      <button className="button primary" disabled={busy}>
        {busy ? "Checking…" : "Enter the beta"}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
