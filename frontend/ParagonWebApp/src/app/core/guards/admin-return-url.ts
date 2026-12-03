import { PRIMARY_OUTLET, UrlSerializer } from '@angular/router';

export function adminReturnUrl(requested: string | null, serializer: UrlSerializer): string | null {
  if (!requested?.startsWith('/admin')) return null;

  try {
    const tree = serializer.parse(requested);
    const primary = tree.root.children[PRIMARY_OUTLET];
    if (!primary || Object.keys(tree.root.children).length !== 1 || primary.hasChildren()) {
      return null;
    }

    const segments = primary.segments;
    if (segments[0]?.path !== 'admin' || segments[1]?.path === 'login') return null;
    if (segments.some(({ path, parameters }) =>
      path === '.' || path === '..' || path.includes('/') || path.includes('\\') ||
      Object.keys(parameters).length > 0
    )) return null;

    return serializer.serialize(tree);
  } catch {
    return null;
  }
}
