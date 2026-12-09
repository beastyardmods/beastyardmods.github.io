"use client";

import { type FormEvent, type ReactNode, useState, useEffect, useId, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AppDialog } from "./overlays";
import { screenshotLabel } from "@/lib/listing-fields";
import type { ExternalRequirement } from "@/lib/pack-solver";

export class ActionProblem extends Error {
  constructor(
    message: string,
    public readonly externalDependency?: ExternalRequirement,
  ) {
    super(message);
  }
}

export async function post(path: string, body: unknown) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ActionProblem(
      json.error || json.message || "The request could not be completed.",
      json.externalDependency,
    );
  return json as { href?: string; revision?: number; url?: string };
}
export const act = (action: string, payload: unknown) => post("/api/actions/" + action, payload);
export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

type FormProps = {
  action: string;
  fields?: Record<string, unknown>;
  numbers?: string[];
  checks?: string[];
  items?: string;
  children: ReactNode;
  label: string;
  success?: string;
  variant?: string;
  reset?: boolean;
  className?: string;
  confirm?: string;
};
export function ActionForm({
  action,
  fields,
  numbers = [],
  checks = [],
  items,
  children,
  label,
  success,
  variant = "primary",
  reset = false,
  className = "",
  confirm,
}: FormProps) {
  const router = useRouter();
  const [status, setStatus] = useState({ text: "", error: false });
  const [busy, setBusy] = useState(false);
  async function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (confirm && !window.confirm(confirm))) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const payload: Record<string, unknown> = { ...Object.fromEntries(data), ...fields };
    for (const key of numbers) payload[key] = Number(data.get(key));
    for (const key of checks) payload[key] = data.has(key);
    if (items) payload[items] = data.getAll(items).filter(Boolean);
    setBusy(true);
    setStatus({ text: "", error: false });
    try {
      const result = await act(action, payload);
      if (reset) form.reset();
      if (result.href) router.push(result.href);
      router.refresh();
      setStatus({ text: success ?? "Saved.", error: false });
    } catch (error) {
      setStatus({ text: errorText(error), error: true });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={handle} className={"action-form " + className}>
      {children}
      <button className={"button " + variant} disabled={busy}>
        {busy ? "Working…" : label}
      </button>
      {status.text && (
        <span
          className={status.error ? "form-error" : "form-success"}
          role={status.error ? "alert" : "status"}
        >
          {status.text}
        </span>
      )}
    </form>
  );
}

export function ActionButton({
  action,
  fields,
  label,
  variant = "quiet",
  success,
  confirm,
}: Omit<FormProps, "children">) {
  return (
    <ActionForm
      action={action}
      fields={fields}
      label={label}
      variant={variant}
      success={success}
      className="inline-action"
      confirm={confirm}
    >
      {null}
    </ActionForm>
  );
}

export function SignOut() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button
        className="button quiet"
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await post("/api/auth/sign-out", {});
            router.push("/");
            router.refresh();
          } catch (error) {
            setError(errorText(error));
            setBusy(false);
          }
        }}
      >
        {busy ? "Signing out…" : "Sign out"}
      </button>
      {error && (
        <span role="alert" className="form-error">
          {error}
        </span>
      )}
    </>
  );
}

type AuthMode = "login" | "signup" | "recover" | "reset" | "resend";
export function AuthForm({
  mode,
  token,
  afterLogin = "/studio",
}: {
  mode: AuthMode;
  token?: string;
  afterLogin?: string;
}) {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const isPassword = ["login", "signup", "reset"].includes(mode);
  const labels = {
    login: "Sign in",
    signup: "Create account",
    recover: "Send reset link",
    reset: "Choose new password",
    resend: "Send verification link",
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form);
    try {
      if (mode === "login") {
        await post("/api/auth/sign-in/email", values);
        if (afterLogin !== "/studio") {
          window.location.assign(afterLogin);
          return;
        }
        router.push(afterLogin);
        router.refresh();
        return;
      }
      if (mode === "signup") {
        await post("/api/auth/sign-up/email", { ...values, callbackURL: "/login?verified=1" });
        setMessage("Check your inbox for a verification link.");
      }
      if (mode === "recover") {
        await post("/api/auth/request-password-reset", {
          email: values.email,
          redirectTo: window.location.origin + "/reset",
        });
        setMessage("If the account exists, you’ll receive a password reset link.");
      }
      if (mode === "resend") {
        await post("/api/auth/send-verification-email", {
          email: values.email,
          callbackURL: "/login?verified=1",
        });
        setMessage("If verification is pending, you’ll receive a new link.");
      }
      if (mode === "reset") {
        await post("/api/auth/reset-password", { newPassword: values.password, token });
        router.push("/login?reset=1");
      }
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="action-form" method="post" onSubmit={submit}>
      {mode === "signup" && (
        <label>
          Display name
          <input name="name" required minLength={2} maxLength={100} autoComplete="name" />
        </label>
      )}
      {mode !== "reset" && (
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required maxLength={254} />
        </label>
      )}
      {isPassword && (
        <label>
          {mode === "reset" ? "New password" : "Password"}
          <input
            name="password"
            type="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={mode === "login" ? undefined : 12}
            maxLength={128}
            required
          />
        </label>
      )}
      {mode === "signup" && <p className="muted small">Use at least 12 characters.</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="form-success" role="status">
          {message}
        </p>
      )}
      <button className="button primary" disabled={!ready || busy}>
        {busy ? "Working…" : labels[mode]}
      </button>
    </form>
  );
}

export function SiteSearch({
  initial = "",
  path = "/browse",
  signedIn = false,
  large = false,
  assetHost = "",
}: {
  initial?: string;
  path?: string;
  signedIn?: boolean;
  large?: boolean;
  assetHost?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [focus, setFocus] = useState(false);
  const [items, setItems] = useState<{ title: string; href: string }[]>([]);
  const [active, setActive] = useState(-1);
  const list = useId();
  const control = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focus || (!value.trim() && !signedIn)) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      fetch(
        assetHost +
          (assetHost ? "/api/pages/suggest?q=" : "/api/suggest?q=") +
          encodeURIComponent(value.trim()),
        { signal: abort.signal },
      )
        .then((r) => (r.ok ? r.json() : []))
        .then((data) => {
          setItems(data);
          setActive(-1);
        })
        .catch(() => {});
    }, 130);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [assetHost, value, focus, signedIn]);
  const open = focus && items.length > 0;
  const record = (q: string) => {
    if (signedIn && q) void act("search-history", { query: q }).catch(() => {});
  };
  return (
    <form
      className={"site-search " + (large ? "search-large" : "")}
      action={path}
      onSubmit={(event) => {
        event.preventDefault();
        setFocus(false);
        control.current?.blur();
        const item = open && active >= 0 ? items[active] : null;
        record(item?.title ?? value.trim());
        router.push(item?.href ?? path + "?q=" + encodeURIComponent(value.trim()));
      }}
    >
      <label className="sr-only" htmlFor={list + "-field"}>
        Search Gang Beasts mods
      </label>
      <input
        id={list + "-field"}
        ref={control}
        type="search"
        name="q"
        value={value}
        minLength={0}
        maxLength={100}
        placeholder="Search mods and maps"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={list}
        aria-activedescendant={open && active >= 0 ? list + "-" + active : undefined}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        onChange={(event) => {
          setValue(event.target.value);
          setItems([]);
          setActive(-1);
          setFocus(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setFocus(false);
            setActive(-1);
          }
          if (items.length && ["ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            setFocus(true);
            setActive((i) =>
              event.key === "ArrowDown"
                ? (i + 1) % items.length
                : i < 0
                  ? items.length - 1
                  : (i - 1 + items.length) % items.length,
            );
          }
        }}
      />
      <button type="submit" className="button primary">
        Search
      </button>
      <ul
        className="suggestions"
        id={list}
        role="listbox"
        aria-label="Search suggestions"
        hidden={!open}
      >
        {items.map((item, index) => (
          <li
            key={item.href}
            id={list + "-" + index}
            role="option"
            aria-selected={active === index}
          >
            <Link
              href={item.href}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setFocus(false);
                record(item.title);
              }}
            >
              {item.title}
            </Link>
          </li>
        ))}
      </ul>
    </form>
  );
}

export function ThemeButton({ initial }: { initial: "dark" | "light" }) {
  const [theme, setTheme] = useState(initial);
  return (
    <button
      type="button"
      className="button quiet theme-button"
      onClick={() => {
        const next = theme === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        document.cookie = "by_theme=" + next + "; Path=/; Max-Age=31536000; SameSite=Lax";
        setTheme(next);
      }}
    >
      {theme === "dark" ? "Light theme" : "Dark theme"}
    </button>
  );
}

export function Gallery({
  items,
  assetHost = "",
}: {
  items: { id: string; caption: string }[];
  assetHost?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selection, setSelected] = useState(0);
  if (!items.length) return <p className="muted">No screenshots for this release.</p>;
  const selected = Math.min(selection, items.length - 1);
  const active = items[selected];
  return (
    <>
      <div className="gallery">
        {items.map((item, index) => (
          <button
            type="button"
            key={item.id}
            className="gallery-tile"
            onClick={() => {
              setSelected(index);
              dialog.current?.showModal();
            }}
          >
            <img src={assetHost + "/api/media/" + item.id} alt="" loading="lazy" />
            <span>{screenshotLabel(item.caption, index)}</span>
          </button>
        ))}
      </div>
      <AppDialog
        ref={dialog}
        className="lightbox"
        aria-label="Release screenshots"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") setSelected((selected - 1 + items.length) % items.length);
          if (event.key === "ArrowRight") setSelected((selected + 1) % items.length);
        }}
      >
        <form method="dialog">
          <button className="button quiet">Close gallery</button>
        </form>
        <img
          src={assetHost + "/api/media/" + active.id}
          alt={screenshotLabel(active.caption, selected)}
        />
        <div className="row apart">
          <button
            className="button quiet"
            type="button"
            disabled={items.length < 2}
            onClick={() => setSelected((selected - 1 + items.length) % items.length)}
          >
            Previous
          </button>
          <span aria-live="polite">
            {selected + 1} of {items.length} {active.caption}
          </span>
          <button
            className="button quiet"
            type="button"
            disabled={items.length < 2}
            onClick={() => setSelected((selected + 1) % items.length)}
          >
            Next
          </button>
        </div>
      </AppDialog>
    </>
  );
}
