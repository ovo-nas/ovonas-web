import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

import { Icon } from "./Icon";

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

interface SelectProps {
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  /** 额外类名（例如工具栏紧凑宽度）。 */
  className?: string;
  /** 缩小高度，用于工具栏/卡片头部。 */
  compact?: boolean;
}

function nextEnabled(
  options: readonly SelectOption[],
  from: number,
  step: 1 | -1,
): number {
  if (options.length === 0) return 0;
  let index = from;
  for (let count = 0; count < options.length; count += 1) {
    index = (index + step + options.length) % options.length;
    if (!options[index]?.disabled) return index;
  }
  return from;
}

/** 主题一致的自定义下拉选择器，替代各平台外观不一致的原生 select。 */
export function Select({
  value,
  options,
  onChange,
  disabled = false,
  placeholder = "请选择",
  ariaLabel,
  id,
  className,
  compact = false,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const index = options.findIndex((option) => option.value === value);
    setActive(index >= 0 ? index : nextEnabled(options, -1, 1));
  }, [open, options, value]);

  const pick = (option: SelectOption | undefined) => {
    if (!option || option.disabled) return;
    onChange(option.value);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (!open) {
          setOpen(true);
          return;
        }
        setActive((current) => nextEnabled(options, current, event.key === "ArrowDown" ? 1 : -1));
        break;
      }
      case "Home":
        if (open) {
          event.preventDefault();
          setActive(nextEnabled(options, -1, 1));
        }
        break;
      case "End":
        if (open) {
          event.preventDefault();
          setActive(nextEnabled(options, 0, -1));
        }
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (open) pick(options[active]);
        else setOpen(true);
        break;
      case "Escape":
        if (open) {
          event.preventDefault();
          setOpen(false);
        }
        break;
      case "Tab":
        if (open) setOpen(false);
        break;
      default:
        break;
    }
  };

  return (
    <div
      ref={rootRef}
      className={`select${compact ? " select--compact" : ""}${className ? ` ${className}` : ""}`}
    >
      <button
        ref={buttonRef}
        type="button"
        id={id}
        className={`select__trigger${open ? " select__trigger--open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={onKeyDown}
      >
        <span className={`select__value${selected ? "" : " select__value--placeholder"}`}>
          {selected?.label ?? placeholder}
        </span>
        <Icon name="chevron-down" size={15} />
      </button>

      {open ? (
        <div className="select__menu" id={listId} role="listbox" aria-label={ariaLabel}>
          {options.map((option, index) => {
            const isSelected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={option.disabled}
                className={`select__option${index === active ? " select__option--active" : ""}${isSelected ? " select__option--selected" : ""}`}
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(option)}
              >
                <span className="select__option-body">
                  <span className="select__option-label">{option.label}</span>
                  {option.description ? (
                    <span className="select__option-desc">{option.description}</span>
                  ) : null}
                </span>
                {isSelected ? <Icon name="check" size={15} /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
