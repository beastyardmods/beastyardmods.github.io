import { isStaff, type Profile } from "./auth";
import { one, tx } from "./db";
import { invariant, required } from "./errors";
import { assertActiveActor, audit, notify, refreshCatalog, requireTeam } from "./releases";

export const reportTables = {
  package: "packages",
  review: "reviews",
  thread: "threads",
  comment: "comments",
  profile: "profiles",
} as const;
type Target = keyof typeof reportTables;

export async function report(
  profile: Profile,
  data: { id: string; kind: Target; category: string; evidence: string },
) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const queries = {
      package: "SELECT id FROM public_catalog WHERE id=$1",
      profile: "SELECT id FROM profiles WHERE id=$1 AND deleted_at IS NULL",
      review:
        "SELECT r.id FROM reviews r JOIN public_catalog p ON p.id=r.package_id WHERE r.id=$1 AND r.hidden_at IS NULL",
      thread:
        "SELECT t.id FROM threads t JOIN public_catalog p ON p.id=t.package_id WHERE t.id=$1 AND t.hidden_at IS NULL",
      comment:
        "SELECT c.id FROM comments c JOIN threads t ON t.id=c.thread_id JOIN public_catalog p ON p.id=t.package_id WHERE c.id=$1 AND c.hidden_at IS NULL AND t.hidden_at IS NULL",
    };
    required(await one(queries[data.kind], [data.id], conn));
    await conn.query(
      "INSERT INTO reports(reporter_id,target_kind,target_id,category,evidence) VALUES($1,$2,$3,$4,$5)",
      [profile.id, data.kind, data.id, data.category, data.evidence],
    );
  });
}

export async function reportDecision(
  profile: Profile,
  id: string,
  decision: "dismiss" | "record" | "hide",
  reason: string,
) {
  invariant(isStaff(profile), "Moderator permission required.", 403);
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const item = required(
      await one<{ reporter_id: string; target_kind: Target; target_id: string }>(
        "SELECT * FROM reports WHERE id=$1 AND resolved_at IS NULL FOR UPDATE",
        [id],
        conn,
      ),
    );
    if (decision === "hide") {
      invariant(item.target_kind !== "profile", "Use account sanctions for profiles.");
      await conn.query(
        "UPDATE " +
          reportTables[item.target_kind] +
          " SET hidden_at=coalesce(hidden_at,now()) WHERE id=$1",
        [item.target_id],
      );
      if (item.target_kind === "package") {
        await conn.query(
          "UPDATE releases SET state='changes_requested',review_note=$2,revision=revision+1,updated_at=now() WHERE package_id=$1 AND state IN ('submitted','validating','review','approved')",
          [item.target_id, reason],
        );
        await refreshCatalog(conn, item.target_id);
      }
    }
    await conn.query("UPDATE reports SET outcome=$2,resolved_at=now(),resolved_by=$3 WHERE id=$1", [
      id,
      decision + ": " + reason,
      profile.id,
    ]);
    const event = await audit(
      conn,
      profile.id,
      "report_" + decision,
      item.target_kind,
      item.target_id,
      reason,
      { report: id },
    );
    await notify(
      conn,
      item.reporter_id,
      "report:" + event?.id,
      "Your report has been reviewed",
      "/notifications",
    );
    if (decision === "hide") {
      const table = reportTables[item.target_kind];
      const owner = await one<{ owner: string }>(
        "SELECT " +
          (item.target_kind === "package" ? "created_by" : "profile_id") +
          " AS owner FROM " +
          table +
          " WHERE id=$1",
        [item.target_id],
        conn,
      );
      if (owner)
        await notify(
          conn,
          owner.owner,
          "report-hide:" + event?.id,
          "Moderation hid your content",
          "/appeals",
        );
    }
  });
}

export async function restoreReportContent(profile: Profile, id: string, reason: string) {
  invariant(isStaff(profile), "Moderator permission required.", 403);
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const item = required(
      await one<{ target_id: string; target_kind: Target }>(
        "SELECT target_id,target_kind FROM reports WHERE id=$1 AND outcome LIKE 'hide: %' FOR UPDATE",
        [id],
        conn,
      ),
    );
    invariant(item.target_kind !== "profile", "Use account sanctions for profiles.");
    const updated = await conn.query(
      "UPDATE " +
        reportTables[item.target_kind] +
        " SET hidden_at=NULL WHERE id=$1 AND hidden_at=(SELECT resolved_at FROM reports WHERE id=$2)",
      [item.target_id, id],
    );
    invariant(updated.rowCount, "This report no longer controls the target’s visibility.");
    if (item.target_kind === "package") await refreshCatalog(conn, item.target_id);
    await audit(conn, profile.id, "report_restore", item.target_kind, item.target_id, reason, {
      report: id,
    });
    await conn.query("UPDATE reports SET outcome=outcome || ' · Restored: ' || $2 WHERE id=$1", [
      id,
      reason,
    ]);
  });
}

export async function packageAction(profile: Profile, id: string, action: string, reason: string) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const mod = required(
      await one<{ team_id: string; created_by: string }>(
        "SELECT team_id,created_by FROM packages WHERE id=$1 FOR UPDATE",
        [id],
        conn,
      ),
    );
    if (!isStaff(profile)) {
      invariant(["deprecate", "maintain"].includes(action), "Moderator permission required.", 403);
      await requireTeam(profile, mod.team_id, conn, "owner");
    }
    const updates: Record<string, string> = {
      feature: "featured_at=now()",
      unfeature: "featured_at=NULL",
      deprecate: "deprecated_at=now()",
      maintain: "deprecated_at=NULL",
      hide: "hidden_at=now()",
      restore: "hidden_at=NULL",
    };
    const update = required(updates[action]);
    await conn.query("UPDATE packages SET " + update + " WHERE id=$1", [id]);
    if (action === "hide" || action === "deprecate") {
      await conn.query(
        "UPDATE releases SET state='changes_requested',review_note=$2,revision=revision+1,updated_at=now() WHERE package_id=$1 AND state IN ('submitted','validating','review','approved')",
        [id, reason],
      );
    }
    await refreshCatalog(conn, id);
    const event = await audit(conn, profile.id, "package_" + action, "package", id, reason);
    if (isStaff(profile))
      await notify(
        conn,
        mod.created_by,
        "package:" + event?.id,
        "Package moderation update",
        "/appeals",
      );
  });
}

// A role change is not a penalty, so it doesn't send anyone to the appeals page.
const roleNotices: Record<string, [title: string, href: string]> = {
  member: ["You are now a regular member", "/settings"],
  moderator: ["You are now a moderator", "/moderation"],
  admin: ["You are now an admin", "/moderation"],
};

export async function profileDecision(
  profile: Profile,
  id: string,
  action: string,
  reason: string,
  until?: string,
) {
  invariant(
    profile.role === "admin" ||
      (isStaff(profile) && !["member", "moderator", "admin"].includes(action)),
    "Administrator permission required.",
    403,
  );
  invariant(id !== profile.id, "You cannot change your own role or sanction.");
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const user = required(
      await one<Profile>(
        "SELECT * FROM profiles WHERE id=$1 AND deleted_at IS NULL FOR UPDATE",
        [id],
        conn,
      ),
    );
    invariant(
      user.role === "member" || profile.role === "admin",
      "Only admins can take action on staff.",
      403,
    );
    if (["member", "moderator", "admin"].includes(action)) {
      await conn.query("UPDATE profiles SET role=$2 WHERE id=$1", [id, action]);
    } else {
      if (action === "suspended")
        invariant(
          until && new Date(until) > new Date(),
          "Enter a future suspension end date.",
          400,
        );
      await conn.query("UPDATE profiles SET sanction=$2,suspended_until=$3 WHERE id=$1", [
        id,
        action === "clear" ? null : action,
        action === "suspended" ? until : null,
      ]);
    }
    const event = await audit(conn, profile.id, "profile_" + action, "profile", id, reason);
    const [title, href] = roleNotices[action] ?? ["Account moderation update", "/appeals"];
    await notify(conn, id, "profile:" + event?.id, title, href);
  });
}

export const appealable =
  "(a.action IN ('rejected','changes_requested','takedown','package_hide','package_deprecate','report_hide','profile_suspended','profile_banned')) AND (a.actor_id IS DISTINCT FROM $1::uuid) AND (" +
  "(a.target_kind='profile' AND a.target_id=$1) OR " +
  "(a.target_kind='package' AND EXISTS(SELECT 1 FROM packages p WHERE p.id=a.target_id AND p.created_by=$1)) OR " +
  "(a.target_kind='release' AND EXISTS(SELECT 1 FROM releases r WHERE r.id=a.target_id AND r.created_by=$1)) OR " +
  "(a.target_kind='review' AND EXISTS(SELECT 1 FROM reviews r WHERE r.id=a.target_id AND r.profile_id=$1)) OR " +
  "(a.target_kind='thread' AND EXISTS(SELECT 1 FROM threads t WHERE t.id=a.target_id AND t.profile_id=$1)) OR " +
  "(a.target_kind='comment' AND EXISTS(SELECT 1 FROM comments c WHERE c.id=a.target_id AND c.profile_id=$1)))";

export async function hasAppealActivity(profileId: string) {
  return Boolean(
    await one(
      "SELECT 1 WHERE EXISTS(SELECT 1 FROM appeals WHERE author_id=$1) OR EXISTS(SELECT 1 FROM audit_events a WHERE " +
        appealable +
        ")",
      [profileId],
    ),
  );
}

export async function appeal(profile: Profile, actionId: string, body: string) {
  return tx(async (conn) => {
    required(
      await one(
        "SELECT id FROM profiles WHERE id=$1 AND deleted_at IS NULL AND user_id=$2 FOR SHARE",
        [profile.id, profile.user_id],
        conn,
      ),
    );
    required(
      await one(
        "SELECT a.id FROM audit_events a WHERE a.id=$2 AND " + appealable,
        [profile.id, actionId],
        conn,
      ),
    );
    await conn.query("INSERT INTO appeals(author_id,action_id,body) VALUES($1,$2,$3)", [
      profile.id,
      actionId,
      body,
    ]);
  });
}

export async function appealDecision(profile: Profile, id: string, reason: string) {
  invariant(isStaff(profile), "Moderator permission required.", 403);
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const item = required(
      await one<{ author_id: string }>(
        "SELECT ap.author_id FROM appeals ap JOIN audit_events a ON a.id=ap.action_id WHERE ap.id=$1 AND ap.resolved_at IS NULL AND a.actor_id IS DISTINCT FROM $2::uuid FOR UPDATE OF ap",
        [id, profile.id],
        conn,
      ),
      "An independent moderator must resolve this appeal.",
    );
    await conn.query("UPDATE appeals SET outcome=$2,reviewer_id=$3,resolved_at=now() WHERE id=$1", [
      id,
      reason,
      profile.id,
    ]);
    await audit(conn, profile.id, "appeal_resolved", "appeal", id, reason);
    await notify(conn, item.author_id, "appeal:" + id, "Your appeal has a decision", "/appeals");
  });
}
