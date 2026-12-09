"use client";

import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { galleryArtwork, type ListingImage } from "@/lib/listing-fields";
import {
  editorCookie,
  releaseData,
  type Category,
  type EditorMode,
  type ReleaseData,
} from "@/lib/model";
import {
  DeclaredDependencies,
  ReleaseCategory,
  ReleaseChangelog,
  ReleaseCompatibility,
  ReleaseCompatibilitySummary,
  ReleaseHeading,
  ReleaseInstallation,
  ReleaseOverview,
  ReleaseView,
} from "./release-view";

// The page keeps drawing while a field is half typed, so each value is checked on its own
// and an invalid one leaves the last good value on screen.
export function previewData(current: ReleaseData, input: Record<string, unknown>) {
  const next: Record<string, unknown> = { ...current };
  for (const [key, schema] of Object.entries(releaseData.shape)) {
    if (!(key in input)) continue;
    const parsed = schema.safeParse(input[key]);
    if (parsed.success) next[key] = parsed.data;
  }
  return next as ReleaseData;
}

export function ModeSwitch({
  mode,
  hint,
  disabled,
  onChange,
}: {
  mode: EditorMode;
  hint: string;
  disabled?: boolean;
  onChange: (mode: EditorMode) => void;
}) {
  return (
    <div className="editor-mode row wrap">
      <div className="mode-toggle" role="group" aria-label="Editor mode">
        {(["visual", "technical"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            disabled={disabled}
            onClick={() => {
              if (value === mode) return;
              document.cookie =
                editorCookie + "=" + value + "; path=/; max-age=31536000; samesite=lax";
              onChange(value);
            }}
          >
            {value === "visual" ? "Visual" : "Technical"}
          </button>
        ))}
      </div>
      {mode === "visual" && <p className="muted small">{hint}</p>}
    </div>
  );
}

// Enter in a text box would otherwise submit the whole form.
function holdEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
}

// The fields stay in the form while closed, so saving and submitting see every value.
function Editable({
  label,
  preview,
  children,
}: {
  label: string;
  preview: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <section className="editable" onInvalidCapture={() => flushSync(() => setOpen(true))}>
      <div className="editable-preview" hidden={open}>
        <div inert>{preview}</div>
        <button
          ref={trigger}
          type="button"
          className="editable-trigger"
          onClick={() => {
            flushSync(() => setOpen(true));
            fields.current
              ?.querySelector<HTMLElement>("input:not([type=file]), textarea, select")
              ?.focus();
          }}
        >
          <span>Edit {label}</span>
        </button>
      </div>
      <div
        ref={fields}
        className="panel form-stack editable-fields"
        hidden={!open}
        onKeyDown={holdEnter}
      >
        {children}
        <button
          type="button"
          className="button primary editable-done"
          onClick={() => {
            flushSync(() => setOpen(false));
            trigger.current?.focus();
          }}
        >
          Done
        </button>
      </div>
    </section>
  );
}

// Stays beside the page rather than below it, so color changes can be watched as they're made.
function ColorPanel({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const tab = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = () => {
    flushSync(() => setOpen(false));
    tab.current?.focus();
  };
  return (
    <div onInvalidCapture={() => flushSync(() => setOpen(true))}>
      <button
        ref={tab}
        type="button"
        className="button primary color-tab"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        Page colors
      </button>
      <aside
        id={id}
        className="color-panel"
        aria-label="Page colors"
        hidden={!open}
        onKeyDown={(event) => {
          holdEnter(event);
          // Escape inside the artwork picker should only close the picker.
          if (event.key === "Escape" && !(event.target as Element).closest("dialog")) close();
        }}
      >
        <button type="button" className="button quiet" onClick={close}>
          Close colors
        </button>
        {children}
      </aside>
    </div>
  );
}

export function VisualEditor({
  data,
  category,
  author,
  version,
  updated,
  trust,
  iconSrc,
  images,
  headingLabel,
  heading,
  screenshots,
  description,
  installation,
  changelog,
  compatibility,
  settings,
  colors,
}: {
  data: ReleaseData;
  category: Category;
  author: string;
  version: string | null;
  updated?: string;
  trust?: string;
  iconSrc?: string | null;
  images: ListingImage[];
  headingLabel: string;
  heading: ReactNode;
  screenshots: ReactNode;
  description: ReactNode;
  installation: ReactNode;
  changelog: ReactNode;
  compatibility: ReactNode;
  settings: ReactNode;
  colors: ReactNode;
}) {
  const { cover, background } = galleryArtwork(images, data);
  const shown: ReleaseData = {
    ...data,
    summary: data.summary || "Add a short summary.",
    description: data.description || "*Describe what your mod does.*",
    installation: data.installation || "*Explain how to install it.*",
    limitations: data.limitations || "*List known problems, or write “None”.*",
    changelog: data.changelog || "*Say what’s new in this version.*",
  };
  return (
    <>
      <ReleaseView background={background} appearance={data.appearance}>
        <ReleaseCategory category={category} />
        <Editable
          label={headingLabel}
          preview={
            <ReleaseHeading
              data={shown}
              version={version}
              author={author}
              updated={updated}
              trust={trust}
              iconSrc={iconSrc}
              fallback={cover}
            >
              <button className="button primary" type="button" disabled>
                <span className="action-glyph glyph-download" aria-hidden="true" />
                {category === "modpack" ? "Export modpack" : "Download mod files"}
              </button>
            </ReleaseHeading>
          }
        >
          {heading}
        </Editable>
        <ReleaseCompatibilitySummary data={data} />
        <div className="split">
          <div className="detail-main">
            <Editable
              label="screenshots"
              preview={
                cover ? (
                  <figure className="package-cover">
                    <img src={"/api/media/" + cover.id} alt="" />
                    <figcaption className="small">
                      {images.length} {images.length === 1 ? "screenshot" : "screenshots"}
                    </figcaption>
                  </figure>
                ) : (
                  <div className="panel editable-empty">No screenshots yet</div>
                )
              }
            >
              {screenshots}
            </Editable>
            <Editable
              label="description"
              preview={<ReleaseOverview data={shown} category={category} />}
            >
              {description}
            </Editable>
            <Editable label="installation" preview={<ReleaseInstallation data={shown} />}>
              {installation}
            </Editable>
            <Editable
              label="changelog"
              preview={<ReleaseChangelog data={shown} version={version} />}
            >
              {changelog}
            </Editable>
          </div>
          <aside className="stack">
            <Editable
              label="compatibility"
              preview={
                <>
                  <ReleaseCompatibility data={data} id="visual-facts" installation={null} />
                  {data.dependencies.length > 0 && <DeclaredDependencies data={data} />}
                </>
              }
            >
              {compatibility}
            </Editable>
          </aside>
        </div>
      </ReleaseView>
      <div className="panel form-stack" onKeyDown={holdEnter}>
        <h2>More settings</h2>
        {settings}
      </div>
      <ColorPanel>{colors}</ColorPanel>
    </>
  );
}
