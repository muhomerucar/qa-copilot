import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { JiraFieldValue } from '@qa-copilot/core';
import type {
  JiraFieldSearchOption,
  JiraUserIdentity,
  ResolvedJiraField,
} from '@qa-copilot/jira-kit';

/** Virgülle ayrılmış metni boşluksuz, boş öğesiz listeye çevirir. */
export function parseCommaList(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

interface CommaListInputProps {
  id: string;
  required: boolean;
  invalid: boolean;
  describedBy: string | undefined;
  placeholder: string;
  values: readonly string[];
  onChange: (value: string[]) => void;
}

/**
 * Virgülle ayrılmış liste kutusu (sürüm, bileşen, etiket). Yazılan ham metin yerelde tutulur: değer her tuşta
 * listeye çevrilip geri yazılsaydı "1.0," yazılır yazılmaz virgül silinir, ikinci değer hiç girilemezdi
 * (pilot sonrası tarama). Dışarıdan farklı bir liste gelirse (ör. ekip kuralı değeri değiştirdi) metin ona uyar.
 */
function CommaListInput({ id, required, invalid, describedBy, placeholder, values, onChange }: CommaListInputProps) {
  const [text, setText] = useState(() => values.join(', '));
  const shown = parseCommaList(text).join('\u0000') === values.join('\u0000') ? text : values.join(', ');
  return (
    <input
      id={id}
      type="text"
      className="qc-input"
      aria-required={required}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      placeholder={placeholder}
      value={shown}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseCommaList(e.target.value));
      }}
    />
  );
}

export interface DynamicFieldInputProps {
  field: ResolvedJiraField;
  value: JiraFieldValue | undefined;
  error?: string | undefined;
  onChange: (value: JiraFieldValue) => void;
  onSearch?:
    | ((
        field: ResolvedJiraField,
        query: string,
        opts?: { includeAllProjects?: boolean },
      ) => Promise<JiraFieldSearchOption[]>)
    | undefined;
  currentUser?: JiraUserIdentity | null | undefined;
  pinned?: boolean | undefined;
  onTogglePin?: ((fieldId: string) => void) | undefined;
  learnedRequired?: boolean | undefined;
  onUnlearnRequired?: ((fieldId: string) => void) | undefined;
}

interface JiraSearchComboboxProps {
  id: string;
  field: ResolvedJiraField;
  value: JiraFieldValue | undefined;
  errorId?: string | undefined;
  hasErr: boolean;
  multi: boolean;
  allowAllProjectsToggle?: boolean;
  extraAction?: ReactNode;
  onChange: (next: JiraFieldValue) => void;
  onSearch: (query: string, opts?: { includeAllProjects?: boolean }) => Promise<JiraFieldSearchOption[]>;
}

function searchPlaceholderForField(field: ResolvedJiraField): string {
  if (field.placeholder) return field.placeholder;
  switch (field.type) {
    case 'user':
    case 'multi-user':
      return 'Ad veya kullanıcı adı ara…';
    case 'epic-link':
      return 'Üst kayıt adı veya anahtarı ara…';
    case 'issue-picker':
    case 'multi-issue-picker':
      return 'Kayıt anahtarı veya başlık ara…';
    case 'team':
      return 'Ekip adı ara…';
    default:
      return 'Seçenek ara veya yaz…';
  }
}

function JiraSearchCombobox({
  id,
  field,
  value,
  errorId,
  hasErr,
  multi,
  allowAllProjectsToggle = false,
  extraAction,
  onChange,
  onSearch,
}: JiraSearchComboboxProps) {
  const labelCacheRef = useRef(new Map<string, string>());
  const reqIdRef = useRef(0);
  const debounceRef = useRef<number | null>(null);

  const selectedList = multi
    ? Array.isArray(value)
      ? value.map((v) => String(v))
      : typeof value === 'string' && value.trim()
        ? [value.trim()]
        : []
    : [];
  const selectedSingle = !multi && typeof value === 'string' ? value : '';

  const selectedLabel = labelCacheRef.current.get(selectedSingle) ?? selectedSingle;
  const [queryText, setQueryText] = useState(selectedLabel);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [options, setOptions] = useState<JiraFieldSearchOption[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [includeAllProjects, setIncludeAllProjects] = useState(false);

  useEffect(() => {
    if (!multi && (selectedSingle || !open)) setQueryText(selectedLabel);
    // Yeni arama yazılırken dışarıdan boş gelen bir seçim metni silmez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSingle, multi]);

  function invalidateSearch() {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = null;
    return ++reqIdRef.current;
  }

  useEffect(() => () => { invalidateSearch(); }, []);

  function startSearch(query: string, allProjects = includeAllProjects, delay = 0) {
    const request = invalidateSearch();
    setLoading(true);
    setSearchError(null);
    setOptions([]);
    setActiveIndex(-1);
    async function load() {
      debounceRef.current = null;
      try {
        const results = await onSearch(query, allowAllProjectsToggle ? { includeAllProjects: allProjects } : undefined);
        if (request !== reqIdRef.current) return;
        for (const option of results) labelCacheRef.current.set(option.value, option.label);
        setOptions(results);
        setActiveIndex(results.some((option) => !selectedList.includes(option.value)) ? 0 : -1);
      } catch {
        if (request !== reqIdRef.current) return;
        setSearchError('Arama tamamlanamadı. Değeri elle girebilirsin.');
      } finally {
        if (request === reqIdRef.current) setLoading(false);
      }
    }
    if (delay) debounceRef.current = window.setTimeout(() => { void load(); }, delay);
    else void load();
  }

  function close(nextText = selectedLabel) {
    invalidateSearch();
    setQueryText(nextText);
    setOpen(false);
    setLoading(false);
    setActiveIndex(-1);
  }

  function selectOption(option: JiraFieldSearchOption) {
    labelCacheRef.current.set(option.value, option.label);
    if (multi) {
      if (!selectedList.includes(option.value)) onChange([...selectedList, option.value]);
      close('');
    } else {
      onChange(option.value);
      close(option.label);
    }
  }

  const listboxId = `${id}-listbox`;
  const filteredOptions = multi ? options.filter((option) => !selectedList.includes(option.value)) : options;
  const manualValue = queryText.trim();
  const showManual = !loading && manualValue && manualValue !== selectedLabel &&
    !filteredOptions.some((option) => option.value === manualValue || option.label === manualValue);
  const optionCount = loading ? 0 : filteredOptions.length + (showManual ? 1 : 0);
  const activeDescId = open && activeIndex >= 0 && activeIndex < optionCount
    ? `${id}-opt-${activeIndex}`
    : undefined;

  return (
    <div className="qc-stack qc-gap-3" onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) close(multi ? '' : selectedLabel);
    }}>
      {multi && selectedList.length > 0 && (
        <div className="qc-wrap-row">
          {selectedList.map((item) => (
            <span className="qc-pill" key={item}>
              <span>{labelCacheRef.current.get(item) ?? item}</span>
              <button
                type="button"
                className="qc-icon-btn"
                aria-label={`${item} kaldır`}
                onClick={() => onChange(selectedList.filter((x) => x !== item))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="qc-add-row">
        <input
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={activeDescId}
          aria-required={field.required}
          aria-invalid={hasErr}
          aria-describedby={hasErr ? errorId : undefined}
          className="qc-input"
          placeholder={searchPlaceholderForField(field)}
          value={queryText}
          maxLength={120}
          onFocus={() => {
            setOpen(true);
            startSearch(queryText === selectedLabel ? '' : queryText);
          }}
          onChange={(e) => {
            const nextText = e.target.value;
            setQueryText(nextText);
            if (!multi && nextText === '') onChange('');
            setOpen(true);
            startSearch(nextText, includeAllProjects, 200);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) {
                setOpen(true);
                startSearch(queryText === selectedLabel ? '' : queryText);
              } else if (optionCount > 0) {
                setActiveIndex((index) => e.key === 'ArrowDown'
                  ? (index + 1) % optionCount
                  : index <= 0 ? optionCount - 1 : index - 1);
              }
            } else if (e.key === 'Enter' && open) {
              e.preventDefault();
              if (!loading) {
                const option = filteredOptions[activeIndex];
                if (option) selectOption(option);
                else if (showManual) selectOption({ value: manualValue, label: manualValue });
              }
            } else if (e.key === 'Escape' && open) {
              e.preventDefault();
              close(multi ? '' : selectedLabel);
            }
          }}
        />
        {!multi && selectedSingle && (
          <button
            type="button"
            className="qc-icon-btn"
            aria-label="Seçimi temizle"
            onClick={() => {
              onChange('');
              close('');
            }}
          >
            ×
          </button>
        )}
        {extraAction}
      </div>

      {allowAllProjectsToggle && (
        <label className="qc-request-option">
          <input
            type="checkbox"
            className="qc-checkbox"
            checked={includeAllProjects}
            onChange={(e) => {
              const next = e.target.checked;
              setIncludeAllProjects(next);
              setOpen(true);
              startSearch(queryText === selectedLabel ? '' : queryText, next);
            }}
          />
          <span>Tüm projelerde ara</span>
        </label>
      )}

      {open && (
        <ul id={listboxId} role="listbox" aria-busy={loading} className="qc-project-list">
          {loading ? (
            <li className="qc-row-meta" role="presentation">
              Aranıyor…
            </li>
          ) : filteredOptions.length > 0 ? (
            filteredOptions.map((opt, idx) => (
              <li
                key={opt.value}
                id={`${id}-opt-${idx}`}
                role="option"
                aria-selected={idx === activeIndex}
                className="qc-project-option"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectOption(opt)}
              >
                <span>{opt.label}</span>
                {opt.sublabel && <span className="qc-row-meta">{opt.sublabel}</span>}
              </li>
            ))
          ) : (
            <li className="qc-row-meta" role="presentation">
              {searchError ?? 'Sonuç bulunamadı.'}
            </li>
          )}
          {showManual && (
            <li
              id={`${id}-opt-${filteredOptions.length}`}
              role="option"
              aria-selected={activeIndex === filteredOptions.length}
              className="qc-project-option"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => selectOption({ value: manualValue, label: manualValue })}
            >
              <span>“{manualValue}” değerini kullan</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/**
 * Her JiraFieldType için erişilebilir (WCAG 2.1 AA), Zero-Confusion uyumlu dinamik form alanı.
 */
export function DynamicFieldInput({
  field,
  value,
  error,
  onChange,
  onSearch,
  currentUser,
  pinned,
  onTogglePin,
  learnedRequired,
  onUnlearnRequired,
}: DynamicFieldInputProps) {
  const inputId = `jira-field-${field.id}`;
  const errId = `${inputId}-err`;
  const hasErr = Boolean(error);
  const [copiedSchema, setCopiedSchema] = useState<'idle' | 'copied' | 'failed'>('idle');

  function renderControl() {
    switch (field.type) {
      case 'textarea':
        return (
          <textarea
            id={inputId}
            className="qc-textarea"
            aria-required={field.required}
            aria-invalid={hasErr}
            aria-describedby={hasErr ? errId : undefined}
            placeholder={field.placeholder ?? ''}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case 'number':
      case 'sprint':
        return (
          <input
            id={inputId}
            type="number"
            className="qc-input"
            aria-required={field.required}
            aria-invalid={hasErr}
            aria-describedby={hasErr ? errId : undefined}
            placeholder={field.placeholder ?? ''}
            value={typeof value === 'number' || typeof value === 'string' ? String(value) : ''}
            onChange={(e) => {
              const raw = e.target.value;
              onChange(raw === '' ? '' : Number(raw));
            }}
          />
        );

      case 'date':
        return (
          <input
            id={inputId}
            type="date"
            className="qc-input"
            aria-required={field.required}
            aria-invalid={hasErr}
            aria-describedby={hasErr ? errId : undefined}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case 'select':
        if (field.options && field.options.length > 0) {
          return (
            <select
              id={inputId}
              className="qc-select"
              aria-required={field.required}
              aria-invalid={hasErr}
              aria-describedby={hasErr ? errId : undefined}
              value={typeof value === 'string' ? value : ''}
              onChange={(e) => onChange(e.target.value)}
            >
              <option value="">Seçiniz…</option>
              {field.options.map((opt) => (
                <option key={opt.id ?? opt.value} value={opt.value}>
                  {opt.label ?? opt.value}
                </option>
              ))}
            </select>
          );
        }
        return (
          <input
            id={inputId}
            type="text"
            className="qc-input"
            aria-required={field.required}
            aria-invalid={hasErr}
            aria-describedby={hasErr ? errId : undefined}
            placeholder={field.placeholder ?? ''}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => onChange(e.target.value)}
          />
        );

      case 'checkbox':
      case 'multi-select': {
        const selectedArr = Array.isArray(value) ? value : [];
        if (field.options && field.options.length > 0) {
          return (
            <div className="qc-check-group">
              {field.options.map((opt) => {
                const checked = selectedArr.includes(opt.value);
                const optId = `${inputId}-${opt.value}`;
                return (
                  <label key={opt.id ?? opt.value} htmlFor={optId} className="qc-check-chip">
                    <input
                      id={optId}
                      type="checkbox"
                      className="qc-checkbox qc-mt-0"
                      checked={checked}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...selectedArr, opt.value]
                          : selectedArr.filter((v) => v !== opt.value);
                        onChange(next);
                      }}
                    />
                    <span>{opt.label ?? opt.value}</span>
                  </label>
                );
              })}
            </div>
          );
        }
        return (
          <CommaListInput
            id={inputId}
            required={field.required}
            invalid={hasErr}
            describedBy={hasErr ? errId : undefined}
            placeholder={field.placeholder ?? 'Virgülle ayırarak yazın'}
            values={selectedArr}
            onChange={onChange}
          />
        );
      }

      case 'cascading-select': {
        const currentObj =
          value && typeof value === 'object' && !Array.isArray(value)
            ? value
            : { parent: typeof value === 'string' ? value : '' };
        const parentOpt = field.options?.find((o) => o.value === currentObj.parent);
        const children = parentOpt?.children ?? [];

        return (
          <div className="qc-two-col">
            <select
              id={inputId}
              className="qc-select"
              aria-label={`${field.label} ana seçenek`}
              aria-required={field.required}
              aria-invalid={hasErr}
              aria-describedby={hasErr ? errId : undefined}
              value={currentObj.parent}
              onChange={(e) => onChange({ parent: e.target.value })}
            >
              <option value="">Ana kategori seçiniz…</option>
              {(field.options ?? []).map((opt) => (
                <option key={opt.id ?? opt.value} value={opt.value}>
                  {opt.label ?? opt.value}
                </option>
              ))}
            </select>

            <select
              id={`${inputId}-child`}
              className="qc-select"
              aria-label={`${field.label} alt seçenek`}
              disabled={children.length === 0}
              value={currentObj.child ?? ''}
              onChange={(e) =>
                onChange(
                  e.target.value
                    ? { parent: currentObj.parent, child: e.target.value }
                    : { parent: currentObj.parent },
                )
              }
            >
              <option value="">{children.length > 0 ? 'Alt seçenek…' : 'Alt seçenek yok'}</option>
              {children.map((ch) => (
                <option key={ch.id ?? ch.value} value={ch.value}>
                  {ch.label ?? ch.value}
                </option>
              ))}
            </select>
          </div>
        );
      }

      case 'multi-version':
      case 'multi-component':
      case 'labels': {
        if (field.autoCompleteUrl && onSearch) {
          return (
            <JiraSearchCombobox
              id={inputId}
              field={field}
              value={value}
              errorId={errId}
              hasErr={hasErr}
              multi={true}
              onChange={onChange}
              onSearch={(q, opts) => onSearch(field, q, opts)}
            />
          );
        }
        const arr = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : [];
        return (
          <CommaListInput
            id={inputId}
            required={field.required}
            invalid={hasErr}
            describedBy={hasErr ? errId : undefined}
            placeholder={field.placeholder ?? 'Virgülle ayırarak yazın'}
            values={arr}
            onChange={onChange}
          />
        );
      }

      case 'user':
      case 'epic-link':
      case 'issue-picker':
      case 'team': {
        const assignSelfBtn =
          field.id === 'assignee' && currentUser?.username ? (
            <button
              type="button"
              className="qc-btn qc-btn-sm"
              onClick={() => onChange(currentUser.username)}
            >
              Bana ata
            </button>
          ) : null;

        if (onSearch) {
          return (
            <JiraSearchCombobox
              id={inputId}
              field={field}
              value={value}
              errorId={errId}
              hasErr={hasErr}
              multi={false}
              allowAllProjectsToggle={field.type === 'epic-link' || field.id === 'parent'}
              extraAction={assignSelfBtn}
              onChange={onChange}
              onSearch={(q, opts) => onSearch(field, q, opts)}
            />
          );
        }

        return (
          <div className={assignSelfBtn ? 'qc-add-row' : undefined}>
            <input
              id={inputId}
              type="text"
              className="qc-input"
              aria-required={field.required}
              aria-invalid={hasErr}
              aria-describedby={hasErr ? errId : undefined}
              placeholder={field.placeholder ?? (field.type === 'team' ? 'Ekip kimliğini gir' : '')}
              value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
              onChange={(e) => onChange(e.target.value)}
            />
            {assignSelfBtn}
          </div>
        );
      }

      case 'multi-user':
      case 'multi-issue-picker': {
        if (onSearch) {
          return (
            <JiraSearchCombobox
              id={inputId}
              field={field}
              value={value}
              errorId={errId}
              hasErr={hasErr}
              multi={true}
              onChange={onChange}
              onSearch={(q, opts) => onSearch(field, q, opts)}
            />
          );
        }
        const arr = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : [];
        return (
          <CommaListInput
            id={inputId}
            required={field.required}
            invalid={hasErr}
            describedBy={hasErr ? errId : undefined}
            placeholder={field.placeholder ?? 'Virgülle ayırarak yazın'}
            values={arr}
            onChange={onChange}
          />
        );
      }

      case 'unsupported': {
        const schemaHint = field.jiraSchema?.custom ?? field.jiraSchema?.type ?? 'özel tip';
        return (
          <div
            id={inputId}
            tabIndex={-1}
            className="qc-detail-panel qc-mt-0"
            aria-labelledby={`${inputId}-lbl`}
            aria-describedby={hasErr ? errId : undefined}
          >
            <div className="qc-wrap-row">
              <span className="qc-row-meta">
                Bu alan ({schemaHint}) bu sürümde doğrudan desteklenmiyor.
                {field.hasDefaultValue
                  ? ' Jira varsayılan değeri uygulayacaktır.'
                  : field.required
                    ? ' Kaydı doğrudan Jira arayüzünden tamamlayın.'
                    : ''}
              </span>
              <button
                type="button"
                className="qc-link-btn"
                onClick={() => {
                  const text = `${field.id} (${schemaHint})`;
                  // Panel odakta değilken pano reddeder: hata yakalanır ve düğmede söylenir
                  const write = navigator.clipboard?.writeText?.(text) ?? Promise.reject(new Error('Pano yok'));
                  void write.then(() => 'copied' as const, () => 'failed' as const).then((result) => {
                    setCopiedSchema(result);
                    window.setTimeout(() => setCopiedSchema('idle'), 1800);
                  });
                }}
              >
                {copiedSchema === 'copied' ? 'Kopyalandı' : copiedSchema === 'failed' ? 'Kopyalanamadı' : 'Şema bilgisini kopyala'}
              </button>
            </div>
          </div>
        );
      }

      default:
        if (field.autoCompleteUrl && onSearch) {
          return (
            <JiraSearchCombobox
              id={inputId}
              field={field}
              value={value}
              errorId={errId}
              hasErr={hasErr}
              multi={false}
              onChange={onChange}
              onSearch={(q, opts) => onSearch(field, q, opts)}
            />
          );
        }
        return (
          <input
            id={inputId}
            type="text"
            className="qc-input"
            aria-required={field.required}
            aria-invalid={hasErr}
            aria-describedby={hasErr ? errId : undefined}
            placeholder={field.placeholder ?? ''}
            value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
            onChange={(e) => onChange(e.target.value)}
          />
        );
    }
  }

  const isGroupField =
    ((field.type === 'checkbox' || field.type === 'multi-select') &&
      Boolean(field.options && field.options.length > 0)) ||
    field.type === 'cascading-select';

  const labelContent = (
    <>
      <span>{field.label}</span>
      {field.required && (
        <span className="qc-req-mark" aria-hidden="true">
          {' '}
          *
        </span>
      )}
      {field.autoFilled && (
        <span style={{ fontWeight: 400, fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)', marginLeft: 6 }}>
          (otomatik)
        </span>
      )}
      {field.hasDefaultValue && (
        <span style={{ fontWeight: 400, fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)', marginLeft: 6 }}>
          (varsayılanı var)
        </span>
      )}
    </>
  );

  const fieldMetaAction =
    learnedRequired && onUnlearnRequired ? (
      <button
        type="button"
        className="qc-link-btn"
        onClick={() => onUnlearnRequired(field.id)}
      >
        Zorunluluğu kaldır
      </button>
    ) : !field.required && onTogglePin ? (
      <button
        type="button"
        className="qc-link-btn"
        onClick={() => onTogglePin(field.id)}
      >
        {pinned ? 'Sabiti kaldır' : 'Öne sabitle'}
      </button>
    ) : null;

  if (field.type === 'unsupported') {
    return (
      <div>
        <div className="qc-report-tools">
          <div id={`${inputId}-lbl`} className="qc-label">
            {labelContent}
          </div>
          {fieldMetaAction}
        </div>
        {renderControl()}
        {field.helpText && !hasErr && <div className="qc-row-meta">{field.helpText}</div>}
        {hasErr && (
          <div id={errId} className="qc-field-error" role="alert">
            {error}
          </div>
        )}
      </div>
    );
  }

  if (isGroupField) {
    return (
      <div>
        {fieldMetaAction && <div className="qc-report-tools">{fieldMetaAction}</div>}
        <fieldset className="qc-fieldset" aria-describedby={hasErr ? errId : undefined}>
          <legend id={`${inputId}-lbl`} className="qc-label">
            {labelContent}
          </legend>
          {renderControl()}
          {field.helpText && !hasErr && <div className="qc-row-meta">{field.helpText}</div>}
          {hasErr && (
            <div id={errId} className="qc-field-error" role="alert">
              {error}
            </div>
          )}
        </fieldset>
      </div>
    );
  }

  return (
    <div>
      {fieldMetaAction ? (
        <div className="qc-report-tools">
          <label id={`${inputId}-lbl`} className="qc-label" htmlFor={inputId}>
            {labelContent}
          </label>
          {fieldMetaAction}
        </div>
      ) : (
        <label id={`${inputId}-lbl`} className="qc-label" htmlFor={inputId}>
          {labelContent}
        </label>
      )}
      {renderControl()}
      {field.helpText && !hasErr && <div className="qc-row-meta">{field.helpText}</div>}
      {hasErr && (
        <div id={errId} className="qc-field-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
