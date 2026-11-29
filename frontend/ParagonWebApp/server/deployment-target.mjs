const stagingBranch = 'staging/special-issues-pdf-hardening';
const stagingApi = 'https://paragon-api-staging-wf4d.onrender.com/api';

export function isStagingPreview(env = process.env) {
  return env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === stagingBranch;
}

export function deploymentTarget({ apiBase, siteOrigin }, env = process.env) {
  if (isStagingPreview(env)) {
    const previewHost = env.VERCEL_BRANCH_URL || env.VERCEL_URL;
    return { apiBase: stagingApi, siteOrigin: previewHost ? `https://${previewHost}` : siteOrigin };
  }
  return { apiBase: env.PUBLIC_API_BASE_URL || apiBase, siteOrigin: env.PUBLIC_SITE_URL || siteOrigin };
}
