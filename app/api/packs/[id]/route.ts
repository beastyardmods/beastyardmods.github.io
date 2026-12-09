import { env } from "@/lib/auth";
import { tx } from "@/lib/db";
import { invariant, Problem, required, responseError } from "@/lib/errors";
import { uuid } from "@/lib/model";
import { resolvePack } from "@/lib/modpacks";
import { getRelease } from "@/lib/releases";
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = uuid.parse((await params).id);
    const manifest = await tx(async (conn) => {
      await conn.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const mod = required(await getRelease(id, conn));
      invariant(
        mod.state === "published" &&
          !mod.hidden_at &&
          !mod.deprecated_at &&
          mod.category === "modpack",
        "This modpack is unavailable.",
        404,
      );
      const pack = await resolvePack(mod.data.dependencies, conn);
      if (!pack.ok) throw new Problem(409, pack.reason, pack.external);
      const origin = new URL(env("BETTER_AUTH_URL")).origin;
      return {
        format: "beastyard-modpack",
        formatVersion: 1,
        name: mod.data.title,
        version: mod.version,
        game: "gang-beasts",
        compatibility: {
          gameVersions: mod.data.gameVersions,
          loader: mod.data.loader,
          platforms: mod.data.platforms,
        },
        dependencies: pack.releases.map(({ target, version, id, category }) => ({
          package: target,
          version,
          source: new URL("/mods/" + target + "?version=" + encodeURIComponent(version), origin)
            .href,
          download: new URL(
            (category === "modpack" ? "/api/packs/" : "/api/downloads/") + id,
            origin,
          ).href,
        })),
      };
    });
    return Response.json(manifest, {
      headers: {
        "Content-Disposition": 'attachment; filename="beastyard-modpack.json"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return responseError(error);
  }
}
