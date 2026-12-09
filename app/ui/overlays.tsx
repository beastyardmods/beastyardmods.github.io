"use client";

import {
  type ComponentPropsWithRef,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

function outsideDialog(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return (
    event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom
  );
}

export function AppDialog({ children, ...props }: ComponentPropsWithRef<"dialog">) {
  const pressedBackdrop = useRef(false);
  return (
    <dialog
      {...props}
      onPointerDown={(event) => {
        pressedBackdrop.current = event.isPrimary && outsideDialog(event);
      }}
      onPointerCancel={() => {
        pressedBackdrop.current = false;
      }}
      onClick={(event) => {
        if (pressedBackdrop.current && outsideDialog(event)) event.currentTarget.close();
        pressedBackdrop.current = false;
      }}
    >
      {children}
    </dialog>
  );
}

export function Dropdown({
  className,
  label,
  children,
}: {
  className: string;
  label: string;
  children: ReactNode;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (details.current?.open && !event.composedPath().includes(details.current))
        details.current.open = false;
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, []);
  return (
    <details
      ref={details}
      className={className}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.open = false;
        trigger.current?.focus();
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          event.currentTarget.open = false;
      }}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("a")) {
          event.currentTarget.open = false;
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey)
            trigger.current?.focus({ preventScroll: true });
        }
      }}
    >
      <summary ref={trigger}>{label}</summary>
      <div className="dropdown-panel">{children}</div>
    </details>
  );
}

export function useFullscreenField(fieldChanged: () => void) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<{ label: string; value: string; maxLength: number }>();
  const titleId = useId();

  const expand = (id: string, label: string) => (
    <button
      className="button quiet field-expand"
      type="button"
      aria-label={`Expand ${label} editor`}
      onClick={(event) => {
        const source = document.getElementById(id);
        if (!(source instanceof HTMLTextAreaElement)) return;
        field.current = source;
        opener.current = event.currentTarget;
        setEditing({ label, value: source.value, maxLength: source.maxLength });
        dialog.current?.showModal();
        dialog.current?.querySelector("textarea")?.focus();
      }}
    >
      Fullscreen
    </button>
  );
  const editor = (
    <AppDialog
      ref={dialog}
      className="fullscreen-editor"
      aria-labelledby={titleId}
      onClose={(event) => {
        if (event.currentTarget.open) return;
        setEditing(undefined);
        if (document.activeElement === opener.current || document.activeElement === document.body)
          field.current?.focus();
      }}
    >
      <div className="fullscreen-editor-inner">
        <div className="row apart wrap">
          <h2 id={titleId}>{editing?.label}</h2>
          <button type="button" className="button primary" onClick={() => dialog.current?.close()}>
            Done
          </button>
        </div>
        <textarea
          aria-labelledby={titleId}
          autoFocus
          value={editing?.value ?? ""}
          maxLength={editing && editing.maxLength >= 0 ? editing.maxLength : undefined}
          onChange={(event) => {
            if (!editing || !field.current) return;
            const value = event.target.value;
            field.current.value = value;
            field.current.dispatchEvent(new Event("input", { bubbles: true }));
            setEditing({ ...editing, value });
            fieldChanged();
          }}
        />
      </div>
    </AppDialog>
  );
  return { expand, editor };
}
