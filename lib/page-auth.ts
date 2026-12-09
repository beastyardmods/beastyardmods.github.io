import { notFound, redirect } from "next/navigation";
import { isStaff, activeProfile, viewer } from "./auth";

export async function signedIn() {
  const account = await viewer();
  if (!account.session) redirect("/login");
  return { session: account.session, profile: account.profile };
}
export async function creator() {
  const account = await signedIn();
  if (!account.profile) redirect("/studio");
  return account.profile;
}
export async function moderator() {
  const profile = await creator();
  if (!isStaff(profile) || !activeProfile(profile)) notFound();
  return profile;
}
