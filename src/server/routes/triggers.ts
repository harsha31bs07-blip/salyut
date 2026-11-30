import { context } from '@devvit/web/server';
import { Hono } from 'hono';
import type { OnAppInstallRequest, TriggerResponse } from '@devvit/web/shared';

import { createDailyPost } from '../core/post';
import { today } from '../core/fuse';

export const triggers = new Hono();

triggers.post('/on-app-install', async (c) => {
  try {
    const id = await createDailyPost(today());

    const input = await c.req.json<OnAppInstallRequest>();

    return c.json<TriggerResponse>(
      {
        status: 'success',
        message: `Post created in subreddit ${context.subredditName} with id ${id} (trigger: ${input.type})`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    // Never block the install over the first post; the daily job and the mod menu can make it later.
    return c.json<TriggerResponse>({ status: 'success', message: `Installed; first post not created: ${error}` }, 200);
  }
});
