"use client";

import { useEffect, useRef, useState } from "react";

const interval = 15_000;
const imageUrl = (host: string, id: string) => host + "/api/media/" + id + "?public=1";

export function HomeGallery({ images, assetHost = "" }: { images: string[]; assetHost?: string }) {
  const [current, setCurrent] = useState<string | null>(images[0] ?? null);
  const shown = useRef(current);
  const queue = useRef(images.slice(1));
  const [reducedMotion, setReducedMotion] = useState(false);
  const [preference, setPreference] = useState<boolean | null>(null);
  const canRotate = images.length > 1;
  const playing = preference ?? !reducedMotion;

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  function show(id: string | null) {
    shown.current = id;
    setCurrent(id);
  }

  useEffect(() => {
    if (!canRotate || !playing) return;
    const controller = new AbortController();
    let timer: number;
    const schedule = () => {
      timer = window.setTimeout(advance, interval);
    };
    async function advance() {
      try {
        if (document.hidden) return;
        if (!queue.current.length) {
          const response = await fetch(
            assetHost ? assetHost + "/api/pages/gallery" : "/api/home-gallery",
            // The hosted site's own request has to carry the closed beta cookie.
            { signal: controller.signal, credentials: assetHost ? "omit" : "same-origin" },
          );
          if (!response.ok) return;
          const available: string[] = await response.json();
          if (controller.signal.aborted) return;
          if (!available.length) show(null);
          queue.current = available.filter((id) => id !== shown.current);
        }
        const next = queue.current[0];
        if (!next) return;
        const image = new Image();
        image.src = imageUrl(assetHost, next);
        const loaded = await image.decode().then(
          () => true,
          () => false,
        );
        if (controller.signal.aborted) return;
        queue.current.shift();
        if (loaded) show(next);
      } catch {
        // Keep the current image when refreshing the gallery fails.
      } finally {
        if (!controller.signal.aborted) schedule();
      }
    }
    schedule();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [assetHost, canRotate, playing]);

  // Nothing to show until a published mod has a screenshot.
  if (!current) return null;
  const toggle = playing ? "Pause slideshow" : "Play slideshow";
  return (
    <div className="hero-image">
      <img
        src={imageUrl(assetHost, current)}
        alt=""
        width={1350}
        height={900}
        fetchPriority="high"
        onError={() => show(null)}
      />
      {canRotate && (
        <button
          type="button"
          className="hero-gallery-toggle"
          aria-label={toggle}
          title={toggle}
          onClick={() => setPreference(!playing)}
        >
          <span aria-hidden="true">{playing ? "Ⅱ" : "▶"}</span>
        </button>
      )}
    </div>
  );
}
