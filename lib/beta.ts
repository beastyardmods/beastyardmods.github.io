import { createHmac, timingSafeEqual } from "node:crypto";

// Setting BETA_PASSWORD closes the site to anyone who hasn't typed it in.
export const betaCookie = "by_beta";

export const betaOn = () => Boolean(process.env.BETA_PASSWORD);

function sign(value: string) {
  return createHmac("sha256", process.env.BETTER_AUTH_SECRET!).update(value).digest("hex");
}

function matches(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// The cookie is tied to the password, so changing it signs every tester out.
export const betaPass = () => sign("beta:" + process.env.BETA_PASSWORD);

export const betaUnlocked = (cookie: string | undefined) =>
  !betaOn() || matches(cookie ?? "", betaPass());

export const betaPasswordMatches = (password: string) =>
  betaOn() && matches(sign("beta:" + password), betaPass());
