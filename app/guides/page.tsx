import { Heading, Section } from "../ui/present";

export const metadata = { title: "Installation guides" };
export default function Guides() {
  return (
    <article className="reading">
      <Heading title="Install Gang Beasts mods" detail="PC only. None of this works on console." />
      <Section title="Before you download">
        <p>
          Check the mod supports your game build and operating system, and grab anything it depends
          on. Something that works in local games might not work online.
        </p>
        <p>
          Mods can run code on your computer. Read the author’s instructions and any test results
          first. We scan and review uploads, but that can’t promise a file is safe.
        </p>
      </Section>
      <Section title="MelonLoader">
        <ol>
          <li>
            Close the game and follow MelonLoader’s install guide. Use the version your mod asks
            for.
          </li>
          <li>Start Gang Beasts, wait for the menu, then quit.</li>
          <li>
            Add the mod the way its page says. Usually mods go in <code>Mods</code> and plugins in{" "}
            <code>Plugins</code>, both inside the game folder.
          </li>
        </ol>
        <p>
          <a href="https://melonwiki.xyz/#/">MelonLoader installation guide</a>
        </p>
      </Section>
      <Section title="CementGB and custom maps">
        <p>
          CementGB needs MelonLoader, so do the steps above first. Then copy the <code>Mods</code>{" "}
          and <code>UserLibs</code> folders from the CementGB release into the game folder. Each map
          says where its own files go.
        </p>
        <p>
          <a href="https://github.com/CementGB-4-0/CementSource#installation">
            CementGB installation guide
          </a>
        </p>
      </Section>
      <Section title="BEASTYARD modpacks">
        <p>
          Exporting a modpack gives you a list of exact versions, as they were when you downloaded
          it. You install each one yourself.
        </p>
      </Section>
    </article>
  );
}
