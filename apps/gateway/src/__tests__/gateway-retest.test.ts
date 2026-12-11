import { describe, expect, it, vi } from 'vitest';
import { formatRetestComment, retestScreenshotFilename } from '@qa-copilot/jira-kit';
import { createGatewayApp } from '../app.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('Gateway — Yeniden test uçları', () => {
  it('yalnız izinli Data Center adresine gider ve içerik/sır günlüğe yazılmaz', async () => {
    const comment = formatRetestComment({
      retestId: 'a1b2c3',
      outcome: 'fixed',
      testedAt: '2026-12-11T13:40:00.000Z',
      note: 'Ödeme düzeltildi',
      screenshots: [{ filename: retestScreenshotFilename('a1b2c3', 0) }],
    });
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([
        { id: '10004', name: 'Bug', subtask: false, statuses: [{ id: '10100', name: 'Test' }] },
      ]))
      .mockResolvedValueOnce(Response.json({
        total: 1,
        issues: [{ key: 'QA-412', fields: { summary: 'Kupon hatası', status: { id: '10100', name: 'Test' } } }],
      }))
      .mockResolvedValueOnce(Response.json({
        key: 'QA-412',
        fields: { summary: 'Kupon hatası', status: { id: '10100', name: 'Test' }, attachment: [] },
      }))
      .mockResolvedValueOnce(Response.json({ permissions: {} }))
      .mockResolvedValueOnce(Response.json({ enabled: true, uploadLimit: 10_485_760 }))
      .mockResolvedValueOnce(Response.json({ fields: { attachment: [] } }))
      .mockResolvedValueOnce(Response.json([{ filename: 'yeniden-test-a1b2c3-1.png' }]))
      .mockResolvedValueOnce(Response.json({ startAt: 0, maxResults: 50, total: 0, comments: [] }))
      .mockResolvedValueOnce(Response.json({ id: '900' }, { status: 201 }));

    const onAudit = vi.fn();
    const app = createGatewayApp({ allowedJiraOrigins: ['https://jira.corp'], fetchImpl, onAudit });
    const pat = ['gw', 'retest', 'pat'].join('-');
    const post = (path: string, body: object, includePat = true) =>
      app.request(`/api/v1/jira/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(includePat ? { 'X-Jira-Pat': pat } : {}) },
        body: JSON.stringify(body),
      });

    expect((await post('retest-statuses', { baseUrl: 'https://other.corp', target: 'data-center', projectKey: 'QA' })).status).toBe(403);
    expect((await post('retest-statuses', { baseUrl: 'https://jira.corp', target: 'cloud', projectKey: 'QA' })).status).toBe(400);
    expect((await post('retest-statuses', { baseUrl: 'https://jira.corp', target: 'data-center', projectKey: 'QA' }, false)).status).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();

    const statuses = await post('retest-statuses', { baseUrl: 'https://jira.corp', target: 'data-center', projectKey: 'qa' });
    expect(statuses.status).toBe(200);
    expect(await statuses.json()).toEqual({
      projectKey: 'QA',
      issueTypeId: '10004',
      issueTypeName: 'Bug',
      statuses: [{ id: '10100', name: 'Test' }],
    });

    const list = await post('retest-issues', {
      baseUrl: 'https://jira.corp',
      target: 'data-center',
      projectKey: 'QA',
      statusId: '10100',
    });
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({ total: 1, issues: [{ key: 'QA-412' }] });

    const submit = await post('retest-submit', {
      baseUrl: 'https://jira.corp',
      target: 'data-center',
      payload: {
        retestId: 'a1b2c3',
        issueKey: 'QA-412',
        expectedStatusId: '10100',
        outcome: 'fixed',
        comment,
        screenshots: [{ filename: 'yeniden-test-a1b2c3-1.png', data: png }],
      },
    });
    expect(submit.status).toBe(200);
    expect(await submit.json()).toMatchObject({ status: 'saved', commentStatus: 'confirmed' });
    expect(JSON.stringify(onAudit.mock.calls)).not.toMatch(/gw-retest-pat|Ödeme düzeltildi|iVBORw0KGgo|Kupon hatası/);
  });
});
