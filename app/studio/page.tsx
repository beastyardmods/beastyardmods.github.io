import Link from "next/link";
import { activeProfile } from "@/lib/auth";
import { rows } from "@/lib/db";
import { signedIn } from "@/lib/page-auth";
import { categories, stateLabels } from "@/lib/model";
import { ActionForm } from "../ui/forms";
import { date, Empty, Heading, Section } from "../ui/present";
export const metadata = { title: "Creator studio" };

export default async function Studio() {
  const { session, profile } = await signedIn();
  if (!profile)
    return (
      <div className="narrow">
        <Heading
          title="Set up your creator profile"
          detail="Your handle appears in your profile and package links."
        />
        <div className="panel">
          <ActionForm action="profile-create" label="Save profile">
            <label>
              Display name
              <input
                name="name"
                defaultValue={session.user.name}
                minLength={2}
                maxLength={100}
                required
              />
            </label>
            <label>
              Public handle
              <input name="handle" minLength={3} maxLength={40} autoComplete="username" required />
            </label>
          </ActionForm>
        </div>
      </div>
    );
  if (!activeProfile(profile))
    return (
      <Empty title="Your creator access is restricted">
        <Link href="/appeals">Review moderation notices and appeals</Link>
      </Empty>
    );
  const [teams, releases] = await Promise.all([
    rows<{ id: string; name: string }>(
      "SELECT t.id,t.name FROM teams t JOIN team_members m ON m.team_id=t.id WHERE m.profile_id=$1 AND t.archived_at IS NULL ORDER BY t.personal DESC,t.name",
      [profile.id],
    ),
    rows<{
      id: string;
      slug: string;
      title: string;
      state: string;
      version: string | null;
      updated_at: Date;
      downloads: number;
    }>(
      "SELECT r.id,p.slug,r.data->>'title' AS title,r.state,r.version,r.updated_at,(SELECT count(*)::int FROM download_events e WHERE e.release_id=r.id) AS downloads FROM releases r JOIN packages p ON p.id=r.package_id JOIN team_members m ON m.team_id=p.team_id WHERE m.profile_id=$1 ORDER BY r.updated_at DESC LIMIT 100",
      [profile.id],
    ),
  ]);
  return (
    <>
      <Heading
        title="Creator studio"
        detail="Draft packages, manage releases, and track review decisions."
      >
        <Link href="/studio/teams">Manage teams</Link>
      </Heading>
      <div className="split">
        <div>
          <Section title="Your releases">
            {releases.length ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Package</th>
                      <th>Status</th>
                      <th>Updated</th>
                      <th>Downloads</th>
                    </tr>
                  </thead>
                  <tbody>
                    {releases.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <Link href={"/studio/releases/" + r.id}>{r.title || r.slug}</Link>
                          <br />
                          <span className="small">{r.version ?? "Version pending"}</span>
                        </td>
                        <td>{stateLabels[r.state]}</td>
                        <td>{date(r.updated_at)}</td>
                        <td>{r.downloads}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No releases yet">
                <p>Create a draft to begin preparing a release.</p>
              </Empty>
            )}
          </Section>
        </div>
        <div className="panel">
          <h2>New package</h2>
          <ActionForm action="draft" label="Create draft">
            <label>
              Owner
              <select name="team">
                {teams.map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Package title
              <input name="title" required minLength={2} maxLength={100} />
            </label>
            <label>
              Package URL name
              <input name="slug" required minLength={3} maxLength={40} placeholder="my-new-mod" />
            </label>
            <label>
              Category
              <select name="category">
                {Object.entries(categories).map(([key, value]) => (
                  <option key={key} value={key}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          </ActionForm>
        </div>
      </div>
    </>
  );
}
