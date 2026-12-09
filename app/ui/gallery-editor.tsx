"use client";

import { useEffect, useRef, useState } from "react";
import { coverStyles, imageLimit } from "@/lib/model";
import { screenshotLabel, type CoverDetails, type ListingImage } from "@/lib/listing-fields";
import { errorText } from "./forms";
import { recoverUpload, uploadFile, UploadTransferError } from "./upload-transfer";

import { FileDrop, imageAccept } from "./file-drop";

type Job = {
  id: number;
  file: File;
  state: "queued" | "uploading" | "processing" | "ready" | "failed";
  percent?: number;
  error?: string;
  upload?: string;
  intent?: string;
};
type UploadStatus = ListingImage & { state: string; error: string | null };

export function GalleryUploads({
  id,
  staged,
  slots,
  disabled,
  onComplete,
  onBusy,
}: {
  id: string;
  staged?: boolean;
  slots: number;
  disabled?: boolean;
  onComplete: (images: ListingImage[]) => void;
  onBusy: (busy: boolean) => void;
}) {
  const sequence = useRef(0);
  const running = useRef(false);
  const lifetime = useRef<AbortController>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);

  useEffect(() => () => lifetime.current?.abort(), []);

  async function run(batch: Job[]) {
    if (running.current || disabled || !batch.length) return;
    const controller = new AbortController();
    lifetime.current = controller;
    running.current = true;
    setBusy(true);
    onBusy(true);
    setJobs((previous) => [
      ...previous.filter(
        (job) => job.state !== "ready" && !batch.some((file) => file.id === job.id),
      ),
      ...batch.map((job) => ({ ...job })),
    ]);
    const refresh = (job: Job, state: Partial<Job>) => {
      Object.assign(job, state);
      if (!controller.signal.aborted)
        setJobs((current) => current.map((item) => (item.id === job.id ? { ...job } : item)));
    };
    const finished = new Map<number, ListingImage>();
    async function settleTransfer(job: Job) {
      if (!job.intent) return;
      job.upload = await recoverUpload(job.intent);
      job.intent = undefined;
    }
    try {
      for (const job of batch) {
        if (controller.signal.aborted) return;
        try {
          await settleTransfer(job);
          if (!job.upload) {
            refresh(job, { state: "uploading", percent: 0, error: undefined });
            job.upload = await uploadFile(job.file, { id, kind: "image", staged }, (percent) =>
              refresh(job, { percent }),
            );
          }
          refresh(job, { state: "processing", error: undefined });
        } catch (error) {
          if (error instanceof UploadTransferError) {
            job.intent = error.intent;
            await settleTransfer(job).catch(() => {});
          }
          refresh(
            job,
            job.upload
              ? { state: "processing", error: undefined }
              : { state: "failed", error: errorText(error) },
          );
        }
      }
      const pending = batch.filter((job) => job.state === "processing");
      const deadline = Date.now() + 90_000;
      while (pending.length && !controller.signal.aborted) {
        const query = new URLSearchParams();
        for (const item of pending) query.append("upload", item.upload!);
        try {
          const response = await fetch("/api/releases/" + id + "/gallery-uploads?" + query, {
            cache: "no-store",
            signal: controller.signal,
          });
          if (!response.ok) throw new Error("The image status could not be checked.");
          const { items } = (await response.json()) as { items: UploadStatus[] };
          for (const job of [...pending]) {
            const item = items.find((asset) => asset.id === job.upload);
            if (item?.state === "stored" || item?.state === "streaming" || item?.state === "ready")
              continue;
            pending.splice(pending.indexOf(job), 1);
            if (item?.state === "processed") {
              finished.set(job.id, { id: item.id, caption: item.caption });
              refresh(job, { state: "ready" });
            } else {
              refresh(job, {
                state: "failed",
                upload: undefined,
                error: item?.error || "Image processing did not finish. Try uploading it again.",
              });
            }
          }
        } catch {
          if (controller.signal.aborted) return;
        }
        if (Date.now() >= deadline) {
          for (const job of pending)
            refresh(job, {
              state: "failed",
              error: "Image processing is taking longer than expected. Retry to check its status.",
            });
          break;
        }
        if (pending.length) await new Promise((resolve) => setTimeout(resolve, 1800));
      }
      if (!controller.signal.aborted)
        onComplete(batch.flatMap((job) => finished.get(job.id) ?? []));
    } finally {
      running.current = false;
      if (!controller.signal.aborted) {
        setBusy(false);
        onBusy(false);
      }
    }
  }

  function select(files: FileList) {
    if (running.current || disabled) return;
    const valid: Job[] = [],
      failed: Job[] = [];
    for (const file of Array.from(files)) {
      const id = sequence.current++;
      const error =
        !file.size || file.size > imageLimit
          ? "Choose a nonempty image up to 12 MB."
          : file.type && !imageAccept.split(",").includes(file.type)
            ? "Choose a PNG, JPEG, or WebP image."
            : "";
      if (error) failed.push({ id, file, state: "failed", error });
      else valid.push({ id, file, state: "queued" });
    }
    const selected = valid.slice(0, slots);
    setNotice(
      valid.length > selected.length ? "Only " + slots + " more images fit in the gallery." : "",
    );
    if (failed.length)
      setJobs((previous) => [...previous.filter((job) => job.state === "failed"), ...failed]);
    void run(selected);
  }

  return (
    <div className="gallery-upload">
      <FileDrop
        accept={imageAccept}
        label="Choose gallery images"
        button="Choose images"
        multiple
        disabled={busy || disabled || slots === 0}
        hint={
          slots ? "or drop images here · " + slots + " slots available" : "Gallery limit reached"
        }
        onFiles={select}
      />
      {notice && (
        <p role="status" className="small">
          {notice}
        </p>
      )}
      {jobs.length > 0 && (
        <ul className="gallery-upload-jobs">
          {jobs.map((job) => (
            <li key={job.id}>
              <span>{job.file.name}</span>
              <span className={job.state === "failed" ? "form-error small" : "small"} role="status">
                {job.error ||
                  (job.state === "uploading"
                    ? "Uploading " + job.percent + "%"
                    : job.state === "processing"
                      ? "Checking image…"
                      : job.state === "ready"
                        ? "Added"
                        : "Waiting…")}
              </span>
              {job.state === "failed" && (
                <div className="row wrap">
                  {job.file.size > 0 &&
                    job.file.size <= imageLimit &&
                    (!job.file.type || imageAccept.split(",").includes(job.file.type)) && (
                      <button
                        type="button"
                        className="button quiet"
                        disabled={busy || disabled || slots === 0}
                        aria-label={"Retry " + job.file.name}
                        onClick={() => void run([{ ...job, state: "queued", error: undefined }])}
                      >
                        Retry
                      </button>
                    )}
                  <button
                    type="button"
                    className="button quiet"
                    aria-label={"Dismiss " + job.file.name}
                    onClick={() =>
                      setJobs((current) => current.filter((item) => item.id !== job.id))
                    }
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function GalleryFields({
  images,
  cover,
  disabled,
  onImages,
  onCover,
  onRemove,
}: {
  images: ListingImage[];
  cover: CoverDetails;
  disabled?: boolean;
  onImages: (images: ListingImage[]) => void;
  onCover: (cover: CoverDetails) => void;
  onRemove: (id: string) => void;
}) {
  function move(index: number, offset: number) {
    if (index + offset < 0 || index + offset >= images.length) return;
    const next = [...images];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    onImages(next);
  }
  return (
    <>
      {images.length > 0 && (
        <ol className="listing-gallery gallery-editor">
          {images.map((image, index) => (
            <li key={image.id}>
              <img src={"/api/media/" + image.id} alt="" loading="lazy" />
              <label className="gallery-caption">
                <span className="sr-only">Image {index + 1} description</span>
                <input
                  maxLength={150}
                  placeholder={screenshotLabel(image.caption, index) + " · optional description"}
                  disabled={disabled}
                  value={image.caption}
                  onChange={(event) => {
                    const caption = event.target.value;
                    onImages(
                      images.map((item) => (item.id === image.id ? { ...item, caption } : item)),
                    );
                  }}
                />
              </label>
              <div className="gallery-image-actions">
                <button
                  type="button"
                  className="button quiet"
                  disabled={disabled}
                  aria-disabled={index === 0}
                  aria-label={"Move image " + (index + 1) + " up"}
                  onClick={() => move(index, -1)}
                >
                  <span aria-hidden="true">↑</span>
                </button>
                <button
                  type="button"
                  className="button quiet"
                  disabled={disabled}
                  aria-disabled={index === images.length - 1}
                  aria-label={"Move image " + (index + 1) + " down"}
                  onClick={() => move(index, 1)}
                >
                  <span aria-hidden="true">↓</span>
                </button>
                <button
                  type="button"
                  className="button quiet"
                  disabled={disabled}
                  aria-label={"Remove image " + (index + 1)}
                  onClick={(event) => {
                    const neighbor = (
                      event.currentTarget.closest("li")?.nextElementSibling ??
                      event.currentTarget.closest("li")?.previousElementSibling
                    )?.querySelector<HTMLButtonElement>("button:last-child");
                    (
                      neighbor ??
                      event.currentTarget
                        .closest("section")
                        ?.querySelector<HTMLButtonElement>(".gallery-drop button")
                    )?.focus();
                    onRemove(image.id);
                  }}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {images.length > 0 && (
        <div className="three-fields">
          <label>
            Cover image
            <select
              disabled={disabled}
              value={cover.coverImageId ?? ""}
              onChange={(event) => onCover({ ...cover, coverImageId: event.target.value || null })}
            >
              <option value="">First image</option>
              {images.map((image, index) => (
                <option key={image.id} value={image.id}>
                  {screenshotLabel(image.caption, index)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Cover style
            <select
              disabled={disabled}
              value={cover.coverStyle}
              onChange={(event) =>
                onCover({ ...cover, coverStyle: event.target.value as CoverDetails["coverStyle"] })
              }
            >
              {Object.entries(coverStyles).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Background image
            <select
              disabled={disabled || cover.coverStyle === "inline"}
              value={cover.backgroundImageId ?? ""}
              onChange={(event) =>
                onCover({ ...cover, backgroundImageId: event.target.value || null })
              }
            >
              <option value="">Use cover image</option>
              {images.map((image, index) => (
                <option key={image.id} value={image.id}>
                  {screenshotLabel(image.caption, index)}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </>
  );
}
