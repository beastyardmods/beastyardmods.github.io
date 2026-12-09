import Link from "next/link";
import { notFound } from "next/navigation";
import { activeProfile, viewer } from "@/lib/auth";
import { selectMod, type Mod } from "@/lib/catalog";
import { one, rows } from "@/lib/db";
import { ActionButton } from "./forms";
import { date, downloadCount, Empty, Heading, ModList, ReportForm, Section } from "./present";

export async function CreatorPage({ slug, personal }: { slug: string; personal: boolean }) {
  const [account, team] = await Promise.all([
    viewer(),
    one<{
      id: string;
      name: string;
      slug: string;
      bio: string;
      archived_at: Date | null;
      created_at: Date;
    }>("SELECT * FROM teams WHERE slug=$1 AND personal=$2", [slug, personal]),
  ]);
  if (!team) notFound();
  const [found, owner, follow, members, stats] = await Promise.all([
    rows<Mod>(selectMod + " WHERE c.team_id=$1 ORDER BY c.published_at DESC LIMIT 120", [team.id]),
    personal
      ? one<{
          id: string;
          name: string;
          bio: string;
          website: string | null;
          created_at: Date;
          deleted_at: Date | null;
          avatar_upload_id: string | null;
        }>(
          "SELECT id,name,bio,website,created_at,deleted_at,avatar_upload_id FROM profiles WHERE handle=$1",
          [slug],
        )
      : null,
    account.profile
      ? one("SELECT 1 FROM follows WHERE team_id=$1 AND profile_id=$2", [
          team.id,
          account.profile.id,
        ])
      : null,
    rows<{ name: string; handle: string; role: string }>(
      "SELECT p.name,p.handle,m.role FROM team_members m JOIN profiles p ON p.id=m.profile_id WHERE m.team_id=$1 AND p.deleted_at IS NULL ORDER BY m.role DESC,p.handle",
      [team.id],
    ),
    one<{ downloads: string; verified: number; maintained: number }>(
      "SELECT coalesce(sum(downloads),0) AS downloads,count(*) FILTER(WHERE trust='verified')::int AS verified,count(*) FILTER(WHERE trust NOT IN ('broken','deprecated','outdated'))::int AS maintained FROM public_catalog WHERE team_id=$1",
      [team.id],
    ),
  ]);
  const [favorites, collections, teamLinks] =
    owner && !owner.deleted_at
      ? await Promise.all([
          rows<Mod>(
            selectMod +
              " JOIN favorites f ON f.package_id=c.id WHERE f.profile_id=$1 ORDER BY f.created_at DESC LIMIT 12",
            [owner.id],
          ),
          rows<{ id: string; title: string }>(
            "SELECT id,title FROM collections WHERE owner_id=$1 AND public ORDER BY updated_at DESC LIMIT 25",
            [owner.id],
          ),
          rows<{ slug: string; name: string }>(
            "SELECT t.slug,t.name FROM team_members m JOIN teams t ON t.id=m.team_id WHERE m.profile_id=$1 AND NOT t.personal AND t.archived_at IS NULL",
            [owner.id],
          ),
        ])
      : [[], [], []];
  const mods = found.filter((mod) => mod.category !== "map");
  const maps = found.filter((mod) => mod.category === "map");
  const write = account.profile && activeProfile(account.profile);
  const verifiedOwner = owner && !owner.deleted_at;
  return (
    <>
      <Heading
        title={team.name}
        kicker={personal ? "Creator" : "Creator team"}
        detail={
          (verifiedOwner ? "Joined " : "Created ") + date(owner?.created_at ?? team.created_at)
        }
      >
        {write && !team.archived_at && account.profile?.id !== owner?.id && (
          <ActionButton
            action="toggle"
            fields={{ id: team.id, kind: "follow", on: !follow }}
            label={follow ? "Unfollow" : "Follow releases"}
          />
        )}
      </Heading>
      <div className="panel">
        {verifiedOwner && (
          <div className="row profile-heading">
            {owner.avatar_upload_id ? (
              <img
                className="profile-avatar"
                src={"/api/avatars/" + slug}
                alt=""
                width={64}
                height={64}
              />
            ) : (
              <span className="profile-avatar avatar-initial" aria-hidden="true">
                {owner.name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <strong>@{slug}</strong>
            {write && owner.id !== account.profile?.id && (
              <ReportForm id={owner.id} kind="profile" />
            )}
          </div>
        )}
        {team.archived_at && <p className="muted">Archived. Published work remains available.</p>}
        {(owner?.bio || team.bio) && <p>{owner?.bio || team.bio}</p>}
        {verifiedOwner && owner.website && (
          <p>
            <a href={owner.website} rel="ugc noopener">
              {owner.website}
            </a>
          </p>
        )}
        <div className="row wrap" role="group" aria-label="Creator statistics">
          <strong>{downloadCount(Number(stats?.downloads ?? 0))}</strong>
          <span>{stats?.maintained ?? 0} maintained</span>
          <span>{stats?.verified ?? 0} verified</span>
        </div>
      </div>
      {((!personal && members.length > 0) || teamLinks.length > 0) && (
        <Section title={personal ? "Teams" : "Members"}>
          <ul className="plain-list">
            {members
              .filter(() => !personal)
              .map((item) => (
                <li key={item.handle}>
                  <Link href={"/creators/" + item.handle}>{item.name}</Link>
                  <span>{item.role}</span>
                </li>
              ))}
            {teamLinks.map((item) => (
              <li key={item.slug}>
                <Link href={"/teams/" + item.slug}>{item.name}</Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {!found.length && (
        <Section title="Published work">
          <Empty title="No public releases yet" />
        </Section>
      )}
      {mods.length > 0 && (
        <Section title="Mods">
          <ModList mods={mods} layout="list" />
        </Section>
      )}
      {maps.length > 0 && (
        <Section title="Maps">
          <ModList mods={maps} />
        </Section>
      )}
      {found.length > 0 && (
        <Section title="Recent updates">
          <ul className="plain-list">
            {found.slice(0, 8).map((item) => (
              <li key={item.id}>
                <Link href={"/mods/" + item.namespace + "/" + item.slug + "?tab=versions"}>
                  {item.data.title} v{item.version}
                </Link>
                <time>{date(item.published_at)}</time>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {favorites.length > 0 && (
        <Section title="Favorites">
          <ModList mods={favorites} />
        </Section>
      )}
      {collections.length > 0 && (
        <Section title="Collections">
          <ul className="plain-list">
            {collections.map((item) => (
              <li key={item.id}>
                <Link href={"/collections/" + item.id}>{item.title}</Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}
