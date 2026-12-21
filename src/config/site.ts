export interface NavItem {
  label: string;
  href: string;
}

export const SITE = {
  title: 'ShiningBlack',
  subtitle: '00后，玄学爱好者，深度Vibe Coding',
  description: 'ShiningBlack 的个人技术博客，记录断命笔记、学习笔记与日常随笔。',
  url: 'https://www.shiningblack.xyz',
  author: 'ShiningBlack',
  avatar: '/avatar.jpg',
  email: '2282669851@qq.com',
  github: 'https://github.com/ShiningBlack',
  repo: 'ShiningBlack/blog',
  nav: [
    { label: '首页', href: '/' },
    { label: '文摘', href: '/digests' },
    { label: '归档', href: '/archives' },
    { label: '分类', href: '/categories' },
    { label: '标签', href: '/tags' },
    { label: '项目', href: '/projects' },
    { label: '图库', href: '/gallery' },
    { label: '友链', href: '/friends' },
    { label: '关于', href: '/about' },
  ] as NavItem[],
  giscus: {
    repo: 'ShiningBlack/blog' as `${string}/${string}`,
    repoId: import.meta.env.PUBLIC_GISCUS_REPO_ID || 'R_kgDOV6-ywg',
    category: 'Announcements',
    categoryId: import.meta.env.PUBLIC_GISCUS_CATEGORY_ID || 'DIC_kwDOV6-yws4DL6a2',
    mapping: 'pathname',
    lang: 'zh-CN',
  },
  analytics: {
    cloudflareToken: import.meta.env.PUBLIC_CF_BEACON_TOKEN || '',
    umamiWebsiteId: import.meta.env.PUBLIC_UMAMI_WEBSITE_ID || '',
    umamiScriptUrl: import.meta.env.PUBLIC_UMAMI_SCRIPT_URL || 'https://cloud.umami.is/script.js',
  },
} as const;
