import * as React from "react";
import { cn } from "@/lib/utils";

/** Native radio group styled as a segmented control (keyboard accessible). */
export function ChoiceGroup({
  name,
  legend,
  options,
  value,
  defaultValue,
  onChange,
  required,
  disabled,
  className,
}: {
  name: string;
  legend: React.ReactNode;
  options: readonly (readonly [string, React.ReactNode])[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <fieldset className={cn("min-w-0", className)} disabled={disabled}>
      <legend className="field-label">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([optionValue, label]) => (
          <label
            key={optionValue}
            className="relative inline-flex min-h-11 min-w-16 flex-1 cursor-pointer items-center justify-center rounded-xl border border-input/50 bg-card px-3 text-sm font-medium transition-colors has-[:checked]:border-primary has-[:checked]:bg-accent has-[:checked]:text-info has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/40 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 sm:flex-none"
          >
            <input
              type="radio"
              name={name}
              value={optionValue}
              className="sr-only"
              required={required}
              {...(value !== undefined
                ? {
                    checked: value === optionValue,
                    onChange: () => onChange?.(optionValue),
                  }
                : {
                    defaultChecked: defaultValue === optionValue,
                    onChange: onChange
                      ? () => onChange(optionValue)
                      : undefined,
                  })}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
