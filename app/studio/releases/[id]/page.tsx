import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { activeProfile, isStaff } from "@/lib/auth";
import { one, rows } from "@/lib/db";
import { draftArchive } from "@/lib/draft-archive";
import type { ListingEdit } from "@/lib/listing-edits";
import { listingEditLabels } from "@/lib/listing-fields";
import { releasePreview } from "@/lib/listing-preview";
import {
  categories,
  editorCookie,
  editorMode,
  releaseData,
  stateLabels,
  thunderstorePackageUrl,
  uuid,
} from "@/lib/model";
import { thunderstoreOptions } from "@/lib/package-formats";
import { creator } from "@/lib/page-auth";
import { canEdit, getRelease, isCurrentRelease } from "@/lib/releases";
import { ListingChanges } from "../../../ui/listing-changes";
import { ListingPreviewButton } from "../../../ui/listing-preview";
import { ActionButton, ActionForm, Gallery } from "../../../ui/forms";
import {
  ArchiveWorkspace,
  AutoRefresh,
  DraftEditor,
  DraftIconUpload,
  DraftZipUpload,
} from "../../../ui/draft";
import { bytes, date, Heading, Markdown, Section } from "../../../ui/present";

export default async function StudioRelease({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ listingEdit?: string | string[] }>;
}) {
  const [profile, { id }, query] = await Promise.all([creator(), params, searchParams]);
  if (!uuid.safeParse(id).success) notFound();
  const r = await getRelease(id);
  if (!r) notFound();
  const membership = await one<{ role: string }>(
    "SELECT role FROM team_members WHERE team_id=$1 AND profile_id=$2",
    [r.team_id, profile.id],
  );
  const staff = isStaff(profile) && activeProfile(profile);
  if (!membership && !staff) notFound();
  const data = releaseData.parse(r.data);
  const mode = editorMode((await cookies()).get(editorCookie)?.value);
  const [artwork, iconUpload] = await Promise.all([
    rows<{ id: string; caption: string; state: string; error: string | null }>(
      "SELECT id,caption,state,error FROM uploads WHERE release_id=$1 AND kind='image' AND listing_status IS NULL ORDER BY gallery_position NULLS LAST,created_at,id",
      [id],
    ),
    one<{ state: string; error: string | null }>(
      "SELECT state,error FROM uploads WHERE release_id=$1 AND kind='icon' AND listing_status IS NULL AND state IN ('stored','processed','failed') ORDER BY created_at DESC,id DESC LIMIT 1",
      [id],
    ),
  ]);
  const edit = Boolean(
    membership &&
    activeProfile(profile) &&
    canEdit(r.state) &&
    !r.hidden_at &&
    !r.deprecated_at &&
    !r.archived_at,
  );
  const editId = uuid.safeParse(query.listingEdit);
  const [canEditListing, latestListingEdit, selectedListingEdit] = await Promise.all([
    membership && activeProfile(profile) ? isCurrentRelease(r) : false,
    membership
      ? one<ListingEdit>(
          "SELECT * FROM listing_edits WHERE release_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1",
          [id],
        )
      : undefined,
    membership && editId.success
      ? one<ListingEdit>("SELECT * FROM listing_edits WHERE release_id=$1 AND id=$2", [
          id,
          editId.data,
        ])
      : undefined,
  ]);
  const listingEdit = selectedListingEdit ?? latestListingEdit;
  const preview = edit
    ? null
    : await releasePreview(
        r,
        selectedListingEdit ?? (listingEdit?.state === "pending" ? listingEdit : undefined),
      );
  const href = "/mods/" + r.namespace + "/" + r.slug;
  const archive = edit ? await draftArchive(r) : null;
  const external =
    r.validation?.externalDependency &&
    thunderstorePackageUrl(r.validation.externalDependency.target);
  const { issues } = thunderstoreOptions(
    data,
    r.version,
    Boolean(r.package_icon_key),
    r.validation?.rootConflicts ?? r.archive_inspection?.rootConflicts ?? [],
  );
  return (
    <>
      <p>
        <Link href={membership ? "/studio" : "/moderation"}>
          {membership ? "Creator studio" : "Moderation queue"}
        </Link>
      </p>
      <Heading
        title={data.title || r.slug}
        kicker={categories[r.category]}
        detail={stateLabels[r.state] + " · " + (r.version ? "v" + r.version : "Version pending")}
      >
        {preview && (
          <div className="row wrap">
            {r.state === "published" && !r.hidden_at && (
              <Link className="button quiet" href={href}>
                Open public listing
              </Link>
            )}
            <ListingPreviewButton listing={preview} />
          </div>
        )}
      </Heading>
      <AutoRefresh
        enabled={
          ["submitted", "validating", "approved"].includes(r.state) ||
          artwork.some((a) => a.state === "stored") ||
          iconUpload?.state === "stored"
        }
      />
      {r.review_note && (
        <div className="panel">
          <h2>Review note</h2>
          <p>{r.review_note}</p>
        </div>
      )}
      {r.validation && (
        <div className="panel">
          <h2>Automated validation</h2>
          <p className="muted">
            {r.validation.engine ?? "Archive validator"} · {date(r.validation.scannedAt)}
          </p>
          {r.validation.errors?.length ? (
            <ul className="form-error">
              {r.validation.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          ) : (
            <p>No blocking validation errors.</p>
          )}
          {r.validation.warnings?.length ? (
            <ul>
              {r.validation.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          {external && (
            <p>
              <a href={external}>View package on Thunderstore</a>
            </p>
          )}
          {r.manifest && (
            <details>
              <summary>Parsed manifest</summary>
              <pre>{JSON.stringify(r.manifest, null, 2)}</pre>
            </details>
          )}
        </div>
      )}
      <ArchiveWorkspace id={id} initial={archive} editable={edit}>
        <div className="split section">
          <div>
            {edit ? (
              <DraftEditor
                id={r.id}
                version={r.version}
                revision={r.revision}
                data={data}
                category={r.category}
                author={r.author}
                iconSrc={
                  r.package_icon_key ? "/api/release-icons/" + id + "?preview=selected" : null
                }
                artwork={artwork}
                initialMode={mode}
              />
            ) : (
              <div className="panel listing-preview">
                <h2>Listing details</h2>
                <p>{data.summary || "No summary supplied."}</p>
                <Markdown>{data.description}</Markdown>
                <h3>Installation</h3>
                <Markdown>{data.installation}</Markdown>
                <h3>Changes</h3>
                <Markdown>{data.changelog}</Markdown>
                <h3>Known limitations</h3>
                <Markdown>{data.limitations}</Markdown>
              </div>
            )}
            {(canEditListing || listingEdit) && (
              <div className="panel" id="listing-edits">
                <h2>Listing edits</h2>
                {listingEdit && (
                  <>
                    <p>
                      {listingEdit.id === latestListingEdit?.id ? "Latest edit" : "Earlier edit"} ·{" "}
                      {listingEditLabels[listingEdit.state]}
                    </p>
                    {listingEdit.reason && <p>{listingEdit.reason}</p>}
                    <details>
                      <summary>View submitted changes</summary>
                      <ListingChanges
                        before={listingEdit.before_data}
                        proposed={listingEdit.proposed_data}
                      />
                    </details>
                    {listingEdit.id !== latestListingEdit?.id && (
                      <p>
                        <Link href={"/studio/releases/" + id + "#listing-edits"}>
                          View latest edit
                        </Link>
                      </p>
                    )}
                  </>
                )}
                {canEditListing &&
                  (latestListingEdit?.state === "pending" ? (
                    <ActionButton
                      action="listing-edit-withdraw"
                      fields={{ id: latestListingEdit.id }}
                      label="Withdraw edit"
                      variant="quiet"
                    />
                  ) : (
                    <Link
                      className="button quiet"
                      href={"/studio/releases/" + id + "/edit-listing"}
                    >
                      Edit listing
                    </Link>
                  ))}
              </div>
            )}
            {membership &&
              r.state === "published" &&
              !r.deprecated_at &&
              !r.hidden_at &&
              !r.archived_at &&
              activeProfile(profile) && (
                <Section title="Next release">
                  <ActionButton
                    action="new-version"
                    fields={{ id }}
                    label="Start a new version"
                    variant="primary"
                  />
                </Section>
              )}
          </div>
          <aside className="stack">
            {r.category !== "modpack" && (
              <div id="package-file" className="panel">
                <h2>Mod ZIP</h2>
                <p className="muted">
                  {r.object_key
                    ? (r.zip_format === "thunderstore" ? "Thunderstore ZIP" : "ZIP received") +
                      " · " +
                      bytes(r.byte_size)
                    : "Upload your mod files in a ZIP. Keep the folder structure players need to install it."}
                </p>
                {edit && <DraftZipUpload id={r.id} />}
                {staff && r.state === "review" && r.object_key && (
                  <a href={"/api/review-files/" + r.id} className="button quiet">
                    Download scanned file for review
                  </a>
                )}
              </div>
            )}
            {r.category !== "modpack" && (
              <div className="panel studio-icon-panel">
                <h2>Package icon</h2>
                {r.package_icon_key && (
                  <img
                    key={r.package_icon_key}
                    className="studio-icon"
                    src={"/api/release-icons/" + r.id + "?preview=selected"}
                    alt="Selected package icon"
                  />
                )}
                {edit && (
                  <>
                    <p className="muted small">
                      Optional on BEASTYARD. Required for the Thunderstore download.
                    </p>
                    <DraftIconUpload id={r.id} />
                    {iconUpload?.state === "stored" && (
                      <p role="status">Processing package icon…</p>
                    )}
                    {iconUpload?.state === "failed" && (
                      <p className="form-error" role="alert">
                        {iconUpload.error}
                      </p>
                    )}
                    {(r.package_icon_key || iconUpload?.state === "stored") && (
                      <ActionButton
                        action="remove-package-icon"
                        fields={{ id }}
                        label="Remove package icon"
                        variant="quiet"
                      />
                    )}
                  </>
                )}
              </div>
            )}
            {edit && r.category !== "modpack" && (
              <div className="panel">
                <h2>Thunderstore download</h2>
                {issues.length ? (
                  <ul>
                    {issues.map((issue) => (
                      <li key={issue}>{issue}</li>
                    ))}
                  </ul>
                ) : null}
                {!r.object_key || r.archive_inspection?.status === "failed" ? (
                  <p>Upload a valid mod ZIP.</p>
                ) : r.archive_inspection?.status === "processing" ? (
                  <p>Checking the ZIP layout…</p>
                ) : !issues.length ? (
                  <p>Will be available after approval.</p>
                ) : null}
              </div>
            )}
            {!edit && (
              <div className="panel">
                <h2>Gallery</h2>
                <Gallery items={artwork.filter((a) => a.state === "processed")} />
                {artwork
                  .filter((a) => ["stored", "failed"].includes(a.state))
                  .map((a) => (
                    <p key={a.id} className={a.error ? "form-error" : "muted"}>
                      {a.caption || "Image"} · {a.error ?? "Processing"}
                    </p>
                  ))}
              </div>
            )}
            {staff && !membership && r.state === "review" && (
              <div className="panel">
                <h2>Review decision</h2>
                <ActionForm action="decision" fields={{ id }} label="Record decision">
                  <label>
                    Decision
                    <select name="decision">
                      <option value="approve">Approve for publication</option>
                      <option value="changes">Request changes</option>
                      <option value="reject">Reject</option>
                    </select>
                  </label>
                  <label>
                    Reason
                    <textarea name="reason" required minLength={5} maxLength={8000} rows={4} />
                  </label>
                </ActionForm>
              </div>
            )}
            {(r.state === "published" || r.state === "approved") && (staff || membership) && (
              <div className="panel">
                <h2>{staff && !membership ? "Take down release" : "Withdraw release"}</h2>
                <ActionForm
                  action="withdraw"
                  variant="danger"
                  fields={{ id, staff: staff && !membership }}
                  label={staff && !membership ? "Take down" : "Withdraw"}
                  confirm="Make this release unavailable?"
                >
                  <label>
                    Reason
                    <textarea name="reason" required minLength={5} maxLength={8000} rows={3} />
                  </label>
                </ActionForm>
              </div>
            )}
            {membership?.role === "owner" && !r.archived_at && !r.hidden_at && (
              <div className="panel">
                <h2>Package maintenance</h2>
                <ActionForm
                  action="package-action"
                  fields={{ id: r.package_id, action: r.deprecated_at ? "maintain" : "deprecate" }}
                  label={r.deprecated_at ? "Mark maintained" : "Deprecate package"}
                  variant="quiet"
                >
                  <label>
                    Reason
                    <textarea name="reason" minLength={5} maxLength={8000} required rows={3} />
                  </label>
                </ActionForm>
              </div>
            )}
          </aside>
        </div>
      </ArchiveWorkspace>
    </>
  );
}
