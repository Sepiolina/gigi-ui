/**
 * What a running app says by itself, in every language Gembarq knows (A-68): the buttons of file
 * lists and documents, notes under a field, and why a request failed. The English text is the
 * key, `{1}` and `{2}` are its values. A new language is one more entry in {@link CATALOGS}; the
 * type of its texts makes sure that none is missing.
 */

/** Sentences an app can keep in a value and show later, such as `e.message`. */
const MESSAGES = [
  "The server answered {1} ({2})",
  "The server answered {1}",
  "The server took too long to answer",
  "No connection to the server",
  "The server's answer could not be read",
  "This app has no document called “{1}”.",
  "The document is no longer there.",
  "The document could not be read.",
  "This PDF is locked with a password.",
  "This file is not a PDF, or it is damaged.",
  "This file is empty.",
  // Why a server refused, inside the first one.
  "the request was not accepted",
  "not signed in",
  "not allowed",
  "not found",
  "already there",
  "changed by somebody else",
  "the data is not correct",
  "too many requests",
  "server problem",
  "server not available",
  "server busy",
] as const;

type Part =
  // Popups
  | "OK"
  | "Unlock"
  | "Scan or type the code"
  | "That code does not open this alert. Scan or type a valid code."
  | "Hold for 1 second"
  | "Hold for {1} seconds"
  | "Keep holding for 1 second."
  | "Keep holding for {1} seconds."
  | "Close this first. The scan was not used."
  | "{1} more after this"
  | "Notifications"
  | "Dismiss notification"
  // Fields
  | "This value does not match the expected format"
  | "Moves on when the value is complete"
  | "Press Enter to continue"
  | "step {1} of {2}"
  | "locked"
  | "done"
  | "Tab {1}"
  | "Language"
  // Files and folders
  | "Drop files here"
  | "No folder yet"
  | "Looking…"
  | "Usual folder"
  | "Other folder…"
  | "Look for new files"
  | "Search files"
  | "Changed"
  | "All"
  | "Today"
  | "Yesterday"
  | "7 days"
  | "Files"
  | "File"
  | "No file fits."
  | "Show all"
  | "There are no files here yet."
  | "Tick {1}"
  | "Tick all"
  | "{1} ticked"
  | "1 file"
  | "{1} files"
  | "the newest {1} of {2} files"
  | "No file picked"
  | "Browse…"
  | "Take the file out"
  | "Show only the lines that stand out"
  | "{1} marked"
  | "Search"
  | "Search in the file"
  | "No file to show yet."
  | "The file cannot be shown: {1}"
  | "The file is empty."
  | "Only the last {1} lines of this long file are shown."
  | "Picture"
  | "No picture chosen"
  // Documents
  | "Document"
  | "Previous page"
  | "Next page"
  | "Page"
  | "of {1}"
  | "{1} of {2}"
  | "Zoom in"
  | "Zoom out"
  | "Zoom {1}%. Show at real size"
  | "Show at real size"
  | "Fill the width"
  | "Show the whole page"
  | "Turn the page a quarter"
  | "Find text"
  | "Find in this document"
  | "Previous match"
  | "Next match"
  | "Searching…"
  | "Not found"
  | "Show larger"
  | "Back to normal size"
  | "Close"
  | "Opening the document…"
  | "No document to show."
  // A list to choose from
  | "No choice fits."
  // A step on its own that failed, with the reason
  | "Not kept on this PC: {1}"
  | "The file was not saved: {1}"
  // Locked values
  | "Lock values"
  | "Change"
  | "Fill in “{1}” first."
  | "“{1}” is not right yet."
  // The window of the Instancer
  | "Window"
  | "Minimize"
  | "Maximize"
  | "Restore"
  | "Leave full screen"
  | "This PC"
  | "Log files: {1}"
  | "UNSIGNED DEV PACKAGE"
  | "Package source unreachable: running the last cached package."
  | "Update {1} will be applied when the app is idle.";

/** A text of Gembarq itself that operators read. */
export type BuiltinText = (typeof MESSAGES)[number] | Part;

const TH: Readonly<Record<BuiltinText, string>> = {
  "The server answered {1} ({2})": "เซิร์ฟเวอร์ตอบกลับ {1} ({2})",
  "The server answered {1}": "เซิร์ฟเวอร์ตอบกลับ {1}",
  "The server took too long to answer": "เซิร์ฟเวอร์ใช้เวลาตอบนานเกินไป",
  "No connection to the server": "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้",
  "The server's answer could not be read": "อ่านคำตอบจากเซิร์ฟเวอร์ไม่ได้",
  "This app has no document called “{1}”.": "แอปนี้ไม่มีเอกสารชื่อ “{1}”",
  "The document is no longer there.": "ไม่พบเอกสารนี้แล้ว",
  "The document could not be read.": "อ่านเอกสารไม่ได้",
  "This PDF is locked with a password.": "ไฟล์ PDF นี้ล็อกด้วยรหัสผ่าน",
  "This file is not a PDF, or it is damaged.": "ไฟล์นี้ไม่ใช่ PDF หรือไฟล์เสียหาย",
  "This file is empty.": "ไฟล์นี้ว่างเปล่า",
  "the request was not accepted": "คำขอไม่ถูกยอมรับ",
  "not signed in": "ยังไม่ได้เข้าสู่ระบบ",
  "not allowed": "ไม่ได้รับอนุญาต",
  "not found": "ไม่พบ",
  "already there": "มีอยู่แล้ว",
  "changed by somebody else": "มีคนอื่นแก้ไขไปแล้ว",
  "the data is not correct": "ข้อมูลไม่ถูกต้อง",
  "too many requests": "มีคำขอมากเกินไป",
  "server problem": "เซิร์ฟเวอร์มีปัญหา",
  "server not available": "เซิร์ฟเวอร์ไม่พร้อมใช้งาน",
  "server busy": "เซิร์ฟเวอร์ไม่ว่าง",
  OK: "ตกลง",
  Unlock: "ปลดล็อก",
  "Scan or type the code": "สแกนหรือพิมพ์รหัส",
  "That code does not open this alert. Scan or type a valid code.": "รหัสนี้ปิดการแจ้งเตือนไม่ได้ ลองสแกนหรือพิมพ์รหัสที่ถูกต้อง",
  "Hold for 1 second": "กดค้างไว้ 1 วินาที",
  "Hold for {1} seconds": "กดค้างไว้ {1} วินาที",
  "Keep holding for 1 second.": "กดค้างไว้ให้ครบ 1 วินาที",
  "Keep holding for {1} seconds.": "กดค้างไว้ให้ครบ {1} วินาที",
  "Close this first. The scan was not used.": "ปิดหน้าต่างนี้ก่อน ยังไม่ได้ใช้ค่าที่สแกน",
  "{1} more after this": "มีต่อจากนี้อีก {1} รายการ",
  Notifications: "การแจ้งเตือน",
  "Dismiss notification": "ปิดการแจ้งเตือน",
  "This value does not match the expected format": "ค่านี้ไม่ตรงกับรูปแบบที่กำหนด",
  "Moves on when the value is complete": "จะไปต่อเมื่อใส่ค่าครบ",
  "Press Enter to continue": "กด Enter เพื่อไปต่อ",
  "step {1} of {2}": "ขั้นตอนที่ {1} จาก {2}",
  locked: "ล็อกอยู่",
  done: "เสร็จแล้ว",
  "Tab {1}": "แท็บ {1}",
  Language: "ภาษา",
  "Drop files here": "วางไฟล์ที่นี่",
  "No folder yet": "ยังไม่มีโฟลเดอร์",
  "Looking…": "กำลังค้นหา…",
  "Usual folder": "โฟลเดอร์ปกติ",
  "Other folder…": "โฟลเดอร์อื่น…",
  "Look for new files": "ค้นหาไฟล์ใหม่",
  "Search files": "ค้นหาไฟล์",
  Changed: "แก้ไขเมื่อ",
  All: "ทั้งหมด",
  Today: "วันนี้",
  Yesterday: "เมื่อวาน",
  "7 days": "7 วัน",
  Files: "ไฟล์",
  File: "ไฟล์",
  "No file fits.": "ไม่มีไฟล์ที่ตรงกัน",
  "Show all": "แสดงทั้งหมด",
  "There are no files here yet.": "ยังไม่มีไฟล์ที่นี่",
  "Tick {1}": "เลือก {1}",
  "Tick all": "เลือกทั้งหมด",
  "{1} ticked": "เลือกแล้ว {1}",
  "1 file": "1 ไฟล์",
  "{1} files": "{1} ไฟล์",
  "the newest {1} of {2} files": "{1} ไฟล์ล่าสุดจาก {2} ไฟล์",
  "No file picked": "ยังไม่ได้เลือกไฟล์",
  "Browse…": "เลือกไฟล์…",
  "Take the file out": "นำไฟล์ออก",
  "Show only the lines that stand out": "แสดงเฉพาะบรรทัดที่เน้น",
  "{1} marked": "เน้น {1} บรรทัด",
  Search: "ค้นหา",
  "Search in the file": "ค้นหาในไฟล์",
  "No file to show yet.": "ยังไม่มีไฟล์ให้แสดง",
  "The file cannot be shown: {1}": "แสดงไฟล์ไม่ได้: {1}",
  "The file is empty.": "ไฟล์ว่างเปล่า",
  "Only the last {1} lines of this long file are shown.": "ไฟล์นี้ยาว จึงแสดงเฉพาะ {1} บรรทัดสุดท้าย",
  Picture: "รูปภาพ",
  "No picture chosen": "ยังไม่ได้เลือกรูปภาพ",
  Document: "เอกสาร",
  "Previous page": "หน้าก่อน",
  "Next page": "หน้าถัดไป",
  Page: "หน้า",
  "of {1}": "จาก {1}",
  "{1} of {2}": "{1} จาก {2}",
  "Zoom in": "ขยาย",
  "Zoom out": "ย่อ",
  "Zoom {1}%. Show at real size": "ขนาด {1}% แสดงขนาดจริง",
  "Show at real size": "แสดงขนาดจริง",
  "Fill the width": "พอดีความกว้าง",
  "Show the whole page": "แสดงทั้งหน้า",
  "Turn the page a quarter": "หมุนหน้า 90 องศา",
  "Find text": "ค้นหาข้อความ",
  "Find in this document": "ค้นหาในเอกสารนี้",
  "Previous match": "ผลก่อนหน้า",
  "Next match": "ผลถัดไป",
  "Searching…": "กำลังค้นหา…",
  "Not found": "ไม่พบ",
  "Show larger": "แสดงให้ใหญ่ขึ้น",
  "Back to normal size": "กลับเป็นขนาดปกติ",
  Close: "ปิด",
  "Opening the document…": "กำลังเปิดเอกสาร…",
  "No document to show.": "ไม่มีเอกสารให้แสดง",
  "No choice fits.": "ไม่มีตัวเลือกที่ตรงกัน",
  "Not kept on this PC: {1}": "ไม่ได้เก็บไว้ในเครื่องนี้: {1}",
  "The file was not saved: {1}": "ไม่ได้บันทึกไฟล์: {1}",
  "Lock values": "ล็อกค่า",
  Change: "แก้ไข",
  "Fill in “{1}” first.": "ใส่ “{1}” ก่อน",
  "“{1}” is not right yet.": "“{1}” ยังไม่ถูกต้อง",
  Window: "หน้าต่าง",
  Minimize: "ย่อหน้าต่าง",
  Maximize: "ขยายหน้าต่าง",
  Restore: "คืนขนาดเดิม",
  "Leave full screen": "ออกจากเต็มจอ",
  "This PC": "เครื่องนี้",
  "Log files: {1}": "ไฟล์บันทึก: {1}",
  "UNSIGNED DEV PACKAGE": "แพ็กเกจทดสอบ ไม่มีลายเซ็น",
  "Package source unreachable: running the last cached package.": "เข้าถึงแหล่งแพ็กเกจไม่ได้ กำลังใช้แพ็กเกจล่าสุดที่เก็บไว้",
  "Update {1} will be applied when the app is idle.": "จะติดตั้งอัปเดต {1} เมื่อไม่มีการใช้งานแอป",
};

const CATALOGS: Readonly<Record<string, Readonly<Record<BuiltinText, string>>>> = { th: TH };

/** Languages that Gembarq's own texts can be shown in. */
export const BUILTIN_LANGUAGES: readonly string[] = ["en", ...Object.keys(CATALOGS)];

/** Puts values in place of `{1}`, `{2}`. */
export function fillText(text: string, values: readonly (string | number)[]): string {
  return text.replace(/\{(\d+)\}/g, (whole, n: string) => String(values[Number(n) - 1] ?? whole));
}

/** A text of Gembarq in `language`, or in English when it has no texts in it. */
export function builtinText(language: string, text: BuiltinText, values: readonly (string | number)[] = []): string {
  return fillText(CATALOGS[language]?.[text] ?? text, values);
}

const PATTERNS = MESSAGES.filter((m) => m.includes("{1}")).map((key) => ({
  key,
  re: new RegExp(`^${key.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\d\}/g, "(.+?)")}$`),
}));

/** A sentence of Gembarq that the app kept as a finished text, or `null` when it is not one. */
export function builtinMessage(language: string, text: string): string | null {
  const catalog = CATALOGS[language];
  if (!catalog) return null;
  if ((MESSAGES as readonly string[]).includes(text)) return catalog[text as BuiltinText];
  for (const { key, re } of PATTERNS) {
    const m = re.exec(text);
    if (m) return fillText(catalog[key], m.slice(1).map((v) => (v === text ? v : (builtinMessage(language, v) ?? v))));
  }
  return null;
}
