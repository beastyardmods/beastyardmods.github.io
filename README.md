# BEASTYARD
> [!NOTE]
> For an explanation as to what the project is and how it started, check [EXPLANATION.md](EXPLANATION.md)

A dedicated Gang Beasts modding site with the goal of reducing the amount of AI generated content that gets let through. Creators upload releases and moderators review and test mods before approving.

Not affiliated with Boneloaf or Thunderstore. Most existing Gang Beasts packages are on [Thunderstore](https://thunderstore.io/c/gang-beasts/).

## Screenshots

The mods and creators in these screenshots are made up to show what the site looks like. None of them are real releases.

<p>
  <img src="docs/screenshots/home.jpg" width="100%" alt="Home page with search, featured mods and featured maps">
</p>
<p>
  <img src="docs/screenshots/maps.jpg" width="49%" alt="Browsing maps, with filters for verified and AI-generated mods">
  <img src="docs/screenshots/mod-page.jpg" width="49%" alt="A map page with its download button, compatibility details and test record">
</p>
<p>
  <img src="docs/screenshots/phone-home.jpg" width="32%" alt="Home page on a phone">
  <img src="docs/screenshots/phone-mod.jpg" width="32%" alt="A map page on a phone">
  <img src="docs/screenshots/phone-browse.jpg" width="32%" alt="The mod list on a phone">
</p>

## Running it

You need Docker with Compose. Node 24+ and Python 3 are only needed for scripts and tests outside Docker.

Copy `.env.example` to `.env` and set `BETTER_AUTH_SECRET` (`openssl rand -hex 32` works), then:

```
docker compose up --build
```

The site is at http://localhost:3000. Verification emails don't really send locally, they show up in Mailpit at http://localhost:8025. On Windows you can use `Start BEASTYARD.cmd` instead.

To make yourself an admin, register, create a profile, then run:

```
docker compose exec web npm run operator -- grant-admin YOUR_HANDLE
```

You can't approve your own team's releases, so use a second account for test uploads. The virus scanner takes a few minutes to download its signatures on first start.

For `npm run dev`, point `.env` at the Compose services and `docker compose stop web` first so port 3000 is free.

## Hosting

- [Windows PC with Tailscale](deploy/windows/README.md), optionally with the catalog [on GitHub Pages](deploy/windows/README.md#connect-github-pages)
- [Windows PC with Cloudflare and your own domain](deploy/windows/cloudflare.md)

## More

- [How it fits together](docs/architecture.md)
- [Tests](docs/testing.md)
- [Reporting security problems](SECURITY.md)
- [How everything works](WALKTHROUGH.md)

## License

Copyright (C) 2026 meatpaste. The code is under the [GNU Affero General Public License, version 3](LICENSE). The license doesn't cover the BEASTYARD name or logo, and the fonts in `public/fonts` have their own.
