// Auto-registration of all parsers. Import this module once to populate the registry.
import { registerParser } from "./registry";
import { xlsxParser } from "./xlsx";
import { pdfParser } from "./pdf";
import { docxParser } from "./docx";
import { visionParser } from "./vision";
import { proseParser } from "./prose";

registerParser(xlsxParser);
registerParser(pdfParser);
registerParser(docxParser);
registerParser(visionParser);
registerParser(proseParser); // prose is the fallback — register last

export { getParser, listParsers } from "./registry";
