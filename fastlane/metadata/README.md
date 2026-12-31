# Store metadata

The iOS App Store listing is everything here except `android/`, which holds the
Google Play listing.

## Google Play

`android/en-US/` is the listing: `title.txt`, `short_description.txt`,
`full_description.txt` and `images/`. No lane uploads it, so paste a change
into Play Console by hand. `android/ar/` is ready but not used, because the app
ships in English only for now.

"What's new" comes from `fastlane/release_notes/<lang>.txt`, as on iOS. When a
release has notes that only fit iPhone, write
`fastlane/release_notes/android/<lang>.txt` for every language; it is used
instead, until you delete it.

Before the Release workflow can upload:

- Done: the app exists in Play Console as `app.tasfer`, and its first build,
  0.4.0, was uploaded by hand. Google does not take the first one through its API.
- Add the upload key as the `ANDROID_KEYSTORE` (base64), `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS` (`upload`) and `ANDROID_KEY_PASSWORD` GitHub Actions
  secrets. The key has one password, so both password secrets get the same value.
- Create a Google Cloud service account and turn on the **Google Play Android
  Developer API** in its project. Invite its email in Play Console under **Users
  and permissions**, for Tasfer only, with permission to view app information,
  release to testing tracks and, later, release to production. Add its JSON key
  as the `PLAY_JSON_KEY` secret.

Try the release build on a device before a release that changes native code or a
plugin. Code shrinking runs only in release builds, so a debug build does not
show what it breaks.

To redo the pictures, capture the Android app at 1080x1920 as `writing.png`,
`calendar.png`, `math.png` and `pages.png`, then run from `apps/web`:

```sh
npm --prefix ../../brand ci
npm --prefix skills/run-web ci
node scripts/generate-play-store-images.mjs --captures <folder>
```

## iOS App Store

This directory is the version-controlled source for the iOS App Store listing.
`bundle exec fastlane ios release` stages only the locales enabled by
`IOS_LANGS` in the Fastfile, then uploads that generated copy with the build.
Localized release notes come from `fastlane/release_notes/<lang>.txt`.

Arabic files under `ar-SA/` are intentionally retained but are not currently
uploaded to App Store Connect or TestFlight.

## Before the first release

Fastlane metadata does not replace every App Store Connect setup step. Complete
these once in App Store Connect before dispatching the release workflow:

- Create the iOS app record for bundle ID `app.tasfer`.
- Complete App Privacy answers using Tasfer's actual data practices.
- Complete the age-rating questionnaire, pricing, and availability.
- Review the checked-in English iPhone screenshots under
  `fastlane/screenshots/en-US/` before dispatching the release.
- Confirm the privacy, support, and marketing URLs are publicly reachable.
- Add the four `APP_REVIEW_*` GitHub Actions secrets documented in
  `fastlane/.env.example`.
- Generate an Admin **team key** under App Store Connect **Users and Access →
  Integrations → Team Keys** for the first cloud-signed build. Add its Key ID as
  `ASC_KEY_ID`, the Team Keys page's Issuer ID as `ASC_ISSUER_ID`, and the
  base64-encoded downloaded `.p8` as `ASC_KEY_CONTENT` GitHub Actions secrets.
  All three values must belong to the same active key.
- Add the 10-character Team ID from Apple Developer **Membership details** as
  the `APPLE_TEAM_ID` GitHub Actions secret. It must be the team that owns the
  `app.tasfer` bundle ID.

The release lane uploads the checked-in 6.9-inch iPhone screenshots from
`fastlane/screenshots/en-US/`. No Arabic screenshot directory is sent. Do not
put App Store Connect API keys, review phone numbers, email addresses, or future
demo credentials in this directory.
