/**
 * Buttons: primary (the one thing a view is for), secondary, quiet (underlined, for small
 * reversible steps) and danger (destructive, after a confirmation). Also as an app link or
 * an outside link styled the same, and the square icon button for app bars and sheets.
 */
import { useState, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";
import { Link, type LinkProps } from "react-router";
import { markMove } from "../lib/nav";

type Look = {
  variant?: "primary" | "secondary" | "quiet" | "danger";
  size?: "md" | "lg";
  /** Stretch to the container's width. */
  full?: boolean;
  /** A Lucide icon before the label, such as `<Download className="sb-icon" />`. */
  icon?: ReactNode;
  iconAfter?: ReactNode;
  className?: string;
  children: ReactNode;
};

function lookClass(p: Look) {
  return ["sb-btn", `sb-btn--${p.variant ?? "primary"}`, p.size === "lg" && "sb-btn--lg", p.full && "sb-btn--full", p.className]
    .filter(Boolean)
    .join(" ");
}

/** The label, which cross-fades when it changes after the first render ("Save notes" to "Saved"). */
function Label(props: { children: ReactNode }) {
  const text = typeof props.children === "string" ? props.children : null;
  const [first] = useState(text);
  const swapped = text !== null && text !== first;
  return (
    <span key={text ?? "label"} className={swapped ? "sb-btn__label sb-btn__label--swap" : "sb-btn__label"}>
      {props.children}
    </span>
  );
}

export function Spinner(props: { small?: boolean }) {
  return <span className={props.small ? "sb-spinner sb-spinner--sm" : "sb-spinner"} aria-hidden="true" />;
}

/** A button. `loading` shows a spinner, sets aria-busy and disables it; give it a label ending in "…". */
export function Button(
  props: Look & { loading?: boolean; ref?: Ref<HTMLButtonElement> } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children">,
) {
  const { variant: _v, size: _s, full: _f, icon, iconAfter, className: _c, children, loading, type, disabled, ref, ...rest } = props;
  return (
    <button
      {...rest}
      ref={ref}
      type={type ?? "button"}
      className={lookClass(props)}
      aria-busy={loading ? true : undefined}
      disabled={disabled || loading}
    >
      {loading ? <Spinner /> : icon}
      <Label>{children}</Label>
      {iconAfter}
    </button>
  );
}

/** A link to another screen of the app, drawn as a button. */
export function ButtonLink(props: Look & Omit<LinkProps, "className" | "children">) {
  const { variant: _v, size: _s, full: _f, icon, iconAfter, className: _c, children, onClick, ...rest } = props;
  return (
    <Link
      {...rest}
      className={lookClass(props)}
      onClick={(e) => {
        if (rest.viewTransition) markMove("forward");
        onClick?.(e);
      }}
    >
      {icon}
      <Label>{children}</Label>
      {iconAfter}
    </Link>
  );
}

/** A plain link drawn as a button: a phone number, a download, or a page outside Shadowbox. */
export function ButtonAnchor(props: Look & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children">) {
  const { variant: _v, size: _s, full: _f, icon, iconAfter, className: _c, children, ...rest } = props;
  return (
    <a {...rest} className={lookClass(props)}>
      {icon}
      <Label>{children}</Label>
      {iconAfter}
    </a>
  );
}

/** A square 48px button with only an icon. The label is its accessible name, so say what it does. */
export function IconButton(
  props: { label: string; icon: ReactNode; className?: string } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children">,
) {
  const { label, icon, className, type, ...rest } = props;
  return (
    <button {...rest} type={type ?? "button"} className={["sb-icon-btn", className].filter(Boolean).join(" ")} aria-label={label}>
      {icon}
    </button>
  );
}
