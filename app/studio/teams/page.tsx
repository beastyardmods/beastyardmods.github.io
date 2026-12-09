import Link from "next/link";
import { rows } from "@/lib/db";
import { creator } from "@/lib/page-auth";
import { ActionButton, ActionForm } from "../../ui/forms";
import { Empty, Heading, Section } from "../../ui/present";
export default async function Teams() {
  const profile = await creator();
  const [teams, invites] = await Promise.all([
    rows<{
      id: string;
      slug: string;
      name: string;
      role: string;
      archived_at: Date | null;
      members: { handle: string; name: string; role: string }[];
    }>(
      "SELECT t.*,m.role,(SELECT jsonb_agg(jsonb_build_object('handle',p.handle,'name',p.name,'role',tm.role) ORDER BY tm.role DESC,p.handle) FROM team_members tm JOIN profiles p ON p.id=tm.profile_id WHERE tm.team_id=t.id) AS members FROM teams t JOIN team_members m ON m.team_id=t.id WHERE m.profile_id=$1 AND NOT t.personal ORDER BY t.name",
      [profile.id],
    ),
    rows<{ id: string; name: string }>(
      "SELECT t.id,t.name FROM team_invites i JOIN teams t ON t.id=i.team_id WHERE i.profile_id=$1 AND t.archived_at IS NULL",
      [profile.id],
    ),
  ]);
  return (
    <>
      <Heading title="Creator teams">
        <Link href="/studio">Creator studio</Link>
      </Heading>
      <div className="split">
        <div>
          {invites.length > 0 && (
            <Section title="Invitations">
              {invites.map((t) => (
                <div className="panel" key={t.id}>
                  <h3>{t.name}</h3>
                  <div className="row wrap">
                    <ActionButton
                      action="team-action"
                      fields={{ id: t.id, action: "accept" }}
                      label="Accept"
                    />
                    <ActionButton
                      action="team-action"
                      fields={{ id: t.id, action: "decline" }}
                      label="Decline"
                    />
                  </div>
                </div>
              ))}
            </Section>
          )}
          <Section title="Your teams">
            {teams.length ? (
              teams.map((t) => (
                <div className="panel" key={t.id}>
                  <h3>
                    <Link href={"/teams/" + t.slug}>{t.name}</Link>
                  </h3>
                  {t.archived_at && <p className="muted">Archived</p>}
                  <ul>
                    {t.members.map((m) => (
                      <li key={m.handle}>
                        {m.name} · {m.role}
                      </li>
                    ))}
                  </ul>
                  {t.role === "owner" && !t.archived_at && (
                    <>
                      <ActionForm
                        action="team-action"
                        fields={{ id: t.id }}
                        label="Apply membership change"
                        variant="quiet"
                      >
                        <div className="two-fields">
                          <label>
                            Action
                            <select name="action">
                              <option value="invite">Invite collaborator</option>
                              <option value="remove">Remove collaborator or invitation</option>
                              <option value="transfer">Transfer ownership</option>
                            </select>
                          </label>
                          <label>
                            Profile handle
                            <input name="handle" required maxLength={40} />
                          </label>
                        </div>
                      </ActionForm>
                      <ActionButton
                        action="team-action"
                        fields={{ id: t.id, action: "archive" }}
                        label="Archive team"
                        variant="danger"
                        confirm="Archive this team and withdraw its unpublished releases?"
                      />
                    </>
                  )}
                </div>
              ))
            ) : (
              <Empty title="No shared teams" />
            )}
          </Section>
        </div>
        <div className="panel">
          <h2>Create a team</h2>
          <ActionForm action="team-create" label="Create team" reset>
            <label>
              Team name
              <input name="name" minLength={2} maxLength={100} required />
            </label>
            <label>
              Team URL name
              <input name="slug" minLength={3} maxLength={40} required />
            </label>
            <label>
              About
              <textarea name="bio" maxLength={1200} rows={3} />
            </label>
          </ActionForm>
        </div>
      </div>
    </>
  );
}
