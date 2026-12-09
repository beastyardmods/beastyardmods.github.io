"use client";

import { useEffect, useRef, useState } from "react";

export function DependencyIcon({ src, name }: { src?: string; name: string }) {
  const image = useRef<HTMLImageElement>(null);
  const [broken, setBroken] = useState<string>();
  useEffect(() => {
    // The image can fail before React attaches onError.
    if (image.current?.complete && !image.current.naturalWidth) setBroken(src);
  }, [src]);
  if (!src || broken === src)
    return (
      <span className="package-icon avatar-initial" aria-hidden="true">
        {name.charAt(0).toUpperCase()}
      </span>
    );
  return (
    <img
      ref={image}
      className="package-icon"
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setBroken(src)}
    />
  );
}
