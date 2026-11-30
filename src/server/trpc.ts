import { initTRPC, TRPCError } from '@trpc/server';
import { context, reddit } from '@devvit/web/server';
import { z } from 'zod';
import { transformer } from '../shared/transformer';
import type { Context } from './context';
import { dailyGet, dayFor, dayStats, playMatch, PlayError, postDate, type Who } from './core/fuse';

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

export const appRouter = t.router({
  daily: t.router({
    get: publicProcedure.query(async () => dailyGet(await postDay(), await who())),
  }),
  match: t.router({
    play: publicProcedure
      .input(z.object({ no: z.number().int().min(1).max(3), starts: z.array(z.number().int()).min(1).max(2) }))
      .mutation(async ({ input }) => {
        try {
          return await playMatch(await postDay(), await who(), input.no, input.starts);
        } catch (e) {
          if (e instanceof PlayError) throw new TRPCError({ code: 'BAD_REQUEST', message: e.message });
          throw e;
        }
      }),
  }),
  stats: t.router({
    get: publicProcedure.query(async () => dayStats(await postDay())),
  }),
  comment: t.router({
    share: publicProcedure.input(z.object({ text: z.string().min(1).max(500) })).mutation(async ({ input }) => {
      if (!context.userId || !context.postId) throw new TRPCError({ code: 'UNAUTHORIZED' });
      const c = await reddit.submitComment({ id: context.postId, text: input.text, runAs: 'USER' });
      return { id: c.id };
    }),
  }),
});

export type AppRouter = typeof appRouter;
