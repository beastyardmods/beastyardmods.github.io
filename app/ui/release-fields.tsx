"use client";

import { type ReactNode, type Ref, useId, useState } from "react";
import semver from "semver";
import {
  dependency,
  dependencyText,
  filters,
  isBuildNumber,
  versionNeeded,
  type ReleaseData,
} from "@/lib/model";

type Expand = (name: string, label: string) => ReactNode;
const tri = [
  ["unknown", "Unknown"],
  ["yes", "Yes"],
  ["no", "No"],
] as const;

export function releaseFormData(entries: FormData) {
  const data: Record<string, unknown> = Object.fromEntries(entries);
  delete data.releaseVersion;
  for (const field of ["tags", "gameVersions", "incompatibleVersions"]) {
    data[field] = String(entries.get(field) ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  }
  data.platforms = entries.getAll("platforms");
  data.dependencies = dependencyLines(String(entries.get("dependencies") ?? ""));
  return data;
}

function dependencyLines(text: string) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const trimmed = line.replace(/\s+optional$/, ""),
        match = trimmed.match(/^(\S+)\s+(.+)$/);
      return { target: match?.[1] ?? trimmed, range: match?.[2] ?? "", optional: trimmed !== line };
    });
}

// Says back what each typed line means, so nobody has to know the range symbols.
function DependencyReadback({ text }: { text: string }) {
  const lines = dependencyLines(text);
  if (!lines.length) return null;
  return (
    <div className="small" aria-live="polite">
      <strong>What this means</strong>
      <ul>
        {lines.map((line, index) => {
          const valid = dependency.safeParse(line).success;
          return (
            <li key={index} className={valid ? undefined : "form-error"}>
              {line.target.replace(/^ts:/, "")}:{" "}
              {valid
                ? "version " +
                  versionNeeded(line.range) +
                  (line.optional ? ", optional" : ", required")
                : !line.range
                  ? "add a version after the name"
                  : !semver.validRange(line.range)
                    ? "that version can’t be read"
                    : "write the name as team/package or ts:Team/Package"}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function BuildsField({
  label,
  name,
  builds,
  placeholder,
}: {
  label: string;
  name: string;
  builds: string[];
  placeholder?: string;
}) {
  const [typed, setTyped] = useState(builds.join(", "));
  const errorId = useId();
  const odd = typed
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value && !isBuildNumber(value));
  return (
    <div>
      <label>
        {label}
        <input
          name={name}
          defaultValue={builds.join(", ")}
          placeholder={placeholder}
          // Stops the browser submitting the form; the message below says why.
          pattern="\s*(\d+(\.\d+)*)?(\s*,\s*(\d+(\.\d+)*)?)*\s*"
          title="Build numbers separated by commas, such as 1.27, 1.28"
          aria-invalid={odd.length > 0}
          aria-describedby={odd.length ? errorId : undefined}
          onInput={(event) => setTyped(event.currentTarget.value)}
        />
      </label>
      {odd.length > 0 && (
        <p id={errorId} className="form-error">
          Not a build number: {odd.join(", ")}. List each build, such as 1.27, 1.28.
        </p>
      )}
    </div>
  );
}

export function MapFields({
  prefix,
  data,
  expand,
  disabled,
}: {
  prefix: string;
  data: Pick<ReleaseData, "mapModes" | "playerCount" | "mapCredits">;
  expand: Expand;
  disabled?: boolean;
}) {
  const id = prefix + "-mapCredits";
  return (
    <fieldset className="form-stack" disabled={disabled}>
      <legend>Map details</legend>
      <div className="two-fields">
        <label>
          Supported modes
          <input name="mapModes" defaultValue={data.mapModes} maxLength={250} />
        </label>
        <label>
          Recommended player count
          <input name="playerCount" defaultValue={data.playerCount} maxLength={50} />
        </label>
      </div>
      <div className="expandable-field">
        <div className="row apart wrap">
          <label htmlFor={id}>Map credits</label>
          {expand("mapCredits", "Map credits")}
        </div>
        <textarea
          id={id}
          name="mapCredits"
          defaultValue={data.mapCredits}
          maxLength={1000}
          rows={3}
        />
      </div>
    </fieldset>
  );
}

export function CompatibilityFields({
  prefix,
  data,
  expand,
  disabled,
  dependencies,
  children,
}: {
  prefix: string;
  data: Omit<ReleaseData, "disclosure">;
  expand: Expand;
  disabled?: boolean;
  dependencies?: Ref<HTMLTextAreaElement>;
  children?: ReactNode;
}) {
  const [online, setOnline] = useState<string>(data.online);
  const [side, setSide] = useState<string>(data.side);
  const [allPlayers, setAllPlayers] = useState<string>(data.allPlayers);
  const [typed, setTyped] = useState(() => dependencyText(data.dependencies));
  return (
    <fieldset id={prefix + "-compatibility"} className="form-stack" disabled={disabled}>
      <legend>Compatibility and dependencies</legend>
      <div className="two-fields">
        <BuildsField
          label="Supported Gang Beasts builds"
          name="gameVersions"
          builds={data.gameVersions}
          placeholder="1.27, 1.28"
        />
        <BuildsField
          label="Incompatible Gang Beasts builds"
          name="incompatibleVersions"
          builds={data.incompatibleVersions}
        />
      </div>
      <div className="three-fields">
        <label>
          Mod loader
          <select name="loader" defaultValue={data.loader}>
            {filters.loaders.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          Other loader name
          <input name="otherLoader" defaultValue={data.otherLoader} maxLength={80} />
        </label>
        <label>
          Loader version or range
          <input name="loaderVersion" defaultValue={data.loaderVersion} maxLength={50} />
        </label>
      </div>
      <div className="three-fields">
        {(
          [
            ["cement", "Requires CementGB"],
            ["local", "Local games"],
          ] as const
        ).map(([name, label]) => (
          <label key={name}>
            {label}
            <select name={name} defaultValue={data[name]}>
              {tri.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label>
          Online multiplayer
          <select name="online" value={online} onChange={(event) => setOnline(event.target.value)}>
            {tri.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="online-option">
          Every player must install
          <select
            name="allPlayers"
            disabled={online === "no"}
            value={allPlayers}
            onChange={(event) => setAllPlayers(event.target.value)}
          >
            {tri.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="online-option">
          Install on
          <select
            name="side"
            disabled={online === "no"}
            value={side}
            onChange={(event) => setSide(event.target.value)}
          >
            <option value="unknown">Unknown</option>
            <option value="client">Client</option>
            <option value="host">Host</option>
            <option value="both">Both</option>
          </select>
        </label>
        {online === "no" && (
          <>
            <input type="hidden" name="allPlayers" value={allPlayers} />
            <input type="hidden" name="side" value={side} />
          </>
        )}
      </div>
      <div className="row wrap" role="group" aria-label="Supported platforms">
        {filters.platforms.map((platform) => (
          <label className="check" key={platform}>
            <input
              type="checkbox"
              name="platforms"
              value={platform}
              defaultChecked={data.platforms.some((selected) => selected === platform)}
            />
            {platform}
          </label>
        ))}
      </div>
      <div className="expandable-field">
        <div className="row apart wrap">
          <label htmlFor={prefix + "-dependencies"}>Dependencies</label>
          {expand("dependencies", "Dependencies")}
        </div>
        <textarea
          ref={dependencies}
          id={prefix + "-dependencies"}
          name="dependencies"
          rows={4}
          defaultValue={dependencyText(data.dependencies)}
          placeholder="ts:LavaGang/MelonLoader 0.7.1"
          onInput={(event) => setTyped(event.currentTarget.value)}
        />
      </div>
      <DependencyReadback text={typed} />
      <div className="dependency-help muted small">
        <p>
          One per line: the name, a space, then the version. Write <code>team/package</code> for
          mods on BEASTYARD and <code>ts:Team/Package</code> for Thunderstore.
        </p>
        <table>
          <thead>
            <tr>
              <th>To allow</th>
              <th>Type after the name</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Only 1.2.0</td>
              <td>
                <code>1.2.0</code>
              </td>
            </tr>
            <tr>
              <td>1.2.0 or anything newer</td>
              <td>
                <code>&gt;=1.2.0</code>
              </td>
            </tr>
            <tr>
              <td>1.2.0 or newer, but nothing from 2.0.0 up</td>
              <td>
                <code>&gt;=1.2.0 &lt;2.0.0</code>
              </td>
            </tr>
          </tbody>
        </table>
        <p>
          Add <code>optional</code> at the end if your mod works without it. The Thunderstore
          package download needs every required dependency to be a Thunderstore one with a single
          exact version.
        </p>
      </div>
      {children}
    </fieldset>
  );
}
