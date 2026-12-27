import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FIELD_LABELS, type SetField } from '../db/schema';
import { clock, parseNum } from '../lib/format';
import { Icon } from './Icon';

export interface KeypadField {
  field: SetField;
  value?: number;
  hint?: number;
  /** Cuánto cambia con − y +. */
  step: number;
}

const show = (n: number | undefined): string => (n === undefined ? '' : String(n).replace('.', ','));
export const DEFAULT_STEP: Record<SetField, number> = { weightKg: 2.5, reps: 1, durationSec: 5, distanceM: 100 };

/** Suma un paso al valor (o a la sugerencia) sin arrastrar decimales de coma flotante. */
export const bump = (f: KeypadField, dir: 1 | -1): number =>
  Math.max(0, Math.round(((f.value ?? f.hint ?? 0) + dir * f.step) * 100) / 100);

/**
 * Teclado propio para peso y repeticiones, fijo abajo. Sustituye al del iPhone: teclas más
 * grandes, −/+ al paso del ejercicio, y «Siguiente» y «Hecha» sin cerrar nada.
 */
export function Keypad({
  title,
  subtitle,
  fields,
  active,
  extra,
  doneLabel,
  onActive,
  onChange,
  onNext,
  onDone,
  onClose,
}: {
  title: string;
  subtitle?: ReactNode;
  fields: KeypadField[];
  active: SetField;
  /** Ayuda bajo los valores (discos por lado, cronómetro...). */
  extra?: ReactNode;
  doneLabel: string;
  onActive: (field: SetField) => void;
  onChange: (field: SetField, value: number | undefined) => void;
  onNext: () => void;
  onDone: () => void;
  onClose: () => void;
}) {
  const field = fields.find((f) => f.field === active) ?? fields[0];
  const decimal = field.field === 'weightKg';
  const [text, setText] = useState(show(field.value));
  // La primera tecla sustituye lo que hubiera, como al seleccionar todo.
  const fresh = useRef(true);
  // El valor puede cambiar desde fuera (cronómetro): entonces manda el valor.
  useEffect(() => {
    if (parseNum(text) === field.value) return;
    fresh.current = true;
    setText(show(field.value));
  }, [field.value]);
  useEffect(() => {
    document.body.classList.add('keypad-open');
    return () => document.body.classList.remove('keypad-open');
  }, []);

  const commit = (t: string) => {
    fresh.current = false;
    setText(t);
    onChange(field.field, parseNum(t));
  };
  const press = (key: string) => {
    if (key === 'back') return commit(fresh.current ? '' : text.slice(0, -1));
    const base = fresh.current ? '' : text;
    const next = key === ',' && base === '' ? '0,' : base + key;
    if (!(decimal ? /^\d{0,4}(,\d{0,2})?$/ : /^\d{0,5}$/).test(next)) return;
    commit(next);
  };
  const step = (dir: 1 | -1) => {
    const v = bump(field, dir);
    fresh.current = true;
    setText(show(v));
    onChange(field.field, v);
  };

  // Teclado físico (ordenador o iPad).
  const handlers = useRef({ press, onNext, onClose });
  handlers.current = { press, onNext, onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const h = handlers.current;
      if (/^\d$/.test(e.key)) h.press(e.key);
      else if (e.key === ',' || e.key === '.') h.press(',');
      else if (e.key === 'Backspace') h.press('back');
      else if (e.key === 'Enter') h.onNext();
      else if (e.key === 'Escape') h.onClose();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  return (
    <div className="keypad" role="group" aria-label="Teclado de la serie">
      <div className="keypad-inner">
        <div className="row keypad-head">
          <div className="grow">
            <b>{title}</b>
            {subtitle && <div className="small muted ellipsis">{subtitle}</div>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar teclado">
            <Icon name="chevronDown" />
          </button>
        </div>
        <div className="row keypad-values">
          <button className="step" onClick={() => step(-1)} aria-label={`Quitar ${show(field.step)}`}>
            <Icon name="minus" />
          </button>
          {fields.map((f) => {
            const on = f.field === field.field;
            const shown = on ? text : show(f.value);
            return (
              <button
                key={f.field}
                className={`keypad-value${on ? ' on' : ''}${shown === '' ? ' hinted' : ''}`}
                aria-pressed={on}
                aria-label={`${FIELD_LABELS[f.field]}: ${shown || (f.hint !== undefined ? `sugerido ${show(f.hint)}` : 'vacío')}`}
                onClick={() => onActive(f.field)}
              >
                <b>{shown || show(f.hint) || '–'}</b>
                <span>{f.field === 'durationSec' && (f.value ?? 0) >= 60 ? clock(f.value!) : FIELD_LABELS[f.field]}</span>
              </button>
            );
          })}
          <button className="step" onClick={() => step(1)} aria-label={`Añadir ${show(field.step)}`}>
            <Icon name="plus" />
          </button>
        </div>
        {extra && <div className="keypad-extra small">{extra}</div>}
        <div className="keys">
          {digits.map((d) => (
            <button key={d} className="key" onClick={() => press(d)}>
              {d}
            </button>
          ))}
          <button className="key" onClick={() => press(',')} disabled={!decimal} aria-label="Coma decimal">
            ,
          </button>
          <button className="key" onClick={() => press('0')}>
            0
          </button>
          <button className="key" onClick={() => press('back')} aria-label="Borrar">
            <Icon name="backspace" />
          </button>
          <button className="key next" onClick={onNext}>
            Siguiente
          </button>
          <button className="key done" onClick={onDone}>
            {doneLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
