/**
 * TEMPORARY: login is closed until Mirra goes live.
 *
 * While this is `false`, every login, sign-up and password page shows `pages/LoginClosed.tsx`, which
 * points people to the waitlist at /join. The guest link in the phone menu and the account links on
 * the Join page are hidden too. The real pages are untouched.
 *
 * To open login again, set this to `true`. Once Mirra is live, delete this file, `LoginClosed.tsx`
 * and every use of `LOGIN_OPEN`.
 *
 * This only closes the pages. The API still accepts logins, and people who are already signed in
 * stay signed in.
 */
export const LOGIN_OPEN: boolean = false;
