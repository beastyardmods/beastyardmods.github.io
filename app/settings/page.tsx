import { one } from "@/lib/db";
import { UploadForm, AutoRefresh } from "../ui/draft";
import { signedIn } from "@/lib/page-auth";
import { ActionButton, ActionForm, SignOut } from "../ui/forms";
import { Heading, Section } from "../ui/present";
export default async function Settings() {
  const { session, profile } = await signedIn();
  const pending = profile
    ? await one<{ state: string; error: string | null }>(
        "SELECT state,error FROM uploads WHERE owner_id=$1 AND kind='avatar' ORDER BY created_at DESC LIMIT 1",
        [profile.id],
      )
    : null;
  return (
    <div className="reading">
      <Heading title="Account settings" detail={session.user.email} />
      <SignOut />
      {profile && (
        <Section title="Public profile">
          <div className="panel">
            <ActionForm action="profile-edit" label="Save profile">
              <label>
                Display name
                <input
                  name="name"
                  required
                  defaultValue={profile.name}
                  minLength={2}
                  maxLength={100}
                />
              </label>
              <label>
                About
                <textarea name="bio" defaultValue={profile.bio} maxLength={1200} rows={4} />
              </label>
              <label>
                Website
                <input
                  name="website"
                  type="url"
                  defaultValue={profile.website ?? ""}
                  maxLength={500}
                  placeholder="https://"
                />
              </label>
            </ActionForm>
          </div>
          <div className="panel">
            <h3>Avatar</h3>
            <AutoRefresh enabled={pending?.state === "stored"} />
            {profile.avatar_upload_id && (
              <img
                className="profile-avatar"
                src={"/api/avatars/" + profile.handle}
                alt="Your avatar"
                width={64}
                height={64}
              />
            )}
            {pending?.state === "stored" && <p className="muted">Your avatar is processing.</p>}
            {pending?.error && <p className="form-error">{pending.error}</p>}
            <UploadForm kind="avatar" />
            {profile.avatar_upload_id && (
              <ActionButton action="remove-avatar" label="Remove avatar" />
            )}
          </div>
        </Section>
      )}
      {profile && (
        <Section title="Search history">
          <ActionButton
            action="search-history"
            label="Clear history"
            success="Search history cleared."
          />
        </Section>
      )}
      <Section title="Delete account">
        <div className="panel">
          <p>
            This deletes your account and signs you out everywhere. Your published mods and any
            moderation records keep your name. If you own a shared team, hand it off or archive it
            first.
          </p>
          <ActionForm
            action="delete-account"
            label="Delete my account"
            variant="danger"
            confirm="Delete your BEASTYARD account?"
          >
            <label>
              Current password
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
            <label>
              Type DELETE to confirm
              <input name="confirm" required autoComplete="off" pattern="DELETE" />
            </label>
          </ActionForm>
        </div>
      </Section>
    </div>
  );
}
