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

## Playing together

- **Streak flair:** finishing the daily sets your user flair in the subreddit to "🎆 Salyut · N-day streak". Salyut
  only replaces an empty flair or its own; a flair you or the moderators chose is never touched.
- **Snoovatars:** the first person to sweep each day is shown with their snoovatar on the post and on the result.
- **Yesterday's recap:** before you play, the post shows yesterday's board number, how many played, how many swept and
  who swept first, plus your current streak. Each day's pinned score thread opens with the same recap.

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
- the username of the first person to sweep each day, shown on that day's post ("first sweep by u/..."), with a link
  to their public snoovatar image;
- a link to your own public snoovatar image, cached for at most a day so the game does not ask Reddit on every load;
- counts across all players (how many finished, on which match, where people lit first).

The streak flair is an ordinary Reddit user flair: you or the moderators can change it at any time, and Salyut
then leaves it alone (an empty flair is filled again the next time you finish). All of the stored data above is deleted automatically within 30 days. Nothing is sent outside Reddit, and nothing is sold or shared.
Sound, reduce motion and reduce flashing settings are saved only in your browser.

## Accessibility

- Sound is off until you tap, and there is a mute button.
- **Reduce motion** and **Reduce flashing** are in the ⚙️ settings. Flashes are kept to at most three per second.

## Support

Found a bug or a board that looks wrong? Send modmail to r/thimble_daily_dev.

## Licences

Fonts: Bungee and Baloo 2 (SIL Open Font License, texts in `src/client/fuse/fonts`). Sound: ZzFX (MIT). Haptics:
web-haptics (MIT). Built on Reddit's Devvit template (BSD, see `LICENSE`).
