import { Heading, Section } from "../ui/present";
export const metadata = { title: "Rules" };
export default function Rules() {
  return (
    <article className="reading">
      <Heading title="Rules" detail="For anything you upload or post on BEASTYARD." />
      <Section title="Uploading mods and maps">
        <ul>
          <li>
            Upload your own work, or work you have permission to share. Credit the people who
            helped.
          </li>
          <li>
            No malware. A mod must not steal information, damage files, or do things its description
            doesn’t mention.
          </li>
          <li>Describe it truthfully, including what it needs and which game builds you tested.</li>
          <li>
            Answer the AI question honestly. Generated mods are allowed here if they say so.
            However, if moderators deem a mod too "low-quality" or truly unhelpful to the community,
            they reserve the right to reject it.
          </li>
          <li>No cheats, or mods made to ruin online matches for other players.</li>
        </ul>
      </Section>
      <Section title="Posting">
        <ul>
          <li>Be decent to each other. No harassment, hate speech or slurs.</li>
          <li>No sexual content.</li>
          <li>No spam or advertising.</li>
          <li>
            Don’t post anyone’s private information. Check your logs before pasting them into an
            issue.
          </li>
        </ul>
      </Section>
      <Section title="Accounts">
        <ul>
          <li>You need to be at least 13 to make one.</li>
          <li>Don’t pretend to be someone else, or make a new account to get around a ban.</li>
        </ul>
      </Section>
      <Section title="If something breaks a rule">
        <p>
          Sign in and use the flag on the mod, post or profile to report it. Moderators can hide or
          remove what was posted, and suspend or ban the account. If you think they got it wrong,
          choose My appeals in the account menu.
        </p>
      </Section>
    </article>
  );
}
