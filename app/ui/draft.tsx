"use client";

import {
  createContext,
  type FormEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import type { Category, EditorMode, ReleaseData } from "@/lib/model";
import { clearGalleryImage, type CoverDetails, type ListingImage } from "@/lib/listing-fields";
import {
  contactEmail,
  disclosures,
  imageLimit,
  releaseData,
  submissionDisclosure,
  thunderstorePackageUrl,
  zipLimit,
} from "@/lib/model";
import { readPackFile } from "@/lib/pack-format";
import {
  importLabels,
  importSuggestions,
  type ArchiveInspection,
  type DraftArchive,
  type ImportField,
} from "@/lib/package-formats";
import { ActionProblem, act, errorText } from "./forms";
import { AppDialog, useFullscreenField } from "./overlays";
import { recoverUpload, uploadFile, UploadTransferError } from "./upload-transfer";
import { FileDrop, imageAccept } from "./file-drop";
import { GalleryFields, GalleryUploads } from "./gallery-editor";
import { ListingPreview, type ListingPreviewData } from "./listing-preview";
import { CompatibilityFields, MapFields, releaseFormData } from "./release-fields";
import { AppearanceEditor, checkAppearanceFields } from "./appearance-editor";
import { ModeSwitch, previewData, VisualEditor } from "./visual-editor";
import type { ReleaseAppearance } from "@/lib/release-appearance";

type DraftProps = {
  id: string;
  revision: number;
  data: ReleaseData;
  version: string | null;
  category: Category;
  author: string;
  iconSrc: string | null;
  artwork: (ListingImage & { state: string; error: string | null })[];
  initialMode: EditorMode;
};
const importFieldsId = "thunderstore-import-fields";
const ArchiveContext = createContext<{
  archive: DraftArchive | null;
  pending: string | null;
  openImport: string | null;
  pollError: string;
  transferring: boolean;
  setTransfer: (kind: "zip" | "icon", busy: boolean) => void;
  receive: (uploadId: string) => void;
  switchArchive: () => Promise<void>;
  recheck: () => void;
  announceSubmission: () => void;
}>({
  archive: null,
  pending: null,
  openImport: null,
  pollError: "",
  transferring: false,
  setTransfer: () => {},
  receive: () => {},
  switchArchive: async () => {},
  recheck: () => {},
  announceSubmission: () => {},
});

export function ArchiveWorkspace({
  id,
  initial,
  editable,
  children,
}: {
  id: string;
  initial: DraftArchive | null;
  editable: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [archive, setArchive] = useState(initial);
  const [pending, setPending] = useState(
    initial?.inspection.status === "processing" ? initial.uploadId : null,
  );
  const [openImport, setOpenImport] = useState<string | null>(null);
  const [pollError, setPollError] = useState("");
  const [transfers, setTransfers] = useState({ zip: false, icon: false });
  const currentUpload = useRef(initial?.uploadId);
  // Lives here because the editor unmounts as soon as the release leaves draft.
  const submittedDialog = useRef<HTMLDialogElement>(null);
  const path = "/api/releases/" + id + "/archive";

  useEffect(() => {
    if (!pending || !editable) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const read = (url: string) => fetch(url, { cache: "no-store", signal: controller.signal });
    async function poll() {
      try {
        let response = await read(path + "?upload=" + pending);
        if (response.status === 409) response = await read(path);
        if (controller.signal.aborted || currentUpload.current !== pending) return;
        if ([401, 403, 404, 409].includes(response.status)) {
          setPollError(
            "This draft is unavailable for ZIP inspection. Reopen it to check its current status.",
          );
          setPending(null);
          return;
        }
        if (!response.ok) throw new Error("Could not check the ZIP yet. Retrying…");
        const current: DraftArchive | null = await response.json();
        if (controller.signal.aborted || currentUpload.current !== pending) return;
        currentUpload.current = current?.uploadId;
        setPollError("");
        setArchive(current);
        if (current?.inspection.status === "processing") {
          if (current.uploadId !== pending) setPending(current.uploadId);
          else timer = setTimeout(poll, 1000);
        } else {
          setPending(null);
          router.refresh();
        }
      } catch {
        if (controller.signal.aborted || currentUpload.current !== pending) return;
        setPollError("Could not check the ZIP yet. Retrying…");
        timer = setTimeout(poll, 2500);
      }
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [editable, path, pending, router]);

  const receive = (uploadId: string) => {
    currentUpload.current = uploadId;
    setArchive(null);
    setOpenImport(null);
    setPollError("");
    setPending(uploadId);
  };
  async function switchArchive() {
    if (!archive) return;
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uploadId: archive.uploadId }),
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 409 && currentUpload.current === archive.uploadId)
        setPending(archive.uploadId);
      throw new Error(result.error ?? "Could not switch this ZIP.");
    }
    if (currentUpload.current !== archive.uploadId) return;
    setArchive(result);
    setOpenImport(result.uploadId);
    router.refresh();
  }
  const recheck = () => {
    if (currentUpload.current) setPending(currentUpload.current);
  };
  const announceSubmission = () => {
    submittedDialog.current?.showModal();
    submittedDialog.current?.querySelector("button")?.focus();
  };
  return (
    <ArchiveContext.Provider
      value={{
        archive,
        pending,
        openImport,
        pollError,
        receive,
        switchArchive,
        recheck,
        announceSubmission,
        transferring: transfers.zip || transfers.icon,
        setTransfer: (kind, busy) => setTransfers((current) => ({ ...current, [kind]: busy })),
      }}
    >
      {children}
      <AppDialog
        ref={submittedDialog}
        className="lightbox submission-dialog"
        aria-labelledby="submitted-title"
      >
        <h2 id="submitted-title">Submitted for review</h2>
        <p>
          Your mod will go public once a moderator approves it. That can take anywhere from 1 to 24
          hours.
        </p>
        <p>
          If it still hasn’t been approved after 24 hours, email{" "}
          <a href={"mailto:" + contactEmail}>{contactEmail}</a>.
        </p>
        <button
          type="button"
          className="button primary"
          onClick={() => submittedDialog.current?.close()}
        >
          OK
        </button>
      </AppDialog>
    </ArchiveContext.Provider>
  );
}

export function DraftZipUpload({ id }: { id: string }) {
  const { archive, pending, pollError, receive, switchArchive, setTransfer } =
    useContext(ArchiveContext);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState("");
  const [choice, setChoice] = useState(archive?.format === "thunderstore" ? "thunderstore" : "mod");
  async function accept() {
    setSwitching(true);
    setError("");
    try {
      await switchArchive();
      setChoice("thunderstore");
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setSwitching(false);
    }
  }
  const inspection = archive?.inspection;
  return (
    <>
      {!archive && !pending && (
        <p className="muted small">
          Keep your mod’s installable folder layout. Choose Import Thunderstore ZIP to copy details
          from a packaged ZIP.
        </p>
      )}
      {pending && <p role="status">{pollError || "Inspecting ZIP…"}</p>}
      {!pending && pollError && (
        <p role="alert" className="form-error">
          {pollError}
        </p>
      )}
      {inspection?.status === "failed" && (
        <p className="form-error" role="alert">
          {inspection.error}
        </p>
      )}
      {!pending && archive?.format === "mod" && inspection?.thunderstoreCandidate?.manifest && (
        <div className="archive-notice">
          <p>
            <strong>This looks like a Thunderstore package.</strong> Keep it as a mod ZIP or switch
            this upload to review its metadata.
          </p>
          <button
            className="button quiet"
            type="button"
            disabled={switching}
            onClick={() => void accept()}
          >
            Switch this upload to Thunderstore import
          </button>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
      {!pending && archive?.format === "thunderstore" && inspection?.manifest && (
        <div className="archive-notice">
          <p className="form-success" role="status">
            Thunderstore details are ready.
          </p>
          <ImportReviewLink />
        </div>
      )}
      <UploadForm
        id={id}
        kind="zip"
        zipFormat={choice}
        onFormatChange={setChoice}
        disabled={switching}
        onBusy={(busy) => setTransfer("zip", busy)}
        onReceived={(uploadId) => {
          setError("");
          receive(uploadId);
        }}
      />
    </>
  );
}

export function DraftIconUpload({ id }: { id: string }) {
  const { setTransfer } = useContext(ArchiveContext);
  return <UploadForm id={id} kind="icon" onBusy={(busy) => setTransfer("icon", busy)} />;
}

export function DraftEditor({
  id,
  revision,
  data,
  version,
  category,
  author,
  iconSrc,
  artwork,
  initialMode,
}: DraftProps) {
  const { archive, openImport, recheck, transferring, announceSubmission } =
    useContext(ArchiveContext);
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const expected = useRef(revision);
  const submitting = useRef(false);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const last = useRef("");
  const [status, setStatus] = useState("Draft is up to date.");
  const [failure, setFailure] = useState(false);
  const [errorLink, setErrorLink] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const submitDialog = useRef<HTMLDialogElement>(null);
  const [disclosure, setDisclosure] = useState<string>();
  const [importError, setImportError] = useState("");
  const dependencies = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState<ListingPreviewData | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [art, setArt] = useState({
    images: artwork
      .filter((image) => image.state === "processed")
      .map(({ id, caption }) => ({ id, caption })),
    cover: {
      coverImageId: data.coverImageId,
      backgroundImageId: data.backgroundImageId,
      coverStyle: data.coverStyle,
    },
  });
  const currentArt = useRef(art);
  const [appearance, setAppearance] = useState(data.appearance);
  const currentAppearance = useRef(appearance);
  const removed = useRef(new Set<string>());
  const [mode, setMode] = useState(initialMode);
  // What the other editor had typed, so switching modes loses nothing.
  const [carried, setCarried] = useState<{ data: ReleaseData; version: string }>();
  const [live, setLive] = useState({ data, version });
  const source = carried?.data ?? data;
  const sourceVersion = carried?.version ?? version ?? "";

  function refreshPreview() {
    if (!form.current) return;
    const entries = new FormData(form.current);
    setLive((current) => ({
      data: previewData(current.data, releaseFormData(entries)),
      version: String(entries.get("releaseVersion") ?? "").trim() || null,
    }));
  }
  function switchMode(next: EditorMode) {
    if (!form.current) return;
    if (timeout.current) clearTimeout(timeout.current);
    void persist().catch(() => {});
    const entries = new FormData(form.current);
    setCarried({
      data: { ...source, ...releaseFormData(entries) } as ReleaseData,
      version: String(entries.get("releaseVersion") ?? ""),
    });
    refreshPreview();
    setMode(next);
  }

  function contents(form: HTMLFormElement, entries = new FormData(form)) {
    return {
      data: {
        ...releaseFormData(entries),
        ...currentArt.current.cover,
        appearance: currentAppearance.current,
      },
      version: String(entries.get("releaseVersion") ?? "").trim() || undefined,
      gallery: currentArt.current.images,
    };
  }
  function changeArt(images: ListingImage[], cover: CoverDetails = currentArt.current.cover) {
    currentArt.current = { images, cover };
    setArt(currentArt.current);
    onChange();
  }
  function changeAppearance(value: ReleaseAppearance) {
    currentAppearance.current = value;
    setAppearance(value);
    onChange();
  }
  useEffect(() => {
    if (mediaBusy) return;
    const known = new Set(currentArt.current.images.map((image) => image.id));
    const additions = artwork
      .filter(
        (image) =>
          image.state === "processed" && !known.has(image.id) && !removed.current.has(image.id),
      )
      .map(({ id, caption }) => ({ id, caption }));
    if (additions.length) changeArt([...currentArt.current.images, ...additions]);
  }, [artwork, mediaBusy]);

  function removeImage(imageId: string) {
    setRemoving(true);
    if (timeout.current) clearTimeout(timeout.current);
    const next = queue.current
      .catch(() => {})
      .then(async () => {
        await act("remove-image", { id: imageId });
        removed.current.add(imageId);
        const { images, cover } = currentArt.current;
        changeArt(
          images.filter((image) => image.id !== imageId),
          clearGalleryImage(cover, imageId),
        );
        router.refresh();
      })
      .catch((error) => {
        setFailure(true);
        setStatus(errorText(error));
      })
      .finally(() => setRemoving(false));
    queue.current = next;
  }
  useEffect(() => {
    if (form.current) last.current = JSON.stringify(contents(form.current));
    return () => {
      if (timeout.current) clearTimeout(timeout.current);
    };
  }, []);
  const save = async (
    input: ReturnType<typeof contents>,
    imported?: { importFrom: string; importIcon: boolean },
  ) => {
    const serialized = JSON.stringify(input);
    if (serialized === last.current && !imported) return;
    setStatus("Saving draft…");
    setFailure(false);
    setErrorLink(null);
    try {
      const result = await act("save", { id, revision: expected.current, ...input, ...imported });
      expected.current = result.revision ?? expected.current;
      last.current = serialized;
      setStatus("Draft saved.");
      if (!submitting.current) router.refresh();
    } catch (error) {
      setFailure(true);
      setStatus(errorText(error));
      throw error;
    }
  };
  const persist = () => {
    const current = form.current;
    if (!current) return Promise.resolve();
    const input = contents(current);
    const next = queue.current.catch(() => {}).then(() => save(input));
    queue.current = next;
    return next;
  };
  const onChange = (event?: FormEvent<HTMLFormElement>) => {
    if (
      (event?.target instanceof HTMLInputElement || event?.target instanceof HTMLTextAreaElement) &&
      !event.target.name
    )
      return;
    refreshPreview();
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = setTimeout(() => {
      if (!submitting.current) void persist().catch(() => {});
    }, 700);
  };
  const { expand: expandEditor, editor } = useFullscreenField(() => onChange());
  const expand = (name: string, label: string) => expandEditor("draft-" + name, label);
  async function applyImport(key: string, values: Partial<Record<ImportField, string>>) {
    const current = form.current;
    if (!current || submitting.current) return;
    if (timeout.current) clearTimeout(timeout.current);
    const entries = new FormData(current);
    const fields = Object.entries(values).flatMap(([name, value]) =>
      name === "icon" ? [] : [[name === "version" ? "releaseVersion" : name, value] as const],
    );
    for (const [name, value] of fields) entries.set(name, value);
    const input = contents(current, entries);
    const next = queue.current
      .catch(() => {})
      .then(() => save(input, { importFrom: key, importIcon: Boolean(values.icon) }));
    queue.current = next;
    submitting.current = true;
    setLocked(true);
    try {
      await next;
      for (const [name, value] of fields) {
        const control = current.elements.namedItem(name);
        if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
          control.value = value;
          control.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
      refreshPreview();
      setStatus("Selected Thunderstore details applied.");
      router.refresh();
    } catch {
      recheck();
      router.refresh();
    } finally {
      submitting.current = false;
      setLocked(false);
    }
  }
  function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (submitter?.value !== "submit") {
      if (timeout.current) clearTimeout(timeout.current);
      void persist().catch(() => {});
      return;
    }
    if (submitting.current || mediaBusy || removing || transferring) return;
    const parsed = submissionDisclosure.safeParse(
      new FormData(event.currentTarget).get("disclosure"),
    );
    if (!parsed.success) {
      setFailure(true);
      setErrorLink(null);
      setStatus("Choose an AI disclosure before submitting.");
      const field = event.currentTarget.elements.namedItem("disclosure");
      if (field instanceof HTMLSelectElement) field.focus();
      return;
    }
    setDisclosure(parsed.data);
    submitDialog.current?.showModal();
  }
  async function confirmSubmission() {
    if (!disclosure || submitting.current || mediaBusy || removing || transferring) return;
    submitDialog.current?.close();
    if (timeout.current) clearTimeout(timeout.current);
    const pending = persist();
    submitting.current = true;
    setLocked(true);
    try {
      await pending;
      await act("submit", { id, revision: expected.current, disclosure, confirmed: true });
      setStatus("Submitted for validation.");
      announceSubmission();
      router.refresh();
    } catch (error) {
      setFailure(true);
      setStatus(errorText(error));
      setErrorLink(
        error instanceof ActionProblem && error.externalDependency
          ? thunderstorePackageUrl(error.externalDependency.target)
          : null,
      );
    } finally {
      submitting.current = false;
      setLocked(false);
    }
  }
  const titleField = (
    <label>
      Package title
      <input name="title" defaultValue={source.title} maxLength={100} />
    </label>
  );
  const versionField = (
    <label>
      Release version
      <input
        name="releaseVersion"
        defaultValue={sourceVersion}
        maxLength={50}
        placeholder="1.0.0"
      />
    </label>
  );
  const summaryField = (
    <label>
      Summary
      <textarea name="summary" defaultValue={source.summary} maxLength={300} rows={2} />
    </label>
  );
  const longFields = {
    description: ["Description", 24000, 6],
    installation: ["Installation instructions", 16000, 3],
    changelog: ["What changed", 12000, 3],
    limitations: ["Known limitations", 8000, 3],
  } as const;
  const longField = (name: keyof typeof longFields) => {
    const [label, max, rows] = longFields[name];
    return (
      <div className="expandable-field" key={name}>
        <div className="row apart wrap">
          <label htmlFor={"draft-" + name}>{label}</label>
          {expand(name, label)}
        </div>
        <textarea
          id={"draft-" + name}
          name={name}
          defaultValue={source[name]}
          maxLength={max}
          rows={rows}
        />
      </div>
    );
  };
  const markdownNote = (
    <p className="muted small">Descriptions, guides, and release notes support Markdown.</p>
  );
  const tagsField = (
    <label>
      Tags
      <input name="tags" defaultValue={source.tags.join(", ")} placeholder="Comma-separated tags" />
    </label>
  );
  const sourceField = (
    <label>
      Website or source repository
      <input
        type="url"
        name="source"
        defaultValue={source.source}
        maxLength={500}
        placeholder="https://"
      />
    </label>
  );
  const videoField = (
    <label>
      Video preview
      <input
        type="url"
        name="video"
        defaultValue={source.video}
        maxLength={500}
        placeholder="YouTube or Vimeo URL"
      />
    </label>
  );
  const disclosureField = (
    <label>
      AI assistance
      <select name="disclosure" defaultValue={source.disclosure}>
        {Object.entries(disclosures).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
  const warningsField = (
    <label>
      Content warnings
      <input name="warnings" defaultValue={source.warnings} maxLength={500} />
    </label>
  );
  const importPanel = archive?.format === "thunderstore" && archive.inspection.manifest && (
    <ThunderstoreImport
      key={archive.key}
      id={id}
      inspection={archive.inspection}
      show={openImport === archive.uploadId}
      disabled={locked}
      apply={(values) => applyImport(archive.key, values)}
    />
  );
  const mapFields = category === "map" && (
    <MapFields prefix="draft" data={source} expand={expand} disabled={locked} />
  );
  const compatibilityFields = (
    <CompatibilityFields
      prefix="draft"
      data={source}
      expand={expand}
      disabled={locked}
      dependencies={dependencies}
    >
      {category === "modpack" && (
        <label>
          Import a BEASTYARD modpack manifest
          <input
            type="file"
            accept=".json,application/json"
            onChange={async (event) => {
              const control = event.currentTarget;
              const file = control.files?.[0];
              if (!file || !dependencies.current) return;
              setImportError("");
              try {
                if (file.size > 150_000) throw new Error("Use a JSON file smaller than 150 KB.");
                const parsed = readPackFile(await file.text());
                if (
                  dependencies.current.value.trim() &&
                  !window.confirm("Replace the current dependency list with the imported pins?")
                )
                  return;
                dependencies.current.value = parsed
                  .map((dep) => dep.target + " " + dep.range)
                  .join("\n");
                dependencies.current.dispatchEvent(new Event("input", { bubbles: true }));
                onChange();
              } catch (error) {
                setImportError(errorText(error));
              } finally {
                control.value = "";
              }
            }}
          />
        </label>
      )}
      {importError && (
        <p className="form-error" role="alert">
          {importError}
        </p>
      )}
    </CompatibilityFields>
  );
  const galleryFields = (
    <>
      <GalleryFields
        images={art.images}
        cover={art.cover}
        disabled={locked || removing}
        onImages={(images) => changeArt(images)}
        onCover={(cover) => changeArt(currentArt.current.images, cover)}
        onRemove={removeImage}
      />
      <GalleryUploads
        id={id}
        slots={Math.max(0, 8 - art.images.length)}
        disabled={locked || removing}
        onBusy={setMediaBusy}
        onComplete={(images) => {
          if (images.length)
            changeArt([
              ...currentArt.current.images,
              ...images.filter(
                (image) => !currentArt.current.images.some((item) => item.id === image.id),
              ),
            ]);
          router.refresh();
        }}
      />
    </>
  );
  const appearanceFields = (
    <AppearanceEditor
      value={appearance}
      onChange={changeAppearance}
      images={art.images}
      coverDetails={art.cover}
      iconSrc={iconSrc}
      disabled={locked}
    />
  );
  const actions = (
    <>
      <div className="row wrap">
        <button className="button quiet" value="save" disabled={locked}>
          Save draft
        </button>
        <button
          className="button quiet"
          type="button"
          disabled={locked}
          onClick={() => {
            if (!form.current || !checkAppearanceFields(form.current)) return;
            const input = contents(form.current);
            const parsed = releaseData.safeParse(input.data);
            if (!parsed.success) {
              setFailure(true);
              setStatus(
                "Correct these details before previewing. " + parsed.error.issues[0]?.message,
              );
              return;
            }
            setFailure(false);
            setPreview({
              data: parsed.data,
              category,
              version: input.version ?? null,
              author,
              iconSrc,
              images: input.gallery,
            });
          }}
        >
          Preview listing
        </button>
        <button
          className="button primary"
          value="submit"
          disabled={locked || mediaBusy || removing || transferring}
        >
          {locked ? "Submitting…" : "Submit for review"}
        </button>
      </div>
      <p className={failure ? "form-error" : "muted"} role={failure ? "alert" : "status"}>
        {status}
        {failure && errorLink && (
          <>
            {" "}
            <a href={errorLink}>View package on Thunderstore</a>.
          </>
        )}
      </p>
      <AppDialog
        ref={submitDialog}
        className="lightbox submission-dialog"
        aria-labelledby="submission-title"
      >
        <h2 id="submission-title">Confirm your submission</h2>
        <p>
          AI disclosure <strong>{disclosure && disclosures[disclosure]}</strong>
        </p>
        <p>
          Pick the one that matches how you made this. If it turns out to be misleading, a moderator
          can ask you to change it or remove the release.
        </p>
        <p>By submitting, you confirm that you have permission to distribute this release.</p>
        <div className="row wrap">
          <button
            type="button"
            autoFocus
            className="button quiet"
            onClick={() => submitDialog.current?.close()}
          >
            Back to draft
          </button>
          <button type="button" className="button primary" onClick={() => void confirmSubmission()}>
            Confirm and submit
          </button>
        </div>
      </AppDialog>
      {editor}
    </>
  );
  return (
    <>
      <ModeSwitch
        mode={mode}
        hint={
          category === "modpack"
            ? "Click any part of the page to edit it."
            : "Click any part of the page to edit it. Your ZIP and icon go in the boxes above."
        }
        disabled={locked || mediaBusy || removing}
        onChange={switchMode}
      />
      {mode === "visual" ? (
        <form
          key="visual"
          ref={form}
          className="form-stack"
          data-editor-mode="visual"
          onChange={onChange}
          onSubmit={handle}
        >
          {importPanel}
          <fieldset className="bare" disabled={locked}>
            <VisualEditor
              data={{ ...live.data, ...art.cover, appearance }}
              category={category}
              author={author}
              version={live.version}
              iconSrc={iconSrc}
              images={art.images}
              headingLabel="title and summary"
              heading={
                <>
                  {titleField}
                  {versionField}
                  {summaryField}
                </>
              }
              screenshots={
                <>
                  {galleryFields}
                  {videoField}
                </>
              }
              description={
                <>
                  {longField("description")}
                  {markdownNote}
                  {mapFields}
                  {sourceField}
                  {warningsField}
                </>
              }
              installation={
                <>
                  {longField("installation")}
                  {longField("limitations")}
                </>
              }
              changelog={longField("changelog")}
              compatibility={compatibilityFields}
              settings={
                <>
                  {disclosureField}
                  {tagsField}
                </>
              }
              colors={appearanceFields}
            />
          </fieldset>
          {actions}
        </form>
      ) : (
        <form
          key="technical"
          ref={form}
          className="form-stack"
          onChange={onChange}
          onSubmit={handle}
        >
          <nav className="subnav draft-nav" aria-label="Draft steps">
            {category !== "modpack" && <a href="#package-file">Mod ZIP</a>}
            <a href="#draft-listing">Listing</a>
            <a href="#draft-gallery">Gallery</a>
            <a href="#draft-compatibility">Compatibility</a>
            <a href="#draft-disclosure">Disclosures</a>
          </nav>
          {importPanel}
          <fieldset id="draft-listing" className="form-stack" disabled={locked}>
            <legend>Listing and version</legend>
            <div className="two-fields">
              {titleField}
              {versionField}
            </div>
            {summaryField}
            {longField("description")}
            {longField("installation")}
            {longField("changelog")}
            {longField("limitations")}
            {markdownNote}
            {tagsField}
            {sourceField}
            {videoField}
          </fieldset>
          {mapFields}
          {compatibilityFields}
          <fieldset id="draft-disclosure" className="form-stack" disabled={locked}>
            <legend>Disclosures</legend>
            {disclosureField}
            {warningsField}
          </fieldset>
          <section id="draft-gallery" className="panel form-stack">
            <h2>Gallery</h2>
            {galleryFields}
          </section>
          {appearanceFields}
          {actions}
        </form>
      )}
      <ListingPreview listing={preview} onClose={() => setPreview(null)} />
    </>
  );
}

function ThunderstoreImport({
  id,
  inspection,
  show,
  disabled,
  apply,
}: {
  id: string;
  inspection: ArchiveInspection;
  show: boolean;
  disabled: boolean;
  apply: (values: Partial<Record<ImportField, string>>) => Promise<void>;
}) {
  const values = Object.entries(importSuggestions(inspection)).filter(([, value]) => value) as [
    ImportField,
    string,
  ][];
  const [selected, setSelected] = useState<ImportField[]>([]);
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!show || !panel.current) return;
    panel.current.open = true;
    panel.current.querySelector<HTMLElement>("#" + importFieldsId)?.focus();
  }, [show]);
  return (
    <details ref={panel} className="panel" id="thunderstore-import">
      <summary>Review Thunderstore import</summary>
      <fieldset id={importFieldsId} tabIndex={-1} className="form-stack" disabled={disabled}>
        <legend>Imported details</legend>
        <p className="muted small">
          Choose what to copy into your draft. A selected field replaces any value already entered.
        </p>
        {inspection.manifest?.website_url && !values.some(([field]) => field === "source") && (
          <p className="small">
            The imported website needs a valid HTTPS address to be applied.{" "}
            <span className="import-value">{inspection.manifest.website_url}</span>
          </p>
        )}
        {values.map(([field, value]) => (
          <div className="import-field" key={field}>
            <label className="check">
              <input
                type="checkbox"
                checked={selected.includes(field)}
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? [...selected, field]
                      : selected.filter((item) => item !== field),
                  )
                }
              />
              {importLabels[field]}
            </label>
            {field === "icon" ? (
              <img
                className="studio-icon"
                src={"/api/release-icons/" + id + "?preview=import"}
                alt="Imported package icon"
              />
            ) : (
              <pre className="import-value">{value}</pre>
            )}
          </div>
        ))}
        <button
          className="button quiet"
          type="button"
          disabled={!selected.length || disabled}
          onClick={() =>
            void apply(Object.fromEntries(values.filter(([field]) => selected.includes(field))))
          }
        >
          Apply selected details
        </button>
      </fieldset>
    </details>
  );
}

export function ImportReviewLink() {
  return (
    <a
      className="button quiet"
      href={"#" + importFieldsId}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const fields = document.getElementById(importFieldsId);
        const panel = fields?.closest("details");
        if (panel && fields) {
          panel.open = true;
          fields.focus({ preventScroll: true });
        }
      }}
    >
      Review imported details
    </a>
  );
}

export function UploadForm({
  id,
  kind,
  zipFormat,
  onFormatChange,
  onReceived,
  onBusy,
  disabled,
  staged,
}: {
  id?: string;
  staged?: boolean;
  kind: "zip" | "avatar" | "icon";
  zipFormat?: string;
  onFormatChange?: (mode: string) => void;
  onReceived?: (uploadId: string) => void;
  onBusy?: (busy: boolean) => void;
  disabled?: boolean;
}) {
  const router = useRouter();
  const running = useRef(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [status, setStatus] = useState("");
  const [retry, setRetry] = useState<{ file: File; intent?: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const zip = kind === "zip";
  const picture = kind === "avatar" ? "avatar" : "icon";

  async function upload(file: File, intent?: string) {
    if (running.current || disabled) return;
    const invalid = !file.size || file.size > (zip ? zipLimit : imageLimit);
    if (
      invalid ||
      (zip
        ? !file.name.toLowerCase().endsWith(".zip")
        : file.type && !imageAccept.split(",").includes(file.type))
    ) {
      setRetry(null);
      setFailed(true);
      setStatus(
        invalid
          ? zip
            ? "Choose a nonempty ZIP up to 250 MB."
            : "Choose a nonempty image up to 12 MB."
          : zip
            ? "Choose a ZIP file."
            : "Choose a PNG, JPEG, or WebP image.",
      );
      return;
    }
    running.current = true;
    setBusy(true);
    onBusy?.(true);
    setFailed(false);
    setRetry(null);
    setStatus("Preparing " + file.name + "…");
    setProgress(0);
    function received(receipt: string) {
      setStatus(zip ? "ZIP received." : "Image received. Processing will finish shortly.");
      if (onReceived) onReceived(receipt);
      else router.refresh();
    }
    try {
      const existing = intent ? await recoverUpload(intent) : undefined;
      intent = undefined;
      received(existing ?? (await uploadFile(file, { id, kind, zipFormat, staged }, setProgress)));
      return true;
    } catch (error) {
      if (kind !== "avatar" && error instanceof UploadTransferError) {
        intent = error.intent;
        const existing = await recoverUpload(intent).catch(() => null);
        if (existing) {
          received(existing);
          return true;
        }
        if (existing === undefined) intent = undefined;
      }
      if (kind !== "avatar") setRetry({ file, intent });
      setFailed(true);
      setStatus(errorText(error));
    } finally {
      running.current = false;
      setBusy(false);
      onBusy?.(false);
      setProgress(null);
    }
  }
  const feedback = (
    <>
      {progress !== null && <progress value={progress} max={100} aria-label="Upload progress" />}
      {status && (
        <p className={failed ? "form-error" : "form-success"} role={failed ? "alert" : "status"}>
          {status}
        </p>
      )}
      {retry && (
        <button
          className="button quiet"
          type="button"
          disabled={busy || disabled}
          onClick={() => void upload(retry.file, retry.intent)}
        >
          Retry {retry.file.name}
        </button>
      )}
    </>
  );
  return (
    <div className="action-form">
      {zip && (
        <label>
          ZIP format
          <select
            name="zipFormat"
            value={zipFormat}
            onChange={(event) => onFormatChange?.(event.target.value)}
            disabled={busy || disabled}
          >
            <option value="mod">Upload mod ZIP</option>
            <option value="thunderstore">Import Thunderstore ZIP</option>
          </select>
        </label>
      )}
      <FileDrop
        accept={zip ? ".zip,application/zip" : imageAccept}
        label={zip ? "Package ZIP" : kind === "avatar" ? "Avatar image" : "Package icon image"}
        button={zip ? "Choose ZIP" : "Choose " + picture}
        hint={zip ? "or drop a ZIP here" : "or drop an image here"}
        disabled={busy || disabled}
        onFiles={(files) => {
          if (files.length === 1) void upload(files[0]);
          else if (files.length > 1) {
            setRetry(null);
            setFailed(true);
            setStatus("Drop one " + (zip ? "ZIP" : picture) + " at a time.");
          }
        }}
      />
      {feedback}
    </div>
  );
}

export function AutoRefresh({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 4000);
    return () => clearInterval(timer);
  }, [enabled, router]);
  return null;
}
