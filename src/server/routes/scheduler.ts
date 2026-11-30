import { Hono } from 'hono';
import type { TaskResponse } from '@devvit/web/server';
import { createDailyPost } from '../core/post';
import { today } from '../core/fuse';

export const scheduler = new Hono();

scheduler.post('/daily-post', async (c) => {
  try {
    const id = await createDailyPost(today());
    console.log(`daily post ${id}`);
    return c.json<TaskResponse>({}, 200);
  } catch (error) {
    console.error(`daily post failed: ${error}`);
    return c.json<TaskResponse>({}, 500);
  }
});
