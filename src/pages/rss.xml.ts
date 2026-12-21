import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import type { APIContext } from 'astro';
import { SITE } from '../config/site';
import { isPublished, sortPosts } from '../utils/blog';

export async function GET(context: APIContext) {
  const posts = sortPosts(await getCollection('blog', isPublished));
  return rss({
    title: SITE.title,
    description: SITE.description,
    site: context.site ?? SITE.url,
    items: posts.map((post) => ({
      title: post.data.title,
      pubDate: post.data.pubDate,
      description: post.data.password
        ? '该文章已加密，请访问网页输入密码阅读。'
        : post.data.description,
      link: `/blog/${post.id}/`,
    })),
  });
}
