import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api";
import { backend, navigate } from "./navigation";

type User = { handle: string | null; name: string; role: string | null };
type Pending = {
  state: string;
  verifier: string;
  path: string;
  mode: "login" | "password";
  until: number;
};
type Result = { code: string; state: string };
const pendingKey = "beastyard.pages.handoff";
const popupMessage = "beastyard:connect";
const key = /^[A-Za-z0-9_-]{43}$/;
const returnPath = "/auth-return/";
const toKey = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const randomKey = () => toKey(crypto.getRandomValues(new Uint8Array(32)));

function readResult() {
  const fields = new URLSearchParams(window.location.hash.slice(1));
  const code = fields.get("code") ?? "";
  const state = fields.get("state") ?? "";
  window.history.replaceState(null, "", returnPath);
  return key.test(code) && key.test(state) ? { code, state } : null;
}

export function relayPopup() {
  const opener = window.opener as Window | null;
  if (window.location.pathname !== returnPath || !opener || !window.location.hash) return false;
  try {
    if (sessionStorage.getItem(pendingKey)) return false;
  } catch {
    /* A popup does not require storage. */
  }
  const result = readResult();
  if (result) {
    opener.postMessage({ type: popupMessage, ...result }, window.location.origin);
    window.setTimeout(() => window.close(), 300);
  } else window.close();
  return true;
}

function takeFallback() {
  const result = readResult();
  const saved = sessionStorage.getItem(pendingKey);
  sessionStorage.removeItem(pendingKey);
  const pending: Pending | null = saved ? JSON.parse(saved) : null;
  if (
    !result ||
    !pending ||
    pending.state !== result.state ||
    pending.until < Date.now() ||
    !key.test(pending.verifier) ||
    !pending.path.startsWith("/") ||
    pending.path.startsWith("//")
  )
    return null;
  return { result, pending };
}

export function useSession() {
  const [account, setAccount] = useState<{ token: string; user: User } | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const popup = useRef<{ window: Window; pending: Pending } | null>(null);

  const finish = useCallback(async (result: Result, pending: Pending) => {
    setBusy(true);
    setError("");
    try {
      const { token } = await api<{ token: string }>("exchange", {
        body: { code: result.code, verifier: pending.verifier },
      });
      const user = await api<User>("me", { token });
      setAccount({ token, user });
      setStatus(pending.mode === "password" ? "Password changed." : "Signed in.");
    } catch (failure) {
      setError(
        failure instanceof ApiError
          ? failure.message
          : "Could not reach the BEASTYARD sign-in service.",
      );
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    function receive(event: MessageEvent) {
      const active = popup.current;
      if (
        !active ||
        event.origin !== window.location.origin ||
        event.source !== active.window ||
        event.data?.type !== popupMessage ||
        event.data.state !== active.pending.state ||
        typeof event.data.code !== "string" ||
        !key.test(event.data.code) ||
        active.pending.until < Date.now()
      )
        return;
      popup.current = null;
      void finish({ code: event.data.code, state: event.data.state }, active.pending);
    }
    window.addEventListener("message", receive);
    const timer = window.setInterval(() => {
      if (popup.current?.window.closed) {
        popup.current = null;
        setBusy(false);
        setStatus("Sign-in window closed.");
      }
    }, 500);
    return () => {
      window.removeEventListener("message", receive);
      window.clearInterval(timer);
    };
  }, [finish]);

  useEffect(() => {
    if (window.location.pathname !== returnPath) return;
    let fallback: ReturnType<typeof takeFallback> = null;
    try {
      fallback = takeFallback();
    } catch {
      /* Storage may be blocked. */
    }
    if (!fallback) {
      setError("This sign-in request has expired. Start again from BEASTYARD.");
      navigate("/", true);
      return;
    }
    navigate(fallback.pending.path, true);
    void finish(fallback.result, fallback.pending);
  }, [finish]);

  async function connect(mode: Pending["mode"], sameTab = false) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    setError("");
    const child = sameTab
      ? null
      : window.open("about:blank", "_blank", "popup,width=560,height=720");
    try {
      const pending: Pending = {
        state: randomKey(),
        verifier: randomKey(),
        path: window.location.pathname + window.location.search + window.location.hash,
        mode,
        until: Date.now() + 30 * 60_000,
      };
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(pending.verifier),
      );
      const url = new URL("/pages-connect", backend);
      url.search = new URLSearchParams({
        state: pending.state,
        challenge: toKey(new Uint8Array(digest)),
        mode,
      }).toString();
      if (child && !child.closed) {
        popup.current = { window: child, pending };
        child.location.replace(url.href);
        setStatus(
          mode === "password"
            ? "Continue in the password window."
            : "Continue in the sign-in window.",
        );
      } else {
        sessionStorage.setItem(pendingKey, JSON.stringify(pending));
        window.location.assign(url.href);
      }
    } catch {
      popup.current = null;
      child?.close();
      setBusy(false);
      setError("Could not open BEASTYARD sign-in. Try again from this page.");
    }
  }

  const expire = useCallback(() => {
    setAccount(null);
    setStatus("");
    setError("Your session expired. Sign in again to continue.");
  }, []);

  async function signOut() {
    if (!account || busy) return;
    setBusy(true);
    setError("");
    try {
      await api("logout", { token: account.token, body: {} });
      setAccount(null);
      setStatus("Signed out.");
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) expire();
      else setError("Could not sign out. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return { account, status, error, busy, connect, signOut, expire };
}
