import { describe, expect, it, vi } from 'vitest';
import type { EvidenceBundle } from '@qa-copilot/core';
import { redactText } from '@qa-copilot/redaction';
import {
  EXECUTION_COMMENT_FIELDS, ExecutionEvidenceInputSchema, JiraRestClient, MAX_EXECUTION_COMMENT_CHARS,
  formatExecutionComment, type BugDraft, type ExecutionEvidenceInput,
} from '../index.js';

const sanitized: EvidenceBundle = {
  id: 'b1', createdAt: '2026-12-11T09:30:00.000Z', channel: 'web', environment: { platform: 'web' }, files: [], noiseFilteredCount: 0,
  steps: [],
  networkErrors: [1, 2].map((n) => ({
    id: `n${n}`, timestamp: '09:30', method: 'POST', url: `https://shop.example.test/api/odeme?deneme=${n}`, status: 500,
  })),
  consoleErrors: [{ id: 'c1', timestamp: '09:30', level: 'error', message: 'Sepet {code} okunamadı' }],
};
const draft = {
  title: 'Ödeme tamamlanamadı', expectedResult: 'Sipariş oluşur', actualResult: 'Hata çıkar', environmentSummary: 'Chrome 143 · macOS 15',
  stepsToReproduce: ["E-posta alanına '[REDACTED:EMAIL_1]' değeri girildi", '"Öde" öğesine tıklandı'],
} as BugDraft;

describe('formatExecutionComment', () => {
  it('yalnızca seçilen alanları yazar', () => {
    const marks = {
      summary: '*Bulgu:* Ödeme tamamlanamadı', environment: '*Ortam:* Chrome 143', time: '*Zaman:*',
      steps: '2. "Öde" öğesine tıklandı', network: '- POST https://shop.example.test/api/odeme: 500 (×2)', console: '*Konsol hataları*',
    };
    for (const field of EXECUTION_COMMENT_FIELDS) {
      const comment = formatExecutionComment({ sanitized, draft }, [field]);
      for (const [other, mark] of Object.entries(marks)) {
        if (other === field) expect(comment, field).toContain(mark);
        else expect(comment, `${field} içinde ${other}`).not.toContain(mark);
      }
    }
    expect(formatExecutionComment({ sanitized, draft }, [])).toBe('');
  });

  it('kanıt metnindeki wiki makrosunu etkisizleştirir, sorguyu yazmaz ve son maskeden sonra değişmez', () => {
    const comment = formatExecutionComment({ sanitized, draft }, EXECUTION_COMMENT_FIELDS);
    expect(comment).toContain('Sepet \\{code\\} okunamadı');
    expect(comment).not.toContain('deneme=');
    expect(redactText(comment).sanitized).toBe(comment);
  });

  it('uzun yorumu satır sınırında keser', () => {
    const steps = Array.from({ length: 80 }, (_, i) => `Adım ${i} ${'uzun metin '.repeat(20)}`);
    const comment = formatExecutionComment({ sanitized, draft: { ...draft, stepsToReproduce: steps } }, ['steps']);
    expect(comment.length).toBeLessThanOrEqual(MAX_EXECUTION_COMMENT_CHARS);
    expect(comment).toMatch(/uzun metin\n…$/);
  });
});

describe('Xray koşum yorumu', () => {
  const run = { id: 42, testExecKey: 'QA-10', testKey: 'QA-20', status: 'TODO', evidences: [] };
  const input: ExecutionEvidenceInput = { executionId: 'QA-10', scenarioId: 'QA-20', outcome: 'keep', screenshots: [], comment: 'Yeni not' };
  const commentUrl = 'https://jira.example.test/rest/raven/1.0/api/testrun/42/comment';

  function save(fetches: Array<Response | Error>, payload = input) {
    const fetchImpl = vi.fn<typeof fetch>();
    for (const item of fetches) {
      if (item instanceof Error) fetchImpl.mockRejectedValueOnce(item);
      else fetchImpl.mockResolvedValueOnce(item);
    }
    const jira = new JiraRestClient({ baseUrl: 'https://jira.example.test', pat: 'test-pat', target: 'data-center', fetchImpl });
    return { fetchImpl, result: jira.saveExecutionEvidence(payload) };
  }
  const put = (fetchImpl: ReturnType<typeof save>['fetchImpl']) => fetchImpl.mock.calls.filter(([, init]) => init?.method === 'PUT');
  const raw = (text: string) => Response.json({ raw: text, rendered: `<p>${text}</p>` });

  it('yorum tek başına gönderilebilir; boş ya da çok uzun yorum reddedilir', () => {
    expect(ExecutionEvidenceInputSchema.safeParse(input).success).toBe(true);
    expect(ExecutionEvidenceInputSchema.safeParse({ ...input, comment: '  ' }).success).toBe(false);
    expect(ExecutionEvidenceInputSchema.safeParse({ ...input, comment: 'a'.repeat(MAX_EXECUTION_COMMENT_CHARS + 1) }).success).toBe(false);
  });

  it('testçinin yorumunu silmeden sonuna ekler ve sonucu doğrular', async () => {
    const { fetchImpl, result } = save([
      Response.json(run), raw('Elle yazılan not'), new Response(null, { status: 200 }), Response.json(run), raw('Elle yazılan not\r\n\r\nYeni not'),
    ]);
    await expect(result).resolves.toMatchObject({ commentStatus: 'confirmed' });
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(commentUrl);
    expect(put(fetchImpl).map(([, init]) => JSON.parse(init!.body as string))).toEqual([{ comment: 'Elle yazılan not\n\nYeni not' }]);
  });

  it('yorum zaten varsa yinelemez', async () => {
    const { fetchImpl, result } = save([Response.json(run), raw('Önceki\n\nYeni not')]);
    await expect(result).resolves.toMatchObject({ commentStatus: 'confirmed' });
    expect(put(fetchImpl)).toEqual([]);
  });

  it('yorum uç noktası yoksa koşumdaki yorumu esas alır', async () => {
    const { fetchImpl, result } = save([
      Response.json({ ...run, comment: 'Eski' }), new Response(null, { status: 404 }), new Response(null, { status: 200 }),
      Response.json({ ...run, comment: 'Eski\n\nYeni not' }), new Response(null, { status: 404 }),
    ]);
    await expect(result).resolves.toMatchObject({ commentStatus: 'confirmed' });
    expect(JSON.parse(put(fetchImpl)[0]![1]!.body as string)).toEqual({ comment: 'Eski\n\nYeni not' });
  });

  it.each([
    ['yetki hatası', new Response(null, { status: 403 })],
    ['bağlantı hatası', new Error('timeout')],
    ['tanınmayan yanıt', Response.json({ text: 'x' })],
  ])('mevcut yorum okunamazsa (%s) üzerine yazmaz ve bunu söyler', async (_case, response) => {
    const { fetchImpl, result } = save([Response.json(run), response]);
    await expect(result).resolves.toMatchObject({
      commentStatus: 'missing', writeError: 'Mevcut yorum okunamadı. Koşum yorumu eklenmedi.',
    });
    expect(put(fetchImpl)).toEqual([]);
  });

  it('PUT yanıtı kaybolursa yorumu yeniden okuyarak doğrular', async () => {
    const lost = save([Response.json(run), raw(''), new Error('timeout'), Response.json(run), raw('Yeni not')]);
    await expect(lost.result).resolves.toMatchObject({ commentStatus: 'confirmed' });
    const unread = save([Response.json(run), raw(''), new Error('timeout'), Response.json(run), new Error('timeout')]);
    await expect(unread.result).resolves.toMatchObject({ commentStatus: 'unconfirmed' });
  });

  it('son kapı yorumdaki e-postayı maskeler, 11 haneli sipariş numarasını korur', async () => {
    const { fetchImpl, result } = save(
      [Response.json(run), raw(''), new Response(null, { status: 200 }), Response.json(run), raw('')],
      { ...input, comment: 'Müşteri tester@example.test, sipariş 10000000147' },
    );
    await expect(result).resolves.toMatchObject({ commentStatus: 'missing' });
    expect(JSON.parse(put(fetchImpl)[0]![1]!.body as string)).toEqual({ comment: 'Müşteri [REDACTED:EMAIL_1], sipariş 10000000147' });
  });

  it('yorum istenmediğinde yorum uç noktasına dokunmaz', async () => {
    const { comment: _omit, ...rest } = input;
    const { fetchImpl, result } = save([Response.json({ ...run, defects: [{ key: 'QA-30' }] })], { ...rest, defectKey: 'QA-30' });
    await expect(result).resolves.not.toHaveProperty('commentStatus');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});
