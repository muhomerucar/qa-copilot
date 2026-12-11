import { describe, expect, it } from 'vitest';
import {
  RetestIssueDetailSchema,
  RetestIssuesResultSchema,
  RetestListInputSchema,
  RetestStatusCatalogSchema,
  RetestSubmitInputSchema,
  RetestSubmitResultSchema,
  retestLogsFilename,
  retestMarker,
  retestScreenshotFilename,
} from '../index.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('Yeniden test Zod sözleşmeleri', () => {
  it('durum kataloğu ve liste girdisini doğrular; enjeksiyon adaylarını reddeder', () => {
    const catalog = RetestStatusCatalogSchema.parse({
      projectKey: ' qa ',
      issueTypeId: '10004',
      issueTypeName: 'Bug',
      statuses: [{ id: '10100', name: 'Test' }],
    });
    expect(catalog.projectKey).toBe('QA');

    const listInput = RetestListInputSchema.parse({
      projectKey: 'qa',
      statusId: '10100',
      issueTypeId: '10004',
      onlyMine: true,
    });
    expect(listInput.projectKey).toBe('QA');

    expect(RetestListInputSchema.safeParse({ projectKey: 'QA" OR 1=1', statusId: '10100' }).success).toBe(false);
    expect(RetestListInputSchema.safeParse({ projectKey: 'QA', statusId: 'Test' }).success).toBe(false);
    expect(RetestListInputSchema.safeParse({ projectKey: 'QA', statusId: '10100', issueTypeId: 'Bug' }).success).toBe(false);
  });

  it('hata özeti ve detayını doğrular', () => {
    const issues = RetestIssuesResultSchema.parse({
      projectKey: 'QA',
      total: 1,
      issues: [{
        key: 'QA-412',
        summary: 'Kupon indirimi uygulanmıyor',
        statusId: '10100',
        statusName: 'Test',
        updated: '2026-12-11T16:00:00.000+0300',
      }],
    });
    expect(issues.issues[0]?.key).toBe('QA-412');

    const detail = RetestIssueDetailSchema.parse({
      key: 'QA-412',
      summary: 'Kupon indirimi uygulanmıyor',
      statusName: 'Test',
      description: 'Adımlar...',
      permissions: {
        addComments: { key: 'ADD_COMMENTS', name: 'Add Comments', havePermission: true },
        createAttachments: null,
        returnedKeys: ['BROWSE_PROJECTS', 'ADD_COMMENTS'],
      },
      attachmentMeta: { enabled: true, uploadLimitBytes: 10_485_760 },
    });
    expect(detail.permissions?.createAttachments).toBeNull();
  });

  it('gönderim girdisini ve dosya adlarını test kimliğiyle doğrular', () => {
    const valid = {
      retestId: 'a1b2c3',
      issueKey: ' qa-412 ',
      expectedStatusId: '10100',
      outcome: 'fixed' as const,
      comment: '*Yeniden test: Düzelmiş*\n\n_Test kimliği: yeniden-test-a1b2c3_',
      screenshots: [{ filename: retestScreenshotFilename('a1b2c3', 0), data: png }],
    };
    const parsed = RetestSubmitInputSchema.parse(valid);
    expect(parsed.issueKey).toBe('QA-412');
    expect(parsed.screenshots[0]?.filename).toBe('yeniden-test-a1b2c3-1.png');
    expect(retestMarker('a1b2c3')).toBe('yeniden-test-a1b2c3');

    // Farklı kimlikli dosya, yinelenen dosya, PNG olmayan içerik, geçersiz kayıt anahtarı reddedilir
    expect(RetestSubmitInputSchema.safeParse({
      ...valid,
      screenshots: [{ filename: 'yeniden-test-ffffff-1.png', data: png }],
    }).success).toBe(false);
    expect(RetestSubmitInputSchema.safeParse({
      ...valid,
      screenshots: [
        { filename: 'yeniden-test-a1b2c3-1.png', data: png },
        { filename: 'yeniden-test-a1b2c3-1.png', data: png },
      ],
    }).success).toBe(false);
    expect(RetestSubmitInputSchema.safeParse({
      ...valid,
      screenshots: [{ filename: 'yeniden-test-a1b2c3-1.png', data: 'PHN2Zz4=' }],
    }).success).toBe(false);
    expect(RetestSubmitInputSchema.safeParse({ ...valid, issueKey: '../QA-412' }).success).toBe(false);
    expect(RetestSubmitInputSchema.safeParse({ ...valid, comment: '   ' }).success).toBe(false);
  });

  it('sonuç şeması tüm durumları (saved, partial, failed, status-changed) kabul eder', () => {
    expect(RetestSubmitResultSchema.parse({
      status: 'status-changed',
      issueKey: 'QA-412',
      currentStatus: { id: '6', name: 'Closed' },
      attachmentResults: [],
      commentStatus: 'missing',
    }).status).toBe('status-changed');

    expect(RetestSubmitResultSchema.parse({
      status: 'partial',
      issueKey: 'QA-412',
      attachmentResults: [
        { filename: 'yeniden-test-a1b2c3-1.png', status: 'confirmed' },
        { filename: 'yeniden-test-a1b2c3-2.png', status: 'missing', error: 'HTTP 500' },
      ],
      commentStatus: 'missing',
      errorMessage: 'Ek yüklenemedi',
    }).attachmentResults).toHaveLength(2);
  });

  it('günlük .zip\'i yalnız bu yeniden testin adıyla ve zip olarak kabul edilir', () => {
    const base = {
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      outcome: 'fixed' as const,
      comment: '*Yeniden test: Düzelmiş*',
      screenshots: [],
    };
    const logs = { filename: retestLogsFilename('a1b2c3'), data: 'UEsDBBQA' };
    expect(RetestSubmitInputSchema.safeParse({ ...base, logs }).success).toBe(true);
    for (const bad of [
      { ...logs, filename: 'yeniden-test-d4e5f6.zip' },
      { ...logs, filename: '../gizli.zip' },
      { ...logs, data: png },
      { ...logs, data: 'UEsDBB' },
      { ...logs, fazla: true },
    ]) {
      expect(RetestSubmitInputSchema.safeParse({ ...base, logs: bad }).success).toBe(false);
    }
  });
});
