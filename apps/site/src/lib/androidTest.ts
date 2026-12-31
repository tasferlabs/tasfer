/**
 * The test of the Android app on Google Play, and how people join it: they
 * join a Google Group, then opt in on Google Play. Tasfer runs no sign-up of
 * its own, so no address is ever sent to a server of ours.
 */

/**
 * The testers' Google Group (tasfer-testers@googlegroups.com). Its About page:
 * the group's front page tells anyone signed out that they have no permission.
 */
export const ANDROID_TEST_GROUP_URL =
  "https://groups.google.com/g/tasfer-testers/about";

/** Google Play's opt-in page for the app id (app.tasfer). */
export const ANDROID_TEST_PLAY_URL =
  "https://play.google.com/apps/testing/app.tasfer";

/**
 * True while the test is published in Play Console with the group as its
 * testers. Without that, the opt-in page above is a dead end. Set it to false
 * when the test closes. The privacy policy's line about testers comes and goes
 * with it, so set its LAST_UPDATED the same day.
 */
const PUBLISHED: boolean = true;

/**
 * Whether the site offers the test, on the download page and in the privacy
 * policy. `next dev` always shows it.
 */
export const ANDROID_TEST_OPEN =
  process.env.NODE_ENV === "development" || PUBLISHED;
