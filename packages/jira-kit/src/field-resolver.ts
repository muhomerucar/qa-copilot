import type {
  EvidenceBundle,
  JiraAutoFillSource,
  JiraConditionalRule,
  JiraFieldDefinition,
  JiraFieldValue,
  JiraFindingTypeRule,
  JiraLinkSuggestion,
  JiraProjectProfile,
  JiraTarget,
} from '@qa-copilot/core';
import { redactText, type RedactionOptions } from '@qa-copilot/redaction';
import { formatJiraCloudAdf, formatJiraCloudTextAdf, formatJiraWikiMarkup, normalizeSummary } from './formatters.js';
import {
  JiraSubmissionPayloadSchema,
  type FindingReport,
  type JiraAttachmentInput,
  type JiraIssueLinkInput,
  type JiraSubmissionPayload,
} from './schemas.js';
import type { JiraCreateMetaSnapshot } from './jira-read-schemas.js';

export interface ResolvedJiraField extends JiraFieldDefinition {
  source: 'createmeta' | 'config' | 'merged';
  createmetaRequired: boolean;
  requiredReason?: 'createmeta' | 'config' | 'rule' | 'conditional';
  autoFilled?: boolean;
}

export interface ResolveJiraFieldsInput {
  draft: FindingReport;
  bundle: EvidenceBundle;
  projectProfile?: JiraProjectProfile | undefined;
  findingRule?: JiraFindingTypeRule | undefined;
  createMeta?: JiraCreateMetaSnapshot | undefined;
  currentValues?: Record<string, JiraFieldValue>;
  touchedFieldIds?: ReadonlySet<string>;
  promotedRequiredFieldIds?: ReadonlySet<string>;
  pinnedFieldIds?: ReadonlySet<string>;
}

export interface ResolvedJiraFormState {
  issueTypeName: string;
  /** Canlı Jira şeması (createmeta) yüklendi mi? Yüklendiyse şemada olmayan alanlar gönderilmez. */
  liveSchema: boolean;
  allFields: ResolvedJiraField[];
  visibleRequiredFields: ResolvedJiraField[];
  visibleOptionalFields: ResolvedJiraField[];
  values: Record<string, JiraFieldValue>;
  suggestedLinks: JiraLinkSuggestion[];
}

export interface FieldValidationError {
  fieldId: string;
  label: string;
  message: string;
}

function extractAutoFill(
  draft: FindingReport,
  bundle: EvidenceBundle,
  source: JiraAutoFillSource,
  valueMap?: Record<string, string>,
): JiraFieldValue | undefined {
  let raw: string | undefined;
  switch (source) {
    case 'draft.severity':
      raw = draft.severity;
      break;
    case 'draft.suspectedLayer':
      raw = draft.suspectedLayer;
      break;
    case 'draft.findingCategory':
      raw = draft.findingCategory;
      break;
    case 'draft.environmentSummary':
      raw = draft.environmentSummary;
      break;
    case 'bundle.channel':
      raw = bundle.channel;
      break;
    case 'bundle.environment.appVersion':
      raw = bundle.environment.appVersion;
      break;
    case 'bundle.environment.url':
      raw = bundle.environment.url;
      break;
    case 'bundle.environment.browser':
      raw = bundle.environment.browser;
      break;
    case 'bundle.environment.os':
      raw = bundle.environment.os;
      break;
    case 'bundle.environment.device':
      raw = [bundle.environment.device, bundle.environment.os].filter(Boolean).join(', ') || undefined;
      break;
    case 'static':
      return undefined;
  }

  if (!raw) return undefined;
  return valueMap?.[raw] ?? raw;
}

function isEmptyFieldValue(val: JiraFieldValue | undefined): boolean {
  if (val === undefined) return true;
  if (typeof val === 'string') return val.trim().length === 0;
  if (typeof val === 'number') return !Number.isFinite(val);
  if (typeof val === 'boolean') return false;
  if (Array.isArray(val)) return val.length === 0;
  return !val.parent || val.parent.trim().length === 0;
}

function evaluateCondition(
  val: JiraFieldValue | undefined,
  operator: JiraConditionalRule['when']['operator'],
  target: string | string[] | undefined,
): boolean {
  const strVal =
    typeof val === 'string'
      ? val
      : typeof val === 'number' || typeof val === 'boolean'
        ? String(val)
        : val && !Array.isArray(val)
          ? val.parent
          : undefined;

  switch (operator) {
    case 'notEmpty':
      return !isEmptyFieldValue(val);
    case 'equals':
      return typeof target === 'string' && strVal === target;
    case 'notEquals':
      return typeof target === 'string' && strVal !== target;
    case 'in':
      return Array.isArray(target) && strVal !== undefined && target.includes(strVal);
    case 'contains':
      if (typeof target !== 'string') return false;
      if (Array.isArray(val)) return val.includes(target);
      return strVal !== undefined && strVal.includes(target);
  }
}

/**
 * 2 Katmanlı Dinamik Jira Alan Çözümleyici (DynamicFieldResolver)
 *
 * Katman 1: Canlı Jira createmeta (9.x veya 8.x fallback) — createmeta.required ASLA ezilemez!
 * Katman 2: team-config.json proje profili + bulgu türü kuralı (Fonksiyonel / Regresyon / UI-UX)
 *           + 3 turlu sabit-nokta koşullu kurallar (ScriptRunner/Behaviour uyumlu).
 *
 * Zorunluluk ilkesi (pilot geri bildirimi): gönderimi yalnızca Jira'nın kendisinin zorunlu tuttuğu
 * alanlar durdurur. Ekip profili/kuralı/koşulu bir alanı "zorunlu" yapamaz; yalnızca görünür kılar
 * (formda öne çıkar). Böylece araç Jira'nın istemediği bir şeyi kullanıcıya dayatmaz.
 */
export function resolveJiraFields(input: ResolveJiraFieldsInput): ResolvedJiraFormState {
  const { draft, bundle, projectProfile, findingRule, createMeta } = input;
  const currentValues = input.currentValues ?? {};
  const touched = input.touchedFieldIds ?? new Set<string>();

  const fieldMap = new Map<string, ResolvedJiraField>();

  // 1. Layer 1: Canlı createmeta alanları
  for (const cm of createMeta?.fields ?? []) {
    fieldMap.set(cm.id, {
      ...cm,
      source: 'createmeta',
      createmetaRequired: cm.required,
      ...(cm.required ? { requiredReason: 'createmeta' as const } : {}),
    });
  }

  // 2. Layer 2: Proje kataloğu üzerine birleştir
  for (const cfg of projectProfile?.fieldCatalog ?? []) {
    const existing = fieldMap.get(cfg.id);
    if (existing) {
      const required = existing.createmetaRequired;
      const merged: ResolvedJiraField = {
        ...existing,
        label: cfg.label || existing.label,
        type: existing.jiraSchema ? existing.type : cfg.type,
        required,
        visibility: required || cfg.required ? 'always' : cfg.visibility,
        order: cfg.order,
        source: 'merged',
        createmetaRequired: existing.createmetaRequired,
        ...(existing.hasDefaultValue !== undefined
          ? { hasDefaultValue: existing.hasDefaultValue }
          : cfg.hasDefaultValue !== undefined
            ? { hasDefaultValue: cfg.hasDefaultValue }
            : {}),
        ...(existing.options && existing.options.length > 0
          ? { options: existing.options }
          : cfg.options
            ? { options: cfg.options }
            : {}),
        ...(cfg.helpText ? { helpText: cfg.helpText } : {}),
        ...(cfg.placeholder ? { placeholder: cfg.placeholder } : {}),
        ...(cfg.defaultValue !== undefined ? { defaultValue: cfg.defaultValue } : {}),
        ...(cfg.autoFillSource ? { autoFillSource: cfg.autoFillSource } : {}),
        ...(cfg.valueMap ? { valueMap: cfg.valueMap } : {}),
        ...(required ? { requiredReason: 'createmeta' as const } : {}),
      };
      fieldMap.set(cfg.id, merged);
    } else {
      fieldMap.set(cfg.id, {
        ...cfg,
        required: false,
        visibility: cfg.required ? 'always' : cfg.visibility,
        source: 'config',
        createmetaRequired: false,
      });
    }
  }

  // 3. Bulgu türü kuralını uygula (Fonksiyonel / Regresyon / UI-UX vb.)
  if (findingRule) {
    // Kuralın "zorunlu" listesi yalnızca alanı öne çıkarır (zorunluluğu yalnızca Jira belirler)
    for (const id of findingRule.requiredFields) {
      const f = fieldMap.get(id);
      if (f) f.visibility = 'always';
    }
    for (const id of findingRule.optionalFields) {
      const f = fieldMap.get(id);
      if (f && f.visibility === 'hidden') f.visibility = 'optional';
    }
    for (const id of findingRule.hiddenFields) {
      const f = fieldMap.get(id);
      // GÜVENLİK İNVARYANTI: createmeta zorunlu alanları ASLA gizlenemez
      if (f && !f.createmetaRequired && !findingRule.requiredFields.includes(id)) {
        f.visibility = 'hidden';
      }
    }
    if (findingRule.fieldOverrides) {
      for (const [id, ov] of Object.entries(findingRule.fieldOverrides)) {
        const f = fieldMap.get(id);
        if (!f) continue;
        if (ov.label) f.label = ov.label;
        if (ov.helpText) f.helpText = ov.helpText;
        if (ov.order !== undefined) f.order = ov.order;
        if (ov.defaultValue !== undefined) f.defaultValue = ov.defaultValue;
        if (ov.extraOptions && ov.extraOptions.length > 0) {
          const base = f.options ?? [];
          f.options = [...base, ...ov.extraOptions];
        }
        if (ov.allowedOptionValues && f.options) {
          const allow = new Set(ov.allowedOptionValues);
          f.options = f.options.filter((o) => allow.has(o.value));
        }
      }
    }
  }

  // 4. Başlangıç değerlerini hesapla (kullanıcı elle değiştirdiyse dokunma)
  const values: Record<string, JiraFieldValue> = {};
  for (const [id, field] of fieldMap.entries()) {
    if (touched.has(id) && currentValues[id] !== undefined) {
      values[id] = currentValues[id]!;
      continue;
    }
    if (findingRule?.presetValues?.[id] !== undefined) {
      values[id] = findingRule.presetValues[id]!;
      field.autoFilled = true;
      continue;
    }
    if (field.autoFillSource) {
      const autoVal = extractAutoFill(draft, bundle, field.autoFillSource, field.valueMap);
      if (autoVal !== undefined) {
        values[id] = field.type === 'multi-version' || field.type === 'multi-select' || field.type === 'labels'
          ? [String(autoVal)]
          : autoVal;
        field.autoFilled = true;
        continue;
      }
    }
    if (field.defaultValue !== undefined) {
      values[id] = field.defaultValue;
      field.autoFilled = true;
      continue;
    }
    if (currentValues[id] !== undefined) {
      values[id] = currentValues[id]!;
    }
  }

  // 5. Sabit-nokta koşullu kural motoru (en fazla 3 tur — sonsuz döngü koruması)
  const allConditionalRules: JiraConditionalRule[] = [
    ...(projectProfile?.conditionalRules ?? []),
    ...(findingRule?.conditionalRules ?? []),
  ];

  for (let pass = 0; pass < 3 && allConditionalRules.length > 0; pass++) {
    let changed = false;
    for (const rule of allConditionalRules) {
      const matched = evaluateCondition(values[rule.when.fieldId], rule.when.operator, rule.when.value);
      if (!matched) continue;

      // Koşulun "zorunlu" listesi alanı görünür kılar; gönderimi engellemez
      for (const reqId of rule.then.requireFields ?? []) {
        const f = fieldMap.get(reqId);
        if (f && f.visibility !== 'always') {
          f.visibility = 'always';
          changed = true;
        }
      }

      for (const hideId of rule.then.hideFields ?? []) {
        const f = fieldMap.get(hideId);
        if (f && !f.createmetaRequired && f.visibility !== 'hidden') {
          f.visibility = 'hidden';
          changed = true;
        }
      }

      if (rule.then.restrictOptions) {
        for (const [fId, allowList] of Object.entries(rule.then.restrictOptions)) {
          const f = fieldMap.get(fId);
          if (!f?.options) continue;
          const allowSet = new Set(allowList);
          const filtered = f.options.filter((o) => allowSet.has(o.value));
          if (filtered.length !== f.options.length) {
            f.options = filtered;
            changed = true;
          }
          const cur = values[fId];
          if (typeof cur === 'string' && !allowSet.has(cur)) {
            delete values[fId];
            changed = true;
          }
        }
      }

      if (rule.then.setValues) {
        for (const [fId, nextVal] of Object.entries(rule.then.setValues)) {
          if (!touched.has(fId) && JSON.stringify(values[fId]) !== JSON.stringify(nextVal)) {
            values[fId] = nextVal;
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
  }

  if (input.promotedRequiredFieldIds) {
    for (const id of input.promotedRequiredFieldIds) {
      const f = fieldMap.get(id);
      if (f) {
        f.required = true;
        if (f.visibility === 'optional' || f.visibility === 'hidden') {
          f.visibility = 'always';
        }
      }
    }
  }
  if (input.pinnedFieldIds) {
    for (const id of input.pinnedFieldIds) {
      const f = fieldMap.get(id);
      if (f && f.visibility === 'optional') {
        f.visibility = 'always';
      }
    }
  }

  const allFields = [...fieldMap.values()].sort((a, b) => a.order - b.order);
  const visibleFields = allFields.filter((field) => field.visibility !== 'hidden' && (!createMeta || field.source !== 'config'));
  const visibleRequiredFields = visibleFields.filter((field) => field.required);
  // Öne çıkarılan (always) alanlar önce, sonra isteğe bağlılar; her grup kendi sırasında
  const visibleOptionalFields = visibleFields
    .filter((field) => !field.required)
    .sort((a, b) => Number(b.visibility === 'always') - Number(a.visibility === 'always'));

  const issueTypeName =
    findingRule?.issueTypeOverride ??
    createMeta?.issueTypeName ??
    projectProfile?.defaultIssueType ??
    'Bug';

  return {
    issueTypeName,
    liveSchema: Boolean(createMeta),
    allFields,
    visibleRequiredFields,
    visibleOptionalFields,
    values,
    suggestedLinks: findingRule?.suggestedLinks ?? [],
  };
}

/** Gönderim öncesi deterministik doğrulama */
export function validateResolvedFields(
  resolved: ResolvedJiraFormState,
  linkValues: Record<string, string> = {},
): FieldValidationError[] {
  const errors: FieldValidationError[] = [];

  for (const field of resolved.visibleRequiredFields) {
    if (field.type === 'unsupported') {
      if (!field.hasDefaultValue) {
        const schemaHint = field.jiraSchema?.custom ?? field.jiraSchema?.type ?? 'bilinmeyen tip';
        errors.push({
          fieldId: field.id,
          label: field.label,
          message: `"${field.label}" alanı (${schemaHint}) bu sürümde desteklenmiyor; kaydı doğrudan Jira arayüzünden tamamlayın.`,
        });
      }
      continue;
    }

    const val = resolved.values[field.id];
    if (isEmptyFieldValue(val)) {
      if (field.hasDefaultValue) continue;
      errors.push({ fieldId: field.id, label: field.label, message: 'Jira bu alanı zorunlu tutuyor.' });
      continue;
    }

    if (field.type === 'date' && typeof val === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      errors.push({ fieldId: field.id, label: field.label, message: 'Tarih YYYY-AA-GG biçiminde olmalıdır.' });
    }
  }

  for (const link of resolved.suggestedLinks) {
    // İlişkili kayıt isteğe bağlıdır; yalnızca girildiyse biçimi denetlenir
    const key = (linkValues[link.label] ?? '').trim().toUpperCase();
    if (key && !/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) {
      errors.push({
        fieldId: `link:${link.label}`,
        label: link.label,
        message: 'Geçerli Jira kayıt anahtarı girin (ör. DEMO-42).',
      });
    }
  }

  return errors;
}

function findOptionId(field: JiraFieldDefinition, value: string): string | undefined {
  return field.options?.find((o) => o.value === value)?.id;
}

/**
 * Her JiraFieldType değerini Jira Data Center REST v2 / Cloud wire formatına çevirir.
 * - priority: { id | name } ({ value } geçersiz!)
 * - customfield select: { id | value }
 * - multi-select / checkbox: [{ id | value }]
 * - cascading-select: { value, child?: { value } }
 * - version / multi-version / component: { id | name } veya dizi
 * - user: DC -> { name }, Cloud -> { accountId }
 */
export function serializeJiraFieldValue(
  field: JiraFieldDefinition,
  rawValue: JiraFieldValue | undefined,
  target: JiraTarget,
  redactionOptions?: RedactionOptions,
): unknown {
  if (isEmptyFieldValue(rawValue)) return undefined;

  const isPriority = field.id === 'priority' || field.jiraSchema?.system === 'priority';

  switch (field.type) {
    case 'text':
    case 'textarea': {
      const raw = String(rawValue).trim();
      if (field.jiraSchema?.custom?.toLowerCase().endsWith(':url')) return raw;
      const text = redactText(raw, redactionOptions).sanitized;
      const multiline = field.type === 'textarea' || field.id === 'environment' || field.jiraSchema?.system === 'environment';
      return target === 'cloud' && multiline ? formatJiraCloudTextAdf(text) : text;
    }
    case 'date':
    case 'datetime':
    case 'epic-link':
      return String(rawValue).trim();

    case 'number':
    case 'sprint': {
      const n = Number(rawValue);
      return Number.isFinite(n) ? n : undefined;
    }

    case 'select': {
      const str = String(rawValue);
      const id = findOptionId(field, str);
      if (isPriority) return id ? { id } : { name: str };
      return id ? { id } : { value: str };
    }

    case 'multi-select':
    case 'checkbox': {
      const arr = Array.isArray(rawValue) ? rawValue : [String(rawValue)];
      return arr
        .map((v) => v.trim())
        .filter(Boolean)
        .map((v) => {
          const id = findOptionId(field, v);
          return id ? { id } : { value: v };
        });
    }

    case 'cascading-select': {
      if (typeof rawValue === 'object' && !Array.isArray(rawValue)) {
        const parentOpt = field.options?.find((o) => o.value === rawValue.parent);
        const out: Record<string, unknown> = parentOpt?.id
          ? { id: parentOpt.id }
          : { value: rawValue.parent };
        if (rawValue.child) {
          const childOpt = parentOpt?.children?.find((c) => c.value === rawValue.child);
          out.child = childOpt?.id ? { id: childOpt.id } : { value: rawValue.child };
        }
        return out;
      }
      return { value: String(rawValue) };
    }

    case 'version':
    case 'component': {
      const str = String(rawValue).trim();
      const id = findOptionId(field, str);
      return id ? { id } : { name: str };
    }

    case 'multi-version':
    case 'multi-component': {
      const arr = Array.isArray(rawValue)
        ? rawValue
        : String(rawValue)
            .split(',')
            .map((s) => s.trim());
      return arr.filter(Boolean).map((v) => {
        const id = findOptionId(field, v);
        return id ? { id } : { name: v };
      });
    }

    case 'labels': {
      const arr = Array.isArray(rawValue)
        ? rawValue
        : String(rawValue)
            .split(',')
            .map((s) => s.trim());
      // Jira etiketlerinde boşluk yasaktır -> alt çizgiye normalize edilir
      return arr.filter(Boolean).map((s) => s.replace(/\s+/g, '_'));
    }

    case 'user': {
      const u = String(rawValue).trim();
      return u ? (target === 'cloud' ? { accountId: u } : { name: u }) : undefined;
    }

    case 'multi-user': {
      const rawList = Array.isArray(rawValue)
        ? rawValue
        : String(rawValue)
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean);
      const users = rawList.map((v) => String(v).trim()).filter(Boolean);
      if (users.length === 0) return undefined;
      return users.map((u) => (target === 'cloud' ? { accountId: u } : { name: u }));
    }

    case 'issue-picker': {
      const k = String(rawValue).trim();
      if (!k) return undefined;
      return field.id === 'parent' || field.jiraSchema?.type === 'issuelink' ? { key: k } : k;
    }

    case 'multi-issue-picker': {
      const rawList = Array.isArray(rawValue)
        ? rawValue
        : String(rawValue)
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean);
      const keys = rawList.map((v) => String(v).trim()).filter(Boolean);
      if (keys.length === 0) return undefined;
      return field.jiraSchema?.items === 'issue' || field.jiraSchema?.type === 'issuelink'
        ? keys.map((k) => ({ key: k }))
        : keys;
    }

    case 'team': {
      const t = String(rawValue).trim();
      if (!t) return undefined;
      if (jiraTeamProvider(field) === 'tempo') {
        if (!/^\d+$/.test(t)) return undefined;
        const numeric = Number(t);
        if (!Number.isSafeInteger(numeric) || numeric <= 0) return undefined;
        return field.jiraSchema?.type === 'number' ? numeric : String(numeric);
      }
      return t;
    }

    case 'unsupported':
      return undefined;
  }
}

export function jiraTeamProvider(field: JiraFieldDefinition): 'tempo' | 'atlassian' {
  return field.jiraSchema?.custom?.toLowerCase().includes('tempo') ? 'tempo' : 'atlassian';
}

export interface BuildSubmissionPayloadInput {
  target: JiraTarget;
  projectKey: string;
  draft: FindingReport;
  resolved: ResolvedJiraFormState;
  findingRuleId?: string | undefined;
  /** Çift issue önleme anahtarı (bundle id önerilir). */
  idempotencyKey?: string | undefined;
  attachments?: JiraAttachmentInput[];
  issueLinks?: JiraIssueLinkInput[];
  redactionOptions?: RedactionOptions | undefined;
}

export function buildJiraSubmissionPayload(input: BuildSubmissionPayloadInput): JiraSubmissionPayload {
  const fields: Record<string, unknown> = {
    project: { key: input.projectKey },
    issuetype: { name: input.resolved.issueTypeName },
    summary: normalizeSummary(input.draft.title),
    description:
      input.target === 'cloud'
        ? formatJiraCloudAdf(input.draft)
        : formatJiraWikiMarkup(input.draft),
  };

  for (const field of input.resolved.allFields) {
    // Canlı şema varken şemada olmayan (yalnızca profilden gelen) alan gönderilmez: Jira 400 döner
    if (input.resolved.liveSchema && field.source === 'config') continue;
    const val = input.resolved.values[field.id];
    const serialized = serializeJiraFieldValue(field, val, input.target, input.redactionOptions);
    if (serialized !== undefined) {
      fields[field.id] = serialized;
    }
  }

  return JiraSubmissionPayloadSchema.parse({
    target: input.target,
    projectKey: input.projectKey,
    issueTypeName: input.resolved.issueTypeName,
    ...(input.findingRuleId ? { findingRuleId: input.findingRuleId } : {}),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    issueBody: { fields },
    attachments: input.attachments ?? [],
    issueLinks: input.issueLinks ?? [],
    redactionsApplied: input.draft.redactionsApplied,
  });
}
