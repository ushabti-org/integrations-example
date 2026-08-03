/**
 * Extension point. Empty on purpose.
 *
 * The console dispatches DOM events at the points where extra UI makes sense;
 * anything that wants to add to the page listens here rather than editing
 * app.js. Keeping the seam explicit means an integration can be added or
 * removed without the core needing to know it existed.
 *
 * Events on `document`:
 *
 *   console:detail   { submission, orgId, locked }
 *     Fired after the detail pane renders, and after every re-render. A
 *     listener that injects UI must be safe to run repeatedly, since the pane
 *     is rebuilt from scratch each time.
 *
 *     `submission` is null when nothing is selected.
 *
 * Anything appended to the detail pane is discarded on the next render, so
 * listeners should append rather than assume their nodes persist.
 */
