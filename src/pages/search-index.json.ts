import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import {
  sortPostsNewestFirst,
  stripMarkdown,
  getExcerpt,
  getReadingTimeMinutes,
  formatDate,
} from '../utils/posts';

export const GET: APIRoute = async () => {
  const posts = sortPostsNewestFirst(await getCollection('blog'));

  const index = posts.map((post) => {
    const plainBody = stripMarkdown(post.body || '');
    return {
      id: post.id,
      title: post.data.title,
      date: formatDate(post.data.pubDate),
      year: post.data.pubDate.getFullYear(),
      readingTime: getReadingTimeMinutes(post.body),
      excerpt: getExcerpt(post.body, 175),
      body: plainBody.toLowerCase(),
    };
  });

  return new Response(JSON.stringify(index), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
};
