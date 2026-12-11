// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ResolvedJiraField } from '@qa-copilot/jira-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { DynamicFieldInput, parseCommaList } from '../components/DynamicFieldInput.js';

afterEach(cleanup);

function makeField(overrides: Partial<ResolvedJiraField>): ResolvedJiraField {
  return {
    id: 'customfield_10001',
    label: 'Örnek Alan',
    type: 'text',
    required: false,
    visibility: 'always',
    order: 0,
    source: 'createmeta',
    createmetaRequired: false,
    ...overrides,
  };
}

describe('DynamicFieldInput — tüm Jira alan tipleri ve erişilebilirlik sözleşmesi', () => {
  it('text, textarea, number ve date alanları doğru kontrol ve onChange değerini üretir', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <DynamicFieldInput field={makeField({ id: 'f_txt', label: 'Kısa Metin', type: 'text', required: true })} value="" onChange={onChange} />,
    );
    const txt = screen.getByLabelText(/Kısa Metin/);
    expect(txt).toHaveAttribute('aria-required', 'true');
    await userEvent.type(txt, 'A');
    expect(onChange).toHaveBeenLastCalledWith('A');

    onChange.mockClear();
    rerender(
      <DynamicFieldInput field={makeField({ id: 'f_num', label: 'Sprint No', type: 'sprint' })} value="" onChange={onChange} />,
    );
    await userEvent.type(screen.getByLabelText('Sprint No'), '4');
    expect(onChange).toHaveBeenLastCalledWith(4);

    rerender(
      <DynamicFieldInput field={makeField({ id: 'f_area', label: 'Detay', type: 'textarea' })} value="not" onChange={onChange} />,
    );
    expect(screen.getByLabelText('Detay').tagName).toBe('TEXTAREA');

    rerender(
      <DynamicFieldInput field={makeField({ id: 'f_date', label: 'Tarih', type: 'date' })} value="2026-12-04" onChange={onChange} />,
    );
    expect(screen.getByLabelText('Tarih')).toHaveAttribute('type', 'date');
  });

  it('select seçenekleri varsa <select>, yoksa metin girdisi olarak render edilir', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <DynamicFieldInput
        field={makeField({
          id: 'f_sel',
          label: 'Ortam',
          type: 'select',
          options: [
            { id: '1', value: 'UAT', label: 'UAT' },
            { id: '2', value: 'Prod', label: 'Prod' },
          ],
        })}
        value=""
        onChange={onChange}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText('Ortam'), 'Prod');
    expect(onChange).toHaveBeenCalledWith('Prod');

    rerender(<DynamicFieldInput field={makeField({ id: 'f_sel2', label: 'Serbest', type: 'select' })} value="" onChange={onChange} />);
    expect(screen.getByLabelText('Serbest').tagName).toBe('INPUT');
  });

  it('multi-select / checkbox seçeneklerini <fieldset>/<legend> içinde sunar ve seçim listesini günceller', async () => {
    const onChange = vi.fn();
    render(
      <DynamicFieldInput
        field={makeField({
          id: 'f_multi',
          label: 'Etkilenen Platformlar',
          type: 'multi-select',
          options: [
            { value: 'iOS', label: 'iOS' },
            { value: 'Android', label: 'Android' },
          ],
        })}
        value={['iOS']}
        onChange={onChange}
      />,
    );
    const group = screen.getByRole('group', { name: 'Etkilenen Platformlar' });
    expect(group.closest('fieldset')).not.toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Android' }));
    expect(onChange).toHaveBeenCalledWith(['iOS', 'Android']);
  });

  it('cascading-select ana ve alt seçenek için ayrı aria-label verir; ana değişince alt sıfırlanır', async () => {
    const onChange = vi.fn();
    render(
      <DynamicFieldInput
        field={makeField({
          id: 'f_casc',
          label: 'Modül',
          type: 'cascading-select',
          options: [
            { value: 'Ödeme', children: [{ value: 'Kupon' }, { value: 'Kart' }] },
            { value: 'Sepet', children: [{ value: 'Özet' }] },
          ],
        })}
        value={{ parent: 'Ödeme', child: 'Kupon' }}
        onChange={onChange}
      />,
    );
    const parentSel = screen.getByLabelText('Modül ana seçenek');
    const childSel = screen.getByLabelText('Modül alt seçenek');
    expect(childSel).toBeEnabled();

    await userEvent.selectOptions(childSel, 'Kart');
    expect(onChange).toHaveBeenCalledWith({ parent: 'Ödeme', child: 'Kart' });

    await userEvent.selectOptions(parentSel, 'Sepet');
    expect(onChange).toHaveBeenCalledWith({ parent: 'Sepet' });
  });

  it('labels alanını virgülle ayırarak diziye çevirir', () => {
    const onChange = vi.fn();
    render(
      <DynamicFieldInput field={makeField({ id: 'f_lbl', label: 'Etiketler', type: 'labels' })} value={['qa']} onChange={onChange} />,
    );
    const input = screen.getByLabelText('Etiketler');
    fireEvent.change(input, { target: { value: 'qa, api,  ui ' } });
    expect(onChange).toHaveBeenCalledWith(['qa', 'api', 'ui']);
  });

  it('unsupported alan tipi metin kutusu açmaz, şema ipucunu salt-okunur gösterir ve geçersiz <label htmlFor> üretmez', () => {
    const { container } = render(
      <DynamicFieldInput
        field={makeField({
          id: 'f_unsup',
          label: 'Özel Varlık',
          type: 'unsupported',
          required: true,
          jiraSchema: { type: 'any', custom: 'com.vendor:asset-picker' },
        })}
        value={undefined}
        error="Bu sürümde desteklenmiyor"
        onChange={vi.fn()}
      />,
    );
    expect(container.querySelector('label[for="jira-field-f_unsup"]')).toBeNull();
    expect(container.querySelector('input, select, textarea')).toBeNull();
    expect(screen.getByText(/com\.vendor:asset-picker/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Bu sürümde desteklenmiyor');
  });

  it('hasDefaultValue ve autoFilled ipuçları ile doğrulama hatasını aria-invalid/role=alert olarak bağlar', () => {
    render(
      <DynamicFieldInput
        field={makeField({
          id: 'f_meta',
          label: 'Öncelik',
          type: 'text',
          required: true,
          autoFilled: true,
          hasDefaultValue: true,
        })}
        value=""
        error="Bu alan zorunludur"
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText('(otomatik)')).toBeInTheDocument();
    expect(screen.getByText('(varsayılanı var)')).toBeInTheDocument();
    const input = screen.getByLabelText(/Öncelik/);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Bu alan zorunludur');
  });
});

describe('DynamicFieldInput — virgülle ayrılmış liste alanları (pilot sonrası tarama)', () => {
  function Host({ type, initial = [] as string[] }: { type: ResolvedJiraField['type']; initial?: string[] }) {
    const [value, setValue] = useState<string[]>(initial);
    return (
      <>
        <DynamicFieldInput
          field={makeField({ id: `f_${type}`, label: 'Liste', type })}
          value={value}
          onChange={(v) => setValue(v as string[])}
        />
        <output data-testid="parsed">{JSON.stringify(value)}</output>
      </>
    );
  }

  for (const type of ['multi-version', 'multi-component', 'labels'] as const) {
    it(`pozitif (${type}): virgül yazıldığı anda silinmez; ikinci değer girilebilir`, async () => {
      render(<Host type={type} />);
      const input = screen.getByLabelText('Liste') as HTMLInputElement;
      await userEvent.type(input, '1.0, 2.0');
      expect(input.value).toBe('1.0, 2.0');
      expect(screen.getByTestId('parsed')).toHaveTextContent('["1.0","2.0"]');
    });
  }

  it('seçeneksiz çok seçimli alanda da virgülle iki değer girilir', async () => {
    render(<Host type="multi-select" />);
    const input = screen.getByLabelText('Liste') as HTMLInputElement;
    await userEvent.type(input, 'Ödeme, Sepet');
    expect(screen.getByTestId('parsed')).toHaveTextContent('["Ödeme","Sepet"]');
  });

  it('negatif: boş ve yalnızca virgül olan öğeler listeye girmez; dışarıdan gelen değer gösterilir', async () => {
    render(<Host type="labels" initial={['kupon']} />);
    const input = screen.getByLabelText('Liste') as HTMLInputElement;
    expect(input.value).toBe('kupon');
    await userEvent.type(input, ', , ');
    expect(screen.getByTestId('parsed')).toHaveTextContent('["kupon"]');
  });

  it('parseCommaList boşlukları kırpar, boş öğeleri atar', () => {
    expect(parseCommaList(' a , ,b,')).toEqual(['a', 'b']);
    expect(parseCommaList('')).toEqual([]);
  });
});
