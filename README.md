# Salyut

A daily chain-reaction puzzle for Reddit. Every day there is one new board, the same for everyone. Light the right piece
and the whole board goes up in one chain. You get three matches to find it.

*Salyut* (салют, "sal-YOOT") is Russian for a fireworks salute.

## How to play

1. Open today's Salyut post and tap **Play**.
2. Tap a piece to light it. Hold a piece to see what its blast will reach.
3. Every piece the blast reaches lights too, and the chain keeps going until nothing new catches.
4. Clear every piece with one match and the board is **swept**. You have three matches a day; your score is the match
   you swept on.

Pieces:

- **Cracker** (red): blasts the 8 cells around it.
- **Star** (gold): blasts 3 cells in each straight direction.
- **Rocket** (pink): blasts its whole row or its whole column, the way it points.

On Saturdays and Sundays you get **two sparks**: pick two pieces and they light together.

After the game you see how the subreddit did today, where people lit first, your streak, and a practice mode to find
the sweep yourself.

## Sharing your result

- **Copy result** copies a short, spoiler-free grid.
- **Comment my score** posts that grid as a reply under the pinned score thread, from your own account. You see the exact
  text first and nothing is posted until you confirm. You can delete the comment on Reddit like any other.

Sharing is optional. It never affects your game.

## For moderators

- Install the app on your subreddit. A new Salyut post is created every day at 00:00 UTC.
- To create today's post by hand, use the subreddit menu item **Create today's Salyut post** (moderators only).
- The app account pins one comment in each daily post that score comments reply to, so the comment section stays
  readable.

## Data and privacy

Salyut stores only what the game needs, in the app's own Reddit-hosted storage:

- your Reddit user ID with your matches, result and streak for each day;
- the username of the first person to sweep each day, shown on that day's post ("first sweep by u/...");
- counts across all players (how many finished, on which match, where people lit first).

All of these are deleted automatically within 30 days. Nothing is sent outside Reddit, and nothing is sold or shared.
Sound, reduce motion and reduce flashing settings are saved only in your browser.

## Accessibility

- Sound is off until you tap, and there is a mute button.
- **Reduce motion** and **Reduce flashing** are in the ⚙️ settings. Flashes are kept to at most three per second.

## Support

Found a bug or a board that looks wrong? Send modmail to r/thimble_daily_dev.

## Licences

Fonts: Bungee and Baloo 2 (SIL Open Font License, texts in `src/client/fuse/fonts`). Sound: ZzFX (MIT). Haptics:
web-haptics (MIT). Built on Reddit's Devvit template (BSD, see `LICENSE`).
