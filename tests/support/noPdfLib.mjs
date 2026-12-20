// pdf-lib's names for tests where it isn't installed: colours are plain values, and making a
// document throws, so the quote PDF is reported as not attached.
const missing = () => { throw new Error('pdf-lib is not installed here'); };
export const PDFDocument = { create: missing, load: missing };
export const StandardFonts = {};
export const rgb = (r, g, b) => ({ r, g, b });
