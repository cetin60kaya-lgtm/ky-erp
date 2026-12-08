// Local-only output interception. The actual controller builds the print HTML and Excel row arrays.
// Physical PDF/Excel rendering and print device are not tested by this stub.
import {qa} from "./api.js";
import {buildRowsXlsx} from "../../src/utils/rowsXlsx.js";
export async function printHtmlDocument({title,html}){qa.prints.push({title,html});return true}
export function exportRowsToExcelFile(name,rows){const bytes=buildRowsXlsx(rows);if(bytes[0]!==80||bytes[1]!==75)throw Error("XLSX binary missing");qa.excels.push({name,rows,byteLength:bytes.length});return true}
