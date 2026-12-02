import { context, reddit, redis } from '@devvit/web/server';
import { GAME_NAME } from '../../shared/api';
import { dayFor, scoreSticky } from './fuse';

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
  const existing = await redis.get(`daypost:${date}`);
  if (existing) return existing;
  // Claim the date first so a parallel call (cron + menu) cannot make a second post.
  const claim = `pending:${Date.now()}`;
  await redis.set(`daypost:${date}`, claim, { nx: true });
  const owner = await redis.get(`daypost:${date}`);
  if (owner !== claim) return owner!;
  let postId: `t3_${string}`;
  try {
    const post = await reddit.submitCustomPost({
      subredditName: context.subredditName!,
      title: postTitle(date, day.number),
      entry: 'default',
    });
    await Promise.all([redis.set(`daypost:${date}`, post.id), redis.set(`postdate:${post.id}`, date)]);
    postId = post.id;
  } catch (e) {
    await redis.del(`daypost:${date}`);
    throw e;
  }
  await scoreSticky(postId).catch((e: unknown) => console.error('Fuse score thread not created', e));
  return postId;
}
