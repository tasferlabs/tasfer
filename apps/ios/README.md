# iOS App

The iOS build of Tasfer — the web app (`apps/web`) wrapped in a native shell via
[Capacitor](https://capacitorjs.com/). The Swift files under `App/App/` are thin
native bridges (clipboard, storage, image picker, PDF, context menu, lifecycle)
that expose device features to the web layer.

## Prerequisites

- **macOS with Xcode 27.3 or later** — the version the releases are built with.
  An older one can leave out the iPhone Duo's fold without an error, and from
  April 2027 the App Store only takes apps built with Xcode 27 or later. iOS
  builds cannot be produced on Windows or Linux.
- An Apple Developer account (free is enough to run on your own device; a paid
  membership is required for TestFlight / the App Store).

## Signing setup

The Apple Developer Team ID is not tracked. The Release workflow reads
`APPLE_TEAM_ID` from GitHub Actions secrets and passes it to Xcode through
Fastlane. Local Xcode builds read the team from a gitignored override.

One-time setup after cloning:

```bash
cd apps/ios
cp DeveloperSettings.xcconfig.example DeveloperSettings.xcconfig
# edit DeveloperSettings.xcconfig and set DEVELOPMENT_TEAM to your own Team ID
```

Find your Team ID under **Membership details** at
<https://developer.apple.com/account>.

`DeveloperSettings.xcconfig` is gitignored and is pulled into both Debug and
Release via `#include?`. Local Fastlane releases also need the same value as
`APPLE_TEAM_ID` in `fastlane/.env`.

> **Do not change the Team in Xcode's _Signing & Capabilities_ tab.** It should
> already show your team as resolved (inherited from the xcconfig). Selecting it
> manually makes Xcode write `DEVELOPMENT_TEAM` into `project.pbxproj`. Leave it
> inherited from the xcconfig files so the tracked project stays clean.

## Building & running

Open the workspace in Xcode and build the `App` scheme:

```bash
cd apps/ios/App
open App.xcodeproj
```

The **Build & sync web** phase runs `apps/web/scripts/build-and-sync.sh` on every
build, which builds `apps/web` and copies the output into `App/App/public/`
(gitignored). To run against a live dev server instead, see the HTTPS dev setup in
[../../dev-docs/ssl-dev-setup.md](../../dev-docs/ssl-dev-setup.md).

## Widgets

`App/TasferWidgets/` is the widget extension (iOS 17 and later): **Up next** on
the home screen and lock screen, and **Quick capture**. It is embedded in the
`App` target, so building `App` builds it too.

A widget cannot open the app's documents. Each time the calendar changes, the
web app hands the shell a short list of what is coming up
(`apps/web/src/widgets`), the shell saves it in the shared app-group container,
and the widgets draw from that list until the app runs again. `App/Shared/` is
compiled into both targets.

- **App group.** Both targets carry `group.app.tasfer` in their entitlements.
  The simulator needs nothing more. For a device or a release build the group
  must exist on the developer account, on both App IDs (`app.tasfer` and
  `app.tasfer.widgets`); Xcode's automatic signing registers it the first time
  it can.
- **Links.** A tapped widget opens the app with a `tasfer://` link
  (`Shared/WidgetLinks.swift`), which the web app turns into a route.
- **Strings.** `TasferWidgets/Localizable.xcstrings` is generated from the web
  locales by `apps/web/scripts/gen-ios-strings.mjs`. Add a string to
  `WIDGET_STRINGS` there, not to the catalog.

## Licensing

`apps/*` are AGPL-3.0-or-later and also offered commercially — see
[../../LICENSING.md](../../LICENSING.md). Contributions here require the CLA
sign-off described in [../../CONTRIBUTING.md](../../CONTRIBUTING.md).
