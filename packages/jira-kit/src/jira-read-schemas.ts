import { z } from 'zod';
import { JiraFieldDefinitionSchema } from '@qa-copilot/core';

// Jira'dan okunan yanıtların şemaları. Yan panel bunları çalıştırmaz (arka plan ve Gateway doğrular);
// ayrı dosyada durdukları için panel paketine girmezler.

export const JiraCreateMetaSnapshotSchema = z.object({
  fetchedAt: z.string().min(1),
  apiFlavor: z.enum(['dc-9x', 'dc-8x-fallback', 'cloud-v3']),
  projectKey: z.string().min(1),
  issueTypeId: z.string().min(1),
  issueTypeName: z.string().min(1),
  hierarchyLevel: z.number().int().optional(),
  availableIssueTypes: z.array(z.string()).optional(),
  fields: z.array(JiraFieldDefinitionSchema),
});
export type JiraCreateMetaSnapshot = z.infer<typeof JiraCreateMetaSnapshotSchema>;

/** Kullanıcının erişebildiği Jira projesi (proje seçimi Jira'dan gelir; örnek/sabit proje yoktur). */
export const JiraProjectSummarySchema = z.object({
  key: z.string().min(1),
  name: z.string(),
});
export type JiraProjectSummary = z.infer<typeof JiraProjectSummarySchema>;

/** Projede oluşturulabilen kayıt tipi */
export const JiraIssueTypeSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  subtask: z.boolean().default(false),
  hierarchyLevel: z.number().int().optional(),
});
export type JiraIssueTypeSummary = z.infer<typeof JiraIssueTypeSummarySchema>;

export const JiraFieldSearchOptionsSchema = z.array(z.object({
  value: z.string().trim().min(1).max(255),
  label: z.string().trim().min(1).max(500),
  sublabel: z.string().trim().min(1).max(320).optional(),
})).max(100);
export type JiraFieldSearchOption = z.infer<typeof JiraFieldSearchOptionsSchema>[number];

export const JiraTeamProviderSchema = z.enum(['atlassian', 'tempo']);
export type JiraTeamProvider = z.infer<typeof JiraTeamProviderSchema>;
