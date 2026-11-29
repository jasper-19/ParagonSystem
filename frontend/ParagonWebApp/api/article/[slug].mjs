import { createArticleShellLoader } from '../../server/article-shell.mjs';
import { createArticlePreviewHandler, DEFAULT_API_BASE, DEFAULT_SITE_ORIGIN } from '../../server/article-preview.mjs';
import { deploymentTarget } from '../../server/deployment-target.mjs';

const handler = createArticlePreviewHandler({
  readIndex: createArticleShellLoader(),
  ...deploymentTarget({ apiBase: DEFAULT_API_BASE, siteOrigin: DEFAULT_SITE_ORIGIN }),
});

export const GET = handler;
export const HEAD = handler;
