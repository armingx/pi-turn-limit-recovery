const CODE_PATTERN = /\b(?:session[_\s-]+)?turn[_\s-]+limit[_\s-]+(?:exceeded|reached)\b/i;
const CHINESE_PATTERN = /(?:会话|对话|模型回复|assistant)?.{0,12}(?:轮次|轮数|轮).{0,32}(?:上限|限制|超限|超过|超出|达到)|(?:上限|限制).{0,32}(?:轮次|轮数|轮)|(?:会话|对话).{0,32}(?:模型)?(?:已|已经)?(?:回复|回答|完成)\s*\d+\s*轮/;
const ENGLISH_PATTERN = [
  /\b(?:turns?|rounds?)\b.{0,48}\b(?:limit|maximum|max|cap)\b.{0,48}\b(?:exceed(?:ed|s)?|reached|too many|over)\b/i,
  /\b(?:limit|maximum|max|cap)\b.{0,48}\b(?:turns?|rounds?)\b.{0,48}\b(?:exceed(?:ed|s)?|reached|too many|over)\b/i,
  /\b(?:exceed(?:ed|s)?|reached|too many|over)\b.{0,48}\b(?:turns?|rounds?)\b.{0,48}\b(?:limit|maximum|max|cap)\b/i,
  /\b(?:reached|exceed(?:ed|s)?)\b.{0,40}\b(?:the\s+)?(?:session\s+)?\d+\s+(?:turn|round)s?\b/i,
  /\b(?:reached|exceed(?:ed|s)?)\b.{0,40}\b(?:the\s+)?(?:session\s+)?(?:turn|round)s?\b.{0,40}\b(?:limit|maximum|max|cap)\b/i,
  /\b(?:maximum|max|limit|cap)\b.{0,32}\b(?:number\s+of\s+)?(?:session\s+)?(?:turn|round)s?\b.{0,32}\b(?:exceed(?:ed|s)?|reached)\b/i,
  /\b(?:more than|too many)\s+\d*\s*(?:session\s+)?(?:turns?|rounds?)\b/i,
  /\b(?:replied|responded|completed)\s+\d+\s+(?:assistant\s+)?(?:turns?|rounds?)\b.{0,64}\b(?:limit|maximum|max|cap)\b/i,
  /\b(?:session|conversation)\b.{0,64}\b(?:model\s+)?(?:has\s+)?(?:already\s+)?(?:replied|responded|completed)\s+\d+\s+(?:turns?|rounds?)\b/i,
];
const NEGATED_LIMIT_PATTERN = /\b(?:turns?|rounds?)\b.{0,48}\b(?:limit|maximum|max|cap)\b.{0,32}\b(?:not|never|hasn't|isn't|wasn't)\b.{0,16}\b(?:exceed(?:ed|s)?|reached)\b/i;
const OTHER_LIMIT_PATTERN = /\b(?:rate|token|context|request|input|output)\s+limit\b/i;

function collectText(value, depth = 0, seen = new Set()) {
  if (typeof value === "string") return value.slice(0, 20_000);
  if (!value || typeof value !== "object" || depth > 3 || seen.has(value)) return "";
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, 12).map((item) => collectText(item, depth + 1, seen)).join(" ").slice(0, 20_000);
  return ["code", "type", "message", "error", "detail", "details", "reason"]
    .filter((key) => key in value)
    .map((key) => collectText(value[key], depth + 1, seen))
    .join(" ")
    .slice(0, 20_000);
}

/** True only for explicit turn/round limits; token, rate, and context limits do not match. */
export function isTurnLimitError(value) {
  const text = collectText(value);
  if (!text) return false;
  if (CODE_PATTERN.test(text) || CHINESE_PATTERN.test(text)) return true;
  if (NEGATED_LIMIT_PATTERN.test(text)) return false;
  if (OTHER_LIMIT_PATTERN.test(text) &&
      !/\b(?:session|conversation|thread)\b.{0,32}\bturns?\b.{0,24}\b(?:limit|maximum|max|cap)\b/i.test(text)) return false;
  return ENGLISH_PATTERN.some((pattern) => pattern.test(text));
}
