/**
 * Form controls: a labelled text field (input or textarea) with hint, count and error;
 * a 24px ink checkbox with a full-row tap target; and Choice, one answer from a few as
 * large buttons over real radio inputs.
 */
import { useId, useState, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from "react";
import { CircleAlert } from "lucide-react";

type FieldText = {
  label: ReactNode;
  /** What to enter or where to find it, shown before the field. */
  hint?: ReactNode;
  /** What is wrong and how to fix it. The field gets an alert edge and aria-invalid. */
  error?: ReactNode;
  /** A live count, such as "42 of 600 characters". */
  count?: ReactNode;
  className?: string;
};

type InputProps = FieldText & { multiline?: false; ref?: Ref<HTMLInputElement> } & Omit<InputHTMLAttributes<HTMLInputElement>, "className">;
type AreaProps = FieldText & { multiline: true; ref?: Ref<HTMLTextAreaElement> } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "className">;

function FieldError(props: { id: string; children: ReactNode }) {
  return (
    <p id={props.id} className="sb-field__error">
      <CircleAlert className="sb-icon" />
      <span>{props.children}</span>
    </p>
  );
}

/** A text field. The label is a real label; hint, count and error are tied in with aria-describedby. */
export function TextField(props: InputProps | AreaProps) {
  const autoId = useId();
  const id = props.id ?? autoId;
  const hintId = props.hint ? `${id}-hint` : undefined;
  const errorId = props.error ? `${id}-error` : undefined;
  const countId = props.count ? `${id}-count` : undefined;
  const describedBy = [hintId, errorId, countId, props["aria-describedby"]].filter(Boolean).join(" ") || undefined;
  const shared = { id, className: "sb-field__input", "aria-invalid": props.error ? true : undefined, "aria-describedby": describedBy };

  let control: ReactNode;
  if (props.multiline) {
    const { label: _l, hint: _h, error: _e, count: _c, className: _cl, multiline: _m, rows, ...rest } = props;
    control = <textarea {...rest} {...shared} rows={rows ?? 4} />;
  } else {
    const { label: _l, hint: _h, error: _e, count: _c, className: _cl, multiline: _m, type, ...rest } = props;
    control = <input {...rest} {...shared} type={type ?? "text"} />;
  }

  return (
    <div className={["sb-field", props.error && "sb-field--error", props.className].filter(Boolean).join(" ")}>
      <label className="sb-field__label" htmlFor={id}>
        {props.label}
      </label>
      {props.hint && (
        <p id={hintId} className="sb-field__hint">
          {props.hint}
        </p>
      )}
      {control}
      {props.count && (
        <p id={countId} className="sb-field__count">
          {props.count}
        </p>
      )}
      {props.error && errorId && <FieldError id={errorId}>{props.error}</FieldError>}
    </div>
  );
}

/** A checkbox whose whole row is the label. Put the facts being agreed to in `description`. */
export function Checkbox(
  props: { label: ReactNode; description?: ReactNode; error?: ReactNode; className?: string; ref?: Ref<HTMLInputElement> } & Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "className" | "type"
  >,
) {
  const autoId = useId();
  const { label, description, error, className, id: givenId, ...rest } = props;
  const id = givenId ?? autoId;
  const labelId = `${id}-label`;
  const descId = description ? `${id}-desc` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className={className}>
      <label className={error ? "sb-check sb-check--error" : "sb-check"} htmlFor={id}>
        <span className="sb-check__control">
          <input
            {...rest}
            id={id}
            type="checkbox"
            className="sb-check__input"
            aria-labelledby={labelId}
            aria-describedby={[descId, errorId].filter(Boolean).join(" ") || undefined}
            aria-invalid={error ? true : undefined}
          />
          <svg className="sb-check__mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M20 6 9 17l-5-5" pathLength={1} />
          </svg>
        </span>
        <span>
          <span id={labelId} className="sb-check__label">
            {label}
          </span>
          {description && (
            <span id={descId} className="sb-check__desc">
              {description}
            </span>
          )}
        </span>
      </label>
      {error && errorId && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

/** One answer from a few: a fieldset of real radios, drawn as large buttons. Arrow keys move between them. */
export function Choice<T extends string>(props: {
  legend: ReactNode;
  options: readonly { value: T; label: ReactNode; disabled?: boolean }[];
  layout?: "list" | "scale";
  /** The words under the two ends of a scale, such as ["Not at all", "Very much"]. */
  ends?: readonly [string, string];
  value: T | null;
  onChange: (value: T) => void;
  className?: string;
}) {
  const name = useId();
  const scale = props.layout === "scale";
  // Keys in use: Safari drops :focus-visible as the arrow keys move between radios, so the ring follows focus then (components.css)
  const [keys, setKeys] = useState(false);
  return (
    <fieldset
      className={["sb-choice", scale && "sb-choice--scale", props.className].filter(Boolean).join(" ")}
      data-keys={keys || undefined}
      onKeyDown={() => setKeys(true)}
      onPointerDown={() => setKeys(false)}
    >
      <legend className="sb-choice__legend">{props.legend}</legend>
      <div className="sb-choice__options">
        {props.options.map((o) => (
          <div key={o.value} className="sb-choice__option">
            <input
              id={`${name}-${o.value}`}
              className="sb-choice__input"
              type="radio"
              name={name}
              value={o.value}
              checked={props.value === o.value}
              disabled={o.disabled}
              onChange={() => props.onChange(o.value)}
            />
            <label className="sb-choice__label" htmlFor={`${name}-${o.value}`}>
              {o.label}
            </label>
          </div>
        ))}
      </div>
      {scale && props.ends && (
        <p className="sb-choice__ends" aria-hidden="true">
          <span>{props.ends[0]}</span>
          <span>{props.ends[1]}</span>
        </p>
      )}
    </fieldset>
  );
}
