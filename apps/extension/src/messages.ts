import type { ConsoleError, EvidenceBundle, EvidenceFile, FindingReview, NetworkError, NetworkRequest, PageVitalsReport, UserStep } from '@qa-copilot/core';
import type {
  ExecutionEvidenceInput,
  ExecutionRunIds,
  JiraAttachmentInput,
  JiraIssueLinkInput,
  JiraSubmissionPayload,
  JiraTeamProvider,
  RetestCapture,
  RetestListInput,
  RetestReview,
  RetestSubmitInput,
} from '@qa-copilot/jira-kit';
import type {
  JiraConnectionSettings,
  LiveSessionSnapshot,
  LlmConnectionTarget,
  LlmGenerateDraftRequest,
  LlmSummarizeSessionRequest,
  LlmTestConnectionRequest,
  ScreenshotTarget,
} from '@qa-copilot/ui';

export type ExtensionRequestMessage =
  | { type: 'GET_SESSION_STATE' }
  | { type: 'START_SESSION'; retestIssueKey?: string | undefined }
  | { type: 'STOP_SESSION' }
  | { type: 'DISCARD_SESSION' }
  | { type: 'GET_LIVE_NETWORK'; startedAt: string }
  | { type: 'SET_LIVE_NETWORK_REQUEST_INCLUDED'; startedAt: string; id: string; included: boolean }
  | { type: 'CAPTURE_SCREENSHOT'; addToSession?: boolean | undefined }
  | { type: 'CAPTURE_EXECUTION_SCREENSHOT' }
  | { type: 'GET_SESSION_SCREENSHOTS' }
  | { type: 'REMOVE_SESSION_SCREENSHOT'; id: string }
  | { type: 'CAPTURE_BUG_NOW'; skipNewScreenshot?: boolean | undefined }
  | { type: 'FINISH_RETEST' }
  | { type: 'GET_PENDING_RETEST' }
  | { type: 'SAVE_RETEST_EVIDENCE'; payload: { issueKey: string; bundle: EvidenceBundle } }
  | { type: 'SAVE_RETEST_REVIEW'; payload: RetestReview }
  | { type: 'CLEAR_PENDING_RETEST' }
  | { type: 'GET_PENDING_BUNDLE' }
  | { type: 'SAVE_PENDING_BUNDLE'; payload: EvidenceBundle }
  | { type: 'SAVE_FINDING_REVIEW'; payload: FindingReview }
  | { type: 'CLEAR_PENDING_BUNDLE' }
  | { type: 'FOCUS_RECORDED_TAB' }
  | { type: 'RETRY_CAPTURE_INJECTION' }
  | { type: 'PUSH_USER_STEP'; payload: UserStep }
  | { type: 'PUSH_CONSOLE_ERROR'; payload: ConsoleError }
  | { type: 'PUSH_NETWORK_ERROR'; payload: NetworkError; captureId: string }
  | { type: 'PUSH_NETWORK_REQUEST'; payload: Omit<NetworkRequest, 'id' | 'responsePreview'>; captureId: string }
  | { type: 'INCREMENT_NOISE'; count: number }
  | { type: 'PUSH_PAGE_VITALS'; payload: PageVitalsReport }
  | { type: 'JIRA_HAS_PAT'; conn?: JiraConnectionSettings | undefined }
  | { type: 'JIRA_SET_PAT'; pat: string; conn?: JiraConnectionSettings | undefined }
  | { type: 'JIRA_CLEAR_PAT' }
  | { type: 'JIRA_GET_SESSION_USER'; conn?: JiraConnectionSettings | undefined }
  | { type: 'JIRA_TEST_CONNECTION'; conn: JiraConnectionSettings; candidatePat?: string | undefined }
  | { type: 'JIRA_SAVE_EXECUTION_EVIDENCE'; conn: JiraConnectionSettings; payload: ExecutionEvidenceInput }
  | { type: 'JIRA_LIST_EXECUTION_TESTS'; conn: JiraConnectionSettings; executionId: string }
  | { type: 'JIRA_LIST_EXECUTION_STATUSES'; conn: JiraConnectionSettings }
  | ({ type: 'JIRA_GET_EXECUTION_RUN_STATUS'; conn: JiraConnectionSettings } & ExecutionRunIds)
  | {
      type: 'JIRA_LIST_RETEST_STATUSES';
      conn: JiraConnectionSettings;
      projectKey: string;
      preferredIssueType?: string | undefined;
    }
  | { type: 'JIRA_LIST_RETEST_ISSUES'; conn: JiraConnectionSettings; input: RetestListInput }
  | { type: 'JIRA_GET_RETEST_ISSUE'; conn: JiraConnectionSettings; issueKey: string }
  | { type: 'JIRA_SUBMIT_RETEST'; conn: JiraConnectionSettings; payload: RetestSubmitInput }
  | { type: 'JIRA_LIST_PROJECTS'; conn: JiraConnectionSettings }
  | { type: 'JIRA_LIST_ISSUE_TYPES'; conn: JiraConnectionSettings; projectKey: string }
  | {
      type: 'JIRA_FETCH_CREATEMETA';
      conn: JiraConnectionSettings;
      projectKey: string;
      issueTypeName: string;
    }
  | {
      type: 'JIRA_SUBMIT_ISSUE';
      conn: JiraConnectionSettings;
      payload: JiraSubmissionPayload;
    }
  | {
      type: 'JIRA_RETRY_ARTIFACTS';
      conn: JiraConnectionSettings;
      issueKey: string;
      attachments: JiraAttachmentInput[];
      issueLinks: JiraIssueLinkInput[];
    }
  | {
      type: 'JIRA_SEARCH_USERS';
      conn: JiraConnectionSettings;
      query: string;
      projectKey?: string | undefined;
      issueKey?: string | undefined;
      mode?: 'assignable' | 'all' | undefined;
      maxResults?: number | undefined;
    }
  | {
      type: 'JIRA_SEARCH_EPICS';
      conn: JiraConnectionSettings;
      query: string;
      projectKey?: string | undefined;
      includeAllProjects?: boolean | undefined;
      parentLevel?: number | undefined;
      childIssueTypeId?: string | undefined;
      maxResults?: number | undefined;
    }
  | {
      type: 'JIRA_SEARCH_ISSUES';
      conn: JiraConnectionSettings;
      query: string;
      projectKey?: string | undefined;
      maxResults?: number | undefined;
    }
  | {
      type: 'JIRA_SEARCH_TEAMS';
      conn: JiraConnectionSettings;
      query: string;
      provider?: JiraTeamProvider | undefined;
      maxResults?: number | undefined;
    }
  | {
      type: 'JIRA_FIELD_AUTOCOMPLETE';
      conn: JiraConnectionSettings;
      autoCompleteUrl: string;
      query: string;
    }
  | { type: 'LLM_HAS_KEY'; target: LlmConnectionTarget }
  | { type: 'LLM_SAVE_KEY'; target: LlmConnectionTarget; apiKey: string }
  | { type: 'LLM_CLEAR_KEY' }
  | {
      type: 'LLM_GENERATE_DRAFT';
      requestId: string;
      payload: Omit<LlmGenerateDraftRequest, 'signal'>;
    }
  | {
      type: 'LLM_SUMMARIZE_SESSION';
      requestId: string;
      payload: Omit<LlmSummarizeSessionRequest, 'signal'>;
    }
  | { type: 'LLM_TEST_CONNECTION'; payload: LlmTestConnectionRequest }
  | { type: 'LLM_TEST_API_KEY'; payload: LlmTestConnectionRequest; apiKey: string }
  | { type: 'LLM_ABORT'; requestId: string };

export type JiraRpcResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; aborted?: boolean; code?: string };

export type ExtensionBroadcastMessage =
  | { type: 'SESSION_UPDATED'; payload: LiveSessionSnapshot }
  | { type: 'BUG_CAPTURED'; payload: EvidenceBundle }
  | { type: 'SCREENSHOT_CAPTURED'; payload: EvidenceFile; target: ScreenshotTarget }
  | { type: 'RETEST_CAPTURED'; payload: RetestCapture };

/**
 * MAIN world yakalayıcı ile içerik betiği arasındaki olay adı. `window.postMessage` kullanılmaz: o kanal sayfanın
 * kendi `message` dinleyicilerine de ulaşır ve tanımadığı iletiyi hata olarak basan sayfayı döngüye sokar.
 * Olayın `detail` alanı JSON metnidir (dünyalar arası nesne aktarımına güvenilmez).
 */
export const PAGE_BRIDGE_EVENT = 'qa-copilot:page-event';

export interface PageBridgeEvent {
  kind: 'CONSOLE_ERROR' | 'NETWORK_ERROR' | 'NETWORK_REQUEST' | 'NOISE_FILTERED' | 'NAVIGATE' | 'PAGE_VITALS';
  payload: unknown;
  captureId?: string;
}
