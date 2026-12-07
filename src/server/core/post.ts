import { context, reddit, redis } from '@devvit/web/server';
import { GAME_NAME } from '../../shared/api';
import { dayFor, scoreSticky, today } from './fuse';

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const postTitle = (date: string, number: number): string => {
  const d = new Date(date + 'T00:00:00Z');
  return `${GAME_NAME} #${number} · ${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MO[d.getUTCMonth()]}`;
};

/** Creates the post for a puzzle date once; later calls return the same post id. */
export async function createDailyPost(date: string): Promise<string> {
  const day = dayFor(date);
  if (!day) throw new Error(`no puzzle for ${date}`);
  const key = `daypost:${date}`;
  const claim = `pending:${crypto.randomUUID()}`;
  for (let attempt = 0; attempt < 30; attempt++) {
    let value = await redis.get(key);
    if (!value) {
      // A lease, not a lock: a worker that dies mid-post frees the date after five minutes.
      await redis.set(key, claim, { nx: true, expiration: new Date(Date.now() + 300_000) });
      value = await redis.get(key);
    }
    if (value?.startsWith('t3_')) return value;
    if (value === claim) {
      let postId: `t3_${string}`;
      try {
        const post = await reddit.submitCustomPost({
          subredditName: context.subredditName!,
          title: postTitle(date, day.number),
          entry: 'default',
        });
        postId = post.id;
        await redis.set(`postdate:${postId}`, date);
        await redis.set(key, postId);
      } catch (e) {
        await redis.del(key);
        throw e;
      }
      await scoreSticky(postId, day).catch((e: unknown) => console.error('Fuse score thread not created', e));
      return postId;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('daily post is still being posted');
}

/**
 * Backup for the 00:00 UTC cron, which has not fired on every install: when a post from an
 * earlier day is opened and today's post is missing, create it. Never throws into the caller.
 */
export async function ensureTodayPost(viewed: string, now = new Date()): Promise<void> {
  const date = today(now);
  if (viewed >= date || !dayFor(date)) return;
  if ((await redis.get(`daypost:${date}`))?.startsWith('t3_')) return;
  try {
    console.log(`backup daily post ${await createDailyPost(date)}`);
  } catch (e) {
    console.error(`backup daily post failed: ${e}`);
  }
}
