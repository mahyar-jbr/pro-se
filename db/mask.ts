// Shared sensitive-number masking for every text field before it is stored.
// This module is deliberately pure: it has no dependencies, side effects or logging.

const HIDDEN = "[hidden]";
const DOTTED_PHONE = String.raw`(?:1[ .-])?\d{3}\.\d{3}\.\d{4}(?![\d-])`;
const PARENTHESIZED_PHONE = String.raw`(?:1[ \t-])?\(\d{3}\)[ \t]*\d{3}[ \t-]?\d{4}(?![\d-])`;
const SLASH_DATE = String.raw`(?:\d{4}/\d{1,2}/\d{1,2}|\d{1,2}/\d{1,2}/(?:\d{4}|\d{2}))(?!\d)`;
const DECIMAL_AMOUNT = String.raw`\d+\.\d{2}(?!\d|\.\d)`;
const NUMBER_GROUP_PATTERN = String.raw`\+?(?:${DOTTED_PHONE}|${PARENTHESIZED_PHONE}|${SLASH_DATE}|${DECIMAL_AMOUNT}|\d+(?:-\d+)*)`;
const NUMBER_GROUP = new RegExp(NUMBER_GROUP_PATTERN, "g");
const FORMATTED_NUMBER = new RegExp(String.raw`${NUMBER_GROUP_PATTERN}(?:[ \t]+${NUMBER_GROUP_PATTERN})*`, "g");
const FORMATTED_SIN = /^\d{3}(?:(?:[ \t]+|-)\d{3}){2}$/;
const EXACT_SLASH_DATE = new RegExp(`^${SLASH_DATE}$`);
const EXACT_DECIMAL_AMOUNT = new RegExp(String.raw`^\+?${DECIMAL_AMOUNT}$`);

const BANK_LABEL_BEFORE =
  /\b(?:account|acct\.?|a\/c|transit|routing|institution|branch)(?:\s*(?:number\b|no\.?|#))?(?:\s+(?:is|was)\b)?\s*[:=-]?\s*$/iu;
const BANK_LABEL_AFTER =
  /^[ \t]+(?:(is|was)[ \t]+(?:(?:the|my|our)[ \t]+)?)?(?:bank[ \t]+)?(?:account|acct|a\/c|transit|routing|institution|branch)\b(?:[ \t]+(?:number|no\b))?/iu;
const CARD_LABEL_BEFORE = /\bcard(?:\s+number)?(?:\s+(?:is|was))?\s*[:#]?\s*$/iu;

const EXHIBIT_LABEL_BEFORE = /\b(?:exhibit|exh?\.?)(?:\s*(?:number|no\.?|#))?\s*:?[\s]*$/iu;
const EXHIBIT_LABEL_AFTER =
  /^\s*(?:is\s+(?:the\s+)?)?(?:exhibit|exh?\.?)\s*(?:number|no\.?|#)?\b/iu;

const MONEY_BEFORE =
  /(?:[$£€]\s*|\b(?:CAD|USD)\s*\$?\s*|\b(?:amount|balance|total|rent|fee|deposit|payment|price|cost)(?:\s+(?:due|paid|owing|was|is))?\s*:?\s*\$?\s*)$/iu;
const MONEY_AFTER = /^\s*(?:CAD|USD|dollars?|cents?)\b/iu;

const PHONE_LABEL_BEFORE =
  /\b(?:phone|telephone|tel\.?|mobile|cell|fax)(?:\s*(?:number|no\.?|#))?\s*:?[\s]*$/iu;
const PHONE_LABEL_AFTER = /^\s*(?:phone|telephone|tel\.?|mobile|cell|fax)(?:\s*(?:number|no\.?|#))?\b/iu;

// A Small Claims claim number, like SC-26-00001234-0000. Its digits can add up like a card's or a SIN's.
const CLAIM_PREFIX_BEFORE = /\bSC-$/iu;
const CLAIM_NUMBER = /^\d{2}-\d{1,8}-\d{2,4}$/;

const ADDRESS_LABEL_BEFORE = /\b(?:unit|suite|apartment|apt\.?)\s*#?\s*$/iu;
const ADDRESS_AFTER =
  /^\s+(?:[\p{L}][\p{L}'’.-]*\s+){0,4}(?:street|st\.?|avenue|ave\.?|road|rd\.?|boulevard|blvd\.?|drive|dr\.?|lane|ln\.?|court|ct\.?|way|crescent|cres\.?)\b/iu;

/** Returns whether a 13-to-19-digit candidate satisfies the Luhn checksum. */
function passesLuhn(digits: string): boolean {
  let sum = 0;
  let doubleDigit = false;

  for (let index = digits.length - 1; index >= 0; index--) {
    let digit = Number(digits[index]);
    if (doubleDigit) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    doubleDigit = !doubleDigit;
  }

  return sum % 10 === 0;
}

function isRealIsoDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().startsWith(date);
}

function isPlausibleHyphenatedDate(date: string): boolean {
  const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(date);
  if (!match) return false;
  const first = Number(match[1]);
  const second = Number(match[2]);
  return first >= 1 && first <= 31 && second >= 1 && second <= 31 && (first <= 12 || second <= 12);
}

/** Protects a date, date followed by an hour, or a compact range/list of ISO dates. */
function isDateLike(candidate: string): boolean {
  const dateAndHour = /^(\d{4}-\d{2}-\d{2}|\d{1,2}-\d{1,2}-\d{4})(?:[ T](\d{1,2}))?$/.exec(candidate);
  if (dateAndHour) {
    const validDate = isRealIsoDate(dateAndHour[1]) || isPlausibleHyphenatedDate(dateAndHour[1]);
    const validHour = dateAndHour[2] === undefined || Number(dateAndHour[2]) <= 23;
    if (validDate && validHour) return true;
  }

  const dates = candidate.match(/\d{4}-\d{2}-\d{2}/g);
  if (!dates?.length || dates.some((date) => !isRealIsoDate(date))) return false;
  return ["-", " ", " - "].some((separator) => dates.join(separator) === candidate);
}

/** Recognizes common North American formats and numbers with an international prefix. */
function isPhoneLike(candidate: string): boolean {
  if (/^\+\d(?:(?:[ \t]+|-)?\d){6,14}$/.test(candidate)) return true;
  if (/^\+?(?:1[ .-])?\d{3}\.\d{3}\.\d{4}$/.test(candidate)) return true;
  return /^\+?(?:1(?:[ \t]+|-))?(?:\(\d{3}\)[ \t]*|\d{3}(?:[ \t]+|-))\d{3}(?:[ \t]+|-)?\d{4}$/.test(candidate);
}

function isBankLength(length: number): boolean {
  return length >= 5 && length <= 12;
}

function isCardLength(length: number): boolean {
  return length >= 13 && length <= 19;
}

function hasBankLabelAfter(after: string): boolean {
  const match = BANK_LABEL_AFTER.exec(after);
  // A bare label at the end can describe this value. A following field's
  // label ("account number is …") belongs to that field instead.
  return !!match && (!!match[1] || /^[ \t]*(?:[.,;!?)]|$)/.test(after.slice(match[0].length)));
}

function hasProtectedContext(before: string, after: string): boolean {
  return (
    PHONE_LABEL_BEFORE.test(before) ||
    PHONE_LABEL_AFTER.test(after) ||
    EXHIBIT_LABEL_BEFORE.test(before) ||
    EXHIBIT_LABEL_AFTER.test(after) ||
    MONEY_BEFORE.test(before) ||
    MONEY_AFTER.test(after) ||
    ADDRESS_LABEL_BEFORE.test(before) ||
    ADDRESS_AFTER.test(after)
  );
}

function maskCandidate(candidate: string, before: string, after: string): string {
  const digits = candidate.replace(/\D/g, "");
  // A run inside a word or identifier is not a standalone sensitive number.
  if (/[\p{L}_]$/u.test(before) || /^[\p{L}_]/u.test(after)) return candidate;
  if (CLAIM_PREFIX_BEFORE.test(before) && CLAIM_NUMBER.test(candidate)) return candidate;
  if (EXACT_SLASH_DATE.test(candidate) || EXACT_DECIMAL_AMOUNT.test(candidate) || isDateLike(candidate)) return candidate;
  const bankLength = isBankLength(digits.length);
  if (bankLength && BANK_LABEL_BEFORE.test(before) && !MONEY_AFTER.test(after) && !/^\.\d/.test(after)) {
    return HIDDEN;
  }
  if (hasProtectedContext(before, after)) return candidate;
  if (bankLength && hasBankLabelAfter(after)) return HIDDEN;
  if (isPhoneLike(candidate)) return candidate;
  if (digits.length === 9 || (isCardLength(digits.length) && passesLuhn(digits))) return HIDDEN;
  return candidate;
}

type NumberGroup = { start: number; end: number; digits: number; standalone: boolean };

/** Finds one complete value without absorbing a neighbouring standalone group. */
function candidateEnd(run: string, groups: NumberGroup[], index: number, before: string, after: string): number {
  const first = groups[index];
  const bankLabel = BANK_LABEL_BEFORE.test(before);
  const cardLabel = CARD_LABEL_BEFORE.test(before);
  let limit = index;
  let digitCount = first.digits;
  const span = (end: number) => run.slice(first.start, groups[end].end);
  while (limit + 1 < groups.length) {
    const next = groups[limit + 1];
    const combined = digitCount + next.digits;
    if (combined > 19 || run[next.start] === "+") break;

    // A label can confirm an unusual grouping, for example a two-digit bank
    // group before a longer one, or a card whose first group has nine digits.
    const labelledBankGroup = bankLabel && digitCount < 5 && combined <= 12 &&
      /^\d+$/.test(run.slice(next.start, next.end));
    const labelledCardGroup = cardLabel && first.digits < 13 && next.digits < 13 &&
      isCardLength(combined) && passesLuhn(span(limit + 1).replace(/\D/g, ""));
    if (next.standalone && !labelledBankGroup && !labelledCardGroup) break;
    if (first.standalone && !labelledCardGroup && (!bankLabel || combined > 12 || isDateLike(span(index)))) break;
    if (bankLabel && isBankLength(digitCount)) {
      if (next.digits >= 7 && combined > 12) break;
      if (run.length - next.start <= 20) {
        const tail = run.slice(next.start);
        if (FORMATTED_SIN.test(tail) || isPhoneLike(tail)) break;
      }
    }
    digitCount += next.digits;
    limit++;
  }
  if (limit === index) return index;

  const whole = span(limit);

  // A complete phone or 3-3-3 SIN can be followed by another formatted value.
  let formattedEnd: number | undefined;
  let cardEnd: number | undefined;
  for (let end = index + 1; end <= limit; end++) {
    const candidate = span(end);
    if (isPhoneLike(candidate) || FORMATTED_SIN.test(candidate)) formattedEnd ??= end;
    const digits = candidate.replace(/\D/g, "");
    if (isCardLength(digits.length) && passesLuhn(digits)) cardEnd = end;
  }
  if (cardLabel && cardEnd !== undefined) return cardEnd;
  if (cardLabel && limit === groups.length - 1 && isCardLength(digitCount)) return limit;
  if (formattedEnd !== undefined) return formattedEnd;
  if (isBankLength(digitCount) && (bankLabel || (limit === groups.length - 1 && hasBankLabelAfter(after)))) {
    return limit;
  }
  return cardEnd ?? (digitCount === 9 || isDateLike(whole) ? limit : index);
}

function maskRun(run: string, offset: number, source: string): string {
  const groups = Array.from(run.matchAll(NUMBER_GROUP), (match) => {
    const value = match[0];
    const digits = value.replace(/\D/g, "").length;
    return {
      start: match.index,
      end: match.index + value.length,
      digits,
      standalone: digits >= 13 || digits === 9 || isDateLike(value) || isPhoneLike(value) ||
        EXACT_SLASH_DATE.test(value) || EXACT_DECIMAL_AMOUNT.test(value),
    };
  });
  const afterRun = source.slice(offset + run.length, offset + run.length + 64);
  let masked = "";
  let cursor = 0;
  for (let index = 0; index < groups.length;) {
    const start = groups[index].start;
    const before = source.slice(Math.max(0, offset + start - 64), offset + start);
    const last = candidateEnd(run, groups, index, before, afterRun);
    const end = groups[last].end;
    const after = source.slice(offset + end, offset + end + 64);
    masked += run.slice(cursor, start) + maskCandidate(run.slice(start, end), before, after);
    cursor = end;
    index = last + 1;
  }
  return masked + run.slice(cursor);
}

/**
 * Replaces SIN-like, Luhn-valid card-like and labelled bank-account-like numbers
 * with `[hidden]`, without logging or otherwise exposing the input.
 */
export function maskNumbers(text: string): string {
  return text.replace(FORMATTED_NUMBER, maskRun);
}
