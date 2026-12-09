import { type NextRequest, NextResponse } from "next/server";
import { betaCookie, betaOn, betaUnlocked } from "@/lib/beta";

export function proxy(request: NextRequest) {
  if (!betaOn()) return NextResponse.next();
  let response: NextResponse;
  if (betaUnlocked(request.cookies.get(betaCookie)?.value)) {
    response = NextResponse.next();
  } else if (request.method === "GET" && request.headers.get("accept")?.includes("text/html")) {
    // A rewrite keeps the address, so a reload after signing in lands on the page they asked for.
    const door = request.nextUrl.clone();
    door.pathname = "/beta";
    door.search = "";
    response = NextResponse.rewrite(door);
  } else {
    response = NextResponse.json(
      { error: "This site is in closed beta. Reload the page and enter the password.", beta: true },
      { status: 401 },
    );
    // Without this the Pages frontend can't read the answer and thinks the server is down.
    const frontend = process.env.BEASTYARD_PAGES_ORIGIN;
    if (frontend && request.headers.get("origin") === frontend) {
      response.headers.set("Access-Control-Allow-Origin", frontend);
    }
  }
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
}

// Uploads are left out because Next holds a proxied body in memory and cuts it off at 10 MB.
// They already need a signed-in account.
export const config = {
  matcher: ["/((?!api/health|api/beta|api/uploads|_next/|fonts/|logo\\.svg|logo-email\\.png).*)"],
};
