import type { JiraFieldValue } from '@qa-copilot/core';
import type { JiraAttachmentInput, JiraIssueLinkInput, JiraSubmissionResult } from '@qa-copilot/jira-kit';

export interface JiraTransfer {
  projectKey: string;
  issueType: string;
  submitting: boolean;
  result: JiraSubmissionResult | null;
  attachments: JiraAttachmentInput[];
  links: JiraIssueLinkInput[];
}

export interface JiraFormDetails {
  scope: string;
  fieldValues: Record<string, JiraFieldValue>;
  linkValues: Record<string, string>;
}

interface JiraFormDraft {
  projectInput?: string;
  issueType?: { scope: string; name: string } | undefined;
  rule?: { scope: string; id: string };
  verifiedProjects?: ReadonlySet<string>;
  details?: JiraFormDetails | undefined;
  showOptional?: boolean;
  attachScreenshot?: boolean;
  attachZip?: boolean;
}

export function jiraTransferKey(bundleId: string, connectionKey: string | null): string {
  return JSON.stringify([bundleId, connectionKey]);
}

/** Aktarım kaydı, form Ayarlar veya Bulgu ekranına geçerken de geçerli kalır. */
export function createJiraTransferStore() {
  const transfers = new Map<string, JiraTransfer>();
  const forms = new Map<string, JiraFormDraft>();
  const listeners = new Set<() => void>();
  function notify() {
    for (const listener of listeners) listener();
  }
  return {
    get: (key: string) => transfers.get(key),
    set(key: string, transfer: JiraTransfer | null) {
      if (transfer) transfers.set(key, transfer);
      else transfers.delete(key);
      notify();
    },
    getForm: (key: string) => forms.get(key),
    updateForm(key: string, patch: Partial<JiraFormDraft>) {
      forms.set(key, { ...forms.get(key), ...patch });
      notify();
    },
    clearForms() {
      forms.clear();
      notify();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export type JiraTransferStore = ReturnType<typeof createJiraTransferStore>;
