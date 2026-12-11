import { lazyScreen } from './lazy-screen.js';

/** Açılışta gerekmeyen ekran ve pencereler; panel açıldıktan sonra boşta önceden yüklenir. */
export const JiraExportView = lazyScreen('Jira aktarımı', async () => (await import('./components/JiraExportView.js')).JiraExportView);
export const ExecutionEvidenceView = lazyScreen('Koşum kanıtı', async () => (await import('./components/ExecutionEvidenceView.js')).ExecutionEvidenceView);
export const RetestView = lazyScreen('Yeniden test', async () => (await import('./components/RetestView.js')).RetestView);
export const SettingsView = lazyScreen('Ayarlar', async () => (await import('./components/SettingsView.js')).SettingsView);
export const GuideModal = lazyScreen('Kullanım kılavuzu', async () => (await import('./components/GuideModal.js')).GuideModal);
export const ScreenshotEditorModal = lazyScreen('Görsel düzenleyici', async () => (await import('./components/ScreenshotEditorModal.js')).ScreenshotEditorModal);

export async function preloadScreens(): Promise<void> {
  await Promise.all([JiraExportView, ExecutionEvidenceView, RetestView, SettingsView, GuideModal, ScreenshotEditorModal].map((view) => view.preload()));
}
