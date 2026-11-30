import type { TemplateScope } from '@/features/operations/api/types';

export interface TemplateScopeEntitlement {
  canAccessATA: boolean;
  canAccessLTA: boolean;
  canShare: boolean;
}

/**
 * Derives which template scopes the signed-in user may choose.
 * `ALL` implies access to every entity.
 */
export function deriveScopeEntitlement(
  entities?: readonly string[] | null
): TemplateScopeEntitlement {
  const list = (entities ?? []).map((e) => String(e).trim().toUpperCase());
  const hasAllEntities = list.includes('ALL');
  const canAccessATA = hasAllEntities || list.includes('ATA');
  const canAccessLTA = hasAllEntities || list.includes('LTA');
  return {
    canAccessATA,
    canAccessLTA,
    canShare: canAccessATA && canAccessLTA,
  };
}

/**
 * Default scope for a new template. Derives from entitlement first so a
 * single-entity user in the ALL workspace still starts on their own entity,
 * and never returns a scope the user has no selector button for.
 */
export function resolveDefaultScope(
  entitlement: TemplateScopeEntitlement,
  activeEntity: string | null
): TemplateScope {
  if (entitlement.canShare) return 'BOTH';
  if (entitlement.canAccessLTA) return 'LTA';
  if (entitlement.canAccessATA) return 'ATA';
  return activeEntity === 'LTA' ? 'LTA' : 'ATA';
}

/**
 * Keeps a restored draft scope within what the user can actually submit.
 * Used for draft restoration only; editing a shared template must never be
 * silently narrowed (the form is locked instead).
 */
export function clampScope(
  scope: TemplateScope,
  entitlement: TemplateScopeEntitlement,
  fallback: TemplateScope
): TemplateScope {
  return !entitlement.canShare && scope === 'BOTH' ? fallback : scope;
}
