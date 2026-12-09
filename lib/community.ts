import type { PoolClient } from "pg";
import { isStaff, type Profile } from "./auth";
import { one, rows, tx } from "./db";
import { invariant, required } from "./errors";
import { assertActiveActor, audit, notify } from "./releases";

export async function publicPackage(id: string, conn: PoolClient) {
  return required(
    await one<{
      id: string;
      team_id: string;
      namespace: string;
      slug: string;
      data: { title: string };
    }>("SELECT id,team_id,namespace,slug,data FROM public_catalog WHERE id=$1", [id], conn),
    "This package is unavailable.",
  );
}

export async function review(
  profile: Profile,
  data: { id: string; rating?: number; body?: string; remove?: boolean },
) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const mod = await publicPackage(data.id, conn);
    if (data.remove) {
      await conn.query("DELETE FROM reviews WHERE package_id=$1 AND profile_id=$2", [
        data.id,
        profile.id,
      ]);
      return;
    }
    invariant(
      !(await one(
        "SELECT 1 FROM team_members WHERE team_id=$1 AND profile_id=$2",
        [mod.team_id, profile.id],
        conn,
      )),
      "You cannot rate your own team’s package.",
      403,
    );
    const result = await conn.query(
      "INSERT INTO reviews(package_id,profile_id,rating,body) VALUES($1,$2,$3,$4) ON CONFLICT(package_id,profile_id) DO UPDATE SET rating=excluded.rating,body=excluded.body,updated_at=now() WHERE reviews.hidden_at IS NULL",
      [data.id, profile.id, data.rating, data.body],
    );
    invariant(result.rowCount, "A moderator removed this review. Use the appeal workflow.");
  });
}

export async function thread(
  profile: Profile,
  data: {
    id: string;
    kind: "issue" | "discussion";
    title: string;
    body: string;
    diagnostics: string;
  },
) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const mod = await publicPackage(data.id, conn);
    const item = required(
      await one<{ id: string }>(
        "INSERT INTO threads(package_id,profile_id,kind,title,body,diagnostics) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
        [data.id, profile.id, data.kind, data.title, data.body, data.diagnostics],
        conn,
      ),
    );
    const members = await rows<{ profile_id: string }>(
      "SELECT profile_id FROM team_members WHERE team_id=$1 AND profile_id<>$2",
      [mod.team_id, profile.id],
      conn,
    );
    for (const member of members)
      await notify(conn, member.profile_id, "thread:" + item.id, data.title, "/threads/" + item.id);
    return item.id;
  });
}

export async function threadAction(
  profile: Profile,
  data: { id: string; body?: string; status?: string; confirm?: boolean },
) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const th = required(
      await one<{
        package_id: string;
        profile_id: string;
        status: string;
        title: string;
        kind: string;
      }>("SELECT * FROM threads WHERE id=$1 AND hidden_at IS NULL FOR UPDATE", [data.id], conn),
    );
    const mod = await publicPackage(th.package_id, conn);
    if (data.body) {
      invariant(th.status !== "closed", "This thread is closed.");
      const item = required(
        await one<{ id: string }>(
          "INSERT INTO comments(thread_id,profile_id,body) VALUES($1,$2,$3) RETURNING id",
          [data.id, profile.id, data.body],
          conn,
        ),
      );
      if (th.profile_id !== profile.id)
        await notify(
          conn,
          th.profile_id,
          "comment:" + item.id,
          "Reply to " + th.title,
          "/threads/" + data.id,
        );
      const members = await rows<{ profile_id: string }>(
        "SELECT profile_id FROM team_members WHERE team_id=$1 AND profile_id NOT IN ($2,$3)",
        [mod.team_id, profile.id, th.profile_id],
        conn,
      );
      for (const member of members)
        await notify(
          conn,
          member.profile_id,
          "comment:" + item.id,
          "Reply to " + th.title,
          "/threads/" + data.id,
        );
    }
    if (data.status) {
      const owns = await one(
        "SELECT 1 FROM team_members WHERE team_id=$1 AND profile_id=$2",
        [mod.team_id, profile.id],
        conn,
      );
      invariant(
        owns || isStaff(profile),
        "Only package collaborators or moderators can change issue status.",
        403,
      );
      invariant(
        th.kind === "issue" || ["open", "closed"].includes(data.status),
        "Discussions may be opened or closed.",
      );
      if (th.status !== data.status) {
        await conn.query("UPDATE threads SET status=$2 WHERE id=$1", [data.id, data.status]);
        const event = await audit(
          conn,
          profile.id,
          "thread_status",
          "thread",
          data.id,
          "Status changed to " + data.status + ".",
        );
        await notify(
          conn,
          th.profile_id,
          "thread-status:" + event?.id,
          "Status updated for " + th.title,
          "/threads/" + data.id,
        );
      }
    }
    if (data.confirm !== undefined) {
      invariant(
        th.kind === "issue" && th.profile_id !== profile.id,
        "You cannot confirm your own issue.",
      );
      if (data.confirm)
        await conn.query(
          "INSERT INTO confirmations(thread_id,profile_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [data.id, profile.id],
        );
      else
        await conn.query("DELETE FROM confirmations WHERE thread_id=$1 AND profile_id=$2", [
          data.id,
          profile.id,
        ]);
    }
  });
}

export async function toggle(
  profile: Profile,
  kind: "favorite" | "follow" | "helpful",
  id: string,
  on: boolean,
) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    const [table, column] = {
      favorite: ["favorites", "package_id"],
      follow: ["follows", "team_id"],
      helpful: ["review_votes", "review_id"],
    }[kind];
    if (kind === "favorite") await publicPackage(id, conn);
    if (kind === "follow")
      required(await one("SELECT 1 FROM teams WHERE id=$1 AND archived_at IS NULL", [id], conn));
    if (kind === "helpful") {
      const review = required(
        await one<{ package_id: string; profile_id: string }>(
          "SELECT package_id,profile_id FROM reviews WHERE id=$1 AND hidden_at IS NULL",
          [id],
          conn,
        ),
      );
      await publicPackage(review.package_id, conn);
      invariant(review.profile_id !== profile.id, "You cannot vote for your own review.", 403);
    }
    const sql = on
      ? "INSERT INTO " + table + "(profile_id," + column + ") VALUES($1,$2) ON CONFLICT DO NOTHING"
      : "DELETE FROM " + table + " WHERE profile_id=$1 AND " + column + "=$2";
    await conn.query(sql, [profile.id, id]);
  });
}

export async function collection(
  profile: Profile,
  data: {
    id?: string;
    title: string;
    description: string;
    public: boolean;
    items: string[];
    remove?: boolean;
  },
) {
  return tx(async (conn) => {
    await assertActiveActor(profile, conn);
    if (data.id)
      required(
        await one(
          "SELECT 1 FROM collections WHERE id=$1 AND owner_id=$2 FOR UPDATE",
          [data.id, profile.id],
          conn,
        ),
      );
    if (data.remove && data.id) {
      await conn.query("DELETE FROM collections WHERE id=$1", [data.id]);
      return;
    }
    const items = [...new Set(data.items)];
    const count = await one<{ count: number }>(
      "SELECT count(*)::int AS count FROM public_catalog WHERE id=ANY($1::uuid[])",
      [items],
      conn,
    );
    invariant(count?.count === items.length, "A selected package is no longer public.");
    const id =
      data.id ??
      required(
        await one<{ id: string }>(
          "INSERT INTO collections(owner_id,title,description,public) VALUES($1,$2,$3,$4) RETURNING id",
          [profile.id, data.title, data.description, data.public],
          conn,
        ),
      ).id;
    if (data.id)
      await conn.query(
        "UPDATE collections SET title=$2,description=$3,public=$4,updated_at=now() WHERE id=$1",
        [id, data.title, data.description, data.public],
      );
    await conn.query("DELETE FROM collection_items WHERE collection_id=$1", [id]);
    await conn.query(
      "INSERT INTO collection_items(collection_id,package_id,position) SELECT $1,u.id,u.ord-1 FROM unnest($2::uuid[]) WITH ORDINALITY u(id,ord)",
      [id, items],
    );
    return id;
  });
}
