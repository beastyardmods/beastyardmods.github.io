import { z } from "zod";
import { activeProfile, type Profile } from "@/lib/auth";
import { toggle } from "@/lib/community";
import { Problem, responseError } from "@/lib/errors";
import { digest, jsonBody, rate } from "@/lib/http";
import { uuid } from "@/lib/model";
import {
  exchangePagesCode,
  pagesHeaders,
  pagesKey,
  pagesViewer,
  requirePagesOrigin,
  revokePagesSession,
} from "@/lib/pages-access";
import { latestAnnouncement, pagesBrowse, pagesHome, pagesListing } from "@/lib/pages-catalog";
import { one } from "@/lib/db";
import { homeGallery, suggestions } from "@/lib/catalog";

type Route = { params: Promise<{ resource: string }> };
const exchangeBody = z.object({ code: pagesKey, verifier: pagesKey });
const favoriteBody = z.object({ id: uuid, on: z.boolean() });

function respond(request: Request, data: unknown) {
  return Response.json(data, { headers: pagesHeaders(request) });
}

function failure(request: Request, error: unknown) {
  const response = responseError(error);
  pagesHeaders(request).forEach((value, key) => response.headers.set(key, value));
  return response;
}

export function OPTIONS(request: Request) {
  try {
    requirePagesOrigin(request);
    return new Response(null, { status: 204, headers: pagesHeaders(request) });
  } catch (error) {
    return failure(request, error);
  }
}

export async function GET(request: Request, { params }: Route) {
  try {
    const { resource } = await params;
    requirePagesOrigin(request, resource !== "me" && resource !== "favorite");
    const query = new URL(request.url).searchParams;
    switch (resource) {
      case "home":
        return respond(request, await pagesHome());
      case "announcement":
        return respond(request, { latest: await latestAnnouncement() });
      case "gallery":
        return respond(request, await homeGallery());
      case "browse":
        return respond(request, await pagesBrowse(query));
      case "listing":
        return respond(request, await pagesListing(query));
      case "suggest":
        return respond(request, await suggestions(query.get("q")?.trim().slice(0, 100) ?? ""));
      case "me": {
        const { handle, name, role } = await pagesViewer(request);
        return respond(request, { handle, name, role });
      }
      case "favorite": {
        const { profileId } = await pagesViewer(request);
        const id = uuid.parse(query.get("id"));
        return respond(request, {
          on: Boolean(
            profileId &&
            (await one("SELECT 1 FROM favorites WHERE package_id=$1 AND profile_id=$2", [
              id,
              profileId,
            ])),
          ),
        });
      }
      default:
        throw new Problem(404, "This page is unavailable.");
    }
  } catch (error) {
    return failure(request, error);
  }
}

export async function POST(request: Request, { params }: Route) {
  try {
    requirePagesOrigin(request);
    const { resource } = await params;
    if (resource === "exchange") {
      const { code, verifier } = exchangeBody.parse(await jsonBody(request, 2048));
      const ip = process.env.TRUST_PROXY === "1" ? request.headers.get("x-real-ip") : null;
      await rate("pages-exchange:" + (ip ? digest(ip) : "local"), ip ? 36 : 160);
      return respond(request, { token: await exchangePagesCode(code, verifier) });
    }
    const user = await pagesViewer(request);
    if (resource === "logout") {
      await revokePagesSession(user.sessionId);
      return respond(request, { ok: true });
    }
    if (resource === "favorite") {
      const profile = user.profileId
        ? await one<Profile>("SELECT * FROM profiles WHERE id=$1 AND deleted_at IS NULL", [
            user.profileId,
          ])
        : null;
      if (!profile || !activeProfile(profile))
        throw new Problem(403, "Your account cannot perform this action.");
      const { id, on } = favoriteBody.parse(await jsonBody(request, 2048));
      await rate("pages-favorite:" + user.profileId, 60);
      await toggle(profile, "favorite", id, on);
      return respond(request, { on });
    }
    throw new Problem(404, "This page is unavailable.");
  } catch (error) {
    return failure(request, error);
  }
}
