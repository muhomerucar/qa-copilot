// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NetworkRequest } from '@qa-copilot/core';
import { LiveNetworkInspector } from '../components/LiveNetworkInspector.js';
import { NetworkRequestDetails } from '../components/NetworkRequestDetails.js';
import { NetworkRequestList } from '../components/NetworkRequestList.js';
import type { HostBridge } from '../host-bridge.js';

afterEach(cleanup);

const order: NetworkRequest = {
  id: 'r1', timestamp: '2026-12-11T10:00:00.000Z', method: 'POST', url: 'https://api.example.test/orders', status: 201, durationMs: 45,
  requestQuery: 'kampanya=K%C4%B1%C5%9F&token=[REDACTED:JSON_SECRET_1]',
  requestHeaders: { 'content-type': 'application/json', authorization: '[REDACTED:HEADER_SECRET_1]' },
  responseHeaders: { 'x-request-id': 'r-42' },
  requestBody: '{"adet":2}', responseBody: '{"no":"12345678901"}', bodyCapture: { request: 'captured', response: 'captured' },
};
const session = { recording: true, stepsCount: 0, errorsCount: 0, noiseFilteredCount: 0, startedAt: '2026-12-11T09:59:00.000Z' };

describe('Kayıt sürerken ağ istekleri', () => {
  it('liste kendiliğinden açık gelir; satıra tıklayınca istek gövdesi, başlıklar ve yanıt görünür', async () => {
    const user = userEvent.setup();
    const bridge = {
      getLiveNetwork: vi.fn(async () => ({ startedAt: session.startedAt, selectedRequestIds: [], requests: [order], errors: [] })),
    } as unknown as HostBridge;
    render(<LiveNetworkInspector bridge={bridge} session={session} />);
    const row = await screen.findByRole('button', { name: /POST https:\/\/api\.example\.test\/orders.*HTTP 201, 45 ms/ });
    await user.click(row);
    // Farklı kökendeki serviste de istek gövdesi ilk bakışta okunur
    expect(screen.getByLabelText('İstek gövdesi', { selector: 'pre' })).toHaveTextContent('"adet": 2');
    expect(screen.getByLabelText('Sorgu parametreleri', { selector: 'pre' }).textContent)
      .toBe('kampanya=Kış\ntoken=[REDACTED:JSON_SECRET_1]');
    await user.click(screen.getByRole('tab', { name: 'Başlıklar' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('content-type: application/json');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('x-request-id: r-42');
    await user.click(screen.getByRole('tab', { name: 'Yanıt' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('12345678901');
  });
});

describe('Yakala adımındaki ağ istekleri', () => {
  it('satır ayrıntıyı açar, kutu yalnız pakete ekler', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    render(<NetworkRequestList requests={[order]} selectedIds={new Set()} onToggle={onToggle} />);
    await user.click(screen.getByRole('button', { name: /POST .*orders/ }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('"adet": 2');
    expect(onToggle).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: /POST .*orders isteğini pakete ekle/ }));
    expect(onToggle).toHaveBeenCalledWith(['r1'], true);
  });

  it('gövdesi yakalanmayan (HAR) çağrı ayrıntı düğmesi göstermez', () => {
    const { bodyCapture: _bodyCapture, ...har } = order;
    render(<NetworkRequestList requests={[har]} selectedIds={new Set()} onToggle={() => {}} />);
    expect(within(screen.getByRole('listitem')).queryByRole('button')).toBeNull();
    expect(screen.getByRole('checkbox', { name: /POST .*orders/ })).toBeInTheDocument();
  });
});

describe('İstek ayrıntısının açılış sekmesi', () => {
  it('hatada yanıt açılır; sorgu, adresin içinden okunur', async () => {
    const { requestQuery: _requestQuery, ...rest } = order;
    render(<NetworkRequestDetails entry={{ ...rest, url: 'https://api.example.test/orders?sayfa=2#x', status: 500 }} />);
    expect(screen.getByRole('tab', { name: 'Yanıt' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('tab', { name: 'İstek' }));
    expect(screen.getByLabelText('Sorgu parametreleri', { selector: 'pre' }).textContent).toBe('sayfa=2');
  });

  it('sınırı aşan hata gövdesinin başı, nedeniyle birlikte görünür', () => {
    render(<NetworkRequestDetails entry={{ url: order.url, status: 502, responseBody: '<h1>Bad Gateway</h1>', bodyCapture: { request: 'empty', response: 'too-large' } }} />);
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Bad Gateway');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Gövde boyut sınırını aştı, başı gösteriliyor.');
  });
});
