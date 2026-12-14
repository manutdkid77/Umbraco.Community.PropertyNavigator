# Contributing to Property Navigator

Thanks for taking the time to help. Bug reports, ideas and pull requests are all
welcome.

## Reporting a bug or suggesting a feature

Open an [issue](https://github.com/manutdkid77/Umbraco.Community.PropertyNavigator/issues)
and include:

- your Umbraco version and the package version
- what you did, what you expected, and what happened instead
- a screenshot, or any errors from the browser console, if you have them

## Submitting a pull request

1. Fork the repo and create a branch from `main`.
2. Make your change and test it in the TestSite (see below).
3. Add a line to [CHANGELOG.md](CHANGELOG.md) under an *Unreleased* heading.
4. Open a pull request describing what changed and why. The build workflow checks
   that the package builds and packs, and that the 17, 18 and 19 test sites build.

Keep pull requests focused: one fix or feature per PR is easiest to review.

## Running it locally

Open `src/Umbraco.Community.PropertyNavigator.slnx` and run a test site:

- `TestSite.V17` runs Umbraco 17 at `https://localhost:44396/umbraco`
- `TestSite.V18` runs Umbraco 18 at `https://localhost:44360/umbraco`
- `TestSite.V19` runs Umbraco 19 at `https://localhost:44328/umbraco` (needs the .NET 11 SDK)

Check changes on all three. On first run each site installs itself unattended
(SQLite) with the Clean starter kit and a local admin user. Log in with email
`admin@example.com` and password `1234567890`.

These are throwaway credentials for the local test database only (set in
each site's `appsettings.Development.json`, the same as `dotnet new umbraco
--friendly-name "Administrator" --email "admin@example.com" --password
"1234567890"` generates). Never reuse them anywhere real.

After the first run, per the Clean starter kit's setup steps: log in, **save and
publish the Home page**, and **save one dictionary item** in the Translation
section. The front end renders after that. (The backoffice, and so the
navigator, works without it.)

The package's JS is served straight from its `wwwroot` via static web assets.
While working on JS, keep **Disable cache** ticked in the browser's DevTools
Network tab, as a refresh alone can show old code. C# changes and
`umbraco-package.json` changes need a restart.

For implementation notes and v17/v18/v19 gotchas, see [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

## Repository layout

```
src/
├── Directory.Packages.props                       # central package versions (Umbraco [17.0.0, 20.0.0))
├── Umbraco.Community.PropertyNavigator.slnx
├── Umbraco.Community.PropertyNavigator/           # the package (Razor Class Library, packed for NuGet)
│   ├── Configuration/PropertyNavigatorOptions.cs  # the appsettings options
│   ├── Controllers/PropertyNavigatorConfigController.cs  # exposes them to the backoffice
│   ├── Composers/PropertyNavigatorComposer.cs     # options binding
│   └── wwwroot/App_Plugins/PropertyNavigator/     # the backoffice extension (no-build JS)
└── TestSites/                                     # each references the package
    ├── V17/                                       # Umbraco 17.9.0 + Clean 7.0.8
    ├── V18/                                       # Umbraco 18.4.0 + Clean 8.0.2
    └── V19/                                       # Umbraco 19.0.0 + Clean 19.0.0-rc04 (.NET 11)
docs/
├── README_nuget.md                                # the README shown on NuGet
├── icon.png / icon.svg                            # package icon (128px PNG packed; SVG is the source)
├── screenshots/                                   # README / NuGet / Marketplace screenshots + demo GIF
├── social-preview.png / .html                     # GitHub social preview image (HTML is the source)
└── HOW-IT-WORKS.md                                # implementation notes + v17/v18/v19 gotchas
umbraco-marketplace.json                           # Umbraco Marketplace listing metadata
CHANGELOG.md                                       # release notes (linked from the NuGet package)
CONTRIBUTING.md                                    # this file
.github/workflows/build.yml                        # on PRs and pushes to main: build and pack check
.github/workflows/release.yml                      # on a version tag: pack and push to NuGet
```

Structure follows Lotte Pitcher's
[Opinionated Package Starter](https://github.com/LottePitcher/opinionated-package-starter),
except the client side stays as plain no-build JS (no Vite/TypeScript).

## Test site setup

The package builds against the minimum supported Umbraco (17.0.0) via central
package versions (`src/Directory.Packages.props`), with the range capped at
`[17.0.0, 20.0.0)` (17.x to 19.x), so the same binary serves all three majors.
Each test site under `src/TestSites/` has its own `Directory.Packages.props`,
which takes precedence over `src/`'s and switches central versioning off, so
the Umbraco and Clean versions sit inline in each site's csproj.

All three reference the package by `ProjectReference`. The package still
restores against 17.0.0 on its own, so the V18 and V19 sites run the 17-built
binary on 18 and 19, which is what NuGet consumers get. The V19 site targets
`net11.0`, so it needs the .NET 11 SDK (CI installs both 10 and 11).

It uses the full `Clean` package rather than `Clean.Core`. Clean's docs advise
switching to `Clean.Core` once a site is set up, so the build stops overwriting
your views/assets. That's right for a real site, but not for this test site:
Clean's content import lives in the `Clean` package, and the test database isn't
committed, so with `Clean.Core` a fresh clone would have no document types or
content to navigate. Clean's views are never customised here, so the re-copy on
build does no harm, and its generated files are gitignored.

## License

By contributing, you agree that your contributions will be licensed under the
[MIT License](LICENSE).
