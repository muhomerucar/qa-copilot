import { useRef } from 'react';

export function tabPanelProps(idBase: string, value: string) {
  return {
    id: `${idBase}-panel-${value}`,
    role: 'tabpanel',
    'aria-labelledby': `${idBase}-tab-${value}`,
  } as const;
}

interface ViewTabsProps<T extends string> {
  label: string;
  idBase: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (next: T) => void;
  /** Sayfa çubuğu yerine içerik içinde, yalnız seçici olarak çizilir. */
  inline?: boolean;
}

export function ViewTabs<T extends string>({ label, idBase, value, options, onChange, inline = false }: ViewTabsProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const tabs = (
    <div className="qc-seg" role="tablist" aria-label={label}>
      {options.map(([key, text], index) => (
        <button
          key={key} type="button" role="tab"
          id={`${idBase}-tab-${key}`} aria-controls={tabPanelProps(idBase, key).id}
          aria-selected={key === value} tabIndex={key === value ? 0 : -1}
          ref={(element) => { refs.current[index] = element; }}
          onClick={() => onChange(key)}
          onKeyDown={(event) => {
            const last = options.length - 1;
            let next: number;
            switch (event.key) {
              case 'ArrowRight': next = index === last ? 0 : index + 1; break;
              case 'ArrowLeft': next = index === 0 ? last : index - 1; break;
              case 'Home': next = 0; break;
              case 'End': next = last; break;
              default: return;
            }
            event.preventDefault();
            onChange(options[next]![0]);
            refs.current[next]?.focus();
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );
  return inline ? tabs : <div className="qc-view-tabs"><div className="qc-view-tabs-inner">{tabs}</div></div>;
}
