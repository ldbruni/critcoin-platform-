// Forum posts are stored with these characters as HTML codes (the server
// escapes them on save). Turns the codes back into characters. The result is a
// plain string: render it as text ({decodeText(x)}), never as HTML. One pass, so
// a code that a student typed literally still shows as they typed it.
const CODES = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"',
  "&#x27;": "'", "&#x2F;": "/", "&#x5C;": "\\", "&#96;": "`"
};

export function decodeText(text) {
  return String(text ?? "").replace(/&(?:amp|lt|gt|quot|#x27|#x2F|#x5C|#96);/g, (code) => CODES[code]);
}
