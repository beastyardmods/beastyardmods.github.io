import { useSyncExternalStore, type ComponentPropsWithoutRef } from "react";

declare const __BEASTYARD_BACKEND__: string;
export const backend = __BEASTYARD_BACKEND__;

export function pageHref(href: string) {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const url = new URL(href, window.location.origin);
  const packagePath = /^\/mods\/([^/]+)\/([^/]+)$/.exec(url.pathname);
  if (packagePath) {
    const [namespace, slug] = packagePath.slice(1).map(decodeURIComponent);
    url.pathname = "/mod/";
    url.searchParams.set("namespace", namespace);
    url.searchParams.set("slug", slug);
  } else if (
    [
      "/browse",
      "/maps",
      "/guides",
      "/ranking",
      "/about",
      "/contact",
      "/rules",
      "/privacy",
    ].includes(url.pathname)
  ) {
    url.pathname += "/";
  } else if (
    ![
      "/",
      "/browse/",
      "/maps/",
      "/guides/",
      "/ranking/",
      "/about/",
      "/contact/",
      "/rules/",
      "/privacy/",
      "/mod/",
      "/auth-return/",
    ].includes(url.pathname)
  ) {
    return backend + url.pathname + url.search + url.hash;
  }
  return url.pathname + url.search + url.hash;
}

// The reverse of pageHref: the same page on the main site.
export function leaveForBackend() {
  const url = new URL(window.location.href);
  if (url.pathname === "/mod/") {
    const namespace = url.searchParams.get("namespace") ?? "";
    const slug = url.searchParams.get("slug") ?? "";
    url.pathname = "/mods/" + encodeURIComponent(namespace) + "/" + encodeURIComponent(slug);
    url.searchParams.delete("namespace");
    url.searchParams.delete("slug");
  }
  window.location.replace(backend + url.pathname + url.search);
}

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener("by-navigation", listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener("by-navigation", listener);
  };
}

export function useCurrentUrl() {
  return new URL(useSyncExternalStore(subscribe, () => window.location.href));
}

export function navigate(href: string, replace = false) {
  const destination = new URL(pageHref(href), window.location.origin);
  if (destination.origin !== window.location.origin) {
    window.location.assign(destination.href);
    return;
  }
  if (destination.href === window.location.href) return;
  const scroll =
    destination.pathname !== window.location.pathname ||
    destination.search !== window.location.search;
  window.history[replace ? "replaceState" : "pushState"](null, "", destination.href);
  window.dispatchEvent(new Event("by-navigation"));
  if (scroll) {
    window.scrollTo(0, 0);
    document.getElementById("content")?.focus({ preventScroll: true });
  }
}

export default function Link({
  href,
  onClick,
  ...props
}: Omit<ComponentPropsWithoutRef<"a">, "href"> & { href: string }) {
  const destination = pageHref(href);
  return (
    <a
      {...props}
      href={destination}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          props.target ||
          props.download ||
          !destination.startsWith("/") ||
          destination.startsWith("//")
        )
          return;
        event.preventDefault();
        navigate(destination);
      }}
    />
  );
}

export function useRouter() {
  return { push: navigate, refresh: () => window.dispatchEvent(new Event("by-navigation")) };
}
