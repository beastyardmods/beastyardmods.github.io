"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  galleryArtwork,
  screenshotLabel,
  type CoverDetails,
  type ListingImage,
} from "@/lib/listing-fields";
import {
  appearanceLabels,
  appearanceThemes,
  normalizeColor,
  releasePalette,
  type AppearanceField,
  type AppearanceTheme,
  type ReleaseAppearance,
} from "@/lib/release-appearance";
import { AppDialog } from "./overlays";

type Artwork = { src: string; label: string };
type ColorTarget = { field: AppearanceField; theme?: AppearanceTheme };
type ScreenPicker = new () => {
  open: (options: { signal: AbortSignal }) => Promise<{ sRGBHex: string }>;
};
const fields = Object.keys(appearanceLabels) as AppearanceField[];
const themeLabels = { dark: "Dark", light: "Light" } as const;

function colorLabel({ field, theme }: ColorTarget) {
  return appearanceLabels[field] + (theme ? " (" + theme + " mode)" : "");
}

export function checkAppearanceFields(form: HTMLFormElement) {
  return (
    form.querySelector<HTMLInputElement>("[data-appearance-hex]:invalid")?.reportValidity() ?? true
  );
}

function screenPicker() {
  const browser = window as Window & { EyeDropper?: ScreenPicker };
  return browser.isSecureContext ? browser.EyeDropper : undefined;
}

export function AppearanceEditor({
  value,
  onChange,
  images,
  coverDetails,
  iconSrc,
  disabled,
}: {
  value: ReleaseAppearance;
  onChange: (value: ReleaseAppearance) => void;
  images: ListingImage[];
  coverDetails: CoverDetails;
  iconSrc?: string | null;
  disabled?: boolean;
}) {
  const id = useId();
  const [raw, setRaw] = useState<Partial<Record<AppearanceField, string>>>({});
  const [editing, setEditing] = useState<Partial<Record<AppearanceField, AppearanceTheme>>>({});
  const inputs = useRef<Partial<Record<AppearanceField, HTMLInputElement | null>>>({});
  const [sampling, setSampling] = useState<ColorTarget | null>(null);
  const [screenAvailable, setScreenAvailable] = useState(false);
  const [screenBusy, setScreenBusy] = useState(false);
  const [screenError, setScreenError] = useState("");
  const [sample, setSample] = useState<{ target: ColorTarget; color: string } | null>(null);
  const screenRequest = useRef<AbortController>(null);
  const { cover, background } = galleryArtwork(images, coverDetails);
  const artwork = images.map((image, index) => ({
    src: "/api/media/" + image.id,
    label:
      (image.id === cover?.id ? "Cover · " : image.id === background?.id ? "Background · " : "") +
      screenshotLabel(image.caption, index),
  }));
  if (iconSrc) artwork.push({ src: iconSrc, label: "Package icon" });
  const palettes = {
    dark: releasePalette(value, "dark", Boolean(background)),
    light: releasePalette(value, "light", Boolean(background)),
  };
  const shared = value.dark
    ? releasePalette({ ...value, dark: undefined }, "dark", Boolean(background))
    : palettes.dark;

  useEffect(() => {
    setScreenAvailable(Boolean(screenPicker()));
    return () => screenRequest.current?.abort();
  }, []);

  function selectTheme(field: AppearanceField, theme?: AppearanceTheme) {
    setEditing((current) => ({ ...current, [field]: theme }));
    setRaw((current) => ({ ...current, [field]: undefined }));
    inputs.current[field]?.focus();
  }

  function update({ field, theme }: ColorTarget, color: string | null) {
    if (editing[field] === theme) setRaw((current) => ({ ...current, [field]: undefined }));
    if (!theme) {
      onChange({ ...value, [field]: color });
      return;
    }
    const overrides = { ...value[theme] };
    if (color) overrides[field] = color;
    else delete overrides[field];
    const next = { ...value, [theme]: overrides };
    if (!Object.keys(overrides).length) delete next[theme];
    onChange(next);
  }

  async function pickScreen(target: ColorTarget) {
    const Picker = screenPicker();
    if (!Picker || screenRequest.current) return;
    const controller = new AbortController();
    screenRequest.current = controller;
    setScreenBusy(true);
    setScreenError("");
    setSample(null);
    try {
      const { sRGBHex } = await new Picker().open({ signal: controller.signal });
      const color = normalizeColor(sRGBHex);
      if (color && !controller.signal.aborted) setSample({ target, color });
    } catch (error) {
      if (!controller.signal.aborted && !(error instanceof Error && error.name === "AbortError"))
        setScreenError("Screen sampling is unavailable right now.");
    } finally {
      screenRequest.current = null;
      if (!controller.signal.aborted) setScreenBusy(false);
    }
  }

  return (
    <fieldset id="release-appearance" className="form-stack" disabled={disabled}>
      <legend>Appearance</legend>
      {fields.map((field) => {
        const theme = editing[field];
        const target = { field, theme };
        const label = colorLabel(target);
        const selected = theme ? value[theme]?.[field] : value[field];
        const key = field === "tint" ? "panel" : field;
        const invalid = raw[field] !== undefined;
        const resetLabel = theme ? "Use shared color" : "Reset";
        return (
          <div key={field} className="appearance-field">
            <label className="appearance-hex">
              {label}
              <input
                ref={(input) => {
                  inputs.current[field] = input;
                }}
                data-appearance-hex
                autoComplete="off"
                spellCheck={false}
                maxLength={7}
                placeholder={theme ? (value[field] ?? "Shared default") : "Default"}
                pattern="#?[0-9A-Fa-f]{6}"
                title="Enter a six-digit hex color, such as #c26b49."
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? id + field : undefined}
                value={raw[field] ?? selected ?? ""}
                onChange={(event) => {
                  const input = event.target.value;
                  const color = normalizeColor(input);
                  if (color || !input) update(target, color);
                  else setRaw((current) => ({ ...current, [field]: input }));
                }}
              />
            </label>
            <input
              className="appearance-color"
              type="color"
              aria-label={"Choose " + label + " color"}
              value={selected ?? (theme ? palettes[theme] : shared)[key]}
              onChange={(event) => update(target, event.target.value)}
            />
            <div className="row wrap appearance-actions">
              <button
                type="button"
                className="button quiet"
                aria-label={"Pick " + label + " from artwork"}
                disabled={!artwork.length || screenBusy}
                onClick={() => setSampling(target)}
              >
                Pick from artwork
              </button>
              {screenAvailable && (
                <button
                  type="button"
                  className="button quiet"
                  aria-label={"Pick " + label + " from screen"}
                  disabled={screenBusy}
                  onClick={() => void pickScreen(target)}
                >
                  Pick from screen
                </button>
              )}
              <button
                type="button"
                className="button quiet"
                aria-label={theme ? resetLabel + " for " + label : "Reset " + label}
                disabled={(!selected && !invalid) || screenBusy}
                onClick={() => update(target, null)}
              >
                {resetLabel}
              </button>
            </div>
            {invalid && (
              <p className="form-error small appearance-message" id={id + field}>
                Use a six-digit hex color.
              </p>
            )}
            <div className="small appearance-shades">
              {appearanceThemes.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="appearance-mode"
                  aria-pressed={mode === theme}
                  aria-label={"Edit " + mode + " mode " + appearanceLabels[field].toLowerCase()}
                  aria-describedby={id + field + mode}
                  onClick={() => selectTheme(field, mode)}
                >
                  <span
                    className="appearance-swatch"
                    style={{ backgroundColor: palettes[mode][key] }}
                    aria-hidden="true"
                  />
                  {themeLabels[mode]} <code id={id + field + mode}>{palettes[mode][key]}</code>
                </button>
              ))}
              {theme && (
                <button
                  type="button"
                  className="appearance-mode"
                  aria-label={"Edit shared " + appearanceLabels[field].toLowerCase()}
                  onClick={() => selectTheme(field)}
                >
                  Edit shared color
                </button>
              )}
            </div>
          </div>
        );
      })}
      {screenError && (
        <p className="form-error" role="alert">
          {screenError}
        </p>
      )}
      {sample && (
        <div className="row wrap">
          <span>
            Sampled {colorLabel(sample.target)} <code>{sample.color}</code>
          </span>
          <button
            className="button quiet"
            type="button"
            onClick={() => {
              update(sample.target, sample.color);
              setSample(null);
            }}
          >
            Use color
          </button>
          <button className="button quiet" type="button" onClick={() => setSample(null)}>
            Cancel
          </button>
        </div>
      )}
      {sampling && (
        <ArtworkPicker
          label={colorLabel(sampling)}
          artwork={artwork}
          initial={cover ? "/api/media/" + cover.id : undefined}
          onClose={() => setSampling(null)}
          onApply={(color) => {
            update(sampling, color);
            setSampling(null);
          }}
        />
      )}
    </fieldset>
  );
}

type Pixel = { x: number; y: number; color: string | null };
function ArtworkPicker({
  label,
  artwork,
  initial,
  onClose,
  onApply,
}: {
  label: string;
  artwork: Artwork[];
  initial?: string;
  onClose: () => void;
  onApply: (color: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const title = useId();
  const hint = useId();
  const [source, setSource] = useState(initial ?? artwork[0]?.src);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [sample, setSample] = useState<Pixel | null>(null);
  const [error, setError] = useState("");

  function samplePixel(x: number, y: number) {
    const ctx = canvas.current?.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    const px = Math.max(0, Math.min(ctx.canvas.width - 1, x)),
      py = Math.max(0, Math.min(ctx.canvas.height - 1, y));
    const [r, g, b, a] = ctx.getImageData(px, py, 1, 1).data;
    setSample({
      x: px,
      y: py,
      color: a
        ? "#" + [r, g, b].map((value) => value.toString(16).padStart(2, "0")).join("")
        : null,
    });
  }

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    setSize(null);
    setSample(null);
    setError("");
    if (!source) return;
    const image = new Image();
    image.onload = () => {
      const node = canvas.current;
      if (!node) return;
      const ctx = node.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        setError("This browser could not open the artwork sampler.");
        return;
      }
      node.width = image.naturalWidth;
      node.height = image.naturalHeight;
      try {
        ctx.drawImage(image, 0, 0);
        samplePixel(Math.floor(node.width / 2), Math.floor(node.height / 2));
        setSize({ width: node.width, height: node.height });
      } catch {
        setError("This image could not be sampled.");
      }
    };
    image.onerror = () => setError("This image could not be loaded.");
    image.src = source;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [source]);

  function apply() {
    if (!sample?.color) return;
    dialog.current?.close();
    onApply(sample.color);
  }

  return (
    <AppDialog
      ref={dialog}
      className="lightbox appearance-picker"
      aria-labelledby={title}
      onClose={onClose}
    >
      <h2 id={title}>Pick {label} from artwork</h2>
      <label>
        Artwork
        <select
          value={source ?? ""}
          onChange={(event) => {
            setSample(null);
            setSize(null);
            setSource(event.target.value);
          }}
        >
          {artwork.map((item) => (
            <option key={item.src} value={item.src}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <p className="small" id={hint}>
        Click or tap a pixel. Use the arrow keys to move, then Enter to apply.
      </p>
      <div className="appearance-canvas">
        <canvas
          ref={canvas}
          hidden={!size}
          tabIndex={0}
          aria-label="Artwork pixels"
          aria-describedby={hint}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            samplePixel(
              Math.floor(((event.clientX - rect.left) / rect.width) * event.currentTarget.width),
              Math.floor(((event.clientY - rect.top) / rect.height) * event.currentTarget.height),
            );
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              apply();
              return;
            }
            if (!sample || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key))
              return;
            event.preventDefault();
            const step = event.shiftKey ? 10 : 1;
            samplePixel(
              sample.x +
                (event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0),
              sample.y + (event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0),
            );
          }}
        />
        {size && sample && (
          <span
            className="appearance-crosshair"
            aria-hidden="true"
            style={{
              left: ((sample.x + 0.5) / size.width) * 100 + "%",
              top: ((sample.y + 0.5) / size.height) * 100 + "%",
            }}
          />
        )}
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="row wrap">
        <span role="status">
          {sample?.color ? (
            <>
              <span
                className="appearance-swatch"
                style={{ backgroundColor: sample.color }}
                aria-hidden="true"
              />{" "}
              <code>{sample.color}</code>
            </>
          ) : sample ? (
            "Transparent pixel"
          ) : error ? (
            ""
          ) : (
            "Loading artwork…"
          )}
        </span>
        <button type="button" className="button primary" disabled={!sample?.color} onClick={apply}>
          Use color
        </button>
        <button type="button" className="button quiet" onClick={() => dialog.current?.close()}>
          Cancel
        </button>
      </div>
    </AppDialog>
  );
}
