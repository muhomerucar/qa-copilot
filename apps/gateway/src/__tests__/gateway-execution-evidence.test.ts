import { expect, it, vi } from 'vitest';
import { createGatewayApp } from '../app.js';

it('koşum kanıtı yalnız izinli Jira adresine gider ve kanıt günlüğe alınmaz', async () => {
  const run = { id: 40, testExecKey: 'QA-10', testKey: 'QA-20', status: 'TODO', evidences: [], defects: [] };
  const filename = 'qa-evidence-12345678-1234-1234-1234-123456789012.png';
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(run))
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(Response.json({ ...run, status: 'FAIL', evidences: [{ fileName: filename }], defects: [{ key: 'QA-302' }] }));
  const onAudit = vi.fn();
  const app = createGatewayApp({ allowedJiraOrigins: ['https://jira.corp'], fetchImpl, onAudit });
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const payload = {
    executionId: 'QA-10', scenarioId: 'QA-20', outcome: 'FAIL', defectKey: 'QA-302',
    screenshots: [{ filename, capturedOn: '2026-12-08', data }],
  };
  const send = (baseUrl: string, target = 'data-center', includePat = true) => app.request('/api/v1/jira/execution-evidence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(includePat ? { 'X-Jira-Pat': 'test-pat' } : {}) },
    body: JSON.stringify({ baseUrl, target, payload }),
  });

  expect((await send('https://other.corp')).status).toBe(403);
  expect((await send('https://jira.corp', 'cloud')).status).toBe(400);
  expect((await send('https://jira.corp', 'data-center', false)).status).toBe(401);
  expect(fetchImpl).not.toHaveBeenCalled();

  const result = await send('https://jira.corp');
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    executionKey: 'QA-10', scenarioKey: 'QA-20', outcome: 'FAIL',
    evidenceResults: [{ filename, status: 'confirmed' }],
    outcomeStatus: 'confirmed',
    defectResult: { issueKey: 'QA-302', status: 'confirmed' },
  });
  expect(fetchImpl.mock.calls[1]?.[0]).toBe('https://jira.corp/rest/raven/1.0/api/testrun/40');
  expect(JSON.parse(fetchImpl.mock.calls[1]![1]!.body as string).evidences.add[0].filename)
    .toBe('qa-copilot-evidence 2026-12-08 (1) 12345678-1234-1234-1234-123456789012.png');
  expect(onAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'jira.execution-evidence', status: 'ok' }));
  expect(JSON.stringify(onAudit.mock.calls)).not.toMatch(/test-pat|iVBORw0KGgo|QA-302/);
});

it('Gateway görüntüsüz ZIP kanıtını iletir ve ZIP başlığı bozuk dosyayı reddeder', async () => {
  const run = { id: 40, testExecKey: 'QA-10', testKey: 'QA-20', status: 'TODO', evidences: [] };
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(run))
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(Response.json(run));
  const app = createGatewayApp({ allowedJiraOrigins: ['https://jira.corp'], fetchImpl });
  const send = (data: string) => app.request('/api/v1/jira/execution-evidence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Jira-Pat': 'test-pat' },
    body: JSON.stringify({
      baseUrl: 'https://jira.corp',
      target: 'data-center',
      payload: {
        executionId: 'QA-10', scenarioId: 'QA-20', outcome: 'keep', screenshots: [],
        files: [{
          filename: 'qa-evidence-12345678-1234-1234-1234-123456789015.zip',
          contentType: 'application/zip', capturedOn: '2026-12-08', data,
        }],
      },
    }),
  });

  expect((await send(btoa('not a zip'))).status).toBe(400);
  expect(fetchImpl).not.toHaveBeenCalled();
  const data = 'UEsDBA==';
  expect((await send(data)).status).toBe(200);
  expect(fetchImpl).toHaveBeenCalledTimes(3);
  expect(JSON.parse(fetchImpl.mock.calls[1]![1]!.body as string).evidences.add).toEqual([
    { filename: 'qa-copilot-paket 2026-12-08 (1) 12345678-1234-1234-1234-123456789015.zip', contentType: 'application/zip', data },
  ]);
});

it('Gateway koşumun testlerini yalnız izinli Data Center adresinden okur', async () => {
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json([{ key: 'QA-20', summary: 'Kupon testi' }]))
    .mockResolvedValueOnce(Response.json([]));
  const onAudit = vi.fn();
  const app = createGatewayApp({ allowedJiraOrigins: ['https://jira.corp'], fetchImpl, onAudit });
  const send = (baseUrl: string, executionId: string, target = 'data-center', includePat = true) =>
    app.request('/api/v1/jira/execution-tests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(includePat ? { 'X-Jira-Pat': 'test-pat' } : {}) },
      body: JSON.stringify({ baseUrl, target, executionId }),
    });
  expect((await send('https://other.corp', 'QA-10')).status).toBe(403);
  expect((await send('https://jira.corp', '../QA-10')).status).toBe(400);
  expect((await send('https://jira.corp', 'QA-10', 'cloud')).status).toBe(400);
  expect((await send('https://jira.corp', 'QA-10', 'data-center', false)).status).toBe(401);
  expect(fetchImpl).not.toHaveBeenCalled();
  const result = await send('https://jira.corp', 'qa-10');
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({
    executionKey: 'QA-10', tests: [{ key: 'QA-20', summary: 'Kupon testi' }], complete: true,
  });
  expect(onAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'jira.execution-tests', status: 'ok' }));
  expect(JSON.stringify(onAudit.mock.calls)).not.toMatch(/test-pat|Kupon testi/);
});

it('Gateway Xray statü kataloğunu ve seçili koşumun sonucunu bağımsız ve izinli adresten okur', async () => {
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json([{ name: 'PASS' }, { name: 'Blocked/QA' }]))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ id: 42, testExecKey: 'QA-10', testKey: 'QA-20', status: 'Blocked/QA' }));
  const onAudit = vi.fn();
  const app = createGatewayApp({ allowedJiraOrigins: ['https://jira.corp'], fetchImpl, onAudit });
  const base = { baseUrl: 'https://jira.corp', target: 'data-center' };
  const ids = { executionId: 'qa-10', scenarioId: 'QA-20' };
  const send = (path: string, body: object, includePat = true) => app.request(`/api/v1/jira/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(includePat ? { 'X-Jira-Pat': 'test-pat' } : {}) },
    body: JSON.stringify(body),
  });

  expect((await send('execution-statuses', { ...base, baseUrl: 'https://other.corp' })).status).toBe(403);
  expect((await send('execution-statuses', { ...base, target: 'cloud' })).status).toBe(400);
  expect((await send('execution-run-status', { ...base, ...ids, scenarioId: '../QA-20' })).status).toBe(400);
  expect((await send('execution-run-status', { ...base, ...ids }, false)).status).toBe(401);
  expect(fetchImpl).not.toHaveBeenCalled();

  const catalog = await send('execution-statuses', base);
  expect(catalog.status).toBe(200);
  expect(await catalog.json()).toEqual(['PASS', 'Blocked/QA']);
  expect((await send('execution-statuses', base)).status).toBe(502);
  const current = await send('execution-run-status', { ...base, ...ids });
  expect(current.status).toBe(200);
  expect(await current.json()).toBe('Blocked/QA');
  expect(onAudit.mock.calls.map(([event]) => [event.action, event.status])).toEqual([
    ['jira.execution-statuses', 'ok'], ['jira.execution-statuses', 'error'], ['jira.execution-run-status', 'ok'],
  ]);
  expect(JSON.stringify(onAudit.mock.calls)).not.toMatch(/test-pat|Blocked\/QA|QA-20/);
});

it('Gateway koşum yorumunu iletir; doğrulanamayan yorumu denetim kaydında kısmi sayar ve metni günlüğe almaz', async () => {
  const run = { id: 40, testExecKey: 'QA-10', testKey: 'QA-20', status: 'TODO', evidences: [] };
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(run))
    .mockResolvedValueOnce(Response.json({ raw: 'Önceki not' }))
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(Response.json(run))
    .mockResolvedValueOnce(Response.json({ raw: 'Önceki not' }));
  const onAudit = vi.fn();
  const app = createGatewayApp({ allowedJiraOrigins: ['https://jira.corp'], fetchImpl, onAudit });
  const response = await app.request('/api/v1/jira/execution-evidence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Jira-Pat': 'test-pat' },
    body: JSON.stringify({
      baseUrl: 'https://jira.corp', target: 'data-center',
      payload: { executionId: 'QA-10', scenarioId: 'QA-20', outcome: 'keep', screenshots: [], comment: 'Yeni yorum' },
    }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ commentStatus: 'missing' });
  expect(JSON.parse(fetchImpl.mock.calls[2]![1]!.body as string)).toEqual({ comment: 'Önceki not\n\nYeni yorum' });
  expect(onAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'jira.execution-evidence', status: 'partial' }));
  expect(JSON.stringify(onAudit.mock.calls)).not.toMatch(/Yeni yorum|Önceki not/);
});

it('Gateway kanıtsız koşum sonucunu yalnız Data Center için iletir; değişiklik içermeyen isteği reddeder', async () => {
  const run = { id: 40, testExecKey: 'QA-10', testKey: 'QA-20', status: 'TODO', evidences: [] };
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(run))
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(Response.json({ ...run, status: 'PASS' }));
  const app = createGatewayApp({ allowedJiraOrigins: ['https://jira.corp'], fetchImpl });
  const send = (outcome: unknown, target = 'data-center') => app.request('/api/v1/jira/execution-evidence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Jira-Pat': 'test-pat' },
    body: JSON.stringify({
      baseUrl: 'https://jira.corp', target,
      payload: { executionId: 'QA-10', scenarioId: 'QA-20', outcome, screenshots: [] },
    }),
  });
  expect((await send('keep')).status).toBe(400);
  expect((await send({ status: 'PASS' }, 'cloud')).status).toBe(400);
  expect(fetchImpl).not.toHaveBeenCalled();
  const response = await send({ status: 'PASS' });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ outcomeStatus: 'confirmed', evidenceResults: [] });
  expect(JSON.parse(fetchImpl.mock.calls[1]![1]!.body as string)).toEqual({ status: 'PASS' });
});
