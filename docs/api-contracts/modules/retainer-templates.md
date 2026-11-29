---
module: retainer-templates
contract_version: 2.1.0
frozen_at: 2026-11-30
frozen_by: entity-agnostic-templates-2026-11-30
base_url: /v1/operations/templates
---

# /v1/operations/templates — Retainer Templates & Recurrence API Contract

## Overview
Provides reusable templates for recurring client service retainers. Manages template definitions, manual annual recurrence schedules, and idempotent work request graph generation. Template generation reuses the P0-D work request creation pipeline directly to produce full four-phase workflows with anti-duplicate period tracking.

- **Guards:** Authenticated, entity-scoped (`X-Active-Entity: ATA|LTA`).
- **Base Paths:** `/v1/operations/templates` and `/v1/operations/retainer-templates` (aliased under `/v1/work-requests/templates`).
- **Recurrence Doctrine:** Strictly manual; no background scheduler or cron daemons.
- **Scope (since `2.1.0`):** A template is either **scoped** (`is_shared = false`, bound to one `entity_id`) or **shared** (`is_shared = true`, visible in every entity workspace). Mutating a shared template requires entitlement to every entity.

---

## 1. RBAC Permissions Matrix

| Endpoint | Action | Allowed Roles | Guard Key |
| :--- | :--- | :--- | :--- |
| `GET /templates` | List active templates | Manager, Admin | `retainers:use` |
| `POST /templates` | Create template | Admin only | `retainers:edit` |
| `PUT /templates/:id` | Update template | Admin only | `retainers:edit` |
| `DELETE /templates/:id` | Delete template | Admin only | `retainers:edit` |
| `POST /templates/:id/generate` | Generate work request | Manager, Admin | `retainers:use` |

---

## 2. Endpoints

### 2.1 `GET /v1/operations/templates`
Lists active (non-deleted) retainer templates for the current entity.

- **Guards:** Authenticated, `retainers:use`.
- **Since-version:** `1.0.0` (recurrence metadata added in `2.0.0`; shared scope added in `2.1.0`).
- **Events Emitted:** None.

#### Scope Filter (since `2.1.0`)
When the active entity is a single entity (`ATA` or `LTA`), the result set is the union:

```
is_shared = true OR entity_id = <active entity>
```

Shared templates therefore appear in both entity workspaces, and a scoped template appears only in its own.

An **omitted `X-Active-Entity` header is not the same as an explicit `ALL`**:

- **Omitted header** — resolves to `ALL` only when the caller is entitled to both ATA and LTA (or holds `ALL`). Otherwise it resolves to the first real entity in the caller's entitlements, and the `is_shared OR entity_id = …` filter above still applies.
- **Explicit `ALL`** — skips the scope filter entirely (the module passes the `ALL` sentinel and builds no `entity_id` predicate), but requires the same both-entity entitlement. A caller entitled to only one entity receives **`403 Forbidden` — "Consolidated view requires access to both ATA and LTA entities"**.

#### Response (200 OK)
Returns `{ data: Template[] }`. Each template object carries both spellings of the scope flag:

| Field | Type | Description |
| :--- | :--- | :--- |
| `is_shared` | boolean | Database column spelling |
| `isShared` | boolean | Camel-case alias; always equal to `is_shared` |
| `entity` | string \| null | Entity code, or the entity UUID if the code cannot be resolved (provenance for shared templates) |

---

### 2.2 `POST /v1/operations/templates`
Creates a new retainer template.

- **Guards:** Authenticated, `retainers:edit` (Admin, Manager).
- **Since-version:** `2.0.0` (P0-E `recurrence` column support; shared scope added in `2.1.0`).
- **Events Emitted:** None.

#### Request Body (Zod: `retainerTemplateSchema`)
| Field | Type | Required | Default | Description |
| :--- | :--- | :---: | :---: | :--- |
| `name` / `title` | string (1–255) | Yes | — | Template display name |
| `description` | string (max 2000) \| null | No | — | Template description |
| `clientId` / `client_id` | UUID \| null | No | — | Associated client ID |
| `isShared` / `is_shared` | boolean | No | `false` (scoped) | Cross-entity scope. See §2.2.1. |
| `entity` | enum (`ATA`, `LTA`) | No | Explicit `entity` → client's entity (shared only) → middleware fallback | Scope entity for a scoped template; provenance entity for a shared one. The middleware fallback is the caller's first entitled entity (under an `ALL` header there is no active entity) |
| `templateType` / `template_type` | enum (`retainer`, `other`) | No | `retainer` | Template kind |
| `schedule` | string (max 50) \| null | No | — | Schedule description |
| `priority` | string (max 50) \| null | No | `Normal` | Default WR priority |
| `pfAmount` / `pf_amount` | number (non-negative) | No | 0 | Professional fee amount |
| `recurrence` | enum (`none`, `annual`) | No | `none` | Recurrence type |
| `tasks` | array of `taskTemplateSchema` | No | `[]` | Pre-configured task template blueprints |

#### 2.2.1 Scope Resolution (since `2.1.0`)
- **Omitted `isShared` / `is_shared` → scoped** (`is_shared = false`). The API preserves the legacy scoped behavior when the field is absent. The SPA's "Both" choice is implemented client-side: the SPA sends `isShared: true` by default, so a request from the current SPA is shared unless it explicitly sends `false`.
- **`isShared: true` requires entitlement to every entity.** Without it the request fails with `403 FORBIDDEN`.
- **A new template stores `entity_id` from this order:** explicit `entity` → the selected client's entity (shared templates only; `other` templates discard the client and therefore cannot contribute) → the middleware fallback (the caller's first entitled entity).
- **A shared template's `entity_id` is provenance only.** It does not restrict which entity can generate from the template.
- **A scoped template must target an entity the caller is entitled to.** The client, when supplied, must belong to that same entity.
- The response echoes `is_shared` and `isShared`.

#### Error Vocabulary
| Status | Code | Trigger Condition |
| :--- | :--- | :--- |
| `400 Bad Request` | `VALIDATION_ERROR` | Missing title/name or invalid recurrence enum value |
| `400 Bad Request` | `CLIENT_NOT_FOUND` | A shared template references a client that cannot be resolved |
| `400 Bad Request` | `CLIENT_ENTITY_MISMATCH` | A scoped template's client belongs to a different entity |
| `403 Forbidden` | `FORBIDDEN` | Missing `retainers:edit`; creating a shared template without entitlement to every entity; or a scoped template targeting an entity the caller cannot access |

---

### 2.3 `PUT /v1/operations/templates/:templateId`
Updates an existing retainer template.

- **Guards:** Authenticated, `retainers:edit` (Admin, Manager).
- **Since-version:** `1.0.0` (scope rules added in `2.1.0`).
- **Events Emitted:** None.

#### Scope Rules (since `2.1.0`)
- **Omitted `isShared` / `is_shared` preserves the existing scope.** A template is never silently promoted or demoted by an unrelated update.
- **Editing a template that is already shared requires entitlement to every entity.** Any edit affects every workspace.
- **Promoting a scoped template to shared requires the same all-entity entitlement.** Missing it returns `403 FORBIDDEN`.
- **Demoting a shared template to scoped uses the `entity` field, not `entity_id`.** The PUT body accepts `entity` (`ATA` | `LTA`); unknown keys such as `entity_id` are stripped by request validation and ignored, so the API falls back to the template's existing entity. Omission therefore succeeds whenever the template already has an `entity_id`; `400 VALIDATION_ERROR` (`TEMPLATE_ENTITY_REQUIRED`) fires only when that fallback is null. A `shared → scoped` change also requires all-entity entitlement, because it edits a shared template.
- **A target entity outside the caller's entitlement returns `403 FORBIDDEN`** — "No access to the template target entity".
- **A scoped template must remain reachable by the caller.** A caller without entitlement to the template's current entity receives `404 NOT_FOUND`, and a scoped template from another entity is likewise `404` rather than `403` to avoid disclosing its existence.
- **A shared template may reference a client from any entity;** a scoped template's client must belong to its own entity.
- The response echoes `is_shared` and `isShared`.

---

### 2.4 `DELETE /v1/operations/templates/:templateId`
Soft-deletes a retainer template (`deleted_at = now()`).

- **Guards:** Authenticated, `retainers:edit` (Admin, Manager).
- **Since-version:** `1.0.0` (shared-scope rule added in `2.1.0`).
- **Events Emitted:** None.

#### Scope Rules (since `2.1.0`)
- **Deleting a shared template requires entitlement to every entity** (`403 FORBIDDEN` otherwise) — deletion removes it from every workspace.
- **Deleting a scoped template requires entitlement to its own entity;** a caller without it, or presenting a different active entity, receives `404 NOT_FOUND`.

---

### 2.5 `POST /v1/operations/templates/:templateId/generate`
Generates a complete phase-model work request from the template, recording a generation entry in `retainer_template_generations`.

- **Guards:** Authenticated, `retainers:use` (Manager and Admin).
- **Since-version:** `2.0.0` (P0-E P0-D pipeline reuse, anti-duplicate period label; target-entity resolution and per-entity periods added in `2.1.0`).
- **Events Emitted:** None.

#### Request Body (Zod: `generateRetainerTemplateSchema`)
| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `entity` | enum (`ATA`, `LTA`) | Conditional | Target entity for the generated work request. Required for a shared template with no client (see §2.5.1) |
| `period_label` / `periodLabel` | string (trimmed, 1–50) | No | Unique recurrence label for the period (e.g. `FY-2026`) |
| `overrides` | object | Yes | Override properties applied to the generated work request; must include a due date |

#### 2.5.1 Generation Target Entity (since `2.1.0`)
A shared template carries no meaningful entity of its own, so the generated work request's entity is resolved in this order:

1. **Explicit `entity`** in the request body. The caller must be entitled to it, else `403 FORBIDDEN`.
2. **The effective client's entity** — `overrides.clientId` / `overrides.client_id`, else the template's `client_id`. An unknown client returns `400 CLIENT_NOT_FOUND`; a client in an entity the caller cannot access returns `403 FORBIDDEN`.
3. **Required for a shared template with no client** — the request fails with `400 VALIDATION_ERROR` (`TARGET_ENTITY_REQUIRED`) rather than guessing.
4. **Otherwise the template's own `entity_id`.** This is the scoped-template fallback and needs no `entity` in the body. The service ignores the request's resolved entity and uses the template's own `entity_id`. The generate route calls `resolveEntity()` (without `allowAll`), so it always produces a concrete entity or fails; under an `ALL` header the middleware falls back to the caller's first entitled entity, and the generate query filters scoped templates to it.

#### 2.5.2 Period Uniqueness (since `2.1.0`)
Period labels are unique **per template and per target entity**: `(template_id, period_label, entity_id)`. The same shared template can therefore be generated for `FY-2026` in both ATA and LTA. Re-generating the same period into the same entity returns `409 CONFLICT`.

#### `overrides` Object Schema
| Field | Type | Required | Description |
| :--- | :--- | :---: | :--- |
| `title` | string (1–255) | No | Work request title override |
| `description` | string (max 2000) | No | Description override |
| `clientId` / `client_id` | UUID | No | Client ID override. Also supplies the target entity when `entity` is omitted |
| `priority` | string (max 50) | No | Priority override |
| `assignedTo` / `assigned_to` | UUID | No | Primary assignee override |
| `coAssignees` / `co_assignees` | array of strings | No | Multi-assignee override |
| `dueDate` / `due_date` | ISO date or timestamp string | Yes (one alias) | Required due date for both retainer and other template generation. Missing, null, empty, or invalid dates return `400 VALIDATION_ERROR`. |

#### Response (201 Created)
Returns the generated work request object with embedded `generation` metadata containing `period_label`, `template_id`, `generated_at`, and `entity_id`.

`generation.entity_id` is **nullable during rollout**. Rows written before migration `000082` may carry `entity_id: null`; the API treats a `null` generation row as matching every entity when checking for an existing period, so a legacy row still blocks a duplicate. Clients must tolerate `null` and must not assume the field is present. Once the rollout backfill completes, it will be populated and enforced `NOT NULL`.

#### Error Vocabulary
| Status | Code | Trigger Condition |
| :--- | :--- | :--- |
| `400 Bad Request` | `VALIDATION_ERROR` | Invalid UUID or period label formatting |
| `400 Bad Request` | `PERIOD_LABEL_REQUIRED` | Template recurrence is `annual` and no `period_label` / `periodLabel` is supplied |
| `400 Bad Request` | `TARGET_ENTITY_REQUIRED` | Shared template with no client and no explicit `entity` |
| `400 Bad Request` | `CLIENT_NOT_FOUND` | Effective client cannot be resolved |
| `403 Forbidden` | `FORBIDDEN` | Missing `retainers:use`, or no access to the target entity |
| `404 Not Found` | `NOT_FOUND` | Template ID not found, deleted, or outside the caller's scope |
| `409 Conflict` | `DUPLICATE_PERIOD_GENERATION` | Template has already been generated for the specified `period_label` in the target entity |
