import { CircleHelp, FilePlus2, Settings, Square } from 'lucide-react';
import type { LiveSessionSnapshot } from '../host-bridge.js';
import { LiveBadge } from './LiveBadge.js';

export interface AppHeaderProps {
  hasBundle: boolean;
  showSettings: boolean;
  showJiraExportView: boolean;
  showExecutionView?: boolean;
  showRetestView?: boolean;
  /** Eklenti kipinde canlı kayıt sürüyor mu. */
  extensionRecording: boolean;
  liveStartedAt: LiveSessionSnapshot['startedAt'];
  onStopLive: () => void;
  /** "Yeni kayıt": paketi, saklanan görselleri ve taslak özelleştirmelerini sıfırlar (üst bileşen yapar). */
  onNewRecord: () => void;
  onOpenGuide: () => void;
  onToggleSettings: () => void;
  appVersion?: string | undefined;
}

/**
 * Yalın üst çubuk: marka mührü + eylem rayı. Canlı kayıt rozeti görünürken Kılavuz düğmesi gizlenir
 * (dar yan panelde üst çubuk daralmasın); kılavuza Ayarlar'dan ulaşılır.
 */
export function AppHeader({
  hasBundle,
  showSettings,
  showJiraExportView,
  showExecutionView,
  showRetestView,
  extensionRecording,
  liveStartedAt,
  onStopLive,
  onNewRecord,
  onOpenGuide,
  onToggleSettings,
  appVersion,
}: AppHeaderProps) {
  const liveGroupVisible = extensionRecording && (hasBundle || showSettings || showJiraExportView || showExecutionView || showRetestView);
  return (
    <header className={`qc-header ${hasBundle && !showSettings ? 'has-bundle' : ''}`}>
      <div className="qc-header-inner">
        <div className="qc-brand">
          <span className="qc-brand-mark" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
              <circle cx="13" cy="13" r="11" stroke="currentColor" strokeWidth="2" />
              <path
                d="M4 14.5h4.5l2-5 3.2 9 2.3-6H22"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <span>QA Co-Pilot</span>
          {appVersion && !liveGroupVisible && (
            <span className="qc-pill qc-version-badge">v{appVersion}</span>
          )}
        </div>

        <div className="qc-header-actions">
          {liveGroupVisible && (
            <div className="qc-live-group">
              <LiveBadge startedAt={liveStartedAt} />
              <button
                type="button"
                className="qc-live-stop"
                aria-label="Canlı kaydı durdur"
                title="Canlı kaydı durdur"
                onClick={onStopLive}
              >
                <Square size={12} fill="currentColor" aria-hidden="true" />
              </button>
            </div>
          )}
          {hasBundle && !showSettings && (
            <button
              type="button"
              className="qc-btn qc-btn-sm qc-btn-ghost qc-btn-collapse"
              aria-label="Yeni kayıt"
              title="Yeni kayıt"
              onClick={onNewRecord}
            >
              <FilePlus2 size={20} aria-hidden="true" />
              <span className="qc-btn-label">Yeni kayıt</span>
            </button>
          )}
          {!liveGroupVisible && (
            <button
              type="button"
              className="qc-btn qc-btn-sm qc-btn-ghost qc-btn-collapse"
              aria-label="Kullanım kılavuzu"
              title="Kullanım kılavuzu"
              aria-haspopup="dialog"
              onClick={onOpenGuide}
            >
              <CircleHelp size={20} aria-hidden="true" />
              <span className="qc-btn-label">Kılavuz</span>
            </button>
          )}
          <button
            type="button"
            className="qc-btn qc-btn-sm qc-btn-ghost qc-btn-collapse"
            aria-label="Ayarlar"
            title="Ayarlar"
            aria-pressed={showSettings}
            onClick={onToggleSettings}
          >
            <Settings size={20} aria-hidden="true" />
            <span className="qc-btn-label">Ayarlar</span>
          </button>
        </div>
      </div>
    </header>
  );
}
