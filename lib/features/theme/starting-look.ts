/**
 * The first-paint hint for a brand-new account.
 *
 * The look reaches a browser two ways: the pre-hydration script reads the
 * settings cache in localStorage, and the settings store fetches
 * `/api/user/settings` after hydration. A browser that has never seen this
 * account has no cache, so its first paint would be Classic and then switch once
 * the fetch lands — on the very first screen a new person ever sees.
 *
 * So account creation also leaves this short-lived cookie. The pre-hydration
 * script reads it ONLY when nothing is cached; once the settings fetch has
 * filled the cache, the cache wins and this cookie is ignored. It expires in
 * minutes, so it cannot outlive the first sessions and go stale against a look
 * the person later chose.
 *
 * Plain constants, no imports: the theme script and the routes both read them.
 */
export const STARTING_LOOK_COOKIE = "dg_look";
export const STARTING_LOOK_MAX_AGE_SECONDS = 10 * 60;
