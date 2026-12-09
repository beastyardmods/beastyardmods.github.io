"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  clearGalleryImage,
  listingLabels,
  type CoverDetails,
  type ListingDetails,
  type ListingImage,
} from "@/lib/listing-fields";
import { releaseData, type Category, type EditorMode, type ReleaseData } from "@/lib/model";
import { ActionButton, act, errorText } from "./forms";
import { AutoRefresh, UploadForm } from "./draft";
import { useFullscreenField } from "./overlays";
import { CompatibilityFields, MapFields, releaseFormData } from "./release-fields";
import { GalleryFields, GalleryUploads } from "./gallery-editor";
import { ListingPreview, type ListingPreviewData } from "./listing-preview";
import { AppearanceEditor, checkAppearanceFields } from "./appearance-editor";
import { ModeSwitch, previewData, VisualEditor } from "./visual-editor";

const longFields = [
  ["description", 24000, 7],
  ["installation", 16000, 4],
  ["changelog", 12000, 4],
  ["limitations", 8000, 4],
] as const;

export type StagedArtwork = ListingImage & {
  kind: "image" | "icon";
  state: string;
  error: string | null;
};

export function ListingEditor({
  id,
  revision,
  category,
  details,
  currentIcon,
  publishedGallery,
  staged,
  previewBase,
  initialMode,
}: {
  id: string;
  revision: number;
  category: Category;
  details: ListingDetails;
  currentIcon: boolean;
  publishedGallery: ListingImage[];
  staged: StagedArtwork[];
  previewBase: ListingPreviewData;
  initialMode: EditorMode;
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [preview, setPreview] = useState<ListingPreviewData | null>(null);
  const [error, setError] = useState("");
  const [gallery, setGallery] = useState(details.gallery ?? []);
  const [icon, setIcon] = useState(details.icon ?? null);
  const [iconUploading, setIconUploading] = useState(false);
  const [pendingIcon, setPendingIcon] = useState<string | null>(null);
  const [cover, setCover] = useState<CoverDetails>({
    coverImageId: details.coverImageId,
    backgroundImageId: details.backgroundImageId,
    coverStyle: details.coverStyle,
  });
  const [appearance, setAppearance] = useState(details.appearance);
  const iconSrc = icon === "current" ? previewBase.iconSrc : icon ? "/api/media/" + icon : null;
  const [mode, setMode] = useState(initialMode);
  // What the other editor had typed, so switching modes loses nothing.
  const [carried, setCarried] = useState<ListingDetails>();
  const source = carried ?? details;
  const [live, setLive] = useState(() => previewData(previewBase.data, details));
  const { expand, editor } = useFullscreenField(() => {
    setError("");
    refreshPreview();
  });
  const expandField = (name: string, label: string) => expand("listing-" + name, label);

  useEffect(() => {
    if (!pendingIcon) return;
    const item = staged.find((asset) => asset.id === pendingIcon);
    if (item?.state === "processed") setIcon(item.id);
    if (item && item.state !== "stored") setPendingIcon(null);
  }, [pendingIcon, staged]);

  useEffect(() => {
    if (!pendingIcon) return;
    const timer = setTimeout(() => {
      setPendingIcon(null);
      setError("The icon is still processing. Select it when it becomes available.");
    }, 90_000);
    return () => clearTimeout(timer);
  }, [pendingIcon]);

  function refreshPreview() {
    if (!form.current) return;
    const input = releaseFormData(new FormData(form.current));
    setLive((current) => previewData(current, input));
  }
  function switchMode(next: EditorMode) {
    if (!form.current) return;
    setCarried({ ...source, ...releaseFormData(new FormData(form.current)) } as ListingDetails);
    refreshPreview();
    setMode(next);
  }

  function addImages(images: ListingImage[]) {
    setGallery((current) =>
      [
        ...current,
        ...images.filter((image) => !current.some((item) => item.id === image.id)),
      ].slice(0, 8),
    );
  }

  function previewListing() {
    if (!form.current || !checkAppearanceFields(form.current)) return;
    const parsed = releaseData.safeParse({
      ...previewBase.data,
      ...releaseFormData(new FormData(form.current)),
      ...cover,
      appearance,
    });
    if (!parsed.success) {
      setError("Correct these details before previewing. " + parsed.error.issues[0]?.message);
      return;
    }
    setError("");
    setPreview({ ...previewBase, data: parsed.data, images: gallery, iconSrc });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || mediaBusy || iconUploading || pendingIcon) return;
    const input = releaseFormData(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const { href } = await act("listing-edit", {
        id,
        revision,
        details: { ...input, ...cover, gallery, icon, appearance },
      });
      if (href) {
        router.push(href);
        router.refresh();
      }
    } catch (problem) {
      setError(errorText(problem));
      setBusy(false);
    }
  }
  const titleField = (
    <label>
      {listingLabels.title}
      <input name="title" required maxLength={100} defaultValue={source.title} />
    </label>
  );
  const summaryField = (
    <label>
      Summary
      <textarea name="summary" required maxLength={300} rows={2} defaultValue={source.summary} />
    </label>
  );
  const longField = (field: (typeof longFields)[number][0]) => {
    const [name, limit, rows] = longFields.find(([key]) => key === field)!;
    return (
      <div className="expandable-field" key={name}>
        <div className="row apart wrap">
          <label htmlFor={"listing-" + name}>{listingLabels[name]}</label>
          {expandField(name, listingLabels[name])}
        </div>
        <textarea
          id={"listing-" + name}
          name={name}
          rows={rows}
          maxLength={limit}
          defaultValue={source[name]}
        />
      </div>
    );
  };
  const tagsField = (
    <label>
      Tags
      <input
        name="tags"
        defaultValue={source.tags.join(", ")}
        placeholder="Separate tags with commas"
      />
    </label>
  );
  const sourceField = (
    <label>
      {listingLabels.source}
      <input name="source" type="url" maxLength={500} defaultValue={source.source} />
    </label>
  );
  const videoField = (
    <label>
      {listingLabels.video}
      <input name="video" type="url" maxLength={500} defaultValue={source.video} />
    </label>
  );
  const warningsField = (
    <label>
      Content warnings
      <input name="warnings" maxLength={500} defaultValue={source.warnings} />
    </label>
  );
  const mapFields = category === "map" && (
    <MapFields prefix="listing" data={source} expand={expandField} disabled={busy} />
  );
  const compatibilityFields = (
    <CompatibilityFields prefix="listing" data={source} expand={expandField} disabled={busy} />
  );
  const appearanceFields = (
    <AppearanceEditor
      value={appearance}
      onChange={setAppearance}
      images={gallery}
      coverDetails={cover}
      iconSrc={iconSrc}
      disabled={busy}
    />
  );
  const galleryFields = (
    <>
      <GalleryFields
        images={gallery}
        cover={cover}
        disabled={busy}
        onImages={setGallery}
        onCover={setCover}
        onRemove={(imageId) => {
          setGallery((items) => items.filter((item) => item.id !== imageId));
          setCover((current) => clearGalleryImage(current, imageId));
        }}
      />
      {publishedGallery
        .filter((item) => !gallery.some((image) => image.id === item.id))
        .map((item) => (
          <div className="row wrap" key={item.id}>
            <img className="studio-icon" src={"/api/media/" + item.id} alt="" loading="lazy" />
            <span>{item.caption || "Published image"}</span>
            <button
              type="button"
              className="button quiet"
              disabled={busy || mediaBusy || gallery.length >= 8}
              onClick={() => setGallery((items) => [...items, item])}
            >
              Restore to gallery
            </button>
          </div>
        ))}
      <GalleryUploads
        id={id}
        staged
        slots={Math.max(0, 8 - gallery.length)}
        disabled={busy}
        onBusy={setMediaBusy}
        onComplete={(images) => {
          addImages(images);
          router.refresh();
        }}
      />
    </>
  );
  // Each of these has its own discard form, so they can't sit inside the listing form.
  const unusedImages = staged.filter(
    (item) => item.kind === "image" && !gallery.some((image) => image.id === item.id),
  );
  const stagedImages = unusedImages.map((item) => (
    <StagedUpload key={item.id} releaseId={id} item={item}>
      <button
        type="button"
        className="button quiet"
        disabled={busy || mediaBusy || gallery.length >= 8}
        onClick={() => setGallery((items) => [...items, { id: item.id, caption: item.caption }])}
      >
        Add to gallery
      </button>
    </StagedUpload>
  ));
  const iconFields = (
    <>
      {icon ? (
        <div className="row wrap">
          <img
            className="studio-icon"
            src={icon === "current" ? "/api/release-icons/" + id : "/api/media/" + icon}
            alt="Selected listing icon"
          />
          <button
            type="button"
            className="button quiet"
            disabled={busy || iconUploading || Boolean(pendingIcon)}
            onClick={() => setIcon(null)}
          >
            Remove icon
          </button>
        </div>
      ) : (
        <p className="muted">No icon selected.</p>
      )}
      {currentIcon && icon !== "current" && (
        <button
          className="button quiet"
          type="button"
          disabled={busy || iconUploading || Boolean(pendingIcon)}
          onClick={() => setIcon("current")}
        >
          Keep published icon
        </button>
      )}
      <UploadForm
        id={id}
        kind="icon"
        staged
        disabled={busy || Boolean(pendingIcon)}
        onBusy={setIconUploading}
        onReceived={(uploadId) => {
          setPendingIcon(uploadId);
          router.refresh();
        }}
      />
    </>
  );
  const unusedIcons =
    category === "modpack"
      ? []
      : staged.filter(
          (item) => item.kind === "icon" && item.id !== icon && item.id !== pendingIcon,
        );
  const stagedIcons = unusedIcons.map((item) => (
    <StagedUpload key={item.id} releaseId={id} item={item}>
      <button
        type="button"
        className="button quiet"
        disabled={busy || iconUploading || Boolean(pendingIcon)}
        onClick={() => setIcon(item.id)}
      >
        Use icon
      </button>
    </StagedUpload>
  ));
  const autoRefresh = (
    <AutoRefresh enabled={Boolean(pendingIcon) || staged.some((item) => item.state === "stored")} />
  );
  return (
    <div className="form-stack">
      <ModeSwitch
        mode={mode}
        hint="Click any part of the page to edit it."
        disabled={busy || mediaBusy || iconUploading}
        onChange={switchMode}
      />
      {mode === "visual" ? (
        <>
          <form
            key="visual"
            ref={form}
            id="listing-editor"
            className="form-stack"
            data-editor-mode="visual"
            onChange={refreshPreview}
            onSubmit={submit}
          >
            <fieldset className="bare" disabled={busy}>
              <VisualEditor
                data={{ ...live, ...cover, appearance }}
                category={category}
                author={previewBase.author}
                version={previewBase.version}
                updated={previewBase.updated}
                trust={previewBase.trust}
                iconSrc={iconSrc}
                images={gallery}
                headingLabel={category === "modpack" ? "title and summary" : "title and icon"}
                heading={
                  <>
                    {titleField}
                    {summaryField}
                    {category !== "modpack" && iconFields}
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
                settings={tagsField}
                colors={appearanceFields}
              />
            </fieldset>
            {editor}
          </form>
          {autoRefresh}
          {unusedImages.length + unusedIcons.length > 0 && (
            <section className="panel form-stack">
              <h2>Uploads not in use</h2>
              {stagedImages}
              {stagedIcons}
            </section>
          )}
        </>
      ) : (
        <>
          <form
            key="technical"
            ref={form}
            id="listing-editor"
            className="panel form-stack"
            onSubmit={submit}
          >
            <fieldset className="form-stack" disabled={busy}>
              <legend>Listing details</legend>
              {titleField}
              {summaryField}
              {longField("description")}
              {longField("installation")}
              {longField("changelog")}
              {longField("limitations")}
              {tagsField}
              {sourceField}
              {videoField}
              {warningsField}
            </fieldset>
            {mapFields}
            {compatibilityFields}
            {appearanceFields}
            {editor}
          </form>
          {autoRefresh}
          <section className="panel form-stack">
            <h2>Gallery</h2>
            {galleryFields}
            {stagedImages}
          </section>
          {category !== "modpack" && (
            <section className="panel form-stack">
              <h2>Package icon</h2>
              {iconFields}
              {stagedIcons}
            </section>
          )}
        </>
      )}
      <div className="row wrap">
        <button className="button quiet" type="button" disabled={busy} onClick={previewListing}>
          Preview listing
        </button>
        <button
          className="button primary"
          type="submit"
          form="listing-editor"
          disabled={busy || mediaBusy || iconUploading || Boolean(pendingIcon)}
        >
          {busy ? "Submitting…" : "Submit listing edit"}
        </button>
        <Link className="button quiet" href={"/studio/releases/" + id + "#listing-edits"}>
          Back to release
        </Link>
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <ListingPreview listing={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

function StagedUpload({
  releaseId,
  item,
  children,
}: {
  releaseId: string;
  item: StagedArtwork;
  children: React.ReactNode;
}) {
  return (
    <div className="row wrap">
      {item.state === "processed" && (
        <img className="studio-icon" src={"/api/media/" + item.id} alt="" loading="lazy" />
      )}
      <span>{item.kind === "icon" ? "Package icon" : item.caption || "Screenshot"}</span>
      {item.state === "processed" ? (
        children
      ) : (
        <span className={item.error ? "form-error" : "muted"}>{item.error ?? "Processing…"}</span>
      )}
      <ActionButton
        action="listing-upload-discard"
        fields={{ releaseId, id: item.id }}
        label="Discard upload"
      />
    </div>
  );
}
