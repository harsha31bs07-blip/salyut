import { initTRPC, TRPCError } from '@trpc/server';
import { context, reddit } from '@devvit/web/server';
import { z } from 'zod';
import { transformer } from '../shared/transformer';
import type { Context } from './context';
import { ensureTodayPost } from './core/post';
import { dailyGet, dayFor, dayStats, flairMine, myDay, playMatch, PlayError, postDate, recap, scoreComment, shareScore, type Day, type Who } from './core/fuse';

const t = initTRPC.context<Context>().create({ transformer });

export const router = t.router;
export const publicProcedure = t.procedure;

async function who(): Promise<Who> {
  const userId = context.userId;
  return { userId, username: userId ? ((await reddit.getCurrentUsername()) ?? null) : null };
}

async function postDay() {
  const date = await postDate(context.postId);
  const day = dayFor(date);
  if (!day) throw new TRPCError({ code: 'NOT_FOUND', message: `no puzzle for ${date}` });
  return day;
}

async function scoreAction<T>(action: (day: Day, userId: string, postId: `t3_${string}`) => Promise<T>): Promise<T> {
  const { userId, postId } = context;
  if (!userId || !postId) throw new TRPCError({ code: 'UNAUTHORIZED' });
  try {
    return await action(await postDay(), userId, postId);
  } catch (e) {
    if (e instanceof PlayError) throw new TRPCError({ code: 'BAD_REQUEST', message: e.message });
    throw e;
  }
}

export const appRouter = t.router({
  daily: t.router({
    get: publicProcedure.query(async () => {
      const day = await postDay();
      await ensureTodayPost(day.date);
      return dailyGet(day, await who());
    }),
  }),
  match: t.router({
    play: publicProcedure
      .input(z.object({ no: z.number().int().min(1).max(3), starts: z.array(z.number().int()).min(1).max(2), date: z.string().optional() }))
      .mutation(async ({ input }) => {
        try {
          const day = await postDay();
          if (input.date !== undefined && input.date !== day.date) {
            throw new TRPCError({ code: 'CONFLICT', message: 'puzzle changed' });
          }
          return await playMatch(day, await who(), input.no, input.starts);
        } catch (e) {
          if (e instanceof PlayError) throw new TRPCError({ code: 'BAD_REQUEST', message: e.message });
          throw e;
        }
      }),
  }),
  flair: t.router({
    /** Opt-in: set the caller's streak flair in this subreddit. Null when a flair they or the mods chose is kept. */
    set: publicProcedure.mutation(async () => {
      try {
        return await flairMine(await postDay(), await who());
      } catch (e) {
        if (e instanceof PlayError) throw new TRPCError({ code: 'BAD_REQUEST', message: e.message });
        throw e;
      }
    }),
  }),
  stats: t.router({
    get: publicProcedure
      .input(z.object({ roster: z.boolean() }).optional())
      .query(async ({ input }) => dayStats(await postDay(), { roster: input?.roster ?? true })),
    /** The caller's own day, for the splash (no play counted). */
    mine: publicProcedure.query(async () => myDay(await postDay(), await who())),
    recap: publicProcedure.query(async () => {
      const day = await postDay();
      await ensureTodayPost(day.date);
      return recap(day, await who());
    }),
  }),
  comment: t.router({
    preview: publicProcedure.query(() => scoreAction(scoreComment)),
    share: publicProcedure.mutation(() => scoreAction(shareScore)),
  }),
});

export type AppRouter = typeof appRouter;
