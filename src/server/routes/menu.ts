import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { createDailyPost } from '../core/post';
import { today } from '../core/fuse';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const id = await createDailyPost(today());
    return c.json<UiResponse>({ navigateTo: `https://reddit.com/comments/${id.replace(/^t3_/, '')}` }, 200);
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>({ showToast: "Failed to create today's post" }, 400);
  }
});
