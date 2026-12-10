import { describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { ExecutionEvidenceInputSchema, JiraRestClient, nameNewExecutionEvidence, type ExecutionEvidenceFile, type ExecutionEvidenceInput } from '../index.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const shot = { filename: 'qa-evidence-12345678-1234-1234-1234-123456789012.png', data: png };
const input: ExecutionEvidenceInput = { executionId: 'QA-10', scenarioId: 'QA-20', outcome: 'PASS', screenshots: [shot] };
const run = { id: 42, testExecKey: 'QA-10', testKey: 'QA-20', status: 'TODO', evidences: [] };
const zip = {
  filename: 'qa-evidence-12345678-1234-1234-1234-123456789015.zip',
  contentType: 'application/zip',
  capturedOn: '2026-12-08',
  data: Buffer.from(zipSync({ 'finding-report.txt': strToU8('Kupon hatası') })).toString('base64'),
} satisfies ExecutionEvidenceFile;
const summary = {
  filename: 'qa-evidence-12345678-1234-1234-1234-123456789016.txt',
  contentType: 'text/plain',
  capturedOn: '2026-12-08',
  data: Buffer.from('Ödeme tamamlanamadı.').toString('base64'),
} satisfies ExecutionEvidenceFile;
const filesOnly = { ...input, outcome: 'keep' as const, screenshots: [], files: [zip, summary] };

function client(fetchImpl: typeof fetch, target: 'cloud' | 'data-center' = 'data-center') {
  return new JiraRestClient({ baseUrl: 'https://jira.example.test/jira', pat: 'test-pat', target, email: 'qa@example.test', fetchImpl });
}

describe('Xray koşum kanıtı', () => {
  it.each(['PASS', 'FAIL', 'keep'] as const)('mevcut koşumu bulur ve kanıtla %s seçimini kaydeder', async (outcome) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(run)).mockResolvedValueOnce(new Response(null, { status: 200 }));
    await expect(client(fetchImpl).saveExecutionEvidence({ ...input, outcome })).resolves.toEqual({ executionKey: 'QA-10', scenarioKey: 'QA-20', outcome });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://jira.example.test/jira/rest/raven/1.0/api/testrun?testExecIssueKey=QA-10&testIssueKey=QA-20');
    const [url, init] = fetchImpl.mock.calls[1]!;
    expect(url).toBe('https://jira.example.test/jira/rest/raven/1.0/api/testrun/42');
    expect(init).toMatchObject({ method: 'PUT', redirect: 'manual', credentials: 'omit', headers: { Authorization: 'Bearer test-pat' } });
    expect(JSON.parse(init!.body as string)).toEqual({
      ...(outcome === 'keep' ? {} : { status: outcome }),
      evidences: { add: [{ filename: shot.filename, data: png, contentType: 'image/png' }] },
    });
  });

  it('sayısal Jira kimliklerini çözer, önceki denemede eklenen kanıtı yinelemez', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ key: 'QA-10' }))
      .mockResolvedValueOnce(Response.json({ key: 'QA-20' }))
      .mockResolvedValueOnce(Response.json({ ...run, status: 'PASS', evidences: [{ fileName: shot.filename }] }));
    await client(fetchImpl).saveExecutionEvidence({ ...input, executionId: '10010', scenarioId: '10020' });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      'https://jira.example.test/jira/rest/api/2/issue/10010?fields=key',
      'https://jira.example.test/jira/rest/api/2/issue/10020?fields=key',
      'https://jira.example.test/jira/rest/raven/1.0/api/testrun?testExecIssueKey=QA-10&testIssueKey=QA-20',
    ]);
  });

  it('bulunamayan, başka kimliğe ait veya Cloud üzerindeki koşuma yazmaz', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ ...run, testKey: 'QA-21' }));
    await expect(client(fetchImpl).saveExecutionEvidence(input)).rejects.toThrow('koşum bulunamadı');
    await expect(client(fetchImpl).saveExecutionEvidence(input)).rejects.toThrow('koşum bulunamadı');
    await expect(client(fetchImpl, 'cloud').saveExecutionEvidence(input)).rejects.toThrow('Data Center');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('belirsiz yazma yanıtından sonra yeniden denemede koşumu tekrar okur', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(run))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(Response.json({ ...run, status: 'PASS', evidences: [{ fileName: shot.filename }] }));
    const jira = client(fetchImpl);
    await expect(jira.saveExecutionEvidence(input)).rejects.toThrow('doğrulanamadı');
    await expect(jira.saveExecutionEvidence(input)).resolves.toMatchObject({ outcome: 'PASS' });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('aynı günün görüntülerini koşumda boş olan sıra numaralarıyla adlandırır', async () => {
    const existingName = 'qa-copilot-evidence 2026-12-08 (1).png';
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...run, id: 410, evidences: [{ fileName: existingName }] }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    await client(fetchImpl).saveExecutionEvidence({ ...input, screenshots: [
      { ...shot, capturedOn: '2026-12-08' },
      { ...shot, capturedOn: '2026-12-08', filename: 'qa-evidence-12345678-1234-1234-1234-123456789013.png' },
      { ...shot, capturedOn: '2026-12-09', filename: 'qa-evidence-12345678-1234-1234-1234-123456789014.png' },
    ] });
    const { evidences } = JSON.parse(fetchImpl.mock.calls[1]![1]!.body as string);
    expect(evidences.add.map(({ filename }: { filename: string }) => filename)).toEqual([
      'qa-copilot-evidence 2026-12-08 (2) 12345678-1234-1234-1234-123456789012.png',
      'qa-copilot-evidence 2026-12-08 (3) 12345678-1234-1234-1234-123456789013.png',
      'qa-copilot-evidence 2026-12-09 (1) 12345678-1234-1234-1234-123456789014.png',
    ]);
  });

  it('önceki ayırdığı sıra numarasını başka bir görsel alınca kanıtı yine yükler', async () => {
    const dated = { ...input, outcome: 'keep' as const, screenshots: [{ ...shot, capturedOn: '2026-12-08' }] };
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...run, id: 411 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ ...run, id: 411, evidences: [
        { fileName: 'qa-copilot-evidence 2026-12-08 (1).png' },
        { fileName: 'qa-copilot-evidence 2026-12-08 (2) 12345678-1234-1234-1234-123456789013.png' },
      ] }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const jira = client(fetchImpl);
    await expect(jira.saveExecutionEvidence(dated)).rejects.toThrow('HTTP 500');
    await jira.saveExecutionEvidence(dated);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(JSON.parse(fetchImpl.mock.calls[3]![1]!.body as string).evidences.add).toEqual([
      { filename: 'qa-copilot-evidence 2026-12-08 (3) 12345678-1234-1234-1234-123456789012.png', contentType: 'image/png', data: png },
    ]);
  });

  it('Jira’da UUID zaten varsa yeni süreçte yalnız eksik sonucu yazar', async () => {
    const filename = 'qa-copilot-evidence 2026-12-08 (4) 12345678-1234-1234-1234-123456789012.png';
    const dated = { ...input, screenshots: [{ ...shot, capturedOn: '2026-12-08' }] };
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...run, id: 412, evidences: [{ fileName: filename }] }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ ...run, id: 412, status: 'PASS', evidences: [{ fileName: filename }] }));
    await expect(client(fetchImpl).saveExecutionEvidence(dated)).resolves.toMatchObject({ outcome: 'PASS' });
    expect(JSON.parse(fetchImpl.mock.calls[1]![1]!.body as string)).toEqual({ status: 'PASS' });
    await client(fetchImpl).saveExecutionEvidence(dated);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('girdi olarak Jira anahtarı ve PNG bekler', () => {
    expect(ExecutionEvidenceInputSchema.parse({ ...input, scenarioId: ' qa-20 ' }).scenarioId).toBe('QA-20');
    expect(ExecutionEvidenceInputSchema.safeParse({ ...input, executionId: '../../QA-10' }).success).toBe(false);
    expect(ExecutionEvidenceInputSchema.safeParse({ ...input, screenshots: [{ ...shot, data: 'PHN2Zz4=' }] }).success).toBe(false);
    expect(ExecutionEvidenceInputSchema.safeParse({ ...input, screenshots: [{ ...shot, capturedOn: '2026-02-30' }] }).success).toBe(false);
    expect(ExecutionEvidenceInputSchema.safeParse({ ...input, screenshots: [shot, shot] }).success).toBe(false);
  });
});

describe('Xray koşumuna bulgu paketi', () => {
  it('geçerli dosyaları görüntüsüz kabul eder, eski isteklerde dosya listesi boştur', () => {
    expect(ExecutionEvidenceInputSchema.parse(filesOnly)).toEqual(filesOnly);
    expect(ExecutionEvidenceInputSchema.parse(input).files).toEqual([]);
    expect(ExecutionEvidenceInputSchema.safeParse({ ...filesOnly, files: [] }).success).toBe(false);
  });

  it.each([
    ['uyuşmayan tür', { ...zip, contentType: 'text/plain' }],
    ['desteklenmeyen uzantı', { ...zip, filename: zip.filename.replace(/zip$/, 'gif') }],
    ['geçersiz ad', { ...zip, filename: 'paket.zip' }],
    ['ZIP başlığı olmayan içerik', { ...zip, data: btoa('not a zip') }],
    ['yalnızca base64 ön eki eşleşen içerik', { ...zip, data: 'UEsDBw==' }],
    ['base64 olmayan içerik', { ...summary, data: 'abc!' }],
    ['UTF-8 olmayan özet', { ...summary, data: '/w==' }],
    ['geçersiz tarih', { ...zip, capturedOn: '2026-02-30' }],
  ])('%s reddedilir', (_name, file) => {
    expect(ExecutionEvidenceInputSchema.safeParse({ ...filesOnly, files: [file] }).success).toBe(false);
  });

  it('özetin 256 KB sınırını UTF-8 baytları üzerinden denetler', () => {
    const text = 'ş'.repeat(128 * 1024);
    const file = (value: string) => ({ ...summary, data: Buffer.from(value).toString('base64') });
    expect(ExecutionEvidenceInputSchema.safeParse({ ...filesOnly, files: [file(text)] }).success).toBe(true);
    expect(ExecutionEvidenceInputSchema.safeParse({ ...filesOnly, files: [file(`${text}a`)] }).success).toBe(false);
  });

  it('dosya sayısı, tüm base64 verisinin toplamı ve yinelenen adlar sınırlıdır', () => {
    const bigZip = { ...zip, data: 'UEsDBAAA' + 'A'.repeat(20 * 1024 * 1024 - 8) };
    expect(ExecutionEvidenceInputSchema.safeParse({ ...filesOnly, files: [bigZip] }).success).toBe(true);
    expect(ExecutionEvidenceInputSchema.safeParse({ ...input, files: [bigZip] }).success).toBe(false);
    expect(ExecutionEvidenceInputSchema.safeParse({ ...filesOnly, files: [zip, zip] }).success).toBe(false);
    const otherZip = { ...zip, filename: zip.filename.replace('9015', '9017') };
    expect(ExecutionEvidenceInputSchema.safeParse({ ...filesOnly, files: [zip, summary, otherZip] }).success).toBe(false);
  });

  it('görüntü, paket ve özeti ayrı numaralandırır, var olan UUID’yi yeniden eklemez', () => {
    const capturedOn = '2026-12-08';
    const uploadedZip = { ...zip, filename: zip.filename.replace('9015', '9017') };
    const existing = [
      'qa-copilot-evidence 2026-12-08 (1).png',
      'qa-copilot-paket 2026-12-07 (3) 12345678-1234-1234-1234-123456789017.zip',
      'qa-copilot-paket 2026-12-08 (1) 12345678-1234-1234-1234-123456789018.zip',
      'qa-copilot-paket 2026-12-08 (2) 12345678-1234-1234-1234-123456789019.zip',
    ];
    expect(nameNewExecutionEvidence([{ ...shot, capturedOn }, uploadedZip, zip, summary], existing)
      .map(({ filename }) => filename)).toEqual([
      'qa-copilot-evidence 2026-12-08 (2) 12345678-1234-1234-1234-123456789012.png',
      'qa-copilot-paket 2026-12-08 (3) 12345678-1234-1234-1234-123456789015.zip',
      'qa-copilot-ozet 2026-12-08 (1) 12345678-1234-1234-1234-123456789016.txt',
    ]);
  });

  it('tarihi belirtilmeyen paket dosyasını da okunur adla ekler', () => {
    expect(nameNewExecutionEvidence([{ ...summary, capturedOn: undefined }], [])[0]?.filename)
      .toMatch(/^qa-copilot-ozet \d{4}-\d{2}-\d{2} \(1\) 12345678-1234-1234-1234-123456789016\.txt$/);
  });

  it('PUT isteğine ZIP ve TXT doğru içerik türüyle girer', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(run))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    await client(fetchImpl).saveExecutionEvidence(filesOnly);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchImpl.mock.calls[1]![1]!.body as string)).toEqual({
      evidences: {
        add: [
          { filename: 'qa-copilot-paket 2026-12-08 (1) 12345678-1234-1234-1234-123456789015.zip', contentType: zip.contentType, data: zip.data },
          { filename: 'qa-copilot-ozet 2026-12-08 (1) 12345678-1234-1234-1234-123456789016.txt', contentType: summary.contentType, data: summary.data },
        ],
      },
    });
  });

  it('TXT son kapısı e-postayı ve TCKN’yi maskeler, 11 haneli sipariş numarasını korur', async () => {
    const email = 'tester@example.test';
    const tckn = '10000000146';
    const orderNumber = '10000000147';
    const text = `Müşteri ${email}, TCKN ${tckn}, sipariş ${orderNumber}.`;
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(run))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    await client(fetchImpl).saveExecutionEvidence({
      ...filesOnly,
      files: [{ ...summary, data: Buffer.from(text).toString('base64') }],
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const sent = Buffer.from(JSON.parse(fetchImpl.mock.calls[1]![1]!.body as string).evidences.add[0].data, 'base64').toString();
    expect(sent).not.toContain(email);
    expect(sent).not.toContain(tckn);
    expect(sent).toBe(`Müşteri [REDACTED:EMAIL_1], TCKN [REDACTED:TCKN_1], sipariş ${orderNumber}.`);
  });

  it('maskeleme özeti 256 KB üzerine çıkarırsa Xray’e yazmaz', async () => {
    const email = 'a@b.test ';
    const text = email + 'a'.repeat(256 * 1024 - email.length);
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(run));
    await expect(client(fetchImpl).saveExecutionEvidence({
      ...filesOnly,
      files: [{ ...summary, data: Buffer.from(text).toString('base64') }],
    })).rejects.toThrow('Özet çok büyük');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('belirsiz PUT sonrasında yalnızca Xray’de eksik olan dosyayı yükler', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(run))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(Response.json({ ...run, evidences: [
        { fileName: 'qa-copilot-paket 2026-12-08 (1) 12345678-1234-1234-1234-123456789015.zip' },
      ] }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ ...run, evidences: [
        { fileName: zip.filename },
        { fileName: summary.filename },
      ] }));
    const jira = client(fetchImpl);
    await expect(jira.saveExecutionEvidence(filesOnly)).rejects.toThrow('doğrulanamadı');
    await jira.saveExecutionEvidence(filesOnly);
    expect(JSON.parse(fetchImpl.mock.calls[3]![1]!.body as string).evidences.add).toEqual([
      expect.objectContaining({ contentType: 'text/plain' }),
    ]);
    await jira.saveExecutionEvidence(filesOnly);
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });
});
