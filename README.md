# Turncoat: rob the vault, then guard it

A daily heist puzzle for Reddit by Sweekly Apps, built on Devvit Web. Entry for Reddit's Game of the Day hackathon.

**The idea.** Every day the subreddit gets one new vault, with guards you have to out-think: you see where their lanterns shine now, never where they will turn next. Escape, post your echo with a calling card, and if the subreddit upvotes it, your echo takes up a guard's lantern for the next thieves and its comment keeps count of the thieves it catches.

## How to play
1. Open today's Turncoat post and tap **Break in**. On your first visit the rules open full screen before your first move, in three short lines, starting with the goal: grab the gem, get back out the door. They close with **Got it** (or Escape on a keyboard), never with a tap beside them. Once you have broken in or escaped before (or this browser has shown you the rules), **Break in** starts play at once. The **?** button opens the rules at any time.
2. Tap a tile next to you to step (or use the arrow keys). **Wait** skips a turn. After your move, every guard either steps one tile the way it faces or turns a quarter left or right; a guard never turns all the way round in one turn.
3. The glow shows what the guards see now, but only the light after your move counts: end your move where a guard's light falls once it has stepped or turned, or walk into a guard, and you are caught: you go back to the door and 1 is added to your score. A lit tile that goes dark as the guard turns away is safe, and the status line says so ("Guard B turned away: safe."). There is no undo, so read where each guard could turn or step next. Tap a guard to see whose echo it carries and which way it faces.
4. Every player of a day faces the same guards doing the same things, so a retry from the door can learn from the last one. A run that reaches 119 ticks is sent back to the door, with nothing added to the score.
5. Your score is the ticks of your escape plus one for every time you were caught, against **par**: the shortest clean escape for the day's guards. The end card shows the escape you just made; when it is not your best of the day, it names your best too, and the replay, your echo, **Post** and **Copy** all use that best.
6. On the end card your escape plays again on the day's guards, with up to three other thieves' escapes beside it. Every escape within the shift (118 ticks) counts and can become an echo.
7. **Post my echo** lets you pick a calling card (one of 8 emblems and one of 12 preset lines, no free text), then adds your route to the post's comments, inside a spoiler tag. The subreddit's upvotes rank the echoes: the top-voted ones carry the guards' lanterns for the players after you, and the most upvoted becomes the **Captain**. When an echo's guard catches a thief, its emblem and line appear on the board and the catch counts on its comment.

Keyboard: arrow keys move, Space waits, R restarts, ? opens the rules.

## Daily content
- A new vault every day at 00:00 UTC from the scheduler. Installing the app posts today's vault at once, and moderators have a subreddit menu item, "Post today's Turncoat vault".
- Vaults mix 30 hand-made layouts (in 8 rotations and mirrors, on up to every 3rd post) with procedurally generated ones, seeded by the post number, so a hand-made layout comes back no sooner than 93 posts later. The guards' moves come from one seed per day; the generator tries seeds until a solver finds a clean escape in the weekday's par range and a test player that reads only the light and where each guard could go next escapes: on Monday within 4 ticks of par; from Tuesday to Sunday with at most 2 catches, but never cleanly within 2 ticks of par, so a fast escape takes planning more than one turn ahead. On those days, walking straight to the gem and back (waiting where needed, never stepping aside) takes more than 4 ticks over par, so going around is what reaches par. From Tuesday to Sunday it also checks that the guards leave two ways home from the gem, leaving it by different tiles and reaching the door within 2 ticks of each other.
- The week gets harder: Monday has 2 guards with short lantern beams, Tuesday to Thursday 3, Friday to Sunday 4, with longer beams from Tuesday (Wednesday excepted).
- Each day starts with the guards carried by the house **night watch**, labelled "Night watch", never shown as players. As players post echoes, the roster changes: it is rebuilt every 15 minutes and when a comment is posted or deleted. Upvotes rank the echoes and the top-voted ones take the guards' seats; the last seat goes to the best echo posted in the last 3 hours, when there is one. Who carries a lantern never changes what the guards do, so every roster of a day has the same par.
- Your roster is frozen when you break in, so the names on the guards stay put while you play.
- Old posts stay playable as an archive. The newest post's landing, how-to and end card link to the day before's post; on an old post the landing and the end card link back to today's. After 30 days their player echoes are gone (see Privacy), so an old vault is guarded by the night watch only.
- In a quiet subreddit, such as the contest's demo subreddit, the guards are mostly the night watch until real players post echoes; the guard chips under the board show which guards are player echoes and which are the night watch. No echoes, comments or votes are made up.

## The Reddit part
- **Comments.** "Post my echo" posts one comment: `Turncoat · echo posted by {name} · route {code}`, your calling card, your result, your route hidden in a spoiler tag, and the echo's catch record. Reddit posts it from the app's account, and it never speaks in your voice. Echo comments are replies under one "watch board" comment per post. The app opens that comment with each daily post, and it starts with the three-line rules.
- **Live catch record.** When an echo's catch count changes, the app edits its comment's status line: "No thieves caught yet" or "Caught 7 thieves so far · on watch since 14:05 UTC". It states a count and never asks for votes.
- **Upvotes** decide which echoes stand watch, and the top one becomes Captain.
- **Streaks** count the days in a row you escaped the day's vault.
- The next day's first screen tells you who was Captain and, if your echo stood watch, how many thieves it spotted.

## Privacy
- Stored: your Reddit user id with your best score, your escape route, your streak and the day's game counters (which guard roster you played, which echoes already spotted you, how many thieves your echo spotted, and a 15-second lock against double submits). Routes of players who did not post appear only without a name, as unnamed thieves in other players' end-card replay. If you press **Post my echo**, your Reddit username and the calling card you picked are also stored, so they can be shown on your echo and in the comment. Your browser also remembers whether it has shown you the how-to and the help tip (one flag, no id).
- Why: to score the day, keep your streak, and run echoes as guards. Your name is shown to others only after you press "Post my echo".
- Remove it: **Remove my echo** on the end card deletes the comment, the stored username, the calling card and the route in your record at once. An unnamed copy of the route can stay in that day's stored guard lists, and your score and counters stay under your user id, until the day's records expire. If you delete your echo comment, a moderator removes it, or your account is deleted, the echo and your name are dropped (within a day for the last two). A day's records expire 30 days after that day's post; echo comments are deleted when their post is 29 days old (retried every 15 minutes; a delete still failing on day 33 is logged and done by hand, so no echo comment stays up past day 40); the list of echo comment ids (no names) expires after 40 days and the list of post dates (no personal data) after 400 days; a streak record expires a year after your last escape.
- Sweekly Apps LLC, contact support@sweekly.app. Storage is Devvit Redis only; the app calls no outside servers. Logged-out players can play, and nothing about them is saved on the server.

## Layout
| Path | What |
| --- | --- |
| `src/core/` | Pure game core: layouts, daily generator, tick rules, solver, roster selection, end-card replay, share text |
| `src/server/` | Devvit server: state, start, submit, echo post and removal, roster refresh, daily post, triggers, menu |
| `src/client/` | The web view (no framework, SVG): first screen, board, end card, sounds (muted by default) |
| `dev/` | In-memory store, a fake comments API and a local preview server for screenshots and playtests (never deployed) |
| `test/` | `node --test`: core and server logic |

## Commands
```
npm install
npm test
npm run typecheck
npm run build
npm run preview
npx devvit playtest
npx devvit upload
```
`npm run preview` serves the game on http://localhost:5173 with a demo community (players named `demo-…`). `npx devvit playtest` and `npx devvit upload` need `npx devvit login` once, with the app's Reddit account.

Original mechanic; not a port or a copy of an existing game. Built with AI coding assistance. Third-party open-source components are listed in NOTICE under their own licences; all other rights in the submission, to the extent they exist, are held by Sweekly Apps LLC. MIT licence (`LICENSE`); asset sources in `PROVENANCE.md`.
