import { auth, type Profile } from "./auth";
import { one, rows, tx } from "./db";
import { invariant, required } from "./errors";
import {
  assertActiveActor,
  audit,
  notify,
  refreshCatalog,
  requireTeam,
  supersedeListingEdits,
} from "./releases";

export async function createProfile(userId: string, handle: string, name: string) {
  return tx(async (conn) => {
    const user = await one(
      'SELECT 1 FROM "user" WHERE id=$1 AND email_verified FOR SHARE',
      [userId],
      conn,
    );
    invariant(user, "Verify your email before making a profile.", 403);
    const profile = required(
      await one<{ id: string }>(
        "INSERT INTO profiles(user_id,handle,name) VALUES($1,$2,$3) RETURNING id",
        [userId, handle, name],
        conn,
      ),
    );
    const team = required(
      await one<{ id: string }>(
        "INSERT INTO teams(slug,name,personal) VALUES($1,$2,true) RETURNING id",
        [handle, name],
        conn,
      ),
    );
    await conn.query("INSERT INTO team_members(team_id,profile_id,role) VALUES($1,$2,'owner')", [
      team.id,
      profile.id,
    ]);
  });
}

export async function editProfile(
  profile: Profile,
  data: { name: string; bio: string; website: string },
) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    await conn.query("UPDATE profiles SET name=$2,bio=$3,website=nullif($4,'') WHERE id=$1", [
      profile.id,
      data.name,
      data.bio,
      data.website,
    ]);
    const team = await one<{ id: string }>(
      "UPDATE teams SET name=$2 WHERE slug=$1 AND personal RETURNING id",
      [profile.handle, data.name],
      conn,
    );
    if (team)
      for (const item of await rows<{ id: string }>(
        "SELECT id FROM packages WHERE team_id=$1",
        [team.id],
        conn,
      ))
        await refreshCatalog(conn, item.id);
  });
}

export async function createTeam(profile: Profile, slug: string, name: string, bio: string) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const team = required(
      await one<{ id: string }>(
        "INSERT INTO teams(slug,name,bio) VALUES($1,$2,$3) RETURNING id",
        [slug, name, bio],
        conn,
      ),
    );
    await conn.query("INSERT INTO team_members(team_id,profile_id,role) VALUES($1,$2,'owner')", [
      team.id,
      profile.id,
    ]);
  });
}

export async function teamAction(profile: Profile, teamId: string, action: string, handle: string) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const team = required(
      await one<{
        id: string;
        name: string;
        slug: string;
        personal: boolean;
        archived_at: Date | null;
      }>("SELECT * FROM teams WHERE id=$1 FOR UPDATE", [teamId], conn),
    );
    invariant(!team.personal && !team.archived_at, "This team cannot be changed.");
    if (action === "accept" || action === "decline") {
      invariant(
        (
          await conn.query("DELETE FROM team_invites WHERE team_id=$1 AND profile_id=$2", [
            teamId,
            profile.id,
          ])
        ).rowCount,
        "This invitation has expired.",
        404,
      );
      if (action === "accept")
        await conn.query(
          "INSERT INTO team_members(team_id,profile_id,role) VALUES($1,$2,'collaborator') ON CONFLICT DO NOTHING",
          [teamId, profile.id],
        );
      return;
    }
    await requireTeam(profile, teamId, conn, "owner");
    if (action === "archive") {
      await conn.query("UPDATE teams SET archived_at=now() WHERE id=$1", [teamId]);
      await conn.query("DELETE FROM team_invites WHERE team_id=$1", [teamId]);
      await conn.query(
        "UPDATE releases SET state='withdrawn',revision=revision+1,updated_at=now() WHERE package_id IN (SELECT id FROM packages WHERE team_id=$1) AND state NOT IN ('published','withdrawn','takedown')",
        [teamId],
      );
      for (const item of await rows<{ id: string }>(
        "SELECT id FROM packages WHERE team_id=$1",
        [teamId],
        conn,
      ))
        await supersedeListingEdits(conn, item.id);
      await audit(conn, profile.id, "team_archived", "team", teamId, "Owner archived the team.");
      return;
    }
    const target = required(
      await one<{ id: string }>(
        "SELECT id FROM profiles WHERE handle=$1 AND deleted_at IS NULL",
        [handle],
        conn,
      ),
      "That profile could not be found.",
    );
    invariant(target.id !== profile.id, "Choose another profile.", 400);
    if (action === "invite") {
      invariant(
        !(await one(
          "SELECT 1 FROM team_members WHERE team_id=$1 AND profile_id=$2",
          [teamId, target.id],
          conn,
        )),
        "This person already belongs to the team.",
      );
      const invite = await conn.query(
        "INSERT INTO team_invites(team_id,profile_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
        [teamId, target.id],
      );
      if (invite.rowCount)
        await notify(
          conn,
          target.id,
          "invite:" + teamId + ":" + Date.now(),
          "Invitation to " + team.name,
          "/studio/teams",
        );
    } else if (action === "remove") {
      await conn.query(
        "DELETE FROM team_members WHERE team_id=$1 AND profile_id=$2 AND role='collaborator'",
        [teamId, target.id],
      );
      await conn.query("DELETE FROM team_invites WHERE team_id=$1 AND profile_id=$2", [
        teamId,
        target.id,
      ]);
    } else if (action === "transfer") {
      invariant(
        (
          await conn.query(
            "UPDATE team_members SET role='owner' WHERE team_id=$1 AND profile_id=$2 AND role='collaborator'",
            [teamId, target.id],
          )
        ).rowCount,
        "Invite the new owner and have them accept first.",
      );
      await conn.query(
        "UPDATE team_members SET role='collaborator' WHERE team_id=$1 AND profile_id=$2",
        [teamId, profile.id],
      );
      await audit(
        conn,
        profile.id,
        "team_transferred",
        "team",
        teamId,
        "Owner transferred the team.",
        { newOwner: target.id },
      );
    }
  });
}

export async function deleteAccount(
  headers: Headers,
  userId: string,
  profile: Profile | null,
  password: string,
) {
  await auth().api.verifyPassword({ headers, body: { password } });
  await tx(async (conn) => {
    if (profile) {
      await conn.query("SELECT id FROM profiles WHERE id=$1 AND user_id=$2 FOR UPDATE", [
        profile.id,
        userId,
      ]);
      const owned = await rows<{ id: string; personal: boolean; archived_at: Date | null }>(
        "SELECT t.id,t.personal,t.archived_at FROM teams t JOIN team_members m ON m.team_id=t.id WHERE m.profile_id=$1 AND m.role='owner' FOR UPDATE OF t,m",
        [profile.id],
        conn,
      );
      invariant(
        !owned.some((t) => !t.personal && !t.archived_at),
        "Transfer or archive teams you own before deleting your account.",
      );
      const personal = owned.filter((t) => t.personal).map((t) => t.id);
      await conn.query(
        "UPDATE teams SET archived_at=coalesce(archived_at,now()) WHERE id=ANY($1::uuid[])",
        [personal],
      );
      await conn.query(
        "UPDATE releases SET state='withdrawn',revision=revision+1,updated_at=now(),data='{}' WHERE package_id IN (SELECT id FROM packages WHERE team_id=ANY($1::uuid[])) AND state NOT IN ('published','withdrawn','takedown')",
        [personal],
      );
      for (const item of await rows<{ id: string }>(
        "SELECT id FROM packages WHERE team_id=ANY($1::uuid[])",
        [personal],
        conn,
      ))
        await supersedeListingEdits(conn, item.id);
      for (const table of [
        "team_members",
        "team_invites",
        "favorites",
        "follows",
        "notifications",
        "review_votes",
        "confirmations",
        "preferences",
        "search_history",
      ]) {
        await conn.query("DELETE FROM " + table + " WHERE profile_id=$1", [profile.id]);
      }
      await conn.query("DELETE FROM collections WHERE owner_id=$1 AND NOT public", [profile.id]);
      await conn.query("UPDATE threads SET diagnostics='' WHERE profile_id=$1", [profile.id]);
      await conn.query(
        "UPDATE profiles SET user_id=NULL,bio='',website=NULL,avatar_upload_id=NULL,deleted_at=now() WHERE id=$1",
        [profile.id],
      );
      await audit(
        conn,
        profile.id,
        "account_deleted",
        "profile",
        profile.id,
        "Account holder deleted the account.",
      );
    }
    await conn.query(
      'DELETE FROM verification WHERE identifier IN (SELECT email FROM "user" WHERE id=$1) OR value=$1',
      [userId],
    );
    await conn.query('DELETE FROM "user" WHERE id=$1', [userId]);
  });
}
