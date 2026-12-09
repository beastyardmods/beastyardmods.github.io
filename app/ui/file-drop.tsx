"use client";

import { useRef, useState } from "react";

export const imageAccept = "image/png,image/jpeg,image/webp";

export function FileDrop({
  accept,
  label,
  button,
  hint,
  multiple,
  disabled,
  onFiles,
}: {
  accept: string;
  label: string;
  button: string;
  hint: string;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: FileList) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  return (
    <div
      className={"gallery-drop" + (dragging && !disabled ? " gallery-dragging" : "")}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled ? "none" : "copy";
        setDragging(!disabled);
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDragging(false);
      }}
      onDrop={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        setDragging(false);
        if (!disabled) onFiles(event.dataTransfer.files);
      }}
    >
      <input
        type="file"
        ref={picker}
        aria-label={label}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        hidden
        onChange={(event) => {
          if (!disabled && event.currentTarget.files?.length) onFiles(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
      />
      <button
        type="button"
        className="button quiet"
        disabled={disabled}
        onClick={() => picker.current?.click()}
      >
        {button}
      </button>
      <span className="small">{hint}</span>
    </div>
  );
}
