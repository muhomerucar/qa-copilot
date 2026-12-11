import { describe, expect, it, vi } from 'vitest';
import {
  JiraRestClient,
  RetestError,
  formatRetestComment,
  retestScreenshotFilename,
} from '../index.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function client(fetchImpl: typeof fetch, target: 'data-center' | 'cloud' = 'data-center') {
  return new JiraRestClient({
    baseUrl: 'https://jira.example.test',
    pat: ['test', 'pat', 'retest'].join('-'),
    target,
    email: 'qa@example.test',
    fetchImpl,
  });
}

function issueJson(overrides: Record<string, unknown> = {}) {
  return Response.json({
    key: 'QA-412',
    fields: {
      summary: 'Kupon indirimi uygulanmıyor',
      description: 'Sepette kupon girilince fiyat değişmiyor.',
      status: { id: '10100', name: 'Test' },
      updated: '2026-12-11T16:00:00.000+0300',
      attachment: [],
      ...overrides,
    },
  });
}

function permissionsJson(overrides: Record<string, unknown> = {}) {
  return Response.json({
    permissions: {
      ADD_COMMENTS: { id: '15', key: 'ADD_COMMENTS', name: 'Yorum Ekleme', havePermission: true },
      CREATE_ATTACHMENTS: { id: '19', key: 'CREATE_ATTACHMENTS', name: 'Ek Ekleme', havePermission: true },
      ...overrides,
    },
  });
}

function attachmentMetaJson(enabled = true, uploadLimit = 10_485_760) {
  return Response.json({ enabled, uploadLimit });
}

describe('JiraRestClient — Yeniden test (Data Center REST v2)', () => {
  it('proje durumlarını kayıt tipine göre ayrıştırır (hata tipini pickDefaultIssueType ile seçer)', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json([
        {
          id: '10001',
          name: 'Story',
          subtask: false,
          statuses: [{ id: '1', name: 'Open' }],
        },
        {
          id: '10004',
          name: 'Bug',
          subtask: false,
          statuses: [
            { id: '1', name: 'Open' },
            { id: '10100', name: 'Test Aşaması' },
            { id: '10100', name: 'Test Aşaması' },
          ],
        },
      ]),
    );
    const catalog = await client(fetchImpl).listRetestStatuses('qa');
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://jira.example.test/rest/api/2/project/QA/statuses');
    expect(catalog).toEqual({
      projectKey: 'QA',
      issueTypeId: '10004',
      issueTypeName: 'Bug',
      statuses: [
        { id: '1', name: 'Open' },
        { id: '10100', name: 'Test Aşaması' },
      ],
    });
  });

  it('hata listesi JQL’ini yalnız doğrulanmış proje anahtarı, sayısal kimlikler ve currentUser() ile kurar', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({
        total: 2,
        issues: [
          {
            key: 'QA-412',
            fields: {
              summary: 'Kupon <b>hatası</b> tester@example.test',
              status: { id: '10100', name: 'Test' },
              updated: '2026-12-11T16:10:00.000+0300',
              assignee: { displayName: 'Ayşe Yılmaz' },
            },
          },
        ],
      }),
    );
    const res = await client(fetchImpl).listRetestIssues({
      projectKey: 'qa',
      statusId: '10100',
      issueTypeId: '10004',
      onlyMine: true,
    });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://jira.example.test/rest/api/2/search');
    const body = JSON.parse(fetchImpl.mock.calls[0]![1]!.body as string);
    expect(body.jql).toBe(
      'project = "QA" AND issuetype = 10004 AND status = 10100 AND (assignee = currentUser() OR reporter = currentUser()) ORDER BY updated DESC',
    );
    expect(res.issues[0]?.summary).toBe('Kupon <b>hatası</b> [REDACTED:EMAIL_1]');
  });

  it('mypermissions içinde alan yoksa engellemez; yetki açıkça false ise yüklemeden önce reddeder', async () => {
    // 1. Alan yok (boş permissions nesnesi) -> engellemez
    const fetchMissingField = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson())
      .mockResolvedValueOnce(Response.json({ permissions: { BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission: true } } }))
      .mockResolvedValueOnce(attachmentMetaJson())
      .mockResolvedValueOnce(Response.json({ startAt: 0, maxResults: 50, total: 0, comments: [] }))
      .mockResolvedValueOnce(Response.json({ id: '900' }, { status: 201 }));

    const comment = formatRetestComment({
      retestId: 'a1b2c3',
      outcome: 'fixed',
      testedAt: '2026-12-11T13:40:00.000Z',
    });
    const okRes = await client(fetchMissingField).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      expectedStatusId: '10100',
      outcome: 'fixed',
      comment,
      screenshots: [],
    });
    expect(okRes.status).toBe('saved');
    expect(okRes.commentStatus).toBe('confirmed');

    // 2. ADD_COMMENTS açıkça false -> engeller ve Jira'nın yetki adını gösterir
    const fetchDenied = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson())
      .mockResolvedValueOnce(permissionsJson({
        ADD_COMMENTS: { key: 'ADD_COMMENTS', name: 'Yorum Ekleme', havePermission: false },
      }))
      .mockResolvedValueOnce(attachmentMetaJson());

    const deniedRes = await client(fetchDenied).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      expectedStatusId: '10100',
      outcome: 'fixed',
      comment,
      screenshots: [],
    });
    expect(deniedRes.status).toBe('failed');
    expect(deniedRes.errorMessage).toContain('Yorum Ekleme');
    expect(fetchDenied).toHaveBeenCalledTimes(3);
  });

  it('silinmiş kaydı (404) fark eder ve işlem yapmaz', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(attachmentMetaJson());
    await expect(client(fetchImpl).getRetestIssue('QA-999')).rejects.toThrow('silinmiş olabilir');

    const fetchSubmit = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(attachmentMetaJson());
    const res = await client(fetchSubmit).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-999',
      outcome: 'not-fixed',
      comment: 'test _Test kimliği: yeniden-test-a1b2c3_',
      screenshots: [],
    });
    expect(res.status).toBe('failed');
    expect(res.errorMessage).toContain('silinmiş olabilir');
  });

  it('kayıt test durumundan çıktıysa önce status-changed döner, onaylanınca gönderir', async () => {
    const fetchCheck = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson({ status: { id: '6', name: 'Closed' } }))
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson());

    const input = {
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      expectedStatusId: '10100',
      outcome: 'fixed' as const,
      comment: '*Yeniden test: Düzelmiş*\n\n_Test kimliği: yeniden-test-a1b2c3_',
      screenshots: [],
    };
    const first = await client(fetchCheck).submitRetest(input);
    expect(first).toEqual({
      status: 'status-changed',
      issueKey: 'QA-412',
      issueUrl: 'https://jira.example.test/browse/QA-412',
      currentStatus: { id: '6', name: 'Closed' },
      attachmentResults: [],
      commentStatus: 'missing',
    });

    const fetchConfirmed = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson({ status: { id: '6', name: 'Closed' } }))
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson())
      .mockResolvedValueOnce(Response.json({ startAt: 0, maxResults: 50, total: 0, comments: [] }))
      .mockResolvedValueOnce(Response.json({ id: '901' }, { status: 201 }));
    const second = await client(fetchConfirmed).submitRetest({ ...input, allowStatusMismatch: true });
    expect(second.status).toBe('saved');
    expect(second.commentStatus).toBe('confirmed');
  });

  it('büyük dosya yükleme sınırında veya ek POST 404 verdiğinde "kayıt yok" demez', async () => {
    const shot1 = { filename: retestScreenshotFilename('a1b2c3', 0), data: png };
    const fetchTooLargeMeta = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson())
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson(true, 10));

    const metaBlocked = await client(fetchTooLargeMeta).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      outcome: 'fixed',
      comment: '*Yeniden test: Düzelmiş*\n\n_Test kimliği: yeniden-test-a1b2c3_',
      screenshots: [shot1],
    });
    expect(metaBlocked.status).toBe('failed');
    expect(metaBlocked.errorMessage).toContain('yükleme sınırını');
    expect(metaBlocked.errorMessage).not.toContain('kayıt');

    const fetchAttach404 = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson())
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson(true, 10_485_760))
      .mockResolvedValueOnce(Response.json({ fields: { attachment: [] } }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));

    const attach404 = await client(fetchAttach404).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      outcome: 'fixed',
      comment: '*Yeniden test: Düzelmiş*\n\n_Test kimliği: yeniden-test-a1b2c3_',
      screenshots: [shot1],
    });
    expect(attach404.status).toBe('partial');
    expect(attach404.commentStatus).toBe('missing');
    expect(attach404.attachmentResults[0]?.error).toContain('yükleme sınırını');
    expect(attach404.attachmentResults[0]?.error).not.toContain('bulunamadı');
  });

  it('ek eksik kalırsa yorum yazmaz; yeniden denemede yalnız eksik eki yükleyip yorumu yazar', async () => {
    const shot1 = { filename: retestScreenshotFilename('a1b2c3', 0), data: png };
    const shot2 = { filename: retestScreenshotFilename('a1b2c3', 1), data: png };
    const comment = formatRetestComment({
      retestId: 'a1b2c3',
      outcome: 'fixed',
      testedAt: '2026-12-11T13:40:00.000Z',
      screenshots: [shot1, shot2],
    });

    // 1. deneme: shot1 başarılı, shot2 HTTP 500 -> yorum yazılmamalı!
    const fetchFirst = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson())
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson())
      .mockResolvedValueOnce(Response.json({ fields: { attachment: [] } }))
      .mockResolvedValueOnce(Response.json([{ filename: shot1.filename }], { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));

    const first = await client(fetchFirst).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      outcome: 'fixed',
      comment,
      screenshots: [shot1, shot2],
    });
    expect(first.status).toBe('partial');
    expect(first.commentStatus).toBe('missing');
    expect(first.attachmentResults).toEqual([
      { filename: shot1.filename, status: 'confirmed' },
      { filename: shot2.filename, status: 'missing', error: 'HTTP 500' },
    ]);
    expect(fetchFirst.mock.calls.some(([url]) => String(url).endsWith('/comment'))).toBe(false);

    // 2. deneme: shot1 Jira'da mevcut (68 bayt PNG? metadata-stripped uzunlukla eşleşsin diye gerçek uzunluğu alalım)
    const strippedLen = Buffer.from(png, 'base64').byteLength;
    const fetchRetry = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson({ attachment: [{ filename: shot1.filename, size: strippedLen }] }))
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson())
      .mockResolvedValueOnce(Response.json({ fields: { attachment: [{ filename: shot1.filename, size: strippedLen }] } }))
      .mockResolvedValueOnce(Response.json([{ filename: shot2.filename }], { status: 200 }))
      .mockResolvedValueOnce(Response.json({ startAt: 0, maxResults: 50, total: 0, comments: [] }))
      .mockResolvedValueOnce(Response.json({ id: '902' }, { status: 201 }));

    const second = await client(fetchRetry).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      outcome: 'fixed',
      comment,
      screenshots: [shot1, shot2],
    });
    expect(second.status).toBe('saved');
    expect(second.commentStatus).toBe('confirmed');
    const attachmentPosts = fetchRetry.mock.calls.filter(([url, init]) =>
      String(url).endsWith('/attachments') && init?.method === 'POST');
    expect(attachmentPosts).toHaveLength(1);
  });

  it('yorum POST yanıtı kaybolursa son sayfayı total ile okur; varsa ikinci kez yazmaz, okunamazsa doğrulanamadı der', async () => {
    const comment = formatRetestComment({
      retestId: 'a1b2c3',
      outcome: 'not-fixed',
      testedAt: '2026-12-11T13:40:00.000Z',
    });

    // 1. POST yanıtı kayboldu, total=123 → son sayfa okunup yorum bulundu → confirmed!
    const fetchRecovered = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson())
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson())
      .mockResolvedValueOnce(Response.json({ startAt: 0, maxResults: 50, total: 0, comments: [] }))
      .mockRejectedValueOnce(new Error('network timeout'))
      .mockResolvedValueOnce(Response.json({ startAt: 0, maxResults: 50, total: 123, comments: [{ id: '1', body: 'eski' }] }))
      .mockResolvedValueOnce(Response.json({
        startAt: 73,
        maxResults: 50,
        total: 123,
        comments: [{ id: '123', body: comment }],
      }));

    const recovered = await client(fetchRecovered).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      outcome: 'not-fixed',
      comment,
      screenshots: [],
    });
    expect(recovered.status).toBe('saved');
    expect(recovered.commentStatus).toBe('confirmed');
    expect(fetchRecovered.mock.calls[6]?.[0]).toBe(
      'https://jira.example.test/rest/api/2/issue/QA-412/comment?startAt=73&maxResults=50',
    );

    // 2. POST yanıtı kayboldu ve sonradan yorumlar okunamadı → unconfirmed ("doğrulanamadı")
    const fetchUnconfirmed = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson())
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson())
      .mockResolvedValueOnce(Response.json({ startAt: 0, maxResults: 50, total: 0, comments: [] }))
      .mockRejectedValueOnce(new Error('network timeout'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));

    const unconfirmed = await client(fetchUnconfirmed).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      outcome: 'not-fixed',
      comment,
      screenshots: [],
    });
    expect(unconfirmed.status).toBe('partial');
    expect(unconfirmed.commentStatus).toBe('unconfirmed');
    expect(unconfirmed.errorMessage).toContain('doğrulanamadı');

    // 3. Yinelenen gönderimde yorum zaten varsa POST atılmaz
    const fetchDedup = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson())
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson())
      .mockResolvedValueOnce(Response.json({ startAt: 0, maxResults: 50, total: 1, comments: [{ id: '123', body: comment }] }));

    const dedup = await client(fetchDedup).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      outcome: 'not-fixed',
      comment,
      screenshots: [],
      commentAttempted: true,
    });
    expect(dedup.status).toBe('saved');
    expect(dedup.commentStatus).toBe('confirmed');
    expect(fetchDedup.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('son kapıda ham TCKN/e-postayı maskeler ve 11 haneli sipariş numarasını korur', async () => {
    const tckn = '10000000146';
    const orderNumber = '10000000147';
    const email = 'musteri@example.test';
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson())
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson())
      .mockResolvedValueOnce(Response.json({ startAt: 0, maxResults: 50, total: 0, comments: [] }))
      .mockResolvedValueOnce(Response.json({ id: '905' }, { status: 201 }));

    await client(fetchImpl).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      outcome: 'fixed',
      comment: `Müşteri ${email}, TCKN ${tckn}, sipariş ${orderNumber} _Test kimliği: yeniden-test-a1b2c3_`,
      screenshots: [],
    });

    const posted = JSON.parse(fetchImpl.mock.calls[4]![1]!.body as string);
    expect(posted.body).not.toContain(tckn);
    expect(posted.body).not.toContain(email);
    expect(posted.body).toContain(orderNumber);
    expect(posted.body).toContain('[REDACTED:TCKN_1]');
    expect(posted.body).toContain('[REDACTED:EMAIL_1]');
  });

  it('yorum POST 403/400 döndüğünde Jira’nın mesajını gösterir ve sır sızdırmaz', async () => {
    const fetchForbidden = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(issueJson())
      .mockResolvedValueOnce(permissionsJson())
      .mockResolvedValueOnce(attachmentMetaJson())
      .mockResolvedValueOnce(Response.json({ startAt: 0, maxResults: 50, total: 0, comments: [] }))
      .mockResolvedValueOnce(Response.json({
        errorMessages: [`Yorum ekleme izniniz yok (${['test', 'pat', 'retest'].join('-')}).`],
      }, { status: 403 }));

    const res = await client(fetchForbidden).submitRetest({
      retestId: 'a1b2c3',
      issueKey: 'QA-412',
      outcome: 'fixed',
      comment: '*Yeniden test: Düzelmiş*\n\n_Test kimliği: yeniden-test-a1b2c3_',
      screenshots: [],
    });
    expect(res.status).toBe('partial');
    expect(res.commentStatus).toBe('missing');
    expect(res.errorMessage).toContain('Yorum ekleme izniniz yok ([gizli]).');
  });

  it('kurum giriş sayfası gibi JSON olmayan yanıtta ham ayrıştırma hatası göstermez', async () => {
    const html = client(vi.fn(async () => new Response('<html>Oturum aç</html>', { status: 200 })) as typeof fetch);
    for (const request of [
      html.listRetestStatuses('QA'),
      html.listRetestIssues({ projectKey: 'QA', statusId: '10100' }),
      html.getRetestIssue('QA-412'),
    ]) {
      const error = await request.catch((err: unknown) => err);
      expect(error).toBeInstanceOf(RetestError);
      expect((error as Error).message).toMatch(/: Jira beklenmeyen bir yanıt verdi\. Jira oturumunu ve adresini kontrol et\.$/);
    }
  });

  it('çok uzun açıklamalı kaydı reddetmez, kısaltıp gösterir', async () => {
    const issue = await client(vi.fn(async (url: string | URL | Request) => String(url).includes('/issue/')
      ? issueJson({ description: 'a'.repeat(60_000) })
      : new Response(null, { status: 404 })) as typeof fetch).getRetestIssue('QA-412');
    expect(issue.description).toHaveLength(16_000);
  });

  it('Cloud bağlantısında ağa çıkmadan reddeder', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(client(fetchImpl, 'cloud').listRetestStatuses('QA')).rejects.toThrow(RetestError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
