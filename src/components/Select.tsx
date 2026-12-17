import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";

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
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const listId = useId();
  const selected = options.find((option) => option.value === value);

  const updateMenuPosition = useCallback(() => {
    const trigger = buttonRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const estimatedHeight = Math.min(300, options.length * 54 + 12);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estimatedHeight + 12 && rect.top > spaceBelow;
    const width = Math.max(rect.width, 180);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top = openUp
      ? Math.max(8, rect.top - Math.min(estimatedHeight, rect.top - 8) - 6)
      : Math.min(rect.bottom + 6, window.innerHeight - 8);
    setMenuStyle({
      position: "fixed",
      left,
      top,
      width,
      maxHeight: Math.max(120, openUp ? rect.top - 14 : window.innerHeight - rect.bottom - 14),
    });
  }, [options.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onReflow = () => updateMenuPosition();
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, updateMenuPosition]);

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

      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="select__menu select__menu--portal"
              id={listId}
              role="listbox"
              aria-label={ariaLabel}
              style={menuStyle}
            >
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
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
